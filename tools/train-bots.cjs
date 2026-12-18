// Bot-vs-bot training: node tools/train-bots.cjs [rounds] [evalRounds] [workers]
// Serves the repo, opens headless pages with ?train, evolves bot DNA against the sparring convicts,
// then checks the best DNA against the default bot and writes js/trained-dna.js.
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..'), PORT = 8790;
const ROUNDS = +process.argv[2] || 300, EVAL = +process.argv[3] || 160, WORKERS = +process.argv[4] || 1;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.mp3': 'audio/mpeg', '.png': 'image/png' };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); }).listen(PORT);
async function page(b) {
  const p = await b.newPage(); p.on('pageerror', (e) => console.log('pageerror', e.message)); p.on('console', (m) => { if (m.text().startsWith('[train]')) console.log(m.text()); });
  await p.goto(`http://localhost:${PORT}/index.html?train`); await p.waitForFunction(() => window.__dustline?.step, null, { timeout: 120000 }); await p.waitForTimeout(2000);
  return p;
}
const CKPT = path.join(require('os').tmpdir(), 'deadair-train-ckpt.json'); // resume after a crash: rerun the same command
(async () => {
  // The browser is relaunched for every chunk of rounds: GPU memory for rival bodies piles up in the shared GPU process otherwise.
  const CHUNK = 60, want = Math.ceil(ROUNDS / WORKERS);
  const inChunk = async (fn) => { for (let tries = 0; ; tries++) { const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio', '--js-flags=--expose-gc'] });
    try { const pages = await Promise.all(Array.from({ length: WORKERS }, () => page(b))); return await Promise.all(pages.map(fn)); } catch (e) { if (tries >= 2) throw e; console.log('chunk failed, retrying:', e.message.split('\n')[0]); } finally { await b.close().catch(() => {}); } } };
  let ck = fs.existsSync(CKPT) ? JSON.parse(fs.readFileSync(CKPT, 'utf8')) : null;
  if (!ck || ck.rounds !== ROUNDS || ck.workers !== WORKERS) ck = { rounds: ROUNDS, workers: WORKERS, done: 0, states: Array(WORKERS).fill(null), runs: null, evals: [] };
  while (ck.done < want) {
    const n = Math.min(CHUNK, want - ck.done);
    ck.runs = await inChunk((p, i) => p.evaluate(async ({ n, i, state, done }) => { const T = await import('/tools/bot-trainer.js'); return T.train({ rounds: n, state, log: (m) => console.log(`[train] w${i} +${done} ${m}`) }); }, { n, i, state: ck.states[i], done: ck.done }));
    ck.states = ck.runs.map((r) => r.state); ck.done += n; fs.writeFileSync(CKPT, JSON.stringify(ck));
  }
  const runs = ck.runs;
  const cands = runs.flatMap((r) => r.members.filter((m) => m.n >= 1).sort((a, b) => b.fit - a.fit).slice(0, 2));
  const list = [{ id: 'DEFAULT', g: {} }, ...cands.map((m, i) => ({ id: 'T' + i, g: m.g }))];
  const per = Math.ceil(EVAL / WORKERS);
  while (ck.evals.length * Math.min(CHUNK, per) < per) {
    const res = await inChunk((p, i) => p.evaluate(async ({ list, n, i }) => { const T = await import('/tools/bot-trainer.js'); return T.evaluate(list, { rounds: n, log: (m) => console.log(`[train] w${i} ${m}`) }); }, { list, n: Math.min(CHUNK, per), i }));
    ck.evals.push(res.flat()); fs.writeFileSync(CKPT, JSON.stringify(ck));
  }
  const evals = ck.evals;
  const tot = {}; for (const e of evals) for (const m of e) { const t = (tot[m.id] = tot[m.id] || { id: m.id, g: m.g, n: 0, fit: 0, w: 0 }); t.n += m.n; t.fit += (m.fit || 0) * m.n; t.w += (m.winRate || 0) * m.n; }
  const res = Object.values(tot).map((t) => ({ id: t.id, g: t.g, n: t.n, fit: +(t.fit / t.n).toFixed(3), winRate: +(t.w / t.n).toFixed(3) })).sort((a, b) => b.fit - a.fit);
  console.log(JSON.stringify(res.map(({ g, ...r }) => r)));
  const def = res.find((r) => r.id === 'DEFAULT'), best = res.find((r) => r.id !== 'DEFAULT');
  const hist = runs.map((r) => r.state.hist.map((h) => ({ gen: h.gen, fit: h.fit, botWinRate: h.botWinRate })));
  const out = { tag: 'T' + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ''), date: new Date().toISOString(), rounds: ROUNDS, evalRounds: EVAL,
    g: best.fit > def.fit ? best.g : null, trained: { fit: best.fit, winRate: best.winRate, n: best.n }, def: { fit: def.fit, winRate: def.winRate, n: def.n }, hist };
  fs.writeFileSync(path.join(ROOT, 'js/trained-dna.js'), `// Best bot DNA from bot-vs-bot training (written by tools/train-bots.cjs). g: null = training found nothing better than the default.\nexport const TRAINED = ${JSON.stringify(out, null, 1)};\n`);
  console.log(best.fit > def.fit ? `trained DNA wins: ${best.fit} vs default ${def.fit}` : `no improvement over default (${best.fit} vs ${def.fit}); g left null`);
  fs.unlinkSync(CKPT); srv.close();
})();
