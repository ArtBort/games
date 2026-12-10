// Builds assets/models/convict_base.json (embedded glTF; the artifact host can't serve .glb) by running tools/convict_base.mjs in headless Chromium (needs playwright).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' };
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.route('http://build.local/**', (r) => { const fp = path.join(ROOT, new URL(r.request().url()).pathname); if (!fs.existsSync(fp)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, contentType: types[path.extname(fp)] || 'application/octet-stream', body: fs.readFileSync(fp) }); });
  p.on('pageerror', (e) => console.error('page error:', e.message)); p.on('console', (m) => m.type() === 'error' && console.error(m.text()));
  await p.goto('http://build.local/tools/convict_base.html');
  await p.waitForFunction(() => window.__glb || window.__err, null, { timeout: 120000 });
  const r = await p.evaluate(() => ({ glb: window.__glb, err: window.__err, stats: window.__stats }));
  if (r.err) { console.error(r.err); process.exit(1); }
  fs.writeFileSync(path.join(ROOT, 'assets/models/convict_base.glb'), Buffer.from(r.glb, 'base64'));
  require('child_process').execFileSync('node', [path.join(__dirname, 'glb2json.cjs'), path.join(ROOT, 'assets/models/convict_base.glb'), path.join(ROOT, 'assets/models/convict_base.json')]);
  fs.unlinkSync(path.join(ROOT, 'assets/models/convict_base.glb'));
  console.log('wrote assets/models/convict_base.json', r.stats); await b.close();
})();
