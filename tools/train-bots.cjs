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
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
  const pages = await Promise.all(Array.from({ length: WORKERS }, () => page(b)));
  // each worker evolves its own population in chunks; the page is reloaded between chunks (rig meshes pile up otherwise)
  const CHUNK = 100, reload = async (p) => { await p.goto(`http://localhost:${PORT}/index.html?train`); await p.waitForFunction(() => window.__dustline?.step, null, { timeout: 120000 }); await p.waitForTimeout(1500); };
  const runs = await Promise.all(pages.map(async (p, i) => {
    let state = null, res = null, done = 0; const want = Math.ceil(ROUNDS / WORKERS);
    while (done < want) {
      const n = Math.min(CHUNK, want - done);
      res = await p.evaluate(async ({ n, i, state, done }) => { const T = await import('/tools/bot-trainer.js'); return T.train({ rounds: n, state, log: (m) => console.log(`[train] w${i} +${done} ${m}`) }); }, { n, i, state, done });
      state = res.state; done += n; await reload(p);
    }
    return res;
  }));
  const cands = runs.flatMap((r) => r.members.filter((m) => m.n >= 2).sort((a, b) => b.fit - a.fit).slice(0, 2));
  const list = [{ id: 'DEFAULT', g: {} }, ...cands.map((m, i) => ({ id: 'T' + i, g: m.g }))];
  const per = Math.ceil(EVAL / WORKERS);
  const evals = await Promise.all(pages.map(async (p, i) => {
    const all = []; for (let done = 0; done < per; done += CHUNK) {
      all.push(...await p.evaluate(async ({ list, n, i }) => { const T = await import('/tools/bot-trainer.js'); return T.evaluate(list, { rounds: n, log: (m) => console.log(`[train] w${i} ${m}`) }); }, { list, n: Math.min(CHUNK, per - done), i }));
      await reload(p);
    }
    return all;
  }));
  const tot = {}; for (const e of evals) for (const m of e) { const t = (tot[m.id] = tot[m.id] || { id: m.id, g: m.g, n: 0, fit: 0, w: 0 }); t.n += m.n; t.fit += (m.fit || 0) * m.n; t.w += (m.winRate || 0) * m.n; }
  const res = Object.values(tot).map((t) => ({ id: t.id, g: t.g, n: t.n, fit: +(t.fit / t.n).toFixed(3), winRate: +(t.w / t.n).toFixed(3) })).sort((a, b) => b.fit - a.fit);
  console.log(JSON.stringify(res.map(({ g, ...r }) => r)));
  const def = res.find((r) => r.id === 'DEFAULT'), best = res.find((r) => r.id !== 'DEFAULT');
  const hist = runs.map((r) => r.state.hist.map((h) => ({ gen: h.gen, fit: h.fit, botWinRate: h.botWinRate })));
  const out = { tag: 'T' + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ''), date: new Date().toISOString(), rounds: ROUNDS, evalRounds: EVAL,
    g: best.fit > def.fit ? best.g : null, trained: { fit: best.fit, winRate: best.winRate, n: best.n }, def: { fit: def.fit, winRate: def.winRate, n: def.n }, hist };
  fs.writeFileSync(path.join(ROOT, 'js/trained-dna.js'), `// Best bot DNA from bot-vs-bot training (written by tools/train-bots.cjs). g: null = training found nothing better than the default.\nexport const TRAINED = ${JSON.stringify(out, null, 1)};\n`);
  console.log(best.fit > def.fit ? `trained DNA wins: ${best.fit} vs default ${def.fit}` : `no improvement over default (${best.fit} vs ${def.fit}); g left null`);
  await b.close(); srv.close();
})();
