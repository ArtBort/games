// DEAD AIR — notebook doodle layer for the menus.
// Everything here is drawn in code as rough marker strokes, like a punk kid scribbling in the margins of a school notebook.
(function () {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const j = (v, a = 1.6) => +(v + (rnd() - 0.5) * a * 2).toFixed(1);
  const line = (pts, a) => 'M' + pts.map(([x, y]) => `${j(x, a)} ${j(y, a)}`).join(' L');
  const curve = (pts, a) => { // smooth-ish hand stroke through points
    let d = `M${j(pts[0][0], a)} ${j(pts[0][1], a)}`;
    for (let i = 1; i < pts.length; i++) { const [x, y] = pts[i], [px, py] = pts[i - 1]; d += ` Q${j((px + x) / 2 + (rnd() - 0.5) * 6, a)} ${j((py + y) / 2 + (rnd() - 0.5) * 6, a)} ${j(x, a)} ${j(y, a)}`; }
    return d;
  };
  const ring = (cx, cy, rx, ry, turns = 1.15, n = 22) => { const p = []; for (let i = 0; i <= n * turns; i++) { const a = (i / n) * Math.PI * 2 - 0.4; p.push([cx + Math.cos(a) * rx * (1 + (rnd() - 0.5) * 0.08), cy + Math.sin(a) * ry * (1 + (rnd() - 0.5) * 0.08)]); } return curve(p, 0.6); };
  const D = {
    star: () => { const p = []; for (let i = 0; i <= 10; i++) { const a = -Math.PI / 2 + (i / 10) * Math.PI * 2, r = i % 2 ? 18 : 44; p.push([50 + Math.cos(a) * r, 52 + Math.sin(a) * r]); } return [line(p, 2.4)]; },
    skull: () => [ring(50, 42, 30, 28, 1.05), line([[30, 62], [34, 80], [66, 80], [70, 62]], 1.5), line([[36, 34], [46, 44]]), line([[46, 34], [36, 44]]), line([[56, 34], [66, 44]]), line([[66, 34], [56, 44]]),
      line([[44, 72], [44, 80]]), line([[50, 72], [50, 80]]), line([[56, 72], [56, 80]]), line([[47, 54], [50, 50], [53, 54]])],
    bolt: () => [line([[58, 6], [28, 52], [50, 52], [36, 94], [74, 40], [52, 40], [66, 6], [58, 6]], 1.8)],
    tally: () => { const out = []; for (let g = 0; g < 2; g++) { const x0 = 8 + g * 48; for (let k = 0; k < 4; k++) out.push(line([[x0 + k * 9, 30], [x0 + k * 9 + 1, 74]], 1.4)); out.push(line([[x0 - 4, 66], [x0 + 34, 38]], 1.4)); } return out; },
    arrow: () => [curve([[8, 78], [30, 40], [62, 26], [90, 30]], 1), line([[74, 16], [92, 30], [76, 44]], 1.4)],
    spiral: () => { const p = []; for (let i = 0; i < 60; i++) { const a = i * 0.36, r = 3 + i * 0.7; p.push([50 + Math.cos(a) * r, 50 + Math.sin(a) * r]); } return [curve(p, 0.4)]; },
    scribble: () => [ring(50, 50, 44, 26, 1.6)],
    crown: () => [line([[14, 70], [10, 26], [32, 50], [50, 18], [68, 50], [90, 26], [86, 70], [14, 70]], 1.8), line([[18, 82], [82, 82]], 1.5)],
    smile: () => [ring(50, 50, 38, 38, 1.08), line([[32, 36], [42, 46]]), line([[42, 36], [32, 46]]), line([[58, 36], [68, 46]]), line([[68, 36], [58, 46]]), curve([[30, 64], [50, 76], [70, 62]], 1)],
    wire: () => { const out = [curve([[2, 50], [30, 46], [60, 54], [98, 48]], 1)]; for (const x of [16, 42, 68, 90]) out.push(line([[x - 6, 40], [x + 6, 58]]), line([[x + 6, 40], [x - 6, 58]])); return out; },
    bang: () => [line([[34, 10], [38, 66]], 1.5), line([[60, 10], [58, 66]], 1.5), ring(37, 82, 4, 4, 1), ring(59, 82, 4, 4, 1)],
    heart: () => [curve([[50, 86], [16, 54], [18, 22], [40, 20], [50, 36], [60, 20], [82, 22], [84, 54], [50, 86]], 1), line([[50, 36], [44, 50], [56, 60], [48, 74]], 1)],
    eye: () => [curve([[8, 50], [50, 18], [92, 50], [50, 82], [8, 50]], 1), ring(50, 50, 12, 12, 1.1)],
  };
  const svg = (name, color, w = 3.2) => `<svg viewBox="0 0 100 100" aria-hidden="true">${D[name]().map((d) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}</svg>`;
  const PINK = '#ff2e55', SUN = '#ffe03a', MINT = '#2bf0b0', CREAM = '#f2ead8', VIOLET = '#9a7cff';
  const place = (host, name, color, css, extra = '') => {
    const el = document.createElement('i'); el.className = 'zd' + (extra ? ' ' + extra : ''); el.innerHTML = svg(name, color); el.style.cssText = css; host.appendChild(el); return el;
  };
  const note = (host, text, css, cls = '') => { const el = document.createElement('span'); el.className = 'zn ' + cls; el.textContent = text; el.style.cssText = css; host.appendChild(el); return el; };

  function build() {
    // LOBBY: margin doodles + marker notes
    const menu = document.getElementById('menu');
    if (menu && !menu.querySelector('.zine')) {
      const L = document.createElement('div'); L.className = 'zine'; menu.prepend(L);
      place(L, 'star', SUN, 'left:3%;top:16%;width:64px;transform:rotate(-12deg)');
      place(L, 'bolt', PINK, 'right:4%;top:15%;width:58px;transform:rotate(14deg)');
      place(L, 'skull', CREAM, 'left:30%;top:13%;width:58px;transform:rotate(-8deg)', 'pz');
      place(L, 'crown', SUN, 'left:calc(50% - 30px);top:15%;width:60px;transform:rotate(6deg)');
      place(L, 'spiral', VIOLET, 'right:27%;top:30%;width:56px', 'pz');
      place(L, 'wire', CREAM, 'left:0;right:0;bottom:44%;width:100%;height:30px;opacity:.18', 'wide');
      place(L, 'arrow', SUN, 'left:calc(50% + 70px);top:30%;width:80px;transform:scaleX(-1) rotate(10deg)');
      note(L, "that's me.\nguilty-ish", 'left:calc(50% + 150px);top:27%;transform:rotate(-6deg);color:#ffe03a');
      place(L, 'tally', CREAM, 'left:24%;bottom:24%;width:92px', 'pz');
      note(L, 'days inside', 'left:24%;bottom:21%;transform:rotate(-3deg);font-size:15px;color:#f2ead8', 'pz');
      note(L, 'pick ur poison', 'left:26px;bottom:168px;transform:rotate(-4deg);color:#2bf0b0', 'pn n-poison');
      note(L, 'GO GO GO!!', 'right:60px;bottom:176px;transform:rotate(5deg);color:#ff2e55;font-size:26px', 'pn n-go');
      place(L, 'scribble', PINK, 'right:2px;bottom:12px;width:280px;height:120px;opacity:.55', 'wide pn');
    }
    // OTHER MENUS: doodles in the corners, behind the panels
    for (const id of ['modes', 'creator', 'loadout', 'roster']) {
      const host = document.getElementById(id); if (!host || host.querySelector('.zine')) continue;
      const L = document.createElement('div'); L.className = 'zine'; host.prepend(L);
      const set = {
        modes: [['skull', CREAM, 'right:6%;bottom:16%;width:90px;transform:rotate(10deg)'], ['star', SUN, 'left:4%;bottom:22%;width:70px'], ['bang', PINK, 'left:46%;bottom:18%;width:50px'], ['heart', PINK, 'right:30%;top:4%;width:46px;transform:rotate(-10deg)']],
        creator: [['smile', SUN, 'right:3%;bottom:13%;width:60px;transform:rotate(8deg)'], ['bolt', PINK, 'left:34%;bottom:2%;width:40px'], ['spiral', VIOLET, 'left:60%;top:2%;width:44px']],
        loadout: [['eye', MINT, 'left:22%;bottom:2%;width:56px'], ['star', SUN, 'right:24%;bottom:3%;width:44px;transform:rotate(14deg)'], ['skull', CREAM, 'left:62%;top:1%;width:40px']],
        roster: [['tally', CREAM, 'right:3%;bottom:10%;width:110px'], ['crown', SUN, 'left:45%;top:1%;width:44px'], ['wire', PINK, 'left:0;right:0;bottom:62px;width:100%;height:26px;opacity:.25']],
      }[id];
      for (const [n, c, css] of set) place(L, n, c, css, n === 'wire' ? 'wide' : '');
    }
    // the active tab gets a scribbled ring instead of a box
    const bar = document.querySelector('#lbBar .lb-tabs');
    if (bar && !bar.dataset.z) { bar.dataset.z = 1; bar.querySelectorAll('button').forEach((b) => { const r = document.createElement('i'); r.className = 'zring'; r.innerHTML = svg('scribble', PINK, 4); b.appendChild(r); }); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
