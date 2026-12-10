// DEAD AIR: generates the original rigged convict base mesh (assets/models/convict_base.glb).
// Fully original geometry (CC0 for this project): slender 7.5-head street-runner, named bones (Mixamo-style names),
// named sub-meshes Skin / Face / Hair / Top / Sleeves / Bottom / Shoes, and Idle + Rest clips.
// Run: node tools/build-convict-base.cjs  (opens this page in headless Chromium and saves the .glb)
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
bone('Hips', null, V(0, 0.96, 0));
bone('Spine', 'Hips', V(0, 1.06, 0)); bone('Spine1', 'Spine', V(0, 1.18, 0)); bone('Spine2', 'Spine1', V(0, 1.31, 0.005));
bone('Neck', 'Spine2', V(0, 1.49, 0)); bone('Head', 'Neck', V(0, 1.585, 0.01)); bone('HeadTop_End', 'Head', V(0, 1.81, 0.01));
const SIDES = [['Left', 1], ['Right', -1]];
for (const [S, s] of SIDES) {
  bone(S + 'Shoulder', 'Spine2', V(s * 0.035, 1.44, 0)); bone(S + 'Arm', S + 'Shoulder', V(s * 0.175, 1.435, -0.005));
  bone(S + 'ForeArm', S + 'Arm', V(s * 0.212, 1.165, -0.012)); bone(S + 'Hand', S + 'ForeArm', V(s * 0.246, 0.92, 0.008));
  bone(S + 'HandEnd', S + 'Hand', V(s * 0.258, 0.75, 0.02));
  bone(S + 'UpLeg', 'Hips', V(s * 0.092, 0.93, 0)); bone(S + 'Leg', S + 'UpLeg', V(s * 0.098, 0.5, 0.005));
  bone(S + 'Foot', S + 'Leg', V(s * 0.1, 0.085, -0.02)); bone(S + 'ToeBase', S + 'Foot', V(s * 0.1, 0.022, 0.12)); bone(S + 'Toe_End', S + 'ToeBase', V(s * 0.1, 0.02, 0.2));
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
const torsoJ = [V(0, 0.82, 0), V(0, 1.06, 0), V(0, 1.18, 0), V(0, 1.31, 0), V(0, 1.49, 0), V(0, 1.6, 0)];
const torsoW = chainW(torsoJ, ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck'], (p, w) => {
  const sh = smooth(Math.abs(p.x), 0.09, 0.17) * smooth(p.y, 1.33, 1.45); mix(w, (p.x > 0 ? 'Left' : 'Right') + 'Shoulder', sh * 0.6);
  const leg = smooth(-p.y, -0.95, -0.86) * smooth(Math.abs(p.x), 0.03, 0.12); mix(w, (p.x > 0 ? 'Left' : 'Right') + 'UpLeg', leg * 0.45);
});
const neckW = chainW([V(0, 1.46, 0), V(0, 1.585, 0.01), V(0, 1.82, 0.01)], ['Neck', 'Head']);
const headW = (p) => (p.y < 1.585 ? { Head: smooth(p.y, 1.53, 1.585) * 0.5 + 0.5, Neck: 1 - (smooth(p.y, 1.53, 1.585) * 0.5 + 0.5) } : { Head: 1 });
const sideOf = (p) => (p.x > 0 ? 'Left' : 'Right');
const armW = (S) => { const j = ['Arm', 'ForeArm', 'Hand', 'HandEnd'].map((n) => J[S + n].w); return chainW([j[0].clone().add(V(0, 0.04, 0)), j[1], j[2], j[3]], [S + 'Arm', S + 'ForeArm', S + 'Hand'], (p, w) => mix(w, S + 'Shoulder', smooth(p.y, 1.39, 1.47) * 0.35)); };
const legW = (S) => chainW([J[S + 'UpLeg'].w.clone().add(V(0, 0.08, 0)), J[S + 'Leg'].w, J[S + 'Foot'].w, J[S + 'Foot'].w.clone().add(V(0, -0.1, 0))], [S + 'UpLeg', S + 'Leg', S + 'Foot'], (p, w) => mix(w, 'Hips', smooth(p.y, 0.86, 0.95) * 0.4));
const footW = (S) => chainW([J[S + 'Foot'].w.clone().add(V(0, 0, -0.1)), J[S + 'ToeBase'].w, J[S + 'Toe_End'].w], [S + 'Foot', S + 'ToeBase'], (p, w) => mix(w, S + 'Leg', smooth(p.y, 0.09, 0.14) * 0.6));

// ---------- body shapes ----------
const K = (x, y, z, rx, f, b) => ({ p: V(x, y, z), rx, f, b });
const torsoKeys = [K(0, 0.82, -0.005, 0.07, 0.05, 0.06), K(0, 0.88, -0.008, 0.152, 0.09, 0.108), K(0, 0.96, -0.004, 0.158, 0.092, 0.102),
  K(0, 1.04, 0, 0.128, 0.084, 0.084), K(0, 1.12, 0.002, 0.131, 0.09, 0.084), K(0, 1.22, 0.004, 0.147, 0.1, 0.09), K(0, 1.32, 0.008, 0.157, 0.108, 0.094),
  K(0, 1.4, 0.004, 0.164, 0.098, 0.09), K(0, 1.46, -0.004, 0.148, 0.074, 0.08), K(0, 1.51, 0, 0.066, 0.05, 0.054)];
const sliceKeys = (keys, y0, y1) => keys.filter((k) => k.p.y >= y0 - 1e-6 && k.p.y <= y1 + 1e-6);
const neckKeys = [K(0, 1.46, 0, 0.056, 0.052, 0.056), K(0, 1.53, 0.004, 0.05, 0.048, 0.05), K(0, 1.6, 0.008, 0.047, 0.045, 0.048)];
const armKeys = (S, s) => { const A = J[S + 'Arm'].w, E = J[S + 'ForeArm'].w, H = J[S + 'Hand'].w, L = (a, b, t) => a.clone().lerp(b, t);
  return { upper: [K(A.x - s * 0.01, A.y + 0.03, A.z, 0.054, 0.056, 0.056), ...[0.3, 0.6].map((t, i) => { const p = L(A, E, t); return K(p.x, p.y, p.z, [0.05, 0.046][i], [0.052, 0.05][i], [0.05, 0.045][i]); }), K(E.x, E.y, E.z, 0.037, 0.037, 0.04)],
    fore: [K(E.x, E.y, E.z, 0.037, 0.037, 0.04), ...[0.2, 0.55].map((t, i) => { const p = L(E, H, t); return K(p.x, p.y, p.z, [0.043, 0.036][i], [0.04, 0.034][i], [0.04, 0.033][i]); }), K(H.x, H.y + 0.01, H.z, 0.027, 0.021, 0.021)] }; };
const legKeys = (S, s) => { const x = (y) => s * (0.092 + (0.93 - y) * 0.014); return [K(x(0.95), 0.95, 0, 0.088, 0.09, 0.1), K(x(0.82), 0.82, 0.004, 0.08, 0.084, 0.086), K(x(0.66), 0.66, 0.008, 0.066, 0.068, 0.066),
  K(x(0.52), 0.52, 0.012, 0.05, 0.056, 0.048), K(x(0.44), 0.44, 0.006, 0.051, 0.048, 0.06), K(x(0.34), 0.34, 0, 0.054, 0.046, 0.07), K(x(0.22), 0.22, -0.008, 0.041, 0.038, 0.046), K(x(0.11), 0.11, -0.014, 0.031, 0.034, 0.034), K(x(0.07), 0.07, -0.016, 0.03, 0.033, 0.033)]; };
const shoeKeys = (s) => { const x = s * 0.1; return [K(x, 0.06, -0.085, 0.034, 0.035, 0.03), K(x, 0.07, -0.05, 0.044, 0.06, 0.058), K(x, 0.065, 0.02, 0.048, 0.052, 0.054), K(x, 0.05, 0.1, 0.047, 0.036, 0.04), K(x, 0.042, 0.165, 0.04, 0.026, 0.032), K(x, 0.04, 0.205, 0.018, 0.012, 0.02)]; };
const handKeys = (S, s) => { const H = J[S + 'Hand'].w, E = J[S + 'HandEnd'].w, L = (t) => H.clone().lerp(E, t); return [K(H.x, H.y + 0.01, H.z, 0.022, 0.02, 0.02), K(L(0.25).x, L(0.25).y, L(0.25).z, 0.04, 0.018, 0.017), K(L(0.55).x, L(0.55).y, L(0.55).z, 0.042, 0.016, 0.016), K(L(0.85).x, L(0.85).y, L(0.85).z, 0.032, 0.012, 0.012), K(E.x, E.y, E.z, 0.01, 0.008, 0.008)]; };

// head: an ellipsoid with sculpted planes (brow ridge, eye sockets, nose, cheekbones, jaw taper, chin, lips)
const HC = V(0, 1.685, 0.012), HR = V(0.092, 0.118, 0.106);
const gs = (x, y, sx, sy) => Math.exp(-((x / sx) ** 2 + (y / sy) ** 2));
const sculpt = (l) => {
  const fr = smooth(l.z, 0.0, 0.07);                                                                   // front of the face only
  if (l.y < 0) { const t = Math.min(1, -l.y / HR.y); l.x *= 1 - 0.3 * t ** 1.6; if (l.z < 0) l.z *= 1 - 0.25 * t; else l.z += 0.012 * t * fr; } // jaw taper, chin forward
  if (l.y > 0.04) l.z *= 1 + 0.04 * smooth(l.y, 0.04, 0.1);                                           // fuller cranium
  l.z += fr * (0.009 * gs(l.x, l.y - 0.012, 0.06, 0.012)                                               // brow ridge
    - 0.011 * (gs(Math.abs(l.x) - 0.034, l.y + 0.012, 0.017, 0.013))                                   // eye sockets
    + 0.024 * gs(l.x, l.y + 0.03, 0.011 + 0.006 * smooth(-l.y, 0.0, 0.05), 0.022)                       // nose (wider at the base)
    + 0.006 * gs(l.x, l.y + 0.062, 0.02, 0.006)                                                        // lips
    + 0.007 * gs(l.x, l.y + 0.095, 0.022, 0.012));                                                     // chin
  l.x += Math.sign(l.x) * 0.006 * fr * gs(Math.abs(l.x) - 0.06, l.y + 0.03, 0.02, 0.02);               // cheekbones
};
const FACE = { cx: 0, cy: 1.666, w: 0.155, h: 0.126 };
const faceUV = (w) => [0.5 + (w.x - FACE.cx) / FACE.w, 0.5 + (w.y - FACE.cy) / FACE.h];

const skinParts = [], topParts = [], sleeveParts = [], bottomParts = [], shoeParts = [];
skinParts.push(sweep(torsoKeys, torsoW), sweep(neckKeys, neckW, { cap: [false, false] }));
skinParts.push(blob(HC, HR, headW, { fn: sculpt }));
for (const [S, s] of SIDES) {
  skinParts.push(blob(V(s * 0.09, 1.675, -0.004), V(0.011, 0.028, 0.019), () => ({ Head: 1 }), { seg: [12, 10] })); // ears
  const ak = armKeys(S, s), aw = armW(S);
  skinParts.push(sweep(ak.upper, aw, { cap: [true, false] }), sweep(ak.fore, aw, { cap: [false, false] }), sweep(handKeys(S, s), aw, { ref: V(0, 0, 1), seg: 16 }));
  const thumbW = () => ({ [S + 'Hand']: 1 }), H = J[S + 'Hand'].w;
  skinParts.push(sweep([K(H.x, H.y - 0.01, H.z + 0.02, 0.013, 0.012, 0.012), K(H.x + s * 0.004, H.y - 0.05, H.z + 0.045, 0.012, 0.011, 0.011), K(H.x + s * 0.006, H.y - 0.075, H.z + 0.055, 0.008, 0.008, 0.008)], thumbW, { seg: 10 }));
  skinParts.push(sweep(legKeys(S, s), legW(S)));
  topParts.push(sweep(ak.upper.slice(0, 3), aw, { inflate: 0.012, cap: [true, false] }));
  sleeveParts.push(sweep([ak.upper[2], ...ak.fore.slice(0, 3)], aw, { inflate: 0.01, cap: [false, false] }));
  bottomParts.push(sweep(legKeys(S, s), legW(S), { inflate: 0.014, cap: [false, false] }));
  shoeParts.push(sweep(shoeKeys(s), footW(S), { seg: 18 }));
}
topParts.push(sweep(sliceKeys(torsoKeys, 1.04, 1.51), torsoW, { inflate: 0.012, cap: [false, false] }));
bottomParts.push(sweep(sliceKeys(torsoKeys, 0.82, 1.12), torsoW, { inflate: 0.013, cap: [true, false] }));
const faceGeo = blob(HC, HR, headW, { fn: (l) => { sculpt(l); l.multiplyScalar(1.004); }, keep: (c) => c.z > 0.03 && Math.abs((c.x) / FACE.w) < 0.55 && Math.abs((c.y + HC.y - FACE.cy) / FACE.h) < 0.55, uvFn: (w) => faceUV(w) });
const hairGeo = blob(HC, HR.clone().multiplyScalar(1.07), headW, { fn: (l) => { const k = l.clone().multiplyScalar(1 / 1.07); sculpt(k); l.copy(k.multiplyScalar(1.07)); },
  keep: (c) => c.y > 0.012 + 0.03 * Math.max(0, c.z / HR.z) - 0.07 * Math.max(0, -c.z / HR.z) - 0.02 * smooth(Math.abs(c.x), 0.06, 0.1) });

// ---------- assemble ----------
const root = new THREE.Group(); root.name = 'ConvictBase';
root.add(J.Hips.b); root.updateMatrixWorld(true); skeleton.calculateInverses();
const mat = (name, color) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8 }); m.name = name; return m; };
const sub = (name, parts, color) => { const g = parts.length > 1 ? mergeGeometries(parts.map((p) => p.index ? p : p), false) : parts[0]; const m = new THREE.SkinnedMesh(g, mat(name, color)); m.name = name; root.add(m); m.bind(skeleton); return m; };
sub('Skin', skinParts, 0xc08a68); sub('Face', [faceGeo], 0xffffff); sub('Hair', [hairGeo], 0x221a18);
sub('Top', topParts, 0x5a6070); sub('Sleeves', sleeveParts, 0x5a6070); sub('Bottom', bottomParts, 0x3a3e30); sub('Shoes', shoeParts, 0x24201c);

// ---------- animation: combat-ready idle + relaxed rest ----------
const q = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));
const track = (b, frames) => new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, frames.map((f) => f[0]), frames.flatMap((f) => q(...f.slice(1)).toArray()));
const T = [0, 0.6, 1.2, 1.8, 2.4];
const idle = new THREE.AnimationClip('Idle', 2.4, [
  new THREE.VectorKeyframeTrack('Hips.position', T, T.flatMap((t) => [0.008, 0.945 - 0.008 * Math.sin((t / 2.4) * Math.PI * 2) ** 2, 0.01])), // knee bounce
  track('Hips', T.map((t) => [t, 0, 0.12, 0.035])),                                                     // weight on the left leg, bladed stance
  track('Spine', T.map((t) => [t, 0.03, -0.06, -0.02])),
  track('Spine1', T.map((t) => [t, 0.02 - 0.012 * Math.sin((t / 2.4) * Math.PI * 2), -0.04, -0.015])),   // breathing
  track('Spine2', T.map((t) => [t, -0.02 - 0.02 * Math.sin((t / 2.4) * Math.PI * 2), -0.03, -0.01])),
  track('Neck', T.map((t) => [t, 0.06, 0.05, 0.01])), track('Head', T.map((t) => [t, 0.02 + 0.01 * Math.sin((t / 2.4) * Math.PI * 4), 0.04, 0.02])),
  track('LeftShoulder', T.map((t) => [t, 0, 0, -0.06])), track('RightShoulder', T.map((t) => [t, 0, 0, 0.04])),
  track('LeftArm', T.map((t) => [t, -0.38, -0.42, 0.06])), track('LeftForeArm', T.map((t) => [t, -1.78 + 0.04 * Math.sin((t / 2.4) * Math.PI * 2), 0, 0])), track('LeftHand', T.map((t) => [t, 0.2, 0, 0])), // lead guard, higher
  track('RightArm', T.map((t) => [t, -0.26, 0.46, -0.06])), track('RightForeArm', T.map((t) => [t, -1.58, 0, 0])), track('RightHand', T.map((t) => [t, 0.15, 0, 0])), // rear guard, relaxed
  track('LeftUpLeg', T.map((t) => [t, -0.22 - 0.03 * Math.sin((t / 2.4) * Math.PI * 2) ** 2, 0, -0.06])), track('LeftLeg', T.map((t) => [t, 0.2 + 0.06 * Math.sin((t / 2.4) * Math.PI * 2) ** 2, 0, 0])), track('LeftFoot', T.map((t) => [t, 0.02, -0.1, 0.03])),
  track('RightUpLeg', T.map((t) => [t, 0.08 - 0.03 * Math.sin((t / 2.4) * Math.PI * 2) ** 2, 0.12, 0.06])), track('RightLeg', T.map((t) => [t, 0.22 + 0.06 * Math.sin((t / 2.4) * Math.PI * 2) ** 2, 0, 0])), track('RightFoot', T.map((t) => [t, -0.28, 0.25, -0.03])),
]);
const rest = new THREE.AnimationClip('Rest', 3.2, [ // relaxed contrapposto for menus and mugshots
  new THREE.VectorKeyframeTrack('Hips.position', [0, 1.6, 3.2], [0.01, 0.958, 0, 0.01, 0.955, 0, 0.01, 0.958, 0]),
  track('Hips', [[0, 0, 0, 0.04], [3.2, 0, 0, 0.04]]), track('Spine1', [[0, 0, 0, -0.035], [1.6, -0.015, 0, -0.035], [3.2, 0, 0, -0.035]]), track('Neck', [[0, 0.04, 0, 0.02], [3.2, 0.04, 0, 0.02]]),
  track('LeftArm', [[0, 0.04, 0, -0.08], [3.2, 0.04, 0, -0.08]]), track('LeftForeArm', [[0, -0.25, 0, 0], [3.2, -0.25, 0, 0]]),
  track('RightArm', [[0, 0.06, 0, 0.06], [3.2, 0.06, 0, 0.06]]), track('RightForeArm', [[0, -0.18, 0, 0], [3.2, -0.18, 0, 0]]),
  track('LeftUpLeg', [[0, 0, 0, -0.04], [3.2, 0, 0, -0.04]]), track('RightUpLeg', [[0, -0.1, 0.08, 0.08], [3.2, -0.1, 0.08, 0.08]]), track('RightLeg', [[0, 0.2, 0, 0], [3.2, 0.2, 0, 0]]), track('RightFoot', [[0, -0.08, 0.1, 0], [3.2, -0.08, 0.1, 0]]),
]);

new GLTFExporter().parse(root, (buf) => {
  const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  window.__glb = btoa(s); window.__stats = { bytes: b.length, tris: root.children.filter((m) => m.isMesh).reduce((n, m) => n + m.geometry.index.count / 3, 0) };
}, (e) => { window.__err = String(e); }, { binary: true, animations: [idle, rest] });
