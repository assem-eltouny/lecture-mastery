/* Lecture Mastery — app shell, home, upload, content map */
import {
  db, now, blankStats, gradeAnswer, applyAttempt, lectureStats, topicsMastered,
  selectQuestions, remedialSet, exportAll, importAll, normAnswer
} from './store.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* keeps English/scientific terms unbroken inside Arabic RTL text */
const T = (s) => esc(s).replace(/([A-Za-z][A-Za-z0-9._+\-/#&'’]*(?:[ \u00A0][A-Za-z][A-Za-z0-9._+\-/#&'’]*)*)/g, '<span class="ltr">$1</span>');
const nf = (n) => new Intl.NumberFormat('ar-EG').format(n);
const arDate = (ts) => new Date(ts).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' });
const arTime = (ts) => new Date(ts).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
const dur = (ms) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} ثانية`;
  const m = Math.floor(s / 60);
  return `${m} دقيقة${s % 60 ? ' ' + (s % 60) + ' ث' : ''}`;
};
const pctOf = (a, b) => (b ? Math.round((a / b) * 100) : 0);

const state = {
  lectures: [], questions: [], sessions: [],
  view: 'home', params: {}, history: [],
  exam: null, analysis: null
};

/* ------------------------------ chrome ------------------------------ */
function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), ms);
}
function modal(html) {
  $('#modal-card').innerHTML = html;
  $('#modal').hidden = false;
}
function closeModal() { $('#modal').hidden = true; }
function setSub(t) { $('#topbar-sub').textContent = t; }

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('lm-theme', theme);
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', theme === 'light' ? '#f4f7fd' : '#0b1220');
}

/* ------------------------------ data ------------------------------ */
async function loadAll() {
  const [lectures, questions, sessions] = await Promise.all([db.all('lectures'), db.all('questions'), db.all('sessions')]);
  state.lectures = lectures.sort((a, b) => (b.lastActiveAt || b.createdAt) - (a.lastActiveAt || a.createdAt));
  state.questions = questions;
  state.sessions = sessions.sort((a, b) => b.startedAt - a.startedAt);
}
const lectureQuestions = (id) => state.questions.filter((q) => q.lectureId === id);
const getLecture = (id) => state.lectures.find((l) => l.id === id);

/* ------------------------------ router ------------------------------ */
const VIEWS = {};
function go(view, params = {}, push = true) {
  if (push && state.view) state.history.push({ view: state.view, params: state.params });
  state.view = view;
  state.params = params;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function back() {
  const prev = state.history.pop();
  if (prev) { state.view = prev.view; state.params = prev.params; render(); }
  else go('home', {}, false);
}
async function render() {
  const app = $('#app');
  $('#btn-back').hidden = state.view === 'home' || state.view === 'upload';
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.go === state.view || (state.view === 'map' && t.dataset.go === 'home')));
  $('#tabbar').style.display = state.view === 'exam' ? 'none' : '';
  const fn = VIEWS[state.view] || VIEWS.home;
  const html = await fn(state.params);
  app.innerHTML = `<div class="view">${html}</div>`;
  if (VIEWS[state.view + '_after']) VIEWS[state.view + '_after'](state.params);
}

/* ------------------------------ home ------------------------------ */
VIEWS.home = async () => {
  const stats = state.lectures.map((l) => ({ l, s: lectureStats(l, state.questions) }));
  const totals = stats.reduce((a, { s }) => ({
    total: a.total + s.total, mastered: a.mastered + s.mastered, due: a.due + s.due, seen: a.seen + s.seen
  }), { total: 0, mastered: 0, due: 0, seen: 0 });
  const overall = pctOf(totals.mastered, totals.total);
  const lastSession = state.sessions[0];
  setSub(state.lectures.length ? `${state.lectures.length} محاضرة · ${nf(totals.total)} سؤال` : 'اختبر، تعلّم، أتقن');

  if (!state.lectures.length) {
    return `
    <section class="hero">
      <h1>حوّل محاضرتك إلى إتقان</h1>
      <p>ارفع محاضرة PDF، ونحوّلها إلى خريطة محتوى وبنك أسئلة شامل من محتواها فقط، ثم اختبر نفسك حتى الإتقان.</p>
      <div class="row"><button class="btn primary" data-act="go-upload">ارفع محاضرة جديدة</button></div>
    </section>
    <div class="card center">
      <div class="dz-icon" style="margin:0 auto 10px;width:56px;height:56px;border-radius:18px;display:grid;place-items:center;background:linear-gradient(135deg,rgba(34,211,238,.18),rgba(99,102,241,.2));border:1px solid var(--line)">
        <svg viewBox="0 0 24 24" width="26" height="26"><path d="M12 16V4m0 0L8 8m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </div>
      <h3 style="font-size:15px;margin-bottom:6px">لا توجد محاضرات بعد</h3>
      <p class="muted small">ارفع أول محاضرة PDF وسيتم استخراج المحتوى كاملًا وبناء بنك أسئلة منها.</p>
    </div>
    <div class="note info small">التقدّم يُحفظ على هذا الجهاز/المتصفح فقط. مسح بيانات المتصفح يمسح المحاضرات والتقدّم.</div>`;
  }

  return `
  <section class="hero">
    <div class="row between" style="align-items:flex-start">
      <div>
        <h1>${overall >= 90 ? 'أنت قريب من الإتقان' : overall >= 50 ? 'تقدّمك مستمر' : 'ابدأ من حيث توقفت'}</h1>
        <p>${nf(totals.total)} سؤالًا من ${nf(state.lectures.length)} محاضرة · ${nf(totals.due)} سؤال مستحق للمراجعة</p>
      </div>
      <div class="ring" style="--p:${overall};--size:96px"><div><b>${nf(overall)}%</b><small>إتقان عام</small></div></div>
    </div>
    <div class="row wrap" style="gap:8px">
      <button class="btn primary" data-act="go-upload">ارفع محاضرة جديدة</button>
      ${lastSession ? `<button class="btn" data-act="continue">استكمل المذاكرة</button>` : ''}
    </div>
  </section>

  ${lastSession ? `
  <div class="card">
    <div class="card-title">آخر اختبار</div>
    <div class="row between">
      <div>
        <b style="font-size:14px">${T(getLecture(lastSession.lectureId)?.title || 'محاضرة')}</b>
        <div class="muted tiny">${arDate(lastSession.startedAt)} · ${arTime(lastSession.startedAt)} · ${nf(lastSession.total)} سؤال</div>
      </div>
      <div class="badge ${lastSession.pct >= 80 ? 'easy' : lastSession.pct >= 50 ? 'medium' : 'hard'}">${nf(lastSession.pct)}%</div>
    </div>
    <div class="progress thin" style="margin-top:10px"><i style="width:${lastSession.pct}%"></i></div>
    <div class="row" style="margin-top:12px">
      <button class="btn sm" data-act="open-lecture" data-id="${lastSession.lectureId}">تفاصيل المحاضرة</button>
      ${(lectureStats(getLecture(lastSession.lectureId) || { id: '' }, state.questions).weak) ? `<button class="btn sm ok" data-act="exam-wrong" data-id="${lastSession.lectureId}">اختبر أخطائي</button>` : ''}
    </div>
  </div>` : ''}

  <div class="section-head"><h3>محاضراتي</h3><span class="muted tiny">${nf(state.lectures.length)}</span></div>
  <div class="stack">
    ${stats.map(({ l, s }) => `
      <button class="list-item" data-act="open-lecture" data-id="${l.id}">
        <span class="li-icon">${nf(s.masteryPct)}%</span>
        <span class="li-body">
          <b>${T(l.title)}</b>
          <span>${nf(s.total)} سؤال · ${nf(s.mastered)} متقن · ${s.due ? nf(s.due) + ' مستحق' : 'لا مراجعات مستحقة'}</span>
          <span class="progress thin" style="display:block;margin-top:7px"><i style="width:${s.masteryPct}%"></i></span>
        </span>
      </button>`).join('')}
  </div>`;
};

/* ------------------------------ upload ------------------------------ */
VIEWS.upload = async () => {
  setSub('محاضرة جديدة');
  return `
  <div class="section-head"><h3>ارفع محاضرة PDF</h3></div>
  <div class="dropzone" id="dz">
    <div class="dz-icon">
      <svg viewBox="0 0 24 24" width="28" height="28"><path d="M12 16V4m0 0L8 8m4-4l4 4M4 16v3a1 1 0 001 1h14a1 1 0 001-1v-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </div>
    <h3 style="font-size:15px;margin-bottom:4px">اسحب ملف المحاضرة هنا</h3>
    <p class="muted small">أو اضغط للاختيار — PDF فقط، حتى 40 ميجابايت</p>
    <input type="file" id="file" accept="application/pdf,.pdf" hidden>
    <div id="picked"></div>
  </div>
  <div id="progress-box"></div>
  <div class="note info small">التحليل يقرأ المحاضرة كاملة (نص + صور + جداول) ويبني خريطة محتوى ثم بنك أسئلة منها فقط. المحاضرات المصورة تُقرأ بالرؤية الحاسوبية.</div>
  <details class="acc"><summary>ما الذي سيحدث بالضبط؟</summary>
    <div class="acc-body">
      <p>1. قراءة كل صفحة وبناء خريطة محتوى: موضوعات، تعريفات، تصنيفات، مقارنات، أسباب ونتائج، خطوات، أرقام، أمثلة.</p>
      <p>2. توليد أسئلة لكل مجموعة موضوعات على حدة حتى لا يُهمل أي جزء، بأنواع: اختيار من متعدد، صح/خطأ، إكمال، توصيل، إجابة قصيرة، تفكير علمي.</p>
      <p>3. حذف الأسئلة المكررة والتحقق من صحة كل سؤال قبل عرضه.</p>
      <p>4. عرض خريطة المحتوى أولًا، ثم تبدأ الاختبار.</p>
    </div>
  </details>`;
};

VIEWS.upload_after = () => {
  const dz = $('#dz'), input = $('#file');
  if (!dz) return;
  const pick = (file) => {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { toast('الملف لازم يكون PDF'); return; }
    if (file.size > 40 * 1024 * 1024) { toast('الملف أكبر من 40 ميجابايت'); return; }
    $('#picked').innerHTML = `<div class="file-pill">
      <span class="li-icon">PDF</span>
      <span class="li-body"><b>${T(file.name)}</b><span>${(file.size / 1048576).toFixed(2)} ميجابايت</span></span>
      <button class="btn sm primary" data-act="analyze">ابدأ التحليل</button>
    </div>`;
    state.analysis = { file };
  };
  dz.addEventListener('click', (e) => { if (e.target.tagName !== 'BUTTON') input.click(); });
  input.addEventListener('change', () => pick(input.files[0]));
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', (e) => pick(e.dataTransfer.files[0]));
};

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

async function startAnalysis() {
  const file = state.analysis?.file;
  if (!file) return;
  const box = $('#progress-box');
  box.innerHTML = `<div class="card">
    <div class="card-title">جارٍ تحليل المحاضرة</div>
    <div class="progress"><i id="pbar" style="width:2%"></i></div>
    <p class="muted small" id="pmsg" style="margin-top:10px">تجهيز الملف…</p>
    <p class="tiny muted" id="pstage"></p>
  </div>`;
  try {
    const b64 = await fileToBase64(file);
    const res = await fetch('/api/analyze', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: file.name, dataBase64: b64 })
    });
    const j = await res.json();
    if (!res.ok) throw new Error(j.message || j.error || 'فشل الطلب');
    await pollJob(j.jobId);
  } catch (e) {
    box.innerHTML = `<div class="card"><div class="feedback bad"><h4>تعذر التحليل</h4><p>${T(e.message)}</p></div>
      <button class="btn wide" style="margin-top:12px" data-act="go-upload">جرّب ملفًا آخر</button></div>`;
  }
}

function pollJob(jobId) {
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const r = await fetch('/api/job?id=' + encodeURIComponent(jobId));
        const j = await r.json();
        if (!r.ok) throw new Error(j.message || 'فشل الطلب');
        const bar = $('#pbar'), msg = $('#pmsg'), stg = $('#pstage');
        if (bar) bar.style.width = Math.max(2, j.progress || 0) + '%';
        if (msg) msg.textContent = j.message || '';
        if (stg) stg.textContent = j.status === 'running' ? `المرحلة: ${j.stage || ''} · ${j.progress || 0}%` : '';
        if (j.status === 'error') return reject(new Error(j.message || 'فشل التحليل'));
        if (j.status === 'done' && j.result) { await saveAnalysis(j.result); return resolve(); }
        setTimeout(tick, 1500);
      } catch (e) { reject(e); }
    };
    tick();
  });
}

async function saveAnalysis(result) {
  const id = 'lec_' + Math.random().toString(36).slice(2, 10);
  const lecture = {
    id, title: result.title, subject: result.subject, summary: result.summary,
    topics: result.topics || [], contentMap: result.contentMap || {},
    createdAt: now(), lastActiveAt: now(), questionCount: (result.questions || []).length,
    answeredSeq: 0
  };
  const questions = (result.questions || []).map((q) => ({
    ...q, lectureId: id, topicId: q.topicId || (result.topics?.[0]?.id || 't1'),
    stats: blankStats(), mastered: false
  }));
  await db.put('lectures', lecture);
  for (const q of questions) await db.put('questions', q);
  await loadAll();
  toast(`تم إنشاء ${nf(questions.length)} سؤالًا`);
  go('map', { id });
}

/* ------------------------------ content map ------------------------------ */
VIEWS.map = async ({ id }) => {
  const lecture = getLecture(id);
  if (!lecture) return `<div class="empty">المحاضرة غير موجودة</div>`;
  const qs = lectureQuestions(id);
  const stats = lectureStats(lecture, qs);
  const topics = topicsMastered(lecture, qs);
  setSub(lecture.title.slice(0, 42));
  const cm = lecture.contentMap || {};
  const acc = (title, rows, render) => {
    if (!rows || !rows.length) return '';
    return `<details class="acc"><summary>${title} <span class="badge">${nf(rows.length)}</span></summary><div class="acc-body">${rows.map(render).join('')}</div></details>`;
  };
  return `
  <section class="card">
    <div class="row between" style="align-items:flex-start">
      <div style="min-width:0">
        <h2 style="font-size:17px">${T(lecture.title)}</h2>
        <p class="muted small">${T(lecture.subject || '')} ${lecture.subject ? '·' : ''} ${nf(stats.total)} سؤالًا · ${nf(lecture.topics.length)} موضوعات</p>
      </div>
      <div class="ring" style="--p:${stats.masteryPct};--size:88px"><div><b>${nf(stats.masteryPct)}%</b><small>إتقان</small></div></div>
    </div>
    ${lecture.summary ? `<p class="small" style="margin-top:10px;color:var(--muted)">${T(lecture.summary)}</p>` : ''}
    <div class="row wrap" style="margin-top:14px">
      <button class="btn primary" data-act="setup" data-id="${id}">ابدأ اختبار</button>
      <button class="btn" data-act="setup-due" data-id="${id}">مراجعة مستحقة${stats.due ? ` (${nf(stats.due)})` : ''}</button>
      <button class="btn ghost" data-act="challenge" data-id="${id}">تحدي الإتقان</button>
    </div>
  </section>

  <div class="grid3">
    <div class="kpi"><b>${nf(stats.total)}</b><span>سؤال</span></div>
    <div class="kpi"><b>${nf(stats.mastered)}</b><span>متقن</span></div>
    <div class="kpi"><b>${nf(stats.seen)}</b><span>تمت رؤيته</span></div>
  </div>

  <div class="section-head"><h3>الموضوعات</h3><span class="muted tiny">اضغط للاختبار في موضوع</span></div>
  <div class="stack">
    ${topics.map((t) => `
      <div class="card flat">
        <div class="row between">
          <b style="font-size:13.5px;flex:1">${T(t.title)}</b>
          <span class="badge ${t.pct >= 90 ? 'easy' : t.pct >= 50 ? 'medium' : 'hard'}">${nf(t.pct)}%</span>
        </div>
        <div class="muted tiny" style="margin:4px 0 8px">${t.subtopics?.length ? T(t.subtopics.join(' · ')) : ''}${t.pages ? ` <span class="pg">ص ${T(t.pages)}</span>` : ''}</div>
        <div class="bar"><i class="${t.pct >= 90 ? 'ok' : t.pct >= 50 ? 'mid' : 'low'}" style="width:${t.pct}%"></i></div>
        <div class="row between" style="margin-top:10px">
          <span class="tiny muted">${nf(t.mastered || 0)}/${nf(t.total || 0)} متقن</span>
          <button class="btn sm ghost" data-act="setup-topic" data-id="${id}" data-topic="${t.id}">اختبر هذا الموضوع</button>
        </div>
      </div>`).join('')}
  </div>

  <div class="section-head"><h3>خريطة المحتوى</h3></div>
  ${acc('التعريفات والمصطلحات', cm.definitions, (d) => `<div class="def-row"><b>${T(d.term)}${d.page ? `<span class="pg">ص ${T(d.page)}</span>` : ''}</b><span>${T(d.definition)}</span></div>`)}
  ${acc('حقائق علمية', cm.facts, (d) => `<div class="def-row"><span>${T(d.text)}${d.page ? `<span class="pg">ص ${T(d.page)}</span>` : ''}</span></div>`)}
  ${acc('تصنيفات وأنواع', cm.classifications, (d) => `<div class="def-row"><b>${T(d.name)}${d.page ? `<span class="pg">ص ${T(d.page)}</span>` : ''}</b><span>${T((d.items || []).join(' · '))}</span></div>`)}
  ${acc('مقارنات', cm.comparisons, (d) => `<div class="def-row"><b>${T(d.title)}${d.page ? `<span class="pg">ص ${T(d.page)}</span>` : ''}</b><span>${(d.aspects || []).map((a) => `${T(a.aspect)}: ${T(a.left)} ↔ ${T(a.right)}`).join(' · ') || `${T(d.left)} ↔ ${T(d.right)}`}</span></div>`)}
  ${acc('أسباب ونتائج', cm.causeEffects, (d) => `<div class="def-row"><span>${T(d.cause)} → ${T(d.effect)}${d.page ? `<span class="pg">ص ${T(d.page)}</span>` : ''}</span></div>`)}
  ${acc('خطوات ومراحل', cm.steps, (d) => `<div class="def-row"><b>${T(d.title)}</b><span>${(d.steps || []).map((s, i) => `${i + 1}. ${T(s)}`).join(' · ')}</span></div>`)}
  ${acc('أرقام ونسب', cm.numbers, (d) => `<div class="def-row"><span>${T(d.item)}: <b class="num">${T(d.value)}</b>${d.page ? `<span class="pg">ص ${T(d.page)}</span>` : ''}</span></div>`)}
  ${acc('أمثلة', cm.examples, (d) => `<div class="def-row"><span>${T(d.text)}${d.page ? `<span class="pg">ص ${T(d.page)}</span>` : ''}</span></div>`)}
  <div class="row" style="margin-top:6px">
    <button class="btn sm ghost" data-act="delete-lecture" data-id="${id}">حذف المحاضرة</button>
  </div>`;
};

/* ------------------------------ exam setup ------------------------------ */
const SCOPES = [
  { k: 'all', label: 'المحاضرة كاملة' },
  { k: 'topic', label: 'موضوع معين' },
  { k: 'hard', label: 'الأسئلة الصعبة' },
  { k: 'wrong', label: 'الأسئلة التي أخطأت فيها' },
  { k: 'due', label: 'المراجعة المستحقة' },
  { k: 'random', label: 'عشوائي' }
];

VIEWS.setup = async ({ id, topic = null, scope = 'all', due = false }) => {
  const lecture = getLecture(id);
  if (!lecture) return `<div class="empty">المحاضرة غير موجودة</div>`;
  const qs = lectureQuestions(id);
  state.setup = { id, scope: due ? 'due' : scope, topic: topic || (lecture.topics[0]?.id || null), count: 20, blind: false };
  setSub('إعداد الاختبار');
  const counts = {
    all: qs.length,
    topic: qs.filter((q) => q.topicId === state.setup.topic).length,
    hard: qs.filter((q) => q.difficulty !== 'easy').length,
    wrong: qs.filter((q) => (q.stats?.wrong || 0) > 0 || (q.stats?.help || 0) > 0).length,
    due: qs.filter((q) => (q.stats?.seen || 0) > 0 && (q.stats?.dueAt || 0) <= now()).length,
    random: qs.length
  };
  return `
  <div class="section-head"><h3>إعداد الاختبار</h3></div>
  <div class="card">
    <div class="muted tiny" style="margin-bottom:10px">${T(lecture.title)}</div>
    <label class="field">نطاق الاختبار</label>
    <div class="row wrap" style="gap:8px" id="scope-row">
      ${SCOPES.map((s) => `<button class="chip ${state.setup.scope === s.k ? 'on' : ''}" data-act="pick-scope" data-scope="${s.k}" ${counts[s.k] === 0 ? 'disabled style="opacity:.45"' : ''}>${s.label} · ${nf(counts[s.k])}</button>`).join('')}
    </div>
    ${state.setup.scope === 'topic' ? `
      <div style="margin-top:12px">
        <label class="field">اختر الموضوع</label>
        <select class="select" id="topic-select">
          ${lecture.topics.map((t) => `<option value="${t.id}" ${state.setup.topic === t.id ? 'selected' : ''}>${T(t.title)}</option>`).join('')}
        </select>
      </div>` : ''}
    <div style="margin-top:14px">
      <label class="field">عدد الأسئلة</label>
      <div class="row wrap" style="gap:8px">
        ${[10, 20, 30, 'all'].map((c) => `<button class="chip ${state.setup.count === c ? 'on' : ''}" data-act="pick-count" data-count="${c}">${c === 'all' ? 'الكل' : nf(c)}</button>`).join('')}
      </div>
    </div>
    <div style="margin-top:14px">
      <label class="field">طريقة الاختبار</label>
      <div class="row wrap" style="gap:8px">
        <button class="chip ${!state.setup.blind ? 'on' : ''}" data-act="pick-mode" data-blind="0">تصحيح فوري بعد كل سؤال</button>
        <button class="chip ${state.setup.blind ? 'on' : ''}" data-act="pick-mode" data-blind="1">بدون إظهار الإجابات إلا في النهاية</button>
      </div>
    </div>
    <button class="btn primary wide" style="margin-top:18px" data-act="start-exam">ابدأ الآن</button>
  </div>
  <div class="note info small">الأسئلة تُختار أولًا من نقاط ضعفك والمراجعات المستحقة، ثم تُكمَّل من باقي المحاضرة.</div>`;
};

VIEWS.setup_after = () => {
  const sel = $('#topic-select');
  if (sel) sel.addEventListener('change', () => { state.setup.topic = sel.value; render(); });
};

/* ------------------------------ exam runner ------------------------------ */
function typeLabel(t) {
  return { mcq: 'اختيار من متعدد', tf: 'صح / خطأ', fill: 'أكمل الفراغ', matching: 'توصيل', short: 'إجابة قصيرة', thinking: 'تفكير علمي' }[t] || t;
}

async function startExam({ id, scope, topic, count, blind }) {
  const qs = lectureQuestions(id);
  let picked = selectQuestions(qs, { scope, topicId: topic, count: count === 'all' ? 0 : count, mode: scope === 'random' ? 'random' : 'normal' });
  if (!picked.length) { toast('لا توجد أسئلة في هذا النطاق'); return; }
  state.exam = {
    lectureId: id, scope, topic, blind: !!blind,
    queue: picked.map((q) => q.id),
    index: 0, answers: {}, drafts: {}, flagged: {}, startedAt: now(), questionStartAt: now(),
    finished: false
  };
  go('exam', {});
}

function examQuestion(i) {
  const ex = state.exam;
  const qid = ex.queue[i];
  return state.questions.find((q) => q.id === qid);
}

VIEWS.exam = async () => {
  const ex = state.exam;
  if (!ex) return `<div class="empty">لا يوجد اختبار جارٍ</div>`;
  const q = examQuestion(ex.index);
  if (!q) return `<div class="empty">انتهت الأسئلة</div>`;
  const a = ex.answers[ex.index] || {};
  const total = ex.queue.length;
  const answeredCount = Object.keys(ex.answers).length;
  setSub('اختبار جارٍ');
  const lecture = getLecture(ex.lectureId);
  const topicName = lecture?.topics?.find((t) => t.id === q.topicId)?.title || '';

  let body = '';
  const answered = !!a.done;
  const showFeedback = answered && !ex.blind && !(a.revealed && !a.selfGrade);

  if (q.type === 'mcq') {
    body = `<div class="stack" id="opts">
      ${(q.options || []).map((o, i) => {
        let cls = 'opt';
        if (answered && !ex.blind) {
          if (i === q.correctIndex) cls += ' correct';
          else if (i === a.chosen) cls += ' wrong';
          else cls += ' dim';
        } else if (answered) {
          if (i === a.chosen) cls += ' sel';
        }
        return `<button class="${cls}" data-act="answer-mcq" data-i="${i}" ${answered ? 'disabled' : ''}>
          <span class="key">${['أ', 'ب', 'ج', 'د'][i] || i + 1}</span><span>${T(o)}</span></button>`;
      }).join('')}
    </div>`;
  } else if (q.type === 'tf') {
    body = `<div class="grid2">
      <button class="opt ${answered && !ex.blind && q.answerBool === true ? 'correct' : ''} ${answered && !ex.blind && a.chosen === true && q.answerBool !== true ? 'wrong' : ''} ${answered && !ex.blind && a.chosen !== true && q.answerBool !== true ? 'dim' : ''} ${answered && ex.blind && a.chosen === true ? 'sel' : ''}" data-act="answer-tf" data-v="1" ${answered ? 'disabled' : ''}><span class="key">✓</span><span>صح</span></button>
      <button class="opt ${answered && !ex.blind && q.answerBool === false ? 'correct' : ''} ${answered && !ex.blind && a.chosen === false && q.answerBool !== false ? 'wrong' : ''} ${answered && !ex.blind && a.chosen !== false && q.answerBool !== false ? 'dim' : ''} ${answered && ex.blind && a.chosen === false ? 'sel' : ''}" data-act="answer-tf" data-v="0" ${answered ? 'disabled' : ''}><span class="key">✕</span><span>خطأ</span></button>
    </div>`;
  } else if (q.type === 'fill') {
    body = `<div class="stack">
      <div class="card flat" style="font-size:15px">${T(q.text || q.stem)}</div>
      <input class="input" id="fill-input" placeholder="اكتب الإجابة…" value="${esc(ex.drafts[ex.index] || '')}" ${answered ? 'disabled' : ''}>
      ${answered ? '' : `<button class="btn primary wide" data-act="answer-fill">تحقّق من الإجابة</button>`}
    </div>`;
  } else if (q.type === 'matching') {
    const rights = (q.pairs || []).map((p) => p.right);
    ex._rights = ex._rights || {};
    ex._rights[ex.index] = ex._rights[ex.index] || [...rights].sort(() => Math.random() - 0.5);
    const opts = ex._rights[ex.index];
    body = `<div class="stack">
      ${(q.pairs || []).map((p, i) => {
        const val = (ex.drafts[ex.index] || {})[i] || '';
        const ok = answered && !ex.blind && normAnswer(val) === normAnswer(p.right);
        return `<div class="match-row" style="${answered && !ex.blind ? (ok ? 'border-color:var(--ok)' : 'border-color:var(--bad)') : ''}">
          <div class="left">${T(p.left)} ${answered && !ex.blind ? (ok ? '<span class="badge easy">صح</span>' : `<span class="badge hard">الصحيح: ${T(p.right)}</span>`) : ''}</div>
          <select class="select" data-match-i="${i}" ${answered ? 'disabled' : ''}>
            <option value="">— اختر —</option>
            ${opts.map((r) => `<option value="${esc(r)}" ${val === r ? 'selected' : ''}>${T(r)}</option>`).join('')}
          </select>
        </div>`;
      }).join('')}
      ${answered ? '' : `<button class="btn primary wide" data-act="answer-matching">تحقّق من التوصيل</button>`}
    </div>`;
  } else {
    const draft = ex.drafts[ex.index] || '';
    body = `<div class="stack">
      <textarea class="textarea" id="short-input" placeholder="اكتب إجابتك…" ${answered ? 'disabled' : ''}>${esc(draft)}</textarea>
      ${answered && ex.blind ? `<div class="note info small">تم تسجيل إجابتك. ستُعرض الإجابة النموذجية في نهاية الاختبار لتقييمها بنفسك.</div>` : answered ? `
        <div class="card flat">
          <div class="card-title">الإجابة النموذجية</div>
          <p class="small">${T(q.modelAnswer || q.explanation || '')}</p>
          ${(q.rubric || []).length ? `<div style="margin-top:8px"><b class="tiny muted">عناصر الإجابة:</b><ul style="margin:6px 0 0;padding-inline-start:18px;font-size:13px">${q.rubric.map((r) => `<li>${T(r)}</li>`).join('')}</ul></div>` : ''}
          ${a.selfGrade ? `<div class="badge ${a.selfGrade === 'full' ? 'easy' : 'hard'}" style="margin-top:10px">${a.selfGrade === 'full' ? 'أجبت كل العناصر' : a.selfGrade === 'partial' ? 'أجبت بعض العناصر' : 'لم أجب'}</div>` : `
          <div class="fb-actions">
            <button class="btn sm ok" data-act="self-grade" data-g="full">أجبت كل العناصر</button>
            <button class="btn sm" data-act="self-grade" data-g="partial">أجبت بعضها</button>
            <button class="btn sm ghost" data-act="self-grade" data-g="none">لم أجب</button>
          </div>`}
        </div>` : `<button class="btn primary wide" data-act="answer-short">${ex.blind ? 'سجّل الإجابة' : 'اعرض الإجابة النموذجية'}</button>`}
    </div>`;
  }

  let feedback = '';
  if (showFeedback) {
    const kind = a.helped ? 'help' : a.correct ? 'ok' : 'bad';
    const title = a.helped ? 'استعنت بالإجابة' : a.correct ? 'إجابة صحيحة' : 'إجابة غير صحيحة';
    const icon = a.helped ? '💡' : a.correct ? '✅' : '❌';
    const correctText = q.type === 'mcq' ? (q.options || [])[q.correctIndex] : q.type === 'tf' ? (q.answerBool ? 'صح' : 'خطأ') : q.type === 'fill' ? (q.accepted || []).join(' / ') : q.type === 'matching' ? (q.pairs || []).map((p) => `${p.left}: ${p.right}`).join(' · ') : q.modelAnswer;
    feedback = `<div class="feedback ${kind}">
      <h4>${icon} ${title}</h4>
      ${a.helped || !a.correct ? `<p class="small"><b>الإجابة الصحيحة:</b> ${T(correctText)}</p>` : ''}
      ${q.type === 'tf' && q.answerBool === false && q.correction ? `<p class="small" style="margin-top:6px"><b>التصحيح:</b> ${T(q.correction)}</p>` : ''}
      ${q.explanation ? `<p class="small" style="margin-top:6px">${T(q.explanation)}</p>` : ''}
      ${q.type === 'mcq' && !a.correct && (q.distractorWhy || []).length ? `<details style="margin-top:8px"><summary class="tiny muted">لماذا الخيارات الأخرى خطأ؟</summary><ul style="margin:6px 0 0;padding-inline-start:18px;font-size:13px">${q.options.map((o, i) => i === q.correctIndex ? '' : `<li>${T(o)}: ${T(q.distractorWhy[i] || 'غير صحيح')}</li>`).join('')}</ul></details>` : ''}
      ${q.page || q.section ? `<p class="tiny muted" style="margin-top:8px">المصدر: ${q.section ? T(q.section) : ''} ${q.page ? `· صفحة ${T(q.page)}` : ''}</p>` : ''}
      <div class="fb-actions">
        ${a.explained ? '' : `<button class="btn sm" data-act="explain">لم أفهم، اشرح لي</button>`}
        <button class="btn sm" data-act="retest">اختبرني في هذه النقطة مرة أخرى</button>
      </div>
      ${a.explainText ? `<div class="card flat" style="margin-top:10px"><div class="card-title">شرح إضافي</div><p class="small">${T(a.explainText)}</p>${a.whyWrong ? `<p class="small muted" style="margin-top:6px">${T(a.whyWrong)}</p>` : ''}</div>` : ''}
    </div>`;
  }

  return `
  <div class="exam-head">
    <div class="exam-meta">
      <span>سؤال ${nf(ex.index + 1)} من ${nf(total)}</span>
      <span class="row" style="gap:8px">
        <button class="flag-btn ${ex.flagged[ex.index] ? 'on' : ''}" data-act="flag">⚑ ${ex.flagged[ex.index] ? 'معلّم' : 'للمراجعة'}</button>
        <button class="flag-btn" data-act="quit-exam">خروج</button>
      </span>
    </div>
    <div class="progress thin"><i style="width:${pctOf(answeredCount, total)}%"></i></div>
  </div>

  <div class="card">
    <div class="row wrap" style="gap:6px;margin-bottom:10px">
      <span class="badge ${q.difficulty}">${q.difficulty === 'easy' ? 'سهل' : q.difficulty === 'medium' ? 'متوسط' : 'صعب'}</span>
      <span class="badge">${typeLabel(q.type)}</span>
      ${topicName ? `<span class="badge">${T(topicName)}</span>` : ''}
      ${q.isVariant ? '<span class="badge">صياغة جديدة</span>' : ''}
    </div>
    <h3 style="font-size:16px;line-height:1.7;margin-bottom:14px">${T(q.stem)}</h3>
    ${body}
    ${!answered ? `<button class="btn ghost wide" style="margin-top:12px" data-act="help">مش عارف الإجابة؟</button>` : ''}
  </div>
  ${feedback}
  <div class="row between" style="margin-top:4px">
    <button class="btn" data-act="prev" ${ex.index === 0 ? 'disabled' : ''}>السابق</button>
    ${ex.index === total - 1 ? `<button class="btn primary" data-act="finish">أنهِ الاختبار</button>` : `<button class="btn primary" data-act="next">التالي</button>`}
  </div>`;
};

VIEWS.exam_after = () => {
  const fill = $('#fill-input');
  if (fill) fill.addEventListener('input', () => { state.exam.drafts[state.exam.index] = fill.value; });
  const short = $('#short-input');
  if (short) short.addEventListener('input', () => { state.exam.drafts[state.exam.index] = short.value; });
  $$('[data-match-i]').forEach((sel) => sel.addEventListener('change', () => {
    const i = Number(sel.dataset.matchI);
    state.exam.drafts[state.exam.index] = state.exam.drafts[state.exam.index] || {};
    state.exam.drafts[state.exam.index][i] = sel.value;
  }));
};

async function recordAttempt(q, { correct, helped, chosen, selfGrade, pending }) {
  const lecture = getLecture(state.exam.lectureId);
  lecture.answeredSeq = (lecture.answeredSeq || 0) + 1;
  lecture.lastActiveAt = now();
  const elapsed = now() - (state.exam.questionStartAt || now());
  applyAttempt(q, { correct, helped, seq: lecture.answeredSeq, elapsedMs: elapsed });
  await db.put('questions', q);
  await db.put('lectures', lecture);
  state.questions = state.questions.map((x) => (x.id === q.id ? q : x));
  state.exam.answers[state.exam.index] = {
    done: true, correct: !helped && !pending && correct, helped: !!helped, chosen, selfGrade,
    pending: !!pending, qid: q.id, at: now()
  };
  state.exam.questionStartAt = now();
}

async function finishExam() {
  const ex = state.exam;
  const lecture = getLecture(ex.lectureId);
  const items = ex.queue.map((qid, i) => {
    const q = state.questions.find((x) => x.id === qid) || {};
    const a = ex.answers[i] || {};
    return {
      qid, type: q.type, topicId: q.topicId, difficulty: q.difficulty,
      done: !!a.done, correct: !!a.correct, helped: !!a.helped, flagged: !!ex.flagged[i],
      pending: !!a.pending, chosen: a.chosen ?? null, selfGrade: a.selfGrade || null
    };
  });
  const attempted = items.filter((i) => i.done && !i.pending);
  const pendingCount = items.filter((i) => i.pending).length;
  const correct = attempted.filter((i) => i.correct).length;
  const helped = attempted.filter((i) => i.helped).length;
  const session = {
    id: 'ses_' + Math.random().toString(36).slice(2, 10),
    lectureId: ex.lectureId, scope: ex.scope, topicId: ex.topic, blind: ex.blind,
    startedAt: ex.startedAt, endedAt: now(), durationMs: now() - ex.startedAt,
    total: attempted.length, examTotal: items.length, correct, wrong: attempted.length - correct - helped, helped, pending: pendingCount,
    pct: attempted.length ? Math.round((correct / attempted.length) * 100) : 0,
    items
  };
  await db.put('sessions', session);
  lecture.lastActiveAt = now();
  await db.put('lectures', lecture);
  state.exam = null;
  await loadAll();
  go('result', { sessionId: session.id });
}

/* ------------------------------ result ------------------------------ */
function sessionReport(session) {
  const lecture = getLecture(session.lectureId);
  const byTopic = {};
  for (const it of session.items.filter((i) => i.done)) {
    const t = it.topicId || 't1';
    byTopic[t] = byTopic[t] || { total: 0, correct: 0, helped: 0 };
    byTopic[t].total++;
    if (it.correct) byTopic[t].correct++;
    if (it.helped) byTopic[t].helped++;
  }
  const byType = {};
  for (const it of session.items.filter((i) => i.done)) {
    const k = it.type;
    byType[k] = byType[k] || { total: 0, wrong: 0 };
    byType[k].total++;
    if (!it.correct) byType[k].wrong++;
  }
  const topics = (lecture?.topics || []).map((t) => ({ ...t, ...(byTopic[t.id] || { total: 0, correct: 0, helped: 0 }) }));
  const weakestType = Object.entries(byType).sort((a, b) => (b[1].wrong / b[1].total) - (a[1].wrong / a[1].total))[0];
  const weakestTopics = topics.filter((t) => t.total && t.correct / t.total < 0.7).sort((a, b) => (a.correct / a.total) - (b.correct / b.total));
  const level = session.pct >= 90 ? 'ممتاز' : session.pct >= 75 ? 'جيد جدًا' : session.pct >= 60 ? 'جيد' : 'يحتاج مراجعة';
  return { lecture, topics, byType, weakestType, weakestTopics, level };
}

VIEWS.result = async ({ sessionId }) => {
  const session = state.sessions.find((s) => s.id === sessionId);
  if (!session) return `<div class="empty">لا توجد نتيجة</div>`;
  const r = sessionReport(session);
  const stats = lectureStats(r.lecture || { id: session.lectureId }, lectureQuestions(session.lectureId));
  setSub('تقرير الأداء');
  const rec = r.weakestTopics.length
    ? `ابدأ بمراجعة موضوع «${r.weakestTopics[0].title}» — أضعف نقطة في هذا الاختبار.`
    : stats.due ? `عندك ${nf(stats.due)} سؤالًا مستحقًا للمراجعة الآن.` : 'أداء ثابت. جرّب أسئلة أصعب أو تحدي الإتقان.';
  return `
  <section class="card">
    <div class="row between">
      <div>
        <h2 style="font-size:18px">${r.level}</h2>
        <p class="muted small">${T(r.lecture?.title || '')}</p>
        <p class="muted tiny">${dur(session.durationMs)} · أجبت ${nf(session.total)} من ${nf(session.examTotal || session.total)} سؤالًا</p>
      </div>
      <div class="ring" style="--p:${session.pct};--size:104px"><div><b>${nf(session.pct)}%</b><small>الدرجة</small></div></div>
    </div>
    <div class="grid3" style="margin-top:14px">
      <div class="kpi"><b style="color:var(--ok)">${nf(session.correct)}</b><span>صحيح</span></div>
      <div class="kpi"><b style="color:var(--bad)">${nf(session.wrong)}</b><span>خطأ</span></div>
      <div class="kpi"><b style="color:var(--warn)">${nf(session.helped)}</b><span>مساعدة</span></div>
    </div>
    ${(session.examTotal && session.total < session.examTotal) ? `<p class="tiny muted" style="margin-top:10px">الدرجة محسوبة على ${nf(session.total)} سؤالًا أجبتها؛ ${nf(session.examTotal - session.total)} سؤالًا لم تُجب عنها في هذا الاختبار.</p>` : ''}
    ${session.pending ? `<p class="tiny muted" style="margin-top:10px">${nf(session.pending)} سؤالًا قصيرًا/تفكيرًا سُجّل للمراجعة الذاتية ولم يُحسب في الدرجة — ستجده في «مراجعة الأسئلة والإجابات».</p>` : ''}
    <div class="row between" style="margin-top:12px">
      <span class="small muted">نسبة إتقان المحاضرة</span>
      <b class="small">${nf(stats.masteryPct)}%</b>
    </div>
    <div class="progress thin" style="margin-top:6px"><i style="width:${stats.masteryPct}%"></i></div>
  </section>

  <div class="card">
    <div class="card-title">الخطوة التالية</div>
    <p class="small">${T(rec)}</p>
    <div class="row wrap" style="margin-top:12px;gap:8px">
      ${session.wrong + session.helped > 0 ? `<button class="btn primary sm" data-act="retry-wrong" data-id="${session.lectureId}">أعد اختبار ما أخطأت فيه</button>` : ''}
      ${r.weakestTopics.length ? `<button class="btn sm" data-act="remedial" data-id="${session.lectureId}" data-topics="${r.weakestTopics.map((t) => t.id).join(',')}">اختبار تكميلي على نقاط الضعف</button>` : ''}
      <button class="btn sm ghost" data-act="open-lecture" data-id="${session.lectureId}">صفحة المحاضرة</button>
    </div>
  </div>

  ${r.topics.filter((t) => t.total).length ? `
  <div class="card">
    <div class="card-title">تحليل لكل موضوع</div>
    ${r.topics.filter((t) => t.total).map((t) => {
      const p = pctOf(t.correct, t.total);
      return `<div class="topic-line">
        <div class="tl-top"><span>${T(t.title)}</span><span class="muted">${nf(t.correct)}/${nf(t.total)}</span></div>
        <div class="bar"><i class="${p >= 80 ? 'ok' : p >= 50 ? 'mid' : 'low'}" style="width:${p}%"></i></div>
      </div>`;
    }).join('')}
  </div>` : ''}

  ${r.weakestType ? `
  <div class="card">
    <div class="card-title">أكثر نوع أسئلة أخطأت فيه</div>
    <p class="small">${typeLabel(r.weakestType[0])} — ${nf(r.weakestType[1].wrong)} خطأ من ${nf(r.weakestType[1].total)}.</p>
  </div>` : ''}

  ${session.blind ? `
  <div class="card">
    <div class="card-title">مراجعة الأسئلة والإجابات</div>
    ${session.items.map((it, idx) => {
      const q = state.questions.find((x) => x.id === it.qid);
      if (!q) return '';
      const correctText = q.type === 'mcq' ? (q.options || [])[q.correctIndex] : q.type === 'tf' ? (q.answerBool ? 'صح' : 'خطأ') : q.type === 'fill' ? (q.accepted || []).join(' / ') : q.type === 'matching' ? (q.pairs || []).map((p) => `${p.left}: ${p.right}`).join(' · ') : q.modelAnswer;
      return `<div class="topic-line">
        <div class="tl-top">
          <span style="flex:1">${nf(idx + 1)}. ${T(q.stem)}</span>
          <span class="badge ${it.pending ? 'medium' : it.correct ? 'easy' : it.helped ? 'medium' : 'hard'}">${it.pending ? 'تقييم ذاتي' : it.correct ? 'صح' : it.helped ? 'مساعدة' : 'خطأ'}</span>
        </div>
        <p class="small muted">الإجابة الصحيحة: ${T(correctText)}</p>
        ${q.explanation ? `<p class="tiny muted">${T(q.explanation)}</p>` : ''}
      </div>`;
    }).join('')}
  </div>` : ''}

  <div class="row">
    <button class="btn wide" data-act="open-lecture" data-id="${session.lectureId}">العودة إلى المحاضرة</button>
  </div>`;
};

/* ------------------------------ mastery challenge ------------------------------ */
function challengeStatus(lecture, qs) {
  const stats = lectureStats(lecture, qs);
  const topics = topicsMastered(lecture, qs);
  const coreTopics = topics.filter((t) => (t.importance || 2) >= 2);
  const covered = coreTopics.filter((t) => (t.seen || 0) > 0);
  const wrongOpen = qs.filter((q) => (q.stats?.wrong || 0) > 0 && !q.mastered);
  const helpedOpen = qs.filter((q) => (q.stats?.help || 0) > 0 && !q.mastered);
  const finalPassed = state.sessions.some((s) => s.lectureId === lecture.id && s.scope === 'final' && s.pct >= 90);
  const req = [
    { k: 'coverage', ok: covered.length === coreTopics.length && coreTopics.length > 0, label: `تغطية كل الموضوعات الأساسية (${nf(covered.length)}/${nf(coreTopics.length)})` },
    { k: 'wrong', ok: wrongOpen.length === 0, label: `الإجابة الصحيحة عن الأسئلة التي أخطأت فيها (${nf(wrongOpen.length)} متبقٍ)` },
    { k: 'help', ok: helpedOpen.length === 0, label: `إعادة استرجاع ما استعنت فيه بالإجابة (${nf(helpedOpen.length)} متبقٍ)` },
    { k: 'mastery', ok: stats.masteryPct >= 90, label: `نسبة إتقان 90% على الأقل (الحالية ${nf(stats.masteryPct)}%)` },
    { k: 'final', ok: finalPassed, label: 'اجتياز اختبار نهائي شامل بنسبة 90%+' }
  ];
  return { req, all: req.every((r) => r.ok), stats, weakTopics: topics.filter((t) => t.pct < 90).map((t) => t.id) };
}

VIEWS.challenge = async ({ id }) => {
  const lecture = getLecture(id);
  if (!lecture) return `<div class="empty">المحاضرة غير موجودة</div>`;
  const qs = lectureQuestions(id);
  const ch = challengeStatus(lecture, qs);
  setSub('تحدي الإتقان');
  return `
  <section class="card">
    <h2 style="font-size:17px">${ch.all ? '🏆 تم إتقان المحاضرة' : 'تحدي الإتقان'}</h2>
    <p class="muted small" style="margin-top:6px">${ch.all ? 'استوفيت كل الشروط. الإتقان يعني أنك تسترجع المعلومة لاحقًا بلا مساعدة، لا أنك أجبتها مرة واحدة.' : 'لن تُعتبر المحاضرة متقنة إلا باستيفاء كل الشروط الآتية.'}</p>
  </section>
  <div class="stack">
    ${ch.req.map((r) => `<div class="check ${r.ok ? 'done' : ''}"><span class="dot">${r.ok ? '✓' : '•'}</span><span>${T(r.label)}</span></div>`).join('')}
  </div>
  <div class="card">
    <div class="card-title">الاختبار النهائي الشامل</div>
    <p class="small muted">اختبار على المحاضرة كاملة بدون إظهار الإجابات إلا في النهاية، ويجب أن تحصل على 90% أو أكثر لاجتيازه.</p>
    <button class="btn primary wide" style="margin-top:12px" data-act="start-final" data-id="${id}">ابدأ الاختبار النهائي</button>
  </div>
  ${ch.weakTopics.length ? `<button class="btn wide" data-act="remedial" data-id="${id}" data-topics="${ch.weakTopics.join(',')}">اختبار تكميلي على نقاط الضعف</button>` : ''}
  <div class="note info small">النسبة الحالية ${nf(ch.stats.masteryPct)}% — الإتقان يُحتسب بعد استرجاع ناجح لاحق لكل معلومة.</div>`;
};

/* ------------------------------ progress ------------------------------ */
VIEWS.progress = async () => {
  setSub('تقدّمي');
  const rows = state.lectures.map((l) => ({ l, s: lectureStats(l, state.questions), topics: topicsMastered(l, state.questions) }));
  const totals = rows.reduce((a, { s }) => ({
    total: a.total + s.total, mastered: a.mastered + s.mastered, due: a.due + s.due, seen: a.seen + s.seen, weak: a.weak + s.weak
  }), { total: 0, mastered: 0, due: 0, seen: 0, weak: 0 });
  if (!rows.length) return `<div class="empty">لا يوجد تقدّم بعد. ارفع محاضرة للبدء.</div>`;
  return `
  <section class="card">
    <div class="card-title">نظرة عامة</div>
    <div class="grid3">
      <div class="kpi"><b>${nf(pctOf(totals.mastered, totals.total))}%</b><span>إتقان</span></div>
      <div class="kpi"><b>${nf(totals.mastered)}</b><span>سؤال متقن</span></div>
      <div class="kpi"><b>${nf(totals.due)}</b><span>مستحق</span></div>
    </div>
    <p class="tiny muted" style="margin-top:10px">تمت الإجابة على ${nf(totals.seen)} من ${nf(totals.total)} سؤالًا · ${nf(totals.weak)} نقطة تحتاج مراجعة.</p>
  </section>
  ${rows.map(({ l, s, topics }) => `
    <div class="card">
      <div class="row between">
        <b style="font-size:14px;flex:1">${T(l.title)}</b>
        <span class="badge ${s.masteryPct >= 90 ? 'easy' : s.masteryPct >= 50 ? 'medium' : 'hard'}">${nf(s.masteryPct)}%</span>
      </div>
      <div class="progress thin" style="margin:10px 0 12px"><i style="width:${s.masteryPct}%"></i></div>
      ${topics.map((t) => `
        <div class="topic-line">
          <div class="tl-top"><span>${T(t.title)}</span><span class="muted">${nf(t.pct)}%</span></div>
          <div class="bar"><i class="${t.pct >= 80 ? 'ok' : t.pct >= 50 ? 'mid' : 'low'}" style="width:${t.pct}%"></i></div>
        </div>`).join('')}
      <div class="row" style="margin-top:12px">
        <button class="btn sm" data-act="open-lecture" data-id="${l.id}">فتح</button>
        ${s.due ? `<button class="btn sm primary" data-act="setup-due" data-id="${l.id}">راجع المستحق (${nf(s.due)})</button>` : ''}
      </div>
    </div>`).join('')}
  ${state.sessions.length ? `
  <div class="card">
    <div class="card-title">آخر الاختبارات</div>
    ${state.sessions.slice(0, 8).map((s) => `
      <div class="row between" style="padding:8px 0;border-bottom:1px solid var(--line)">
        <div style="min-width:0">
          <b class="small" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${T(getLecture(s.lectureId)?.title || 'محاضرة')}</b>
          <span class="tiny muted">${arDate(s.startedAt)} · ${nf(s.total)} سؤال · ${s.scope === 'final' ? 'اختبار نهائي' : s.scope === 'topic' ? 'موضوع' : 'عام'}</span>
        </div>
        <span class="badge ${s.pct >= 80 ? 'easy' : s.pct >= 50 ? 'medium' : 'hard'}">${nf(s.pct)}%</span>
      </div>`).join('')}
  </div>` : ''}`;
};

/* ------------------------------ data + limits ------------------------------ */
VIEWS.data = async () => {
  setSub('البيانات وحدود التطبيق');
  let usage = '';
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usage = `${(est.usage / 1048576).toFixed(1)} ميجابايت مستخدمة من ${(est.quota / 1048576).toFixed(0)} متاحة`;
    }
  } catch {}
  const totals = state.lectures.map((l) => lectureStats(l, state.questions));
  return `
  <div class="card">
    <div class="card-title">تخزين البيانات</div>
    <p class="small muted">كل شيء (المحاضرات، بنك الأسئلة، النتائج، الإتقان) محفوظ داخل هذا المتصفح على هذا الجهاز فقط.</p>
    <div class="grid3" style="margin-top:12px">
      <div class="kpi"><b>${nf(state.lectures.length)}</b><span>محاضرة</span></div>
      <div class="kpi"><b>${nf(state.questions.length)}</b><span>سؤال</span></div>
      <div class="kpi"><b>${nf(state.sessions.length)}</b><span>اختبار</span></div>
    </div>
    ${usage ? `<p class="tiny muted" style="margin-top:10px">${T(usage)}</p>` : ''}
    <div class="row wrap" style="margin-top:14px;gap:8px">
      <button class="btn sm" data-act="export">تصدير نسخة احتياطية</button>
      <button class="btn sm" data-act="import">استيراد نسخة</button>
      <button class="btn sm ghost" data-act="restore-library">استعادة المكتبة الجاهزة</button>
      <button class="btn sm danger" data-act="delete-all">حذف كل البيانات</button>
    </div>
    <input type="file" id="import-file" accept="application/json,.json" hidden>
  </div>

  <div class="card">
    <div class="card-title">حدود التطبيق — بصراحة</div>
    <ul class="small" style="margin:0;padding-inline-start:18px;display:flex;flex-direction:column;gap:8px">
      <li><b>التخزين محلي:</b> مسح بيانات المتصفح، أو استخدام وضع التصفح الخاص، يمسح المحاضرات والتقدّم. لا مزامنة بين الأجهزة ولا حساب.</li>
      <li><b>الاستضافة المجانية:</b> الخادم ينام بعد فترة خمول، وأول فتح قد يستغرق حتى دقيقة. افتح التطبيق قبل الاستخدام بدقيقة.</li>
      <li><b>التحليل يحتاج إنترنت</b> وحد أقصى 40 ميجابايت للملف. المحاضرات الطويلة جدًا (أكثر من ~60 صفحة) قد تحتاج تقسيمها.</li>
      <li><b>جودة القراءة</b> تعتمد على وضوح المحاضرة. الصور والرسوم غير الواضحة قد تُقرأ ناقصة، والمحاضرات المصورة تُقرأ بالرؤية الحاسوبية.</li>
      <li><b>الأسئلة القصيرة والتفكير العلمي</b> تُقيَّم ذاتيًا مقابل نموذج إجابة — لا يوجد تصحيح آلي للنص العربي الحر.</li>
      <li><b>لا ضمان لعصمة كل سؤال:</b> راجع أي سؤال تشك في صحته؛ التطبيق يعرض رقم الصفحة والجزء لتتحقق من المحاضرة.</li>
      <li><b>الإتقان شرطه الاسترجاع اللاحق:</b> الإجابة الصحيحة مرة واحدة لا تعني إتقانًا، ولا استعراض الإجابة يعني إجابة صحيحة.</li>
    </ul>
  </div>

  <div class="card">
    <div class="card-title">المحاضرات</div>
    ${state.lectures.length ? state.lectures.map((l, i) => `
      <div class="row between" style="padding:10px 0;border-bottom:1px solid var(--line)">
        <div style="min-width:0">
          <b class="small" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${T(l.title)}</b>
          <span class="tiny muted">${nf(totals[i].total)} سؤال · إتقان ${nf(totals[i].masteryPct)}%</span>
        </div>
        <button class="btn sm ghost" data-act="delete-lecture" data-id="${l.id}">حذف</button>
      </div>`).join('') : '<p class="small muted">لا محاضرات.</p>'}
  </div>`;
};

VIEWS.data_after = () => {
  const inp = $('#import-file');
  if (inp) inp.addEventListener('change', async () => {
    const f = inp.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      await importAll(data);
      await loadAll();
      toast('تم استيراد النسخة الاحتياطية');
      render();
    } catch (e) { toast('ملف غير صالح'); }
  });
};

/* ------------------------------ actions ------------------------------ */
const ACTIONS = {
  'go-upload': () => go('upload'),
  analyze: () => startAnalysis(),
  'open-lecture': (el) => go('map', { id: el.dataset.id }),
  continue: () => {
    const l = state.lectures.find((x) => lectureStats(x, state.questions).due > 0) || state.lectures[0];
    if (l) go('setup', { id: l.id, due: true });
  },
  'exam-wrong': (el) => go('setup', { id: el.dataset.id, scope: 'wrong' }),
  setup: (el) => go('setup', { id: el.dataset.id }),
  'setup-due': (el) => go('setup', { id: el.dataset.id, due: true }),
  'setup-topic': (el) => go('setup', { id: el.dataset.id, topic: el.dataset.topic, scope: 'topic' }),
  challenge: (el) => go('challenge', { id: el.dataset.id }),
  'delete-lecture': (el) => {
    const id = el.dataset.id;
    modal(`<h3 style="font-size:16px">حذف المحاضرة؟</h3>
      <p class="small muted" style="margin-top:8px">سيُحذف بنك أسئلتها ونتائجها وتقدّمها. لا يمكن التراجع.</p>
      <div class="row" style="margin-top:16px">
        <button class="btn danger" data-act="confirm-delete" data-id="${id}">حذف</button>
        <button class="btn ghost" data-act="close-modal">إلغاء</button>
      </div>`);
  },
  'confirm-delete': async (el) => {
    const id = el.dataset.id;
    await db.del('lectures', id);
    for (const q of lectureQuestions(id)) await db.del('questions', q.id);
    for (const s of state.sessions.filter((x) => x.lectureId === id)) await db.del('sessions', s.id);
    closeModal();
    await loadAll();
    toast('تم الحذف');
    go('home');
  },
  'close-modal': () => closeModal(),
  'pick-scope': (el) => { state.setup.scope = el.dataset.scope; render(); },
  'pick-count': (el) => { const c = el.dataset.count; state.setup.count = c === 'all' ? 'all' : Number(c); render(); },
  'pick-mode': (el) => { state.setup.blind = el.dataset.blind === '1'; render(); },
  'start-exam': () => startExam(state.setup),
  'answer-mcq': async (el) => {
    const q = examQuestion(state.exam.index);
    if (state.exam.answers[state.exam.index]?.done) return;
    const chosen = Number(el.dataset.i);
    const correct = gradeAnswer(q, chosen);
    await recordAttempt(q, { correct, chosen });
    render();
  },
  'answer-tf': async (el) => {
    const q = examQuestion(state.exam.index);
    if (state.exam.answers[state.exam.index]?.done) return;
    const chosen = el.dataset.v === '1';
    await recordAttempt(q, { correct: gradeAnswer(q, chosen), chosen });
    render();
  },
  'answer-fill': async () => {
    const q = examQuestion(state.exam.index);
    const val = state.exam.drafts[state.exam.index] || '';
    if (!val.trim()) { toast('اكتب إجابتك أولًا'); return; }
    await recordAttempt(q, { correct: gradeAnswer(q, val), chosen: val });
    render();
  },
  'answer-matching': async () => {
    const q = examQuestion(state.exam.index);
    const draft = state.exam.drafts[state.exam.index] || {};
    const answers = (q.pairs || []).map((p, i) => draft[i] || '');
    if (answers.some((a) => !a)) { toast('وصّل كل العناصر أولًا'); return; }
    await recordAttempt(q, { correct: gradeAnswer(q, answers), chosen: answers });
    render();
  },
  'answer-short': async () => {
    const q = examQuestion(state.exam.index);
    if (state.exam.blind) {
      const draft = state.exam.drafts[state.exam.index] || '';
      await recordAttempt(q, { correct: false, chosen: draft, pending: true });
      render();
      return;
    }
    const a = state.exam.answers[state.exam.index] || {};
    state.exam.answers[state.exam.index] = { ...a, done: true, revealed: true, correct: false, helped: false };
    render();
  },
  'self-grade': async (el) => {
    const q = examQuestion(state.exam.index);
    const g = el.dataset.g;
    const a = state.exam.answers[state.exam.index] || {};
    const prev = { ...a };
    state.exam.answers[state.exam.index] = prev; // keep revealed state
    await recordAttempt(q, { correct: g === 'full', chosen: g, selfGrade: g });
    render();
  },
  help: async () => {
    const q = examQuestion(state.exam.index);
    if (state.exam.answers[state.exam.index]?.done) return;
    await recordAttempt(q, { correct: false, helped: true, chosen: null });
    render();
  },
  explain: async () => {
    const q = examQuestion(state.exam.index);
    const a = state.exam.answers[state.exam.index] || {};
    a.explained = true;
    state.exam.answers[state.exam.index] = a;
    render();
    toast('جارٍ توليد شرح إضافي…');
    try {
      const correct = q.type === 'mcq' ? q.options[q.correctIndex] : q.type === 'tf' ? (q.answerBool ? 'صح' : 'خطأ') : q.type === 'fill' ? (q.accepted || []).join(' / ') : q.modelAnswer;
      const chosen = q.type === 'mcq' ? q.options[a.chosen] : a.chosen;
      const r = await fetch('/api/explain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stem: q.stem, options: q.options, correct, chosen, explanation: q.explanation, section: q.section }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || j.error);
      a.explainText = j.explanation;
      a.whyWrong = j.whyWrong;
    } catch (e) { toast('تعذر توليد الشرح: ' + e.message); }
    render();
  },
  retest: async () => {
    const q = examQuestion(state.exam.index);
    const ex = state.exam;
    toast('جارٍ توليد صياغة جديدة…');
    try {
      const r = await fetch('/api/variant', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: { ...q, stats: undefined } }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.message || j.error);
      const nq = { ...j.question, lectureId: ex.lectureId, stats: blankStats(), mastered: false };
      await db.put('questions', nq);
      state.questions.push(nq);
      const at = ex.index + 1;
      ex.queue.splice(at, 0, nq.id);
      const shift = (obj) => { const out = {}; for (const k of Object.keys(obj)) { const n = Number(k); out[n >= at ? n + 1 : n] = obj[k]; } return out; };
      ex.answers = shift(ex.answers); ex.drafts = shift(ex.drafts); ex.flagged = shift(ex.flagged);
      ex.index = at;
      toast('سؤال جديد على نفس النقطة');
    } catch (e) { toast('تعذر توليد السؤال: ' + e.message); }
    render();
  },
  flag: () => { const ex = state.exam; ex.flagged[ex.index] = !ex.flagged[ex.index]; render(); },
  'quit-exam': () => {
    modal(`<h3 style="font-size:16px">إنهاء الاختبار؟</h3>
      <p class="small muted" style="margin-top:8px">سيتم حفظ ما أجبت عنه وعرض التقرير.</p>
      <div class="row" style="margin-top:16px">
        <button class="btn primary" data-act="confirm-finish">أنهِ واعرض التقرير</button>
        <button class="btn ghost" data-act="close-modal">أكمل الاختبار</button>
      </div>`);
  },
  'confirm-finish': async () => { closeModal(); await finishExam(); },
  prev: () => { if (state.exam.index > 0) { state.exam.index--; render(); } },
  next: () => {
    const ex = state.exam;
    if (ex.index < ex.queue.length - 1) { ex.index++; render(); }
  },
  finish: async () => { await finishExam(); },
  'retry-wrong': (el) => go('setup', { id: el.dataset.id, scope: 'wrong' }),
  remedial: (el) => {
    const id = el.dataset.id;
    const topics = (el.dataset.topics || '').split(',').filter(Boolean);
    const qs = remedialSet(lectureQuestions(id), topics, 15);
    if (!qs.length) { toast('لا توجد أسئلة'); return; }
    state.exam = {
      lectureId: id, scope: 'remedial', topic: null, blind: false,
      queue: qs.map((q) => q.id), index: 0, answers: {}, drafts: {}, flagged: {},
      startedAt: now(), questionStartAt: now()
    };
    go('exam', {});
  },
  'start-final': (el) => {
    const id = el.dataset.id;
    const qs = lectureQuestions(id);
    const picked = selectQuestions(qs, { scope: 'all', count: Math.min(30, qs.length) });
    if (!picked.length) { toast('لا توجد أسئلة'); return; }
    state.exam = {
      lectureId: id, scope: 'final', topic: null, blind: true,
      queue: picked.map((q) => q.id), index: 0, answers: {}, drafts: {}, flagged: {},
      startedAt: now(), questionStartAt: now()
    };
    go('exam', {});
  },
  export: async () => {
    const data = await exportAll();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `lecture-mastery-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    toast('تم تصدير النسخة');
  },
  import: () => $('#import-file')?.click(),
  'restore-library': async () => {
    try {
      const r = await fetch('/seed.json', { cache: 'no-store' });
      if (!r.ok) throw new Error('no seed');
      await importAll(await r.json(), { merge: true });
      localStorage.setItem('lm-seeded', '1');
      await loadAll();
      toast('تمت إضافة المحاضرات الناقصة من المكتبة الجاهزة');
      go('home');
    } catch (e) { toast('تعذر استعادة المكتبة'); }
  },
  'delete-all': () => {
    modal(`<h3 style="font-size:16px">حذف كل البيانات؟</h3>
      <p class="small muted" style="margin-top:8px">كل المحاضرات وبنك الأسئلة والنتائج والتقدّم. لا يمكن التراجع.</p>
      <div class="row" style="margin-top:16px">
        <button class="btn danger" data-act="confirm-delete-all">حذف الكل</button>
        <button class="btn ghost" data-act="close-modal">إلغاء</button>
      </div>`);
  },
  'confirm-delete-all': async () => {
    await db.clearAll();
    closeModal();
    await loadAll();
    toast('تم حذف كل البيانات');
    go('home');
  }
};

/* ------------------------------ init ------------------------------ */
function bindGlobal() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (el) {
      const fn = ACTIONS[el.dataset.act];
      if (fn) { e.preventDefault(); fn(el); }
      return;
    }
    const tab = e.target.closest('[data-go]');
    if (tab) { go(tab.dataset.go); return; }
    if (e.target.id === 'modal') closeModal();
  });
  $('#btn-back').addEventListener('click', back);
  $('#btn-theme').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
  window.addEventListener('popstate', () => back());
}

async function autoSeed() {
  try {
    const r = await fetch('/seed.json', { cache: 'no-store' });
    if (!r.ok) return;
    const data = await r.json();
    if (!data || !Array.isArray(data.lectures) || !data.lectures.length) return;
    const have = new Set(state.lectures.map((l) => l.id));
    const missing = data.lectures.filter((l) => !have.has(l.id));
    if (!missing.length) { localStorage.setItem('lm-seeded', '1'); return; }
    const ids = new Set(missing.map((l) => l.id));
    await importAll({ lectures: missing, questions: (data.questions || []).filter((q) => ids.has(q.lectureId)) }, { merge: true });
    localStorage.setItem('lm-seeded', '1');
    await loadAll();
  } catch (e) { console.error('seed', e); }
}

async function init() {
  const saved = localStorage.getItem('lm-theme');
  applyTheme(saved || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  bindGlobal();
  try {
    await loadAll();
    await autoSeed();
  } catch (e) {
    console.error(e);
  }
  await render();
  setTimeout(() => $('#splash')?.classList.add('hide'), 350);
}

init();
