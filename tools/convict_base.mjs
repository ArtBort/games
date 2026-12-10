// DEAD AIR: generates the original rigged convict base mesh (assets/models/convict_base.json).
// v2 (2026-12-10): JSRF-inspired street-runner proportions, fully original geometry (CC0 for this project):
// long lean limbs, a bigger head, chunky gloved hands, oversized high-top sneakers on thick soles, baggy pants, a puffy hoodie.
// Named bones (Mixamo-style names), sub-meshes Skin / Face / Hair / Top / Sleeves / Hood / Bottom / BottomSlim / Shorts / Shoes / Soles,
// and attitude clips: Idle (swagger), Rest (menus), Run (bouncy), Aim, RunAim, Victory.
// Run: node tools/build-convict-base.cjs  (opens this page in headless Chromium and saves the model)
import * as THREE from 'three';
import { mergeGeometries } from '../vendor/addons/utils/BufferGeometryUtils.js';
import { GLTFExporter } from '../vendor/addons/exporters/GLTFExporter.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const J = {}, bones = [];
function bone(name, parent, p) {
  const b = new THREE.Bone(); b.name = name; J[name] = { b, w: p.clone() };
  if (parent) { b.position.copy(p.clone().sub(J[parent].w)); J[parent].b.add(b); } else b.position.copy(p);
  bones.push(b); return b;
}
// ---------- skeleton (faces +Z, character's left = +X) ----------
bone('Hips', null, V(0, 0.98, 0));
bone('Spine', 'Hips', V(0, 1.07, 0)); bone('Spine1', 'Spine', V(0, 1.17, 0)); bone('Spine2', 'Spine1', V(0, 1.27, 0.005));
bone('Neck', 'Spine2', V(0, 1.41, 0)); bone('Head', 'Neck', V(0, 1.48, 0.01)); bone('HeadTop_End', 'Head', V(0, 1.8, 0.01));
const SIDES = [['Left', 1], ['Right', -1]];
for (const [S, s] of SIDES) {
  bone(S + 'Shoulder', 'Spine2', V(s * 0.03, 1.37, 0)); bone(S + 'Arm', S + 'Shoulder', V(s * 0.16, 1.365, -0.005));
  bone(S + 'ForeArm', S + 'Arm', V(s * 0.19, 1.1, -0.012)); bone(S + 'Hand', S + 'ForeArm', V(s * 0.215, 0.85, 0.008));
  bone(S + 'HandEnd', S + 'Hand', V(s * 0.225, 0.71, 0.02));
  bone(S + 'UpLeg', 'Hips', V(s * 0.088, 0.95, 0)); bone(S + 'Leg', S + 'UpLeg', V(s * 0.096, 0.52, 0.005));
  bone(S + 'Foot', S + 'Leg', V(s * 0.1, 0.115, -0.02)); bone(S + 'ToeBase', S + 'Foot', V(s * 0.1, 0.04, 0.13)); bone(S + 'Toe_End', S + 'ToeBase', V(s * 0.1, 0.035, 0.24));
}
const skeleton = new THREE.Skeleton(bones), BI = Object.fromEntries(bones.map((b, i) => [b.name, i]));

// ---------- skin weights ----------
// chain: joint positions + bone per segment; blends 50/50 at each inner joint, fading over 22% of a segment
function chainW(joints, names, extra) {
  return (p) => {
    let best = null;
    for (let k = 0; k < names.length; k++) {
      const a = joints[k], b = joints[k + 1], ab = b.clone().sub(a), t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / ab.lengthSq(), 0, 1);
      const d = a.clone().addScaledVector(ab, t).distanceTo(p); if (!best || d < best.d - 1e-6) best = { d, k, t };
    }
    const w = {}, { k, t } = best, F = 0.22;
    w[names[k]] = 1;
    if (t < F && k > 0) { const m = 0.5 + 0.5 * (t / F); w[names[k]] = m; w[names[k - 1]] = 1 - m; }
    if (t > 1 - F && k < names.length - 1) { const m = 0.5 + 0.5 * ((1 - t) / F); w[names[k]] = m; w[names[k + 1]] = 1 - m; }
    if (extra) extra(p, w);
    return w;
  };
}
const smooth = THREE.MathUtils.smoothstep;
const mix = (w, name, f) => { if (f <= 0) return; for (const k in w) w[k] *= 1 - f; w[name] = (w[name] || 0) + f; };

// ---------- sweep tubes through key rings (Catmull-Rom smoothed) ----------
// ring: { p, rx, f (radius toward +v: front/up), b (radius toward -v) }
function sweep(keys, wfn, { seg = 22, sub = 4, ref = null, inflate = 0, cap = [true, true] } = {}) {
  const curve = new THREE.CatmullRomCurve3(keys.map((k) => k.p), false, 'centripetal');
  const n = (keys.length - 1) * sub, pos = [], uv = [], idx = [], skI = [], skW = []; let flip = null;
  const lerpKey = (u, f) => { const x = u * (keys.length - 1), i = Math.min(keys.length - 2, Math.floor(x)), t = x - i, a = keys[i], b = keys[i + 1], s = t * t * (3 - 2 * t); return a[f] + (b[f] - a[f]) * s; };
  const pushV = (p, u, v) => { pos.push(p.x, p.y, p.z); uv.push(u, v); const w = wfn(p), e = Object.entries(w).filter(([, x]) => x > 0.001).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = e.reduce((s, [, x]) => s + x, 0);
    for (let i = 0; i < 4; i++) { skI.push(e[i] ? BI[e[i][0]] : 0); skW.push(e[i] ? e[i][1] / sum : 0); } };
  for (let r = 0; r <= n; r++) {
    const u = r / n, p = curve.getPoint(u), t = curve.getTangent(u).normalize();
    const R = ref ? ref.clone() : (Math.abs(t.x) < 0.9 ? V(1, 0, 0) : V(0, 0, 1));
    const ax = R.sub(t.clone().multiplyScalar(R.dot(t))).normalize(), av = t.clone().cross(ax).normalize(); const f = av.z + av.y * 0.5 < 0; if (f) av.negate(); if (flip === null) flip = f;
    const rx = lerpKey(u, 'rx') + inflate, rf = lerpKey(u, 'f') + inflate, rb = lerpKey(u, 'b') + inflate;
    for (let a = 0; a <= seg; a++) { const th = (a / seg) * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
      pushV(p.clone().addScaledVector(ax, c * rx).addScaledVector(av, s * (s > 0 ? rf : rb)), a / seg, u); }
  }
  const W = seg + 1;
  for (let r = 0; r < n; r++) for (let a = 0; a < seg; a++) { const i = r * W + a; flip ? idx.push(i, i + W, i + 1, i + 1, i + W, i + W + 1) : idx.push(i, i + 1, i + W, i + 1, i + W + 1, i + W); } // outward-facing for any sweep direction
  const capAt = (r, fl) => { const c = curve.getPoint(r / n), ci = pos.length / 3; pushV(c, 0.5, r / n); for (let a = 0; a < seg; a++) { const i = r * W + a; (flip ? fl : !fl) ? idx.push(ci, i + 1, i) : idx.push(ci, i, i + 1); } };
  if (cap[0]) capAt(0, true); if (cap[1]) capAt(n, false);
  return geo(pos, uv, idx, skI, skW);
}
function geo(pos, uv, idx, skI, skW) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skI, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skW, 4));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
// deformed sphere (head, ears, hair shell): fn(local) mutates the local point; keep(triangle centroid local) filters faces
function blob(center, rad, wfn, { fn = null, keep = null, seg = [40, 30], uvFn = null } = {}) {
  const s = new THREE.SphereGeometry(1, seg[0], seg[1]).toNonIndexed(), P = s.attributes.position, pos = [], uv = [], idx = [], skI = [], skW = [];
  for (let i = 0; i < P.count; i += 3) {
    const tri = [0, 1, 2].map((k) => { const l = V(P.getX(i + k) * rad.x, P.getY(i + k) * rad.y, P.getZ(i + k) * rad.z); if (fn) fn(l); return l; });
    if (keep) { const c = tri[0].clone().add(tri[1]).add(tri[2]).multiplyScalar(1 / 3); if (!keep(c, tri)) continue; }
    for (const l of tri) { const w = l.clone().add(center); pos.push(w.x, w.y, w.z); const t = uvFn ? uvFn(w, l) : [0.5 + Math.atan2(l.x, l.z) / (2 * Math.PI), 0.5 + l.y / (2 * rad.y)]; uv.push(t[0], t[1]);
      const ww = Object.entries(wfn(w)).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = ww.reduce((q, [, x]) => q + x, 0);
      for (let k = 0; k < 4; k++) { skI.push(ww[k] ? BI[ww[k][0]] : 0); skW.push(ww[k] ? ww[k][1] / sum : 0); } idx.push(idx.length); }
  }
  const g = geo(pos, uv, idx, skI, skW); return mergeVerts(g);
}
function mergeVerts(g) { // weld so normals are smooth across the sphere seams
  const P = g.attributes.position, map = new Map(), keepI = [], remap = [];
  for (let i = 0; i < P.count; i++) { const k = `${P.getX(i).toFixed(5)},${P.getY(i).toFixed(5)},${P.getZ(i).toFixed(5)}`; if (!map.has(k)) { map.set(k, keepI.length); keepI.push(i); } remap.push(map.get(k)); }
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(g.attributes)) { const a = g.attributes[name], arr = new a.array.constructor(keepI.length * a.itemSize); keepI.forEach((src, d) => { for (let c = 0; c < a.itemSize; c++) arr[d * a.itemSize + c] = a.array[src * a.itemSize + c]; }); out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize)); }
  out.setIndex(g.index.array.length ? Array.from(g.index.array, (i) => remap[i]) : remap); out.computeVertexNormals(); return out;
}

// ---------- weight functions ----------
const torsoJ = [V(0, 0.86, 0), V(0, 1.07, 0), V(0, 1.17, 0), V(0, 1.27, 0), V(0, 1.41, 0), V(0, 1.5, 0)];
const torsoW = chainW(torsoJ, ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck'], (p, w) => {
  const sh = smooth(Math.abs(p.x), 0.08, 0.16) * smooth(p.y, 1.28, 1.38); mix(w, (p.x > 0 ? 'Left' : 'Right') + 'Shoulder', sh * 0.6);
  const leg = smooth(-p.y, -0.97, -0.88) * smooth(Math.abs(p.x), 0.03, 0.12); mix(w, (p.x > 0 ? 'Left' : 'Right') + 'UpLeg', leg * 0.45);
});
const neckW = chainW([V(0, 1.38, 0), V(0, 1.48, 0.01), V(0, 1.76, 0.01)], ['Neck', 'Head']);
const headW = (p) => (p.y < 1.48 ? { Head: smooth(p.y, 1.43, 1.48) * 0.5 + 0.5, Neck: 1 - (smooth(p.y, 1.43, 1.48) * 0.5 + 0.5) } : { Head: 1 });
const armW = (S) => { const j = ['Arm', 'ForeArm', 'Hand', 'HandEnd'].map((n) => J[S + n].w); return chainW([j[0].clone().add(V(0, 0.04, 0)), j[1], j[2], j[3]], [S + 'Arm', S + 'ForeArm', S + 'Hand'], (p, w) => mix(w, S + 'Shoulder', smooth(p.y, 1.31, 1.39) * 0.35)); };
const legW = (S) => chainW([J[S + 'UpLeg'].w.clone().add(V(0, 0.08, 0)), J[S + 'Leg'].w, J[S + 'Foot'].w, J[S + 'Foot'].w.clone().add(V(0, -0.1, 0))], [S + 'UpLeg', S + 'Leg', S + 'Foot'], (p, w) => mix(w, 'Hips', smooth(p.y, 0.88, 0.97) * 0.4));
const footW = (S) => chainW([J[S + 'Foot'].w.clone().add(V(0, 0, -0.12)), J[S + 'ToeBase'].w, J[S + 'Toe_End'].w], [S + 'Foot', S + 'ToeBase'], (p, w) => mix(w, S + 'Leg', smooth(p.y, 0.13, 0.2) * 0.6));

// ---------- body shapes ----------
const K = (x, y, z, rx, f, b) => ({ p: V(x, y, z), rx, f, b });
const torsoKeys = [K(0, 0.86, -0.005, 0.07, 0.05, 0.06), K(0, 0.9, -0.008, 0.142, 0.086, 0.1), K(0, 0.97, -0.004, 0.145, 0.086, 0.096),
  K(0, 1.04, 0, 0.114, 0.076, 0.076), K(0, 1.11, 0.002, 0.118, 0.082, 0.076), K(0, 1.19, 0.004, 0.134, 0.092, 0.084), K(0, 1.27, 0.008, 0.148, 0.1, 0.088),
  K(0, 1.34, 0.004, 0.158, 0.092, 0.085), K(0, 1.39, -0.004, 0.14, 0.07, 0.075), K(0, 1.43, 0, 0.06, 0.048, 0.05)];
const sliceKeys = (keys, y0, y1) => keys.filter((k) => k.p.y >= y0 - 1e-6 && k.p.y <= y1 + 1e-6);
const neckKeys = [K(0, 1.39, 0, 0.05, 0.048, 0.05), K(0, 1.45, 0.004, 0.046, 0.044, 0.046), K(0, 1.5, 0.008, 0.044, 0.042, 0.045)];
const armKeys = (S, s) => { const A = J[S + 'Arm'].w, E = J[S + 'ForeArm'].w, H = J[S + 'Hand'].w, L = (a, b, t) => a.clone().lerp(b, t);
  return { upper: [K(A.x - s * 0.01, A.y + 0.03, A.z, 0.05, 0.052, 0.052), ...[0.3, 0.6].map((t, i) => { const p = L(A, E, t); return K(p.x, p.y, p.z, [0.046, 0.042][i], [0.047, 0.044][i], [0.046, 0.041][i]); }), K(E.x, E.y, E.z, 0.034, 0.034, 0.037)],
    fore: [K(E.x, E.y, E.z, 0.034, 0.034, 0.037), ...[0.2, 0.55].map((t, i) => { const p = L(E, H, t); return K(p.x, p.y, p.z, [0.04, 0.034][i], [0.037, 0.032][i], [0.037, 0.031][i]); }), K(H.x, H.y + 0.01, H.z, 0.03, 0.025, 0.025)] }; };
const legKeys = (S, s) => { const x = (y) => s * (0.088 + (0.95 - y) * 0.02); return [K(x(0.95), 0.95, 0, 0.082, 0.084, 0.094), K(x(0.82), 0.82, 0.004, 0.072, 0.076, 0.078), K(x(0.66), 0.66, 0.008, 0.06, 0.062, 0.06),
  K(x(0.52), 0.52, 0.012, 0.045, 0.05, 0.044), K(x(0.44), 0.44, 0.006, 0.046, 0.044, 0.054), K(x(0.34), 0.34, 0, 0.048, 0.042, 0.062), K(x(0.22), 0.22, -0.008, 0.037, 0.035, 0.042), K(x(0.14), 0.14, -0.014, 0.033, 0.034, 0.034), K(x(0.11), 0.11, -0.016, 0.032, 0.033, 0.033)]; };
// baggy street pants: wide straight legs that stack on the sneakers
const pantKeys = (s, baggy) => { const x = (y) => s * (0.09 + (0.95 - y) * 0.02), r = (a, b) => (baggy ? a : b);
  return [K(x(0.97), 0.97, 0, r(0.1, 0.09), r(0.1, 0.092), r(0.11, 0.1)), K(x(0.82), 0.82, 0.004, r(0.1, 0.082), r(0.1, 0.086), r(0.1, 0.088)), K(x(0.66), 0.66, 0.008, r(0.096, 0.07), r(0.096, 0.072), r(0.096, 0.07)),
    K(x(0.52), 0.52, 0.01, r(0.092, 0.058), r(0.094, 0.062), r(0.092, 0.058)), K(x(0.38), 0.38, 0.004, r(0.096, 0.058), r(0.096, 0.056), r(0.098, 0.066)), K(x(0.24), 0.24, -0.006, r(0.104, 0.05), r(0.1, 0.048), r(0.106, 0.054)),
    K(x(0.16), 0.16, -0.012, r(0.114, 0.048), r(0.11, 0.048), r(0.116, 0.05)), K(x(0.13), 0.13, -0.014, r(0.118, 0.05), r(0.114, 0.05), r(0.12, 0.052))]; };
const shortKeys = (s) => pantKeys(s, true).slice(0, 4).map((k, i) => (i === 3 ? K(k.p.x, 0.5, k.p.z, 0.094, 0.096, 0.094) : k));
// oversized high-top sneaker: chunky upper + a separate thick sole for color contrast
const shoeKeys = (s) => { const x = s * 0.1; return [K(x, 0.08, -0.125, 0.058, 0.056, 0.05), K(x, 0.108, -0.065, 0.074, 0.088, 0.082), K(x, 0.1, 0.035, 0.082, 0.08, 0.08), K(x, 0.078, 0.145, 0.08, 0.058, 0.062), K(x, 0.066, 0.225, 0.068, 0.042, 0.046), K(x, 0.06, 0.28, 0.036, 0.024, 0.03)]; };
const cuffKeys = (s) => { const x = s * 0.1; return [K(x, 0.11, -0.04, 0.07, 0.072, 0.072), K(x, 0.16, -0.034, 0.066, 0.068, 0.068), K(x, 0.2, -0.03, 0.06, 0.062, 0.062)]; };
const soleKeys = (s) => { const x = s * 0.1; return [K(x, 0.032, -0.14, 0.058, 0.03, 0.03), K(x, 0.028, -0.075, 0.086, 0.034, 0.034), K(x, 0.028, 0.065, 0.09, 0.034, 0.034), K(x, 0.03, 0.22, 0.08, 0.034, 0.034), K(x, 0.04, 0.3, 0.04, 0.024, 0.024)]; };
// chunky gloved hands
const handKeys = (S) => { const H = J[S + 'Hand'].w, E = J[S + 'HandEnd'].w, L = (t) => H.clone().lerp(E, t); return [K(H.x, H.y + 0.01, H.z, 0.034, 0.03, 0.03), K(L(0.25).x, L(0.25).y, L(0.25).z, 0.066, 0.038, 0.035), K(L(0.55).x, L(0.55).y, L(0.55).z, 0.07, 0.036, 0.034), K(L(0.85).x, L(0.85).y, L(0.85).z, 0.058, 0.03, 0.03), K(E.x, E.y, E.z, 0.02, 0.016, 0.016)]; };

// head: a slightly bigger stylized skull with sculpted planes (brow, eye sockets, nose, cheekbones, jaw taper, chin)
const HC = V(0, 1.61, 0.012), HR = V(0.113, 0.142, 0.125);
const gs = (x, y, sx, sy) => Math.exp(-((x / sx) ** 2 + (y / sy) ** 2));
const sculpt = (l) => {
  const fr = smooth(l.z, 0.0, 0.07);
  if (l.y < 0) { const t = Math.min(1, -l.y / HR.y); l.x *= 1 - 0.32 * t ** 1.6; if (l.z < 0) l.z *= 1 - 0.25 * t; else l.z += 0.014 * t * fr; }
  if (l.y > 0.04) l.z *= 1 + 0.04 * smooth(l.y, 0.04, 0.1);
  l.z += fr * (0.009 * gs(l.x, l.y - 0.014, 0.066, 0.013) - 0.011 * (gs(Math.abs(l.x) - 0.038, l.y + 0.012, 0.019, 0.014))
    + 0.024 * gs(l.x, l.y + 0.034, 0.012 + 0.006 * smooth(-l.y, 0.0, 0.05), 0.024) + 0.006 * gs(l.x, l.y + 0.07, 0.022, 0.006) + 0.008 * gs(l.x, l.y + 0.106, 0.024, 0.013));
  l.x += Math.sign(l.x) * 0.006 * fr * gs(Math.abs(l.x) - 0.066, l.y + 0.034, 0.022, 0.022);
};
const FACE = { cx: 0, cy: 1.587, w: 0.184, h: 0.152 };
const faceUV = (w) => [0.5 + (w.x - FACE.cx) / FACE.w, 0.5 + (w.y - FACE.cy) / FACE.h];

const P = { Skin: [], Top: [], Sleeves: [], Hood: [], Bottom: [], BottomSlim: [], Shorts: [], Shoes: [], Soles: [] };
P.Skin.push(sweep(torsoKeys, torsoW), sweep(neckKeys, neckW, { cap: [false, false] }), blob(HC, HR, headW, { fn: sculpt }));
for (const [S, s] of SIDES) {
  P.Skin.push(blob(V(s * 0.109, 1.6, -0.004), V(0.012, 0.03, 0.02), () => ({ Head: 1 }), { seg: [12, 10] })); // ears
  const ak = armKeys(S, s), aw = armW(S);
  P.Skin.push(sweep(ak.upper, aw, { cap: [true, false] }), sweep(ak.fore, aw, { cap: [false, false] }), sweep(handKeys(S), aw, { ref: V(0, 0, 1), seg: 16 }));
  const thumbW = () => ({ [S + 'Hand']: 1 }), H = J[S + 'Hand'].w;
  P.Skin.push(sweep([K(H.x, H.y - 0.01, H.z + 0.03, 0.022, 0.021, 0.021), K(H.x + s * 0.004, H.y - 0.05, H.z + 0.062, 0.021, 0.02, 0.02), K(H.x + s * 0.006, H.y - 0.08, H.z + 0.074, 0.016, 0.015, 0.015)], thumbW, { seg: 10 }));
  P.Skin.push(sweep(legKeys(S, s), legW(S)));
  P.Top.push(sweep(ak.upper.slice(0, 3), aw, { inflate: 0.024, cap: [true, false] }));                                     // puffy hoodie shoulders
  P.Sleeves.push(sweep([ak.upper[2], ...ak.fore.slice(0, 3)], aw, { inflate: 0.02, cap: [false, false] }));                  // sleeves down to a cuff
  P.Bottom.push(sweep(pantKeys(s, true), legW(S), { cap: [false, false] }));
  P.BottomSlim.push(sweep(pantKeys(s, false), legW(S), { cap: [false, false] }));
  P.Shorts.push(sweep(shortKeys(s), legW(S), { cap: [false, false] }));
  P.Shoes.push(sweep(shoeKeys(s), footW(S), { seg: 20 }), sweep(cuffKeys(s), footW(S), { cap: [false, true] }));
  P.Soles.push(sweep(soleKeys(s), footW(S), { seg: 20 }));
}
P.Top.push(sweep(sliceKeys(torsoKeys, 0.9, 1.43), torsoW, { inflate: 0.03, cap: [true, false] }));
for (const k of ['Bottom', 'BottomSlim', 'Shorts']) P[k].push(sweep(sliceKeys(torsoKeys, 0.86, 1.11), torsoW, { inflate: 0.02, cap: [true, false] }));
P.Hood.push(blob(V(0, 1.42, -0.07), V(0.13, 0.08, 0.1), () => ({ Spine2: 0.5, Neck: 0.5 }), { keep: (c) => c.z < 0.03, seg: [28, 18] })); // hood bunched on the back
const faceGeo = blob(HC, HR, headW, { fn: (l) => { sculpt(l); l.multiplyScalar(1.004); }, keep: (c) => c.z > 0.03 && Math.abs((c.x) / FACE.w) < 0.55 && Math.abs((c.y + HC.y - FACE.cy) / FACE.h) < 0.55, uvFn: (w) => faceUV(w) });
const hairGeo = blob(HC, HR.clone().multiplyScalar(1.07), headW, { fn: (l) => { const k = l.clone().multiplyScalar(1 / 1.07); sculpt(k); l.copy(k.multiplyScalar(1.07)); },
  keep: (c) => c.y > 0.012 + 0.03 * Math.max(0, c.z / HR.z) - 0.07 * Math.max(0, -c.z / HR.z) - 0.02 * smooth(Math.abs(c.x), 0.06, 0.1) });

// ---------- assemble ----------
const root = new THREE.Group(); root.name = 'ConvictBase';
root.add(J.Hips.b); root.updateMatrixWorld(true); skeleton.calculateInverses();
const mat = (name, color) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8 }); m.name = name; return m; };
const sub = (name, parts, color) => { const g = parts.length > 1 ? mergeGeometries(parts, false) : parts[0]; const m = new THREE.SkinnedMesh(g, mat(name, color)); m.name = name; root.add(m); m.bind(skeleton); return m; };
const COL = { Skin: 0xc08a68, Top: 0x5a6070, Sleeves: 0x5a6070, Hood: 0x5a6070, Bottom: 0x3a3e30, BottomSlim: 0x3a3e30, Shorts: 0x3a3e30, Shoes: 0xe8e2d0, Soles: 0x24201c };
for (const k of Object.keys(P)) sub(k, P[k], COL[k]);
sub('Face', [faceGeo], 0xffffff); sub('Hair', [hairGeo], 0x221a18);

// ---------- attitude animation ----------
const q = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
const TAU = Math.PI * 2;
// cyclic track: f(phase 0..2π) → [x, y, z] euler (or a position for .position)
const cyc = (dur, n, b, f, pos = false) => { const ts = [...Array(n + 1)].map((_, i) => (i / n) * dur), vals = ts.map((t) => f((t / dur) * TAU));
  return pos ? new THREE.VectorKeyframeTrack(`${b}.position`, ts, vals.flat()) : new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, ts, vals.flatMap((v) => q(...v).toArray())); };
const still = (dur, b, e) => cyc(dur, 1, b, () => e);
const H0 = 0.98, sin = Math.sin, cos = Math.cos, pos0 = (b) => J[b].b.position;
// legs + hips: wide cocky stance with a knee bounce
const stance = (d, bob = 0.012, sway = 0.03) => [
  cyc(d, 16, 'Hips', (p) => [0.008 + sway * sin(p), H0 - 0.03 - bob * Math.abs(sin(p)), 0.01], true),
  cyc(d, 16, 'Hips', (p) => [0, 0.1 * sin(p) + 0.12, 0.04 * sin(p)]),
  cyc(d, 16, 'LeftUpLeg', (p) => [-0.14 - 0.04 * Math.abs(sin(p)), 0, 0.12 - 0.04 * sin(p)]), cyc(d, 16, 'LeftLeg', (p) => [0.24 + 0.08 * Math.abs(sin(p)), 0, 0]), cyc(d, 16, 'LeftFoot', (p) => [-0.08, -0.18, -0.08]),
  cyc(d, 16, 'RightUpLeg', (p) => [-0.04 - 0.04 * Math.abs(sin(p)), 0.18, -0.16 - 0.04 * sin(p)]), cyc(d, 16, 'RightLeg', (p) => [0.16 + 0.08 * Math.abs(sin(p)), 0, 0]), cyc(d, 16, 'RightFoot', () => [-0.12, 0.3, 0.1]),
];
// bouncy run legs
const runLegs = (d) => [
  cyc(d, 16, 'Hips', (p) => [0, H0 - 0.05 + 0.05 * Math.abs(cos(p)), 0.02], true),
  cyc(d, 16, 'Hips', (p) => [0.06, 0.18 * sin(p), 0.05 * cos(p)]),
  ...[['Left', 0], ['Right', Math.PI]].flatMap(([S, o]) => [
    cyc(d, 16, S + 'UpLeg', (p) => [-0.85 * sin(p + o) - 0.2, 0, 0]),
    cyc(d, 16, S + 'Leg', (p) => [0.25 + 1.25 * Math.max(0, -sin(p + o + 0.5)), 0, 0]),
    cyc(d, 16, S + 'Foot', (p) => [0.3 * sin(p + o + 0.9), 0, 0])]),
];
const spineLean = (d, lean, twist) => [cyc(d, 16, 'Spine', (p) => [lean, -twist * sin(p), 0]), cyc(d, 16, 'Spine1', (p) => [lean * 0.5, -twist * 0.5 * sin(p), 0]), cyc(d, 16, 'Spine2', (p) => [lean * 0.3, -twist * 0.4 * sin(p), 0])];
// gun up two-handed at the chest (right hand holds the gun, left hand supports)
const aimArms = (d) => [
  cyc(d, 8, 'Spine2', (p) => [0.04, -0.18, 0]), cyc(d, 8, 'Neck', () => [0, 0.12, 0]), cyc(d, 8, 'Head', () => [0.02, 0.06, 0]),
  still(d, 'RightShoulder', [0, 0, 0.12]), still(d, 'RightArm', [-1.35, 0.35, 0.18]), still(d, 'RightForeArm', [-0.35, 0, 0]), still(d, 'RightHand', [0.12, 0, 0]),
  still(d, 'LeftShoulder', [0, 0, -0.08]), still(d, 'LeftArm', [-1.2, -0.62, -0.1]), still(d, 'LeftForeArm', [-0.95, 0, 0]), still(d, 'LeftHand', [0.2, 0, 0]),
];
const Idle = new THREE.AnimationClip('Idle', 1.6, [ // swagger: weight rocks side to side, shoulders roll, head nods to the off-beat
  ...stance(1.6, 0.016, 0.03), ...spineLean(1.6, 0.04, 0.06),
  cyc(1.6, 16, 'Neck', (p) => [0.04 + 0.05 * Math.abs(sin(p)), 0.08, 0.03 * sin(p)]), cyc(1.6, 16, 'Head', (p) => [0.03 * sin(2 * p), 0.06, -0.05]),
  cyc(1.6, 16, 'LeftShoulder', (p) => [0, 0, -0.04 - 0.05 * Math.max(0, sin(p))]), cyc(1.6, 16, 'RightShoulder', (p) => [0, 0, 0.04 + 0.05 * Math.max(0, -sin(p))]),
  cyc(1.6, 16, 'RightArm', (p) => [-0.5 + 0.04 * sin(p), 0.22, 0.12]), cyc(1.6, 16, 'RightForeArm', (p) => [-1.05, 0, 0]), still(1.6, 'RightHand', [0.1, 0, 0]),   // gun at low ready
  cyc(1.6, 16, 'LeftArm', (p) => [0.08 + 0.1 * sin(p), -0.05, -0.14]), cyc(1.6, 16, 'LeftForeArm', (p) => [-0.35 - 0.1 * Math.abs(sin(p)), 0, 0]), still(1.6, 'LeftHand', [0.2, 0, 0.1]), // loose free arm
]);
const Rest = new THREE.AnimationClip('Rest', 3.2, [ // menus: cocky hip-out pose, right hand on the hip, left arm loose
  ...stance(3.2, 0.008, 0.02), ...spineLean(3.2, -0.04, 0.03),
  cyc(3.2, 8, 'Neck', (p) => [0.02, -0.1, 0.06 + 0.02 * sin(p)]), cyc(3.2, 8, 'Head', (p) => [-0.06 + 0.02 * sin(p), -0.08, 0.06]),
  still(3.2, 'RightArm', [0.35, 0, -0.62]), still(3.2, 'RightForeArm', [-1.45, 0, 0]), still(3.2, 'RightHand', [0, 0, 0.3]),
  cyc(3.2, 8, 'LeftArm', (p) => [0.06 + 0.04 * sin(p), 0, 0.14]), still(3.2, 'LeftForeArm', [-0.3, 0, 0]), still(3.2, 'LeftHand', [0.1, 0, 0.1]),
]);
const Run = new THREE.AnimationClip('Run', 0.62, [ // bouncy sprint: big strides, arms pumping, chest twisting
  ...runLegs(0.62), ...spineLean(0.62, 0.16, 0.16),
  cyc(0.62, 16, 'Neck', () => [-0.08, 0, 0]), cyc(0.62, 16, 'Head', (p) => [-0.06 + 0.04 * Math.abs(cos(p)), 0, 0]),
  cyc(0.62, 16, 'LeftArm', (p) => [0.75 * sin(p) - 0.1, -0.08, -0.16]), cyc(0.62, 16, 'LeftForeArm', (p) => [-1.35 - 0.2 * sin(p), 0, 0]),
  cyc(0.62, 16, 'RightArm', (p) => [-0.45 - 0.35 * sin(p), 0.2, 0.14]), cyc(0.62, 16, 'RightForeArm', () => [-1.15, 0, 0]), still(0.62, 'RightHand', [0.1, 0, 0]),
]);
const Aim = new THREE.AnimationClip('Aim', 1.2, [...stance(1.2, 0.006, 0.01), ...aimArms(1.2)]);
const RunAim = new THREE.AnimationClip('RunAim', 0.62, [...runLegs(0.62), cyc(0.62, 16, 'Spine', (p) => [0.1, 0.12 * sin(p), 0]), ...aimArms(0.62)]);
const Victory = new THREE.AnimationClip('Victory', 1.4, [ // fist pumps overhead, gun on the hip, a little hop
  cyc(1.4, 16, 'Hips', (p) => [0.01, H0 - 0.02 + 0.03 * Math.max(0, sin(2 * p)), 0.01], true), cyc(1.4, 16, 'Hips', (p) => [0, 0.12, 0.05 * sin(p)]),
  cyc(1.4, 16, 'Spine', (p) => [-0.1, 0, 0.04 * sin(p)]), cyc(1.4, 16, 'Spine2', (p) => [-0.12, 0, 0]), cyc(1.4, 16, 'Head', (p) => [-0.22, 0, 0.06 * sin(p)]),
  cyc(1.4, 16, 'LeftArm', (p) => [-0.25, 0, 2.6 + 0.25 * sin(2 * p)]), cyc(1.4, 16, 'LeftForeArm', (p) => [-0.7 - 0.5 * Math.max(0, sin(2 * p)), 0, 0]), still(1.4, 'LeftHand', [0, 0, 0]),
  still(1.4, 'RightArm', [-0.3, 0.2, -0.2]), still(1.4, 'RightForeArm', [-1.3, 0, 0]),
  cyc(1.4, 16, 'LeftUpLeg', (p) => [-0.1, 0, 0.14]), cyc(1.4, 16, 'LeftLeg', (p) => [0.15 + 0.1 * Math.max(0, sin(2 * p)), 0, 0]),
  cyc(1.4, 16, 'RightUpLeg', (p) => [-0.05, 0.12, -0.16]), cyc(1.4, 16, 'RightLeg', (p) => [0.12 + 0.1 * Math.max(0, sin(2 * p)), 0, 0]), still(1.4, 'RightFoot', [-0.1, 0.25, 0.08]),
]);
void pos0;

new GLTFExporter().parse(root, (buf) => {
  const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  window.__glb = btoa(s); window.__stats = { bytes: b.length, tris: root.children.filter((m) => m.isMesh).reduce((n, m) => n + m.geometry.index.count / 3, 0) };
}, (e) => { window.__err = String(e); }, { binary: true, animations: [Idle, Rest, Run, Aim, RunAim, Victory] });
