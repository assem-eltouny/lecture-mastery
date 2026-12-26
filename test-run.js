const fs = require('fs');
const L = require('./server.js');
const [, , pdfPath, mode, extra] = process.argv;
(async () => {
  const buf = fs.readFileSync(pdfPath);
  const f = await L.uploadPdf(buf, 'test.pdf');
  console.log('uploaded', f.uri.slice(0, 60));
  const part = { file_data: { mime_type: 'application/pdf', file_uri: f.uri } };
  const t0 = Date.now();
  if (mode === 'map') {
    const map = await L.generateJSON([part, { text: L.mapPrompt() }], { temperature: 0.2, maxOutputTokens: 24576 });
    fs.writeFileSync('/tmp/map.json', JSON.stringify(map, null, 1));
    console.log('seconds', ((Date.now() - t0) / 1000).toFixed(1));
    console.log('title', map.title, '| topics', (map.topics || []).length);
    console.log('counts', JSON.stringify(Object.fromEntries(['definitions','facts','classifications','comparisons','causeEffects','steps','numbers','examples'].map(k => [k, (map[k] || []).length]))));
    (map.topics || []).forEach((t, i) => console.log(' -', t.id, t.title, '| pages', t.pages, '| subs', (t.subtopics || []).length));
    console.log('sample def:', JSON.stringify((map.definitions || [])[0]));
    console.log('sample comp:', JSON.stringify((map.comparisons || [])[0]));
    console.log('sample num:', JSON.stringify((map.numbers || [])[0]));
  } else {
    const map = JSON.parse(fs.readFileSync('/tmp/map.json', 'utf8'));
    const topics = map.topics.slice(0, 2);
    const ids = map.topics.map(t => t.id);
    const res = await L.generateJSON([part, { text: L.questionsPrompt(topics, 14, 'normal') }], { temperature: 0.45, maxOutputTokens: 32768 });
    const qs = (res.questions || []).map(q => L.cleanQuestion(q, ids)).filter(Boolean);
    fs.writeFileSync('/tmp/qs.json', JSON.stringify(qs, null, 1));
    console.log('seconds', ((Date.now() - t0) / 1000).toFixed(1), '| raw', (res.questions || []).length, '| valid', qs.length);
    const byType = {}; qs.forEach(q => byType[q.type] = (byType[q.type] || 0) + 1);
    console.log('types', JSON.stringify(byType));
    console.log('diff', JSON.stringify(qs.reduce((a, q) => (a[q.difficulty] = (a[q.difficulty] || 0) + 1, a), {})));
    qs.slice(0, 3).forEach(q => console.log('\n---', q.type, q.difficulty, '| p', q.page, '|', q.stem, '\n opts:', JSON.stringify(q.options), 'ci:', q.correctIndex, '\n exp:', q.explanation));
  }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
