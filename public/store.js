/* store.js — IndexedDB persistence + mastery / spaced-repetition logic */
const DB_NAME = 'lecture-mastery';
const DB_VER = 1;
let _db = null;

export function openDB() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('lectures')) db.createObjectStore('lectures', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('questions')) {
        const s = db.createObjectStore('questions', { keyPath: 'id' });
        s.createIndex('lectureId', 'lectureId');
      }
      if (!db.objectStoreNames.contains('sessions')) {
        const s = db.createObjectStore('sessions', { keyPath: 'id' });
        s.createIndex('lectureId', 'lectureId');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode = 'readonly') {
  return openDB().then((db) => db.transaction(store, mode).objectStore(store));
}
function wrap(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export const db = {
  put: (store, val) => tx(store, 'readwrite').then((s) => wrap(s.put(val))),
  get: (store, key) => tx(store).then((s) => wrap(s.get(key))),
  del: (store, key) => tx(store, 'readwrite').then((s) => wrap(s.delete(key))),
  all: (store) => tx(store).then((s) => wrap(s.getAll())),
  byIndex: (store, index, key) => tx(store).then((s) => wrap(s.index(index).getAll(key))),
  clearAll: async () => {
    for (const s of ['lectures', 'questions', 'sessions', 'meta']) await tx(s, 'readwrite').then((st) => wrap(st.clear()));
  }
};

/* ----------------------------- domain ----------------------------- */
export const now = () => Date.now();
const DAY = 86400000;

export function blankStats() {
  return { seen: 0, correct: 0, wrong: 0, help: 0, streak: 0, lastResult: null, lastSeenAt: 0, firstSeenAt: 0,
    correctSeq: [], helpSeq: [], interval: 0, dueAt: 0, masteredAt: 0, lastResultAt: 0 };
}

export function normAnswer(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\b(ال)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function gradeAnswer(q, answer) {
  if (!q) return false;
  if (q.type === 'mcq') return Number(answer) === Number(q.correctIndex);
  if (q.type === 'tf') return answer === q.answerBool;
  if (q.type === 'fill') {
    const given = normAnswer(answer);
    if (!given) return false;
    return (q.accepted || []).some((a) => {
      const target = normAnswer(a);
      return target && (given === target || (target.length > 6 && (given.includes(target) || target.includes(given))));
    });
  }
  if (q.type === 'matching') {
    const pairs = q.pairs || [];
    if (!Array.isArray(answer) || answer.length !== pairs.length) return false;
    return pairs.every((p, i) => normAnswer(answer[i]) === normAnswer(p.right));
  }
  // short / thinking: self-assessed
  return answer === 'full';
}

/* Records one attempt. seq = lecture-level answer counter. */
export function applyAttempt(q, { correct, helped, seq, elapsedMs }) {
  const st = q.stats || blankStats();
  st.seen += 1;
  st.lastSeenAt = now();
  st.lastResultAt = st.lastSeenAt;
  st.lastResult = helped ? 'help' : correct ? 'correct' : 'wrong';
  if (!st.firstSeenAt) st.firstSeenAt = st.lastSeenAt;
  if (helped) {
    st.help += 1;
    st.helpSeq = [...(st.helpSeq || []), seq];
    st.streak = 0;
    st.interval = 0;
  } else if (correct) {
    st.correct += 1;
    st.streak += 1;
    st.correctSeq = [...(st.correctSeq || []), seq];
    st.interval = [1, 3, 7, 16, 35][Math.min(st.streak - 1, 4)];
    st.dueAt = st.lastSeenAt + st.interval * DAY;
  } else {
    st.wrong += 1;
    st.streak = 0;
    st.interval = 0;
    st.dueAt = st.lastSeenAt + DAY * 0.5;
  }
  if (elapsedMs) st.avgMs = Math.round(((st.avgMs || 0) * (st.seen - 1) + elapsedMs) / st.seen);
  q.stats = st;
  q.mastered = isMastered(q);
  if (q.mastered && !st.masteredAt) st.masteredAt = now();
  if (!q.mastered) st.masteredAt = 0;
  return q;
}

/* Mastery: needs a later successful retrieval, not the first correct answer.
   Two correct retrievals at least 6 questions apart; helped attempts never count;
   and the second correct must come after any help. */
export function isMastered(q) {
  const st = q && q.stats;
  if (!st) return false;
  const cs = st.correctSeq || [];
  if (cs.length < 2) return false;
  const lastHelp = (st.helpSeq || []).length ? Math.max(...st.helpSeq) : -1;
  const valid = cs.filter((s) => s > lastHelp);
  if (valid.length < 2) return false;
  return Math.max(...valid) - Math.min(...valid) >= 6;
}

export function lectureStats(lecture, questions) {
  const qs = questions.filter((q) => q.lectureId === lecture.id);
  const total = qs.length || 1;
  const mastered = qs.filter((q) => q.mastered).length;
  const seen = qs.filter((q) => (q.stats?.seen || 0) > 0).length;
  const due = qs.filter((q) => (q.stats?.seen || 0) > 0 && (q.stats?.dueAt || 0) <= now() && !q.mastered).length;
  const weak = qs.filter((q) => !q.mastered && ((q.stats?.wrong || 0) > 0 || (q.stats?.help || 0) > 0)).length;
  const byTopic = {};
  for (const q of qs) {
    const t = q.topicId || 't1';
    byTopic[t] = byTopic[t] || { total: 0, mastered: 0, seen: 0, correct: 0, wrong: 0, help: 0 };
    byTopic[t].total++;
    if (q.mastered) byTopic[t].mastered++;
    if ((q.stats?.seen || 0) > 0) byTopic[t].seen++;
    byTopic[t].correct += q.stats?.correct || 0;
    byTopic[t].wrong += q.stats?.wrong || 0;
    byTopic[t].help += q.stats?.help || 0;
  }
  return {
    total: qs.length, mastered, seen, due, weak,
    masteryPct: Math.round((mastered / total) * 100),
    coveragePct: Math.round((seen / total) * 100),
    byTopic
  };
}

export function topicsMastered(lecture, questions) {
  const st = lectureStats(lecture, questions);
  return (lecture.topics || []).map((t) => {
    const b = st.byTopic[t.id] || { total: 0, mastered: 0 };
    return { ...t, ...b, pct: b.total ? Math.round((b.mastered / b.total) * 100) : 0 };
  });
}

/* ----------------------------- exam building ----------------------------- */
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function selectQuestions(questions, { scope = 'all', topicId = null, count = 20, mode = 'normal' } = {}) {
  let pool = questions.slice();
  if (scope === 'topic' && topicId) pool = pool.filter((q) => q.topicId === topicId);
  else if (scope === 'hard') pool = pool.filter((q) => q.difficulty === 'hard' || q.difficulty === 'medium');
  else if (scope === 'wrong') pool = pool.filter((q) => (q.stats?.wrong || 0) > 0 || (q.stats?.help || 0) > 0);
  else if (scope === 'due') pool = pool.filter((q) => (q.stats?.seen || 0) > 0 && (q.stats?.dueAt || 0) <= now());
  else if (scope === 'unseen') pool = pool.filter((q) => !(q.stats?.seen || 0));
  if (!pool.length) return [];
  // weak and stale first, then shuffle for variety
  const scored = pool.map((q) => {
    const st = q.stats || {};
    let w = 0;
    if ((st.wrong || 0) > 0) w += 3;
    if ((st.help || 0) > 0) w += 2;
    if (q.mastered) w -= 2;
    if ((st.dueAt || 0) && st.dueAt <= now()) w += 2;
    if (!st.seen) w += 1;
    return { q, w: w + Math.random() * 1.4 };
  });
  scored.sort((a, b) => b.w - a.w);
  let picked = scored.map((s) => s.q);
  if (mode === 'random') picked = shuffle(picked);
  if (count && count !== 'all' && picked.length > count) picked = picked.slice(0, count);
  return picked;
}

export function remedialSet(questions, weakTopics, count = 15) {
  const pool = questions.filter((q) => weakTopics.includes(q.topicId));
  const base = pool.length ? pool : questions;
  return shuffle(base).slice(0, Math.min(count, base.length));
}

export async function exportAll() {
  const [lectures, questions, sessions] = await Promise.all([db.all('lectures'), db.all('questions'), db.all('sessions')]);
  return { app: 'lecture-mastery', version: 1, exportedAt: new Date().toISOString(), lectures, questions, sessions };
}

export async function importAll(data, opts) {
  if (!data || !Array.isArray(data.lectures)) throw new Error('ملف غير صالح');
  const merge = !!(opts && opts.merge);
  if (!merge) await db.clearAll();
  for (const l of data.lectures) {
    if (merge && (await db.get('lectures', l.id))) continue;   // keep the user's own copy and progress
    await db.put('lectures', l);
  }
  for (const q of data.questions || []) {
    if (merge && (await db.get('questions', q.id))) continue;
    await db.put('questions', q);
  }
  if (!merge) for (const s of data.sessions || []) await db.put('sessions', s);
}
