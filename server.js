'use strict';
/* Lecture Mastery — server
   Zero dependencies. Serves the static app and proxies Gemini for PDF analysis. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const PUBLIC_DIR = path.join(__dirname, 'public');
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2'
};

/* ------------------------------ helpers ------------------------------ */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rid = (p) => p + '_' + crypto.randomBytes(8).toString('hex');

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) { reject(new Error('body_too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/* --------------------------- gemini plumbing --------------------------- */
let modelCache = { at: 0, models: [] };

async function listModels() {
  if (Date.now() - modelCache.at < 30 * 60 * 1000 && modelCache.models.length) return modelCache.models;
  const r = await fetch(`${API_BASE}/models?key=${API_KEY}&pageSize=200`);
  if (!r.ok) throw new Error('models_list_failed_' + r.status);
  const j = await r.json();
  const names = (j.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name || '').replace('models/', ''));
  const rank = (n) => {
    if (/gemini-2\.5-flash$/.test(n)) return 0;
    if (/gemini-2\.5-flash/.test(n) && !/thinking|preview|exp|image|tts|audio|live/.test(n)) return 1;
    if (/gemini-2\.0-flash$/.test(n)) return 2;
    if (/gemini-2\.0-flash/.test(n) && !/exp|thinking|image|tts|audio|live/.test(n)) return 3;
    if (/flash/.test(n) && !/thinking|image|tts|audio|live/.test(n)) return 4;
    if (/pro/.test(n)) return 6;
    return 9;
  };
  const models = names.filter((n) => /gemini/.test(n)).sort((a, b) => rank(a) - rank(b));
  modelCache = { at: Date.now(), models };
  return models;
}

async function pickModels() {
  const pref = (process.env.GEMINI_MODEL || '').trim();
  let list = [];
  try { list = await listModels(); } catch (e) { /* fall through to defaults */ }
  const out = [];
  if (pref) out.push(pref);
  for (const m of list) if (!out.includes(m)) out.push(m);
  if (!out.length) out.push('gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest');
  return out.slice(0, 4);
}

async function uploadPdf(buffer, displayName) {
  const startRes = await fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files?key=${API_KEY}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(buffer.length),
      'X-Goog-Upload-Header-Content-Type': 'application/pdf',
      'content-type': 'application/json'
    },
    body: JSON.stringify({ file: { display_name: displayName || 'lecture.pdf' } })
  });
  if (!startRes.ok) throw new Error('upload_start_failed_' + startRes.status + '_' + (await startRes.text()).slice(0, 200));
  const uploadUrl = startRes.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new Error('upload_no_url');
  const upRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
      'content-type': 'application/pdf'
    },
    body: buffer
  });
  if (!upRes.ok) throw new Error('upload_failed_' + upRes.status + '_' + (await upRes.text()).slice(0, 200));
  const j = await upRes.json();
  const file = j.file || j;
  const uri = file.uri || file.file?.uri;
  const name = file.name || file.file?.name;
  if (!uri || !name) throw new Error('upload_no_uri');
  for (let i = 0; i < 20; i++) {
    const st = await fetch(`${API_BASE}/${name}?key=${API_KEY}`);
    if (st.ok) {
      const sj = await st.json();
      if (!sj.state || sj.state === 'ACTIVE') return { uri, name, mimeType: 'application/pdf' };
      if (sj.state === 'FAILED') throw new Error('upload_processing_failed');
    }
    await sleep(1000);
  }
  return { uri, name, mimeType: 'application/pdf' };
}

function extractText(respJson) {
  const cand = (respJson.candidates || [])[0] || {};
  const parts = (cand.content && cand.content.parts) || [];
  let text = parts.map((p) => p.text || '').join('\n').trim();
  if (!text) {
    const fr = cand.finishReason;
    if (fr === 'SAFETY' || fr === 'PROHIBITED_CONTENT') throw new Error('blocked_by_safety');
    if (fr === 'MAX_TOKENS') throw new Error('output_truncated');
    throw new Error('empty_response' + (fr ? '_' + fr : ''));
  }
  return text;
}

const GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS || 200000);

async function callGemini(model, parts, opts = {}) {
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: opts.temperature ?? 0.35,
      maxOutputTokens: opts.maxOutputTokens ?? 32768,
      responseMimeType: opts.json === false ? 'text/plain' : 'application/json'
    },
    safetySettings: [
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' }
    ]
  };
  const r = await fetch(`${API_BASE}/models/${model}:generateContent?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS)
  });
  const txt = await r.text();
  if (!r.ok) {
    const err = new Error('gemini_' + r.status + '_' + txt.slice(0, 300));
    err.status = r.status;
    throw err;
  }
  return extractText(JSON.parse(txt));
}

function parseJSONLoose(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/,'').trim();
  const first = Math.min(...[t.indexOf('{'), t.indexOf('[')].filter((i) => i >= 0));
  if (first > 0) t = t.slice(first);
  const lastC = t.lastIndexOf('}'), lastA = t.lastIndexOf(']');
  const last = Math.max(lastC, lastA);
  if (last >= 0) t = t.slice(0, last + 1);
  try { return JSON.parse(t); } catch (e) { /* repair below */ }
  // repair: remove trailing commas and control chars
  const repaired = t.replace(/,\s*([}\]])/g, '$1').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ');
  return JSON.parse(repaired);
}

/* Runs a JSON request across candidate models with retry on 429/5xx. */
async function generateJSON(parts, opts = {}) {
  const models = await pickModels();
  let lastErr = null;
  for (const model of models) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const raw = await callGemini(model, parts, opts);
        try {
          return parseJSONLoose(raw);
        } catch (e) {
          // one repair pass: ask the model to fix its own JSON
          const fixed = await callGemini(model, [
            { text: 'أعد إخراج هذا النص كـJSON صحيح فقط بدون أي شرح أو علامات ```. النص:\n' + raw.slice(0, 60000) }
          ], { temperature: 0, maxOutputTokens: opts.maxOutputTokens ?? 32768 });
          return parseJSONLoose(fixed);
        }
      } catch (err) {
        lastErr = err;
        const s = err.status || 0;
        const retryable = s === 429 || s === 500 || s === 502 || s === 503 || s === 504 || /timeout|timed out|abort|fetch failed|ECONN|empty_response/.test(String(err.message));
        if (!retryable) break;
        await sleep(Math.min(20000, 2000 * Math.pow(2, attempt)) + Math.random() * 800);
      }
    }
  }
  throw lastErr || new Error('generation_failed');
}

/* ------------------------------ prompts ------------------------------ */
const AR_RULES = `قواعد إلزامية:
- استخدم محتوى الملف المرفق فقط. ممنوع أي معلومة من خارج المحاضرة.
- اكتب بالعربية الفصحى الواضحة، وأبقِ المصطلحات العلمية الإنجليزية كما هي في المحاضرة (بالحروف اللاتينية).
- لا تكرر نفس السؤال بصياغات متشابهة، ولا تسأل عن معلومات غير موجودة.
- اذكر رقم الصفحة الحقيقي من الملف مع كل عنصر إن أمكن.`;

function mapPrompt() {
  return `أنت محلل محتوى أكاديمي. اقرأ محاضرة PDF المرفقة كاملة صفحة بصفحة (بما فيها النصوص داخل الصور والعناوين والجداول) واستخرج خريطة محتوى شاملة بلا إهمال لأي جزء.

${AR_RULES}

أخرج JSON فقط بهذا الشكل بالضبط:
{
 "title": "عنوان المحاضرة كما في الغلاف",
 "subject": "المقرر أو المادة",
 "summary": "ملخص 3-5 أسطر للمحاضرة",
 "topics": [{"id":"t1","title":"اسم الموضوع","subtopics":["..."],"pages":"1-3","importance":1}],
 "definitions": [{"term":"المصطلح","definition":"تعريفه كما في المحاضرة","page":2}],
 "facts": [{"text":"حقيقة علمية أساسية","page":4}],
 "classifications": [{"name":"التصنيف","items":["..."],"page":5}],
 "comparisons": [{"title":"وجه المقارنة","left":"الطرف الأول","right":"الطرف الثاني","aspects":[{"aspect":"وجه","left":"...","right":"..."}],"page":6}],
 "causeEffects": [{"cause":"السبب","effect":"النتيجة","page":7}],
 "steps": [{"title":"اسم العملية","steps":["خطوة 1","خطوة 2"],"page":8}],
 "numbers": [{"item":"ما الذي يقيسه الرقم","value":"الرقم/النسبة","page":9}],
 "examples": [{"text":"المثال","page":10}]
}
"importance" من 1 (ثانوي) إلى 3 (جوهري). اجعل topics تغطي المحاضرة بالكامل وبترتيبها. لو عنصر غير موجود اتركه مصفوفة فارغة.`;
}

function questionsPrompt(topics, count, style) {
  const list = topics.map((t, i) => `${i + 1}. [${t.id}] ${t.title}${t.subtopics && t.subtopics.length ? ' — ' + t.subtopics.join(' / ') : ''} (صفحات ${t.pages || '؟'})`).join('\n');
  return `أنت مصمم أسئلة أكاديمية. اقرأ محاضرة PDF المرفقة كاملة، ثم أنشئ أسئلة من محتواها فقط عن الموضوعات التالية حصراً:
${list}

${AR_RULES}
${style === 'remedial' ? '- هذه أسئلة تقوية على نقاط ضعف الطالب: ركّز على التفاصيل الدقيقة والتمييز بين المفاهيم المتشابهة.' : ''}

أنشئ ${count} سؤالاً متنوعاً بالضبط (وزّعها على الموضوعات أعلاه بحيث يحصل كل موضوع على سؤال أو سؤالين، وغطِّ كل موضوع) بهذه الأنواع:
mcq (4 اختيارات، إجابة صحيحة واحدة، ومشتتات منطقية قريبة من الصواب)، tf (صح/خطأ مع تصحيح العبارة الخاطئة وسبب الخطأ)، fill (فراغ واحد أو أكثر مع كل الإجابات البديلة الصحيحة)، matching (أزواج: مصطلح↔تعريف أو كائن↔خصائص أو سبب↔نتيجة أو مرحلة↔وظيفة)، short (اذكر/عرّف/علل/قارن/وضّح مع عناصر الإجابة النموذجية)، thinking (استنتاج/تحليل/تطبيق/ربط بين أجزاء المحاضرة).

أخرج JSON فقط:
{"questions":[{
 "type":"mcq|tf|fill|matching|short|thinking",
 "topicId":"معرف الموضوع من القائمة",
 "difficulty":"easy|medium|hard",
 "bloom":"remember|understand|apply|analyze|evaluate",
 "stem":"نص السؤال",
 "options":["4 خيارات — لأسئلة mcq فقط"],
 "correctIndex":0,
 "distractorWhy":["سبب خطأ كل خيار من الخيارات الأربعة بالترتيب — mcq فقط"],
 "answerBool":true,
 "correction":"التصحيح الصحيح للعبارة الخاطئة — tf فقط عند الخطأ",
 "text":"الجملة مع ____ مكان الفراغ — fill فقط",
 "accepted":["كل الصيغ الصحيحة للإجابة — fill فقط"],
 "pairs":[{"left":"...","right":"..."}],
 "modelAnswer":"الإجابة النموذجية الكاملة — short وthinking",
 "rubric":["عناصر الإجابة التي يجب ذكرها — short وthinking"],
 "explanation":"تفسير علمي موجز لسبب صحة الإجابة",
 "page":3,
 "section":"عنوان الجزء في المحاضرة"
}]}
لا تزد عدد الأسئلة عن المطلوب ولا تنقص عنه. وزّع الأنواع بتنوع حقيقي (mcq وتفكير علمي وإكمال وتوصيل وإجابة قصيرة وصح/خطأ) بحيث يظهر أكثر من نوع. لا تُخرج أي نص خارج JSON.`;
}

/* ------------------------------ validation ------------------------------ */
function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sim(a, b) {
  const A = new Set(norm(a).split(' ').filter(Boolean));
  const B = new Set(norm(b).split(' ').filter(Boolean));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

function cleanQuestion(q, topicIds) {
  const type = ['mcq', 'tf', 'fill', 'matching', 'short', 'thinking'].includes(q.type) ? q.type : 'short';
  const out = {
    id: rid('q'),
    type,
    topicId: topicIds.includes(q.topicId) ? q.topicId : (topicIds[0] || 't1'),
    difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
    bloom: ['remember', 'understand', 'apply', 'analyze', 'evaluate'].includes(q.bloom) ? q.bloom : 'understand',
    stem: String(q.stem || q.text || '').trim(),
    explanation: String(q.explanation || '').trim(),
    page: Number.isFinite(q.page) ? q.page : null,
    section: String(q.section || '').trim(),
    createdAt: Date.now()
  };
  if (type === 'mcq') {
    const opts = (q.options || []).map((o) => String(o).trim()).filter(Boolean);
    if (opts.length < 4 || !Number.isInteger(q.correctIndex) || q.correctIndex < 0 || q.correctIndex > 3) return null;
    out.options = opts.slice(0, 4);
    out.correctIndex = q.correctIndex;
    out.distractorWhy = Array.isArray(q.distractorWhy) ? q.distractorWhy.map(String).slice(0, 4) : [];
    if (!out.stem) return null;
  } else if (type === 'tf') {
    out.answerBool = q.answerBool === true;
    out.correction = String(q.correction || '').trim();
    if (!out.stem) return null;
  } else if (type === 'fill') {
    const accepted = (q.accepted || []).map((a) => String(a).trim()).filter(Boolean);
    out.text = String(q.text || out.stem || '').trim();
    out.accepted = accepted;
    if (!out.text || !out.text.includes('_') || !accepted.length) return null;
  } else if (type === 'matching') {
    const pairs = (q.pairs || []).filter((p) => p && p.left && p.right).map((p) => ({ left: String(p.left).trim(), right: String(p.right).trim() }));
    if (pairs.length < 3) return null;
    out.pairs = pairs.slice(0, 6);
    if (!out.stem) out.stem = 'صل كل عنصر بما يناسبه';
  } else {
    out.modelAnswer = String(q.modelAnswer || '').trim();
    out.rubric = Array.isArray(q.rubric) ? q.rubric.map(String).filter(Boolean) : [];
    if (!out.stem) return null;
  }
  return out;
}

function dedupe(questions) {
  const kept = [];
  for (const q of questions) {
    const key = q.stem || q.text || '';
    if (kept.some((k) => sim(k.stem || k.text || '', key) > 0.72)) continue;
    kept.push(q);
  }
  return kept;
}

/* ------------------------------ job runner ------------------------------ */
const jobs = new Map();

function setJob(id, patch) {
  const j = jobs.get(id);
  if (!j) return;
  Object.assign(j, patch);
  j.updatedAt = Date.now();
}

async function runAnalysis(jobId, buffer, fileName) {
  try {
    setJob(jobId, { stage: 'upload', progress: 4, message: 'رفع المحاضرة إلى محرك التحليل…' });
    const fileRef = await uploadPdf(buffer, fileName);
    const pdfPart = { file_data: { mime_type: 'application/pdf', file_uri: fileRef.uri } };

    setJob(jobId, { stage: 'map', progress: 12, message: 'قراءة المحاضرة كاملة وبناء خريطة المحتوى…' });
    let map = await generateJSON([pdfPart, { text: mapPrompt() }], { temperature: 0.2, maxOutputTokens: 20480 });
    map = map && typeof map === 'object' ? map : {};
    let topics = Array.isArray(map.topics) ? map.topics.filter((t) => t && t.title) : [];
    if (!topics.length) topics = [{ id: 't1', title: map.title || 'المحاضرة كاملة', subtopics: [], pages: '', importance: 3 }];
    topics = topics.map((t, i) => ({
      id: String(t.id || 't' + (i + 1)),
      title: String(t.title || 'موضوع ' + (i + 1)),
      subtopics: Array.isArray(t.subtopics) ? t.subtopics.map(String) : [],
      pages: t.pages != null ? String(t.pages) : '',
      importance: [1, 2, 3].includes(t.importance) ? t.importance : 2
    }));
    const topicIds = topics.map((t) => t.id);
    setJob(jobId, { progress: 24, contentMap: { ...map, topics }, message: `تم بناء خريطة المحتوى: ${topics.length} موضوعات. جاري توليد الأسئلة…` });

    // group topics into batches by importance so every topic is covered
    const perBatch = 3;
    const batches = [];
    for (let i = 0; i < topics.length; i += perBatch) batches.push(topics.slice(i, i + perBatch));
    // per the owner's rule: 15-21 questions per lecture, spread over every topic
    const totalQ = Math.min(21, Math.max(15, topics.length * 2));

    let all = [];
    for (let b = 0; b < batches.length; b++) {
      const pct = 24 + Math.round(((b) / batches.length) * 62);
      setJob(jobId, { progress: pct, message: `توليد أسئلة الموضوعات (${b + 1}/${batches.length}): ${batches[b].map((t) => t.title).join('، ')}` });
      const batchCount = Math.max(4, Math.round(totalQ * (batches[b].length / topics.length)));
      try {
        const res = await generateJSON([pdfPart, { text: questionsPrompt(batches[b], batchCount, 'normal') }], { temperature: 0.45, maxOutputTokens: 8192 });
        const qs = (res.questions || []).map((q) => cleanQuestion(q, topicIds)).filter(Boolean);
        all = all.concat(qs);
      } catch (e) {
        setJob(jobId, { warnings: [...(jobs.get(jobId).warnings || []), 'batch_' + (b + 1) + ': ' + e.message] });
      }
    }

    all = dedupe(all);
    if (!all.length) throw new Error('no_questions_generated');
    setJob(jobId, {
      status: 'done', progress: 100, stage: 'done',
      result: {
        title: String(map.title || fileName.replace(/\.pdf$/i, '')),
        subject: String(map.subject || ''),
        summary: String(map.summary || ''),
        topics,
        contentMap: {
          definitions: map.definitions || [], facts: map.facts || [], classifications: map.classifications || [],
          comparisons: map.comparisons || [], causeEffects: map.causeEffects || [], steps: map.steps || [],
          numbers: map.numbers || [], examples: map.examples || []
        },
        questions: all,
        pages: null,
        generatedAt: Date.now(),
        model: modelCache.models[0] || ''
      },
      message: `تم إنشاء ${all.length} سؤالاً من ${topics.length} موضوعات.`
    });
  } catch (err) {
    setJob(jobId, { status: 'error', progress: 100, message: humanError(err), error: String(err.message || err) });
  }
}

function humanError(err) {
  const m = String((err && err.message) || err);
  if (/429/.test(m)) return 'الخدمة مشغولة الآن (تجاوز حد الطلبات). انتظر دقيقة وأعد المحاولة.';
  if (/503|502|504|overloaded/.test(m)) return 'محرك التحليل مشغول مؤقتاً. أعد المحاولة بعد قليل.';
  if (/blocked_by_safety/.test(m)) return 'المحتوى رُفض من محرك التحليل. جرّب ملفاً آخر.';
  if (/no_questions_generated/.test(m)) return 'لم نتمكن من توليد أسئلة من هذا الملف. تأكد أنه محاضرة نصية واضحة.';
  if (/output_truncated/.test(m)) return 'المحاضرة طويلة جداً على دفعة واحدة. قسّمها إلى ملفين وأعد الرفع.';
  if (/API_KEY|401|403/.test(m)) return 'مفتاح التحليل غير صالح على السيرفر. راجع إعدادات النشر.';
  return 'تعذر إكمال التحليل: ' + m.slice(0, 160);
}

/* ------------------------------ HTTP ------------------------------ */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    if (p === '/api/health') {
      return sendJSON(res, 200, { ok: true, key: !!API_KEY, models: modelCache.models.slice(0, 3), uptime: Math.round(process.uptime()) });
    }

    if (p === '/api/analyze' && req.method === 'POST') {
      if (!API_KEY) return sendJSON(res, 500, { error: 'no_api_key', message: 'السيرفر لا يحتوي على مفتاح التحليل.' });
      const raw = await readBody(req, 40 * 1024 * 1024);
      let body;
      try { body = JSON.parse(raw.toString('utf8')); } catch { return sendJSON(res, 400, { error: 'bad_json' }); }
      const b64 = String(body.dataBase64 || '');
      if (!b64) return sendJSON(res, 400, { error: 'no_file' });
      const buffer = Buffer.from(b64, 'base64');
      if (buffer.length < 1000 || buffer.slice(0, 4).toString() !== '%PDF') return sendJSON(res, 400, { error: 'not_pdf', message: 'الملف ليس PDF صالحاً.' });
      const jobId = rid('job');
      jobs.set(jobId, { id: jobId, status: 'running', stage: 'queued', progress: 1, message: 'في قائمة الانتظار…', createdAt: Date.now(), updatedAt: Date.now(), warnings: [] });
      runAnalysis(jobId, buffer, String(body.name || 'lecture.pdf'));
      return sendJSON(res, 200, { jobId });
    }

    if (p === '/api/job' && req.method === 'GET') {
      const job = jobs.get(url.searchParams.get('id'));
      if (!job) return sendJSON(res, 404, { error: 'job_not_found' });
      const { result, ...rest } = job;
      return sendJSON(res, 200, result ? { ...rest, result } : rest);
    }

    if (p === '/api/explain' && req.method === 'POST') {
      if (!API_KEY) return sendJSON(res, 500, { error: 'no_api_key' });
      const raw = await readBody(req, 2 * 1024 * 1024);
      const b = JSON.parse(raw.toString('utf8'));
      const prompt = `أنت مدرّس يشرح لطالب جامعي بالعربية بأسلوب بسيط ومباشر.
السؤال: ${b.stem}
${b.options ? 'الخيارات: ' + b.options.map((o, i) => `(${i + 1}) ${o}`).join(' | ') : ''}
الإجابة الصحيحة: ${b.correct || ''}
${b.chosen ? 'الطالب اختار: ' + b.chosen : ''}
${b.explanation ? 'التفسير المختصر: ' + b.explanation : ''}
${b.section ? 'الجزء في المحاضرة: ' + b.section : ''}
اشرح في 4-7 أسطر: لماذا الإجابة الصحيحة صحيحة، وما الخطأ في اختيار الطالب إن وجد، واربط الشرح بمفهوم المحاضرة. لا تضف معلومات من خارج المحاضرة.
أخرج JSON: {"explanation":"...","whyWrong":"..."} `;
      const out = await generateJSON([{ text: prompt }], { temperature: 0.3, maxOutputTokens: 4096 });
      return sendJSON(res, 200, { explanation: String(out.explanation || ''), whyWrong: String(out.whyWrong || '') });
    }

    if (p === '/api/variant' && req.method === 'POST') {
      if (!API_KEY) return sendJSON(res, 500, { error: 'no_api_key' });
      const raw = await readBody(req, 2 * 1024 * 1024);
      const b = JSON.parse(raw.toString('utf8'));
      const q = b.question || {};
      const prompt = `أنت مصمم أسئلة. أعد صياغة السؤال التالي بصياغة جديدة تماماً مع الحفاظ على نفس المعلومة العلمية ونفس الإجابة الصحيحة، وغيّر الخيارات الخاطئة أيضاً إن كان MCQ. لا تغيّر الحقيقة ولا تضف معلومات.
السؤال: ${JSON.stringify(q).slice(0, 6000)}
أخرج JSON بنفس شكل السؤال: {"type":"...","stem":"...","options":[],"correctIndex":0,"distractorWhy":[],"answerBool":true,"correction":"","text":"","accepted":[],"pairs":[],"modelAnswer":"","rubric":[],"explanation":"...","page":0,"section":"..."} `;
      const out = await generateJSON([{ text: prompt }], { temperature: 0.6, maxOutputTokens: 4096 });
      const cleaned = cleanQuestion({ ...q, ...out, topicId: q.topicId, difficulty: q.difficulty }, [q.topicId]);
      if (!cleaned) return sendJSON(res, 502, { error: 'variant_failed' });
      cleaned.variantOf = q.id;
      return sendJSON(res, 200, { question: cleaned });
    }

    // static files
    let filePath = path.join(PUBLIC_DIR, decodeURIComponent(p));
    if (p === '/' || !path.extname(filePath)) filePath = path.join(PUBLIC_DIR, 'index.html');
    if (!filePath.startsWith(PUBLIC_DIR)) return sendJSON(res, 403, { error: 'forbidden' });
    fs.readFile(filePath, (err, data) => {
      if (err) {
        fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
          if (e2) { res.writeHead(404); res.end('Not found'); return; }
          res.writeHead(200, { 'content-type': MIME['.html'] });
          res.end(html);
        });
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'content-type': MIME[ext] || 'application/octet-stream',
        'cache-control': (ext === '.html' || ext === '.css' || ext === '.js') ? 'no-cache, must-revalidate' : 'public, max-age=86400'
      });
      res.end(data);
    });
    return;
  } catch (err) {
    if (String(err.message) === 'body_too_large') return sendJSON(res, 413, { error: 'too_large', message: 'الملف أكبر من الحد المسموح (40 ميجابايت).' });
    return sendJSON(res, 500, { error: 'server_error', message: humanError(err) });
  }
});

setInterval(() => {
  const now = Date.now();
  for (const [id, j] of jobs) if (now - j.updatedAt > 3 * 60 * 60 * 1000) jobs.delete(id);
}, 10 * 60 * 1000).unref?.();

if (require.main === module) {
  server.listen(PORT, () => console.log('Lecture Mastery listening on ' + PORT));
}
module.exports = { uploadPdf, generateJSON, mapPrompt, questionsPrompt, cleanQuestion, dedupe, parseJSONLoose, pickModels, API_BASE };
