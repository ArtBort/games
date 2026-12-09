// DUSTLINE — 1v1 arena shooter prototype (vs bot).
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/addons/RoundedBoxGeometry.js';

// ---------- Config ----------
const ARENA = 22;              // half-size of the square arena
const WALL_H = 4.5;
const PLAYER_R = 0.4;
const EYE_STAND = 1.6, EYE_CROUCH = 1.05;
const MAG = 30, RELOAD_TIME = 2.0, FIRE_GAP = 0.105;
const DMG_BODY = 24, DMG_HEAD = 80;
const WINS_NEEDED = 2;
const MAX_HP = 150;
const DIFF = {
  easy:   { react: 0.75, hit: 0.22, gap: 0.16, speed: 3.2 },
  normal: { react: 0.45, hit: 0.34, gap: 0.13, speed: 3.8 },
  hard:   { react: 0.25, hit: 0.48, gap: 0.11, speed: 4.4 },
};
const BOT_DMG = 13;

// ---------- Renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
const IS_TOUCH = matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch');
renderer.setPixelRatio(Math.min(devicePixelRatio, IS_TOUCH ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.BasicShadowMap; // hard-edged shadows suit the cel look
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d0a14); // indoors: the roof and hall walls close everything in
scene.fog = new THREE.Fog(0x1a1426, 40, 95); // haze

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 300);
camera.rotation.order = 'YXZ';
scene.add(camera);

scene.add(new THREE.HemisphereLight(0xb8a8d8, 0x2a2238, 1.0));
const sun = new THREE.DirectionalLight(0xfff2dc, 1.9); // overhead house lights
sun.position.set(6, 30, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 80 });
sun.shadow.bias = -0.001;
scene.add(sun);

// ---------- Cel shading ----------
const steps = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]), 3, 1);
steps.minFilter = steps.magFilter = THREE.NearestFilter; steps.needsUpdate = true;
const toon = (color, map) => new THREE.MeshToonMaterial({ color, map: map || null, gradientMap: steps });
const INK = new THREE.MeshBasicMaterial({ color: 0x14101e, side: THREE.BackSide });
const noRay = () => {};
// Inverted-hull outline: a slightly bigger black copy drawn on its back faces.
function outline(mesh, t = 0.035) {
  mesh.geometry.computeBoundingBox();
  const s = new THREE.Vector3(); mesh.geometry.boundingBox.getSize(s);
  const o = new THREE.Mesh(mesh.geometry, INK);
  o.scale.set((s.x + 2 * t) / s.x, (s.y + 2 * t) / s.y, (s.z + 2 * t) / s.z);
  o.raycast = noRay;
  mesh.add(o);
  return mesh;
}

// ---------- Procedural textures (original street art) ----------
const PAL = ['#ff2e93', '#20e3b2', '#ffe600', '#7a5cff', '#ff7a1a', '#28b4ff', '#b6ff2e'];
const pick = (a) => a[(Math.random() * a.length) | 0];
const redrawables = [];
// Repaint canvas text once the Bangers font has loaded (canvas text uses a fallback until then).
document.fonts?.load('900 40px "Bangers"').then(() => redrawables.forEach((f) => f())).catch(() => {});
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  redrawables.push(() => { const g = c.getContext('2d'); g.clearRect(0, 0, w, h); draw(g, w, h); t.needsUpdate = true; });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
// Realistic street surfaces, still drawn flat so they sit well with the cel shading.
function grime(g, w, h, amount = 0.25) { // darker toward the floor, plus stains
  const gr = g.createLinearGradient(0, h * 0.5, 0, h);
  gr.addColorStop(0, 'rgba(20,16,30,0)'); gr.addColorStop(1, `rgba(20,16,30,${amount})`);
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 6; i++) {
    g.fillStyle = `rgba(30,24,20,${0.05 + Math.random() * 0.08})`;
    g.beginPath(); g.ellipse(Math.random() * w, Math.random() * h, 10 + Math.random() * 40, 6 + Math.random() * 20, 0, 0, Math.PI * 2); g.fill();
  }
}
function bricks(g, w, h, base) {
  g.fillStyle = '#8c8478'; g.fillRect(0, 0, w, h); // mortar
  const bw = 32, bh = 14;
  for (let row = 0; row * bh < h; row++) for (let col = -1; col * bw < w; col++) {
    const x = col * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
    const c = new THREE.Color(base).offsetHSL((Math.random() - 0.5) * 0.02, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08);
    g.fillStyle = '#' + c.getHexString(); g.fillRect(x + 1.5, y + 1.5, bw - 3, bh - 3);
  }
  grime(g, w, h, 0.35);
}
const tex = {
  ground: canvasTex(256, 256, (g, w, h) => { // worn asphalt
    g.fillStyle = '#4a4752'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1400; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.1)'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    g.strokeStyle = 'rgba(20,16,30,0.5)'; g.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) { g.beginPath(); let x = Math.random() * w, y = Math.random() * h; g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (Math.random() - 0.5) * 40; y += (Math.random() - 0.5) * 40; g.lineTo(x, y); } g.stroke(); } // cracks
    for (let i = 0; i < 3; i++) { g.fillStyle = 'rgba(10,8,14,0.18)'; g.beginPath(); g.ellipse(Math.random() * w, Math.random() * h, 20 + Math.random() * 30, 10 + Math.random() * 20, Math.random(), 0, Math.PI * 2); g.fill(); } // oil stains
  }),
  wood: canvasTex(128, 128, (g, w, h) => { // pallet-wood crate
    g.fillStyle = '#a77a4a'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 21) { g.fillStyle = `rgba(60,36,16,${0.15 + Math.random() * 0.15})`; g.fillRect(0, y, w, 2); }
    for (let i = 0; i < 30; i++) { g.fillStyle = 'rgba(60,36,16,0.12)'; g.fillRect(0, Math.random() * h, w, 1); }
    g.fillStyle = 'rgba(30,20,10,0.6)'; for (const [x, y] of [[8, 8], [w - 12, 8], [8, h - 12], [w - 12, h - 12]]) g.fillRect(x, y, 4, 4); // nails
  }),
  concrete: canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#a9a6a0'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)'; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    g.strokeStyle = 'rgba(0,0,0,0.15)'; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2); // form joints
    g.fillStyle = 'rgba(0,0,0,0.18)'; for (let x = 32; x < w; x += 64) for (let y = 32; y < h; y += 64) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); } // tie holes
    grime(g, w, h, 0.3);
  }),
};
tex.ground.repeat.set(30, 30);
const wallTexes = ['#8a3b2c', '#7a4a3a', '#6e5a52'].map((c) => canvasTex(512, 256, (g, w, h) => bricks(g, w, h, c)));
const contTexes = ['#a8442a', '#2f5d8a', '#3f6b45'].map((base) => canvasTex(512, 256, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 24) { g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x, 0, 7, h); g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(x + 8, 0, 3, h); } // corrugation
  for (let i = 0; i < 14; i++) { g.fillStyle = `rgba(110,52,20,${0.15 + Math.random() * 0.25})`; const x = Math.random() * w, y = Math.random() * h * 0.6; g.fillRect(x, y, 2 + Math.random() * 3, 20 + Math.random() * 70); } // rust streaks
  g.font = 'bold 22px monospace'; g.fillStyle = 'rgba(255,255,255,0.85)';
  g.fillText(`DSTU ${100000 + ((Math.random() * 899999) | 0)} 2`, 22, 40); g.font = 'bold 14px monospace'; g.fillText('22G1   MAX GROSS 30,480 KG', 22, 62);
  grime(g, w, h, 0.3);
}));


// ---------- Arena ----------
const solids = [];      // meshes bullets collide with
const colliders = [];   // AABBs for movement {minX,maxX,minZ,maxZ,h}

const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), toon(0xffffff, tex.ground));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
scene.add(ground); solids.push(ground);
// painted arena markings
{
  const ring = new THREE.Mesh(new THREE.RingGeometry(5, 5.4, 48), new THREE.MeshBasicMaterial({ color: 0xf2f2f2, transparent: true, opacity: 0.45 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; scene.add(ring);
  for (const z of [-19, 19]) {
    const pad = new THREE.Mesh(new THREE.CircleGeometry(1.4, 32), new THREE.MeshBasicMaterial({ color: z < 0 ? 0xf2f2f2 : 0xffd400, transparent: true, opacity: 0.5 }));
    pad.rotation.x = -Math.PI / 2; pad.position.set(0, 0.01, z); scene.add(pad);
  }
}

let boxN = 0;
// Concrete "jersey" barrier: wide base tapering to a narrow top, with soft bevels.
function jerseyBarrier(w, d, h, mat) {
  const long = Math.max(w, d), t = Math.min(w, d);
  const sh = new THREE.Shape();
  sh.moveTo(-t / 2, 0); sh.lineTo(t / 2, 0); sh.lineTo(t / 2, 0.12 * h); sh.lineTo(0.2 * t, 0.38 * h);
  sh.lineTo(0.14 * t, h - 0.04); sh.lineTo(-0.14 * t, h - 0.04); sh.lineTo(-0.2 * t, 0.38 * h); sh.lineTo(-t / 2, 0.12 * h); sh.closePath();
  const geo = new THREE.ExtrudeGeometry(sh, { depth: long - 0.08, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 3 });
  geo.translate(0, 0, -(long - 0.08) / 2);
  if (w > d) geo.rotateY(Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  // hazard stripes along the top
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(w > d ? long - 0.2 : 0.3 * t, 0.1, w > d ? 0.3 * t : long - 0.2), toon(0x14101e));
  stripe.position.y = h - 0.02; m.add(stripe);
  return m;
}
// Corrugated ribs, end doors with lock bars.
function containerDetail(m, w, d, h) {
  const rib = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18 }), longX = w > d, len = Math.max(w, d), thick = Math.min(w, d);
  for (let u = -len / 2 + 0.4; u <= len / 2 - 0.4; u += 0.55) for (const side of [-1, 1]) {
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, h - 0.3, 6), rib);
    r.position.set(longX ? u : side * (thick / 2 + 0.01), 0, longX ? side * (thick / 2 + 0.01) : u); m.add(r);
  }
  for (const end of [-1, 1]) for (const k of [-0.6, -0.2, 0.2, 0.6]) {
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, h - 0.4, 8), toon(0xdddddd));
    const off = k * thick * 0.8;
    bar.position.set(longX ? end * (len / 2 + 0.03) : off, 0, longX ? off : end * (len / 2 + 0.03)); m.add(bar);
  }
}
// Plank lines and corner posts.
function crateDetail(m, w, d, h) {
  const post = toon(0xb3700f);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const p = new THREE.Mesh(new RoundedBoxGeometry(0.14, h + 0.02, 0.14, 2, 0.04), post);
    p.position.set(sx * (w / 2 - 0.05), 0, sz * (d / 2 - 0.05)); m.add(p);
  }
}
// Small props that also block movement and bullets.
function addProp(mesh, x, z, r, h) {
  mesh.position.set(x, 0, z); mesh.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  scene.add(mesh); solids.push(mesh);
  colliders.push({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r, h });
}
function barrel(color) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 1.05, 20), toon(color)); body.position.y = 0.525; outline(body, 0.03); g.add(body);
  for (const y of [0.2, 0.52, 0.85]) { const rim = new THREE.Mesh(new THREE.TorusGeometry(0.365, 0.025, 6, 24).rotateX(Math.PI / 2), toon(0x14101e)); rim.position.y = y; g.add(rim); }
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.02, 20), toon(0x2f2a44)); lid.position.y = 1.06; g.add(lid);
  return g;
}
function tireStack(n) {
  const g = new THREE.Group();
  for (let i = 0; i < n; i++) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.17, 10, 24).rotateX(Math.PI / 2), toon(i % 2 ? 0x1c1a22 : 0x26232e));
    t.position.y = 0.17 + i * 0.32; t.rotation.y = i; outline(t, 0.02); g.add(t);
  }
  return g;
}
function cone() {
  const g = new THREE.Group();
  const c = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.6, 16), toon(0xff7a1a)); c.position.y = 0.34; outline(c, 0.02); g.add(c);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.1, 16), toon(0xffffff)); band.position.y = 0.36; g.add(band);
  const base = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.06, 0.46, 2, 0.02), toon(0xff7a1a)); base.position.y = 0.03; g.add(base);
  return g;
}
function addBox(x, z, w, d, h, kind) {
  let mat;
  if (kind === 'container') {
    const t = contTexes[boxN % 3].clone(); t.needsUpdate = true; t.repeat.set(Math.max(1, Math.round(Math.max(w, d) / 5)), 1);
    mat = toon(0xffffff, t);
  } else if (kind === 'crate') {
    mat = toon(0xffffff, tex.wood);
  } else if (kind === 'barrier') {
    const t = tex.concrete.clone(); t.needsUpdate = true; t.repeat.set(Math.max(w, d) / 3, 1);
    mat = toon(0xffffff, t);
  } else {
    const centre = w < 4 && d < 4;
    const t = (centre ? tex.concrete : wallTexes[boxN % wallTexes.length]).clone(); t.needsUpdate = true;
    if (centre) t.repeat.set(1, 1); else t.repeat.set(Math.max(1, Math.round(Math.max(w, d) / 4)), 2);
    mat = toon(0xffffff, t);
  }
  boxN++;
  let m;
  if (kind === 'barrier') m = jerseyBarrier(w, d, h, mat);
  else {
    const r = kind === 'wall' ? 0.18 : kind === 'container' ? 0.1 : 0.07;
    m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), mat);
    m.position.set(x, h / 2, z);
  }
  m.position.x = x; m.position.z = z;
  m.castShadow = m.receiveShadow = true;
  outline(m, 0.05);
  scene.add(m); solids.push(m);
  if (kind === 'container') containerDetail(m, w, d, h);
  if (kind === 'crate') crateDetail(m, w, d, h);
  colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, h });
  return m;
}

// Perimeter walls
addBox(0, -ARENA - 0.5, ARENA * 2 + 2, 1, WALL_H, 'wall');
addBox(0, ARENA + 0.5, ARENA * 2 + 2, 1, WALL_H, 'wall');
addBox(-ARENA - 0.5, 0, 1, ARENA * 2, WALL_H, 'wall');
addBox(ARENA + 0.5, 0, 1, ARENA * 2, WALL_H, 'wall');

// Point-symmetric cover layout (fair for both spawns)
const half = [
  [0, -14, 6, 1, 1.1, 'barrier'],
  [-10, -14, 2.4, 6, 2.6, 'container'],
  [10, -9, 6, 2.4, 2.6, 'container'],
  [-4, -7, 1.4, 1.4, 1.4, 'crate'],
  [-2.6, -7.4, 1.2, 1.2, 1.2, 'crate'],
  [5, -3.5, 1.4, 1.4, 1.4, 'crate'],
  [-15, -3, 1.2, 5, 1.1, 'barrier'],
  [16, -17, 1.4, 1.4, 1.4, 'crate'],
  [-17, -18, 1.4, 1.4, 1.4, 'crate'],
  [8, -18, 1, 3.5, 1.1, 'barrier'],
];
for (const [x, z, w, d, h, k] of half) { addBox(x, z, w, d, h, k); addBox(-x, -z, w, d, h, k); }
addBox(0, 0, 3, 3, 3.2, 'wall'); // centre block
// Props (point-symmetric, so both spawns stay fair)
for (const sgn of [1, -1]) {
  addProp(barrel(0x2f5d8a), sgn * 12, sgn * -14, 0.38, 1.05);
  addProp(barrel(0xa8442a), sgn * 12.8, sgn * -14.6, 0.38, 1.05);
  addProp(barrel(0x3f6b45), sgn * -6, sgn * -17.5, 0.38, 1.05);
  addProp(tireStack(4), sgn * 20.3, sgn * -20.3, 0.6, 1.3);
  addProp(tireStack(3), sgn * -20.3, sgn * -20.3, 0.6, 1.0);
  for (const [cx, cz] of [[3.6, -14.8], [-3.6, -14.8], [-15.2, 0]]) { const c = cone(); c.position.set(sgn * cx, 0, sgn * cz); c.rotation.y = Math.random(); scene.add(c); }
}
// Rounded pillars along the perimeter walls
for (let u = -ARENA; u <= ARENA; u += 8.8) for (const [px, pz] of [[u, -ARENA - 0.5], [u, ARENA + 0.5], [-ARENA - 0.5, u], [ARENA + 0.5, u]]) {
  if (Math.abs(px) > ARENA && Math.abs(u) < 3) continue; // leave the announcer side clear
  const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.6, WALL_H + 0.3, 20), toon(0x9a968f)); pil.position.set(px, (WALL_H + 0.3) / 2, pz);
  pil.castShadow = true; outline(pil, 0.04); scene.add(pil);
  const capb = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), toon(0x4a4655)); capb.position.y = (WALL_H + 0.3) / 2; outline(capb, 0.03); pil.add(capb);
}

const SPAWNS = [{ x: 0, z: -19, yaw: Math.PI }, { x: 0, z: 19, yaw: 0 }];

// ---------- Urban street: shopfronts, doors, windows, signs on the inner faces of the perimeter ----------
{
  const ink = toon(0x14101e), white = toon(0xf2f2f2), grey = toon(0xb8b8c8);
  const glassDark = new THREE.MeshBasicMaterial({ color: 0x2a3c8e }), glassLit = new THREE.MeshBasicMaterial({ color: 0xffe98a });
  const rb = (w, h, d, r = 0.04) => new RoundedBoxGeometry(w, h, d, 2, r);
  const put = (parent, geo, mat, x, y, z, line = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; if (line) outline(m, line); parent.add(m); return m; };
  function door(g, x) {
    const col = toon(pick([0xff2e93, 0x20e3b2, 0x7a5cff, 0xff7a1a]));
    put(g, rb(1.45, 2.55, 0.16), ink, x, 1.27, 0.08, 0.02);                  // frame
    put(g, rb(1.15, 2.3, 0.1, 0.03), col, x, 1.2, 0.16);                    // panel
    put(g, new THREE.PlaneGeometry(0.55, 0.45), glassDark, x, 1.85, 0.215); // door window
    put(g, new THREE.SphereGeometry(0.05, 10, 8), toon(0xffe600), x + 0.42, 1.15, 0.24); // knob
    put(g, rb(1.7, 0.14, 0.55, 0.03), grey, x, 0.07, 0.3, 0.015);          // step
    put(g, new THREE.CylinderGeometry(0.22, 0.22, 0.1, 16, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI), ink, x, 2.75, 0.12); // lamp hood
    put(g, new THREE.SphereGeometry(0.1, 10, 8), new THREE.MeshBasicMaterial({ color: 0xfff3a0 }), x, 2.66, 0.14); // bulb
  }
  function windowUnit(g, x, y, w, h, opts = {}) {
    put(g, rb(w + 0.22, h + 0.22, 0.14), white, x, y, 0.07, 0.02);
    put(g, new THREE.PlaneGeometry(w, h), Math.random() < 0.4 ? glassLit : glassDark, x, y, 0.145);
    put(g, new THREE.BoxGeometry(0.05, h, 0.04), white, x, y, 0.16);           // mullions
    put(g, new THREE.BoxGeometry(w, 0.05, 0.04), white, x, y + h * 0.1, 0.16);
    put(g, rb(w + 0.45, 0.09, 0.26, 0.02), white, x, y - h / 2 - 0.14, 0.13, 0.012); // sill
    if (opts.shutters) for (const sx of [-1, 1]) put(g, rb(w * 0.45, h + 0.1, 0.06, 0.02), toon(opts.shutters), x + sx * (w / 2 + w * 0.25 + 0.12), y, 0.1, 0.012);
    if (opts.ac) { const ac = put(g, rb(0.8, 0.5, 0.45, 0.06), grey, x + w * 0.2, y - h / 2 - 0.55, 0.22, 0.015); put(ac, new THREE.CircleGeometry(0.17, 16), ink, 0.12, 0, 0.226); }
    if (opts.plant) for (let i = 0; i < 3; i++) put(g, new THREE.SphereGeometry(0.13, 10, 8), toon(0x3dbb5a), x - w / 3 + i * (w / 3), y - h / 2 - 0.02, 0.22, 0.01);
  }
  function awning(g, x, w, color) {
    const t = canvasTex(256, 32, (c, cw, ch) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#ffffff' : color; c.fillRect(i * cw / 8, 0, cw / 8, ch); } });
    const a = put(g, new THREE.CylinderGeometry(0.55, 0.55, w, 20, 1, true, 0, Math.PI / 2).rotateZ(Math.PI / 2), new THREE.MeshToonMaterial({ map: t, gradientMap: steps, side: THREE.DoubleSide }), x, 2.75, 0.0);
    a.rotation.x = Math.PI; a.position.z = 0.02;
  }
  function sign(g, x, y, text, color) {
    put(g, rb(2.4, 0.62, 0.16, 0.06), ink, x, y, 0.08, 0.02);
    put(g, new THREE.PlaneGeometry(2.2, 0.5), new THREE.MeshBasicMaterial({ transparent: true, map: canvasTex(512, 116, (c, w, h) => {
      c.font = '900 92px "Bangers", Impact, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.shadowColor = color; c.shadowBlur = 18; c.fillStyle = color; c.fillText(text, w / 2, h / 2 + 4); c.shadowBlur = 0; c.fillStyle = '#fff'; c.globalAlpha = 0.5; c.fillText(text, w / 2, h / 2 + 4);
    }) }), x, y, 0.17);
  }
  const NAMES = ['NOODLES', 'RECORDS', 'ARCADE', 'DELI 24/7', 'TATTOO', 'LAUNDRY', 'PIZZA', 'SNEAKERS', 'BARBER', 'KARAOKE'];
  const NEON = ['#ff2e93', '#20e3b2', '#ffe600', '#28b4ff', '#ff7a1a'];
  let ni = 0;
  for (const [nx, nz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    const wall = new THREE.Group();
    wall.position.set(-nx * ARENA, 0, -nz * ARENA); wall.rotation.y = Math.atan2(nx, nz);
    scene.add(wall);
    for (const u of [-17.6, -8.8, 0, 8.8, 17.6]) {
      if (nx === -1 && u === 0) continue; // announcer booth
      const kind = pick(['shop', 'door', 'windows']);
      if (kind === 'shop') {
        windowUnit(wall, u - 1.2, 1.35, 3.4, 1.6);
        door(wall, u + 2.3);
        awning(wall, u - 1.2, 3.9, pick(NEON));
        sign(wall, u - 1.2, 3.65, NAMES[ni++ % NAMES.length], pick(NEON));
      } else if (kind === 'door') {
        door(wall, u);
        windowUnit(wall, u - 2.5, 1.7, 1.2, 1.3, { shutters: pick([0x7a5cff, 0x20e3b2, 0xff7a1a]), plant: true });
        windowUnit(wall, u + 2.5, 1.7, 1.2, 1.3, { shutters: pick([0x7a5cff, 0x20e3b2, 0xff7a1a]) });
      } else {
        windowUnit(wall, u - 1.8, 2.6, 1.3, 1.1, { ac: true });
        windowUnit(wall, u + 1.8, 2.6, 1.3, 1.1, { plant: true });
        put(wall, rb(2.6, 0.9, 0.08, 0.04), toon(pick([0xe8dcc0, 0xd9c7a3, 0xc9d6df])), u, 0.9, 0.06, 0.012); // pasted poster
      }
      put(wall, new THREE.CylinderGeometry(0.06, 0.06, WALL_H, 8), grey, u + 3.7, WALL_H / 2, 0.12); // drainpipe
    }
  }
  // Street lamps (decorative) and ground paint
  for (const [lx, lz, ly] of [[-ARENA + 0.5, -13.2, Math.PI / 2], [ARENA - 0.5, 13.2, -Math.PI / 2], [-13.2, ARENA - 0.5, Math.PI], [13.2, -ARENA + 0.5, 0]]) {
    const lamp = new THREE.Group(); lamp.position.set(lx, 0, lz); lamp.rotation.y = ly; scene.add(lamp);
    put(lamp, new THREE.CylinderGeometry(0.09, 0.14, 5.4, 10), ink, 0, 2.7, 0, 0.02);
    put(lamp, new THREE.TorusGeometry(0.6, 0.06, 8, 16, Math.PI / 2), ink, 0.0, 5.4, 0.6).rotation.y = Math.PI / 2;
    put(lamp, new THREE.SphereGeometry(0.22, 12, 10), new THREE.MeshBasicMaterial({ color: 0xfff3a0 }), 0, 5.35, 1.2);
  }
  const paint = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  for (const sgn of [1, -1]) {
    for (let i = 0; i < 6; i++) { const st = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 3), paint); st.rotation.x = -Math.PI / 2; st.position.set(sgn * (-2.25 + i * 0.9), 0.01, sgn * 16.6); scene.add(st); } // crosswalk
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.55, 20), toon(0x5a5470)); hole.rotation.x = -Math.PI / 2; hole.position.set(sgn * 7, 0.01, sgn * 2); hole.receiveShadow = true; scene.add(hole); // manhole
  }
}
// Fire hydrants (block movement and bullets)
for (const sgn of [1, -1]) {
  const h = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.7, 14), toon(0xc8282e)); body.position.y = 0.35; outline(body, 0.02); h.add(body);
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), toon(0xc8282e)); top.position.y = 0.7; h.add(top);
  for (const sx of [-1, 1]) { const n = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 8).rotateZ(Math.PI / 2), toon(0xffe600)); n.position.set(sx * 0.2, 0.5, 0); h.add(n); }
  addProp(h, sgn * 18, sgn * -6, 0.25, 0.8);
}

// ---------- Indoor stadium: hall, roof truss, jumbotron, mood lights ----------
const HALL = 31, ROOF_Y = 20;
const stadium = { spots: [], beams: [], screens: null, t: 0 };
{
  const hallMat = toon(0x221c30), steel = toon(0x3a3448), black = toon(0x14101e);
  for (let side = 0; side < 4; side++) { // hall walls with an LED ribbon at the top of the stands
    const ang = side * Math.PI / 2;
    const w = new THREE.Mesh(new THREE.BoxGeometry(HALL * 2 + 2, ROOF_Y, 1), hallMat);
    w.position.set(Math.sin(ang) * (HALL + 0.5), ROOF_Y / 2, Math.cos(ang) * (HALL + 0.5)); w.rotation.y = ang; scene.add(w);
    const led = new THREE.Mesh(new THREE.BoxGeometry(HALL * 2, 0.35, 0.1), new THREE.MeshBasicMaterial({ color: 0xff2e93 }));
    led.position.set(Math.sin(ang) * HALL, 9.2, Math.cos(ang) * HALL); led.rotation.y = ang; scene.add(led); stadium.leds = (stadium.leds || []).concat(led);
    for (const off of [-14, 14]) { // exit signs over the tunnels
      const ex = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.5), new THREE.MeshBasicMaterial({ map: canvasTex(128, 46, (g, cw, ch) => { g.fillStyle = '#0a7a3a'; g.fillRect(0, 0, cw, ch); g.fillStyle = '#fff'; g.font = 'bold 30px sans-serif'; g.textAlign = 'center'; g.fillText('EXIT', cw / 2, 34); }) }));
      ex.position.set(Math.sin(ang) * (HALL - 0.05) + Math.cos(ang) * off, 11, Math.cos(ang) * (HALL - 0.05) - Math.sin(ang) * off); ex.rotation.y = ang + Math.PI; scene.add(ex);
    }
  }
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(HALL * 2 + 2, HALL * 2 + 2), toon(0x15111d));
  roof.rotation.x = Math.PI / 2; roof.position.y = ROOF_Y; scene.add(roof);
  // Steel roof trusses: top + bottom chords with zig-zag struts
  function truss(len) {
    const g = new THREE.Group();
    for (const y of [0, -1.2]) { const c = new THREE.Mesh(new THREE.BoxGeometry(len, 0.18, 0.18), steel); c.position.y = y; g.add(c); }
    for (let x = -len / 2; x < len / 2 - 0.1; x += 1.2) {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, Math.hypot(1.2, 1.2), 5), steel);
      s.position.set(x + 0.6, -0.6, 0); s.rotation.z = ((x / 1.2) | 0) % 2 ? Math.PI / 4 : -Math.PI / 4; g.add(s);
    }
    return g;
  }
  for (let u = -HALL + 3; u <= HALL - 3; u += 7.5) {
    const a = truss(HALL * 2); a.position.set(0, ROOF_Y - 0.3, u); scene.add(a);
    const b = truss(HALL * 2); b.position.set(u, ROOF_Y - 1.6, 0); b.rotation.y = Math.PI / 2; scene.add(b);
  }
  // Square lighting rig hanging over the arena
  for (let i = 0; i < 4; i++) {
    const r = truss(26); const ang = i * Math.PI / 2;
    r.position.set(Math.sin(ang) * 13, 14.6, Math.cos(ang) * 13); r.rotation.y = ang + Math.PI / 2; scene.add(r);
  }
  for (const [x, z] of [[-13, -13], [13, -13], [-13, 13], [13, 13]]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, ROOF_Y - 14.6, 4), black); c.position.set(x, (ROOF_Y + 14.6) / 2, z); scene.add(c); }
  // Jumbotron: four screens showing the score
  const jc = document.createElement('canvas'); jc.width = 512; jc.height = 256;
  const jt = new THREE.CanvasTexture(jc); jt.colorSpace = THREE.SRGBColorSpace;
  const jumbo = new THREE.Group(); jumbo.position.set(0, 12.2, 0); scene.add(jumbo);
  const box = new THREE.Mesh(new RoundedBoxGeometry(6.4, 3.6, 6.4, 2, 0.2), black); outline(box, 0.08); jumbo.add(box);
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(5.8, 3.0), new THREE.MeshBasicMaterial({ map: jt }));
    const ang = i * Math.PI / 2; s.position.set(Math.sin(ang) * 3.22, 0, Math.cos(ang) * 3.22); s.rotation.y = ang; jumbo.add(s);
  }
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x20e3b2 }); stadium.ring = [{ material: ringMat }];
  for (const y of [-1.95, 1.95]) for (let i = 0; i < 4; i++) { // LED trim around the top and bottom edges
    const bar = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.16, 0.16), ringMat); const ang = i * Math.PI / 2;
    bar.position.set(Math.sin(ang) * 3.25, y, Math.cos(ang) * 3.25); bar.rotation.y = ang; jumbo.add(bar);
  }
  for (const [x, z] of [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, ROOF_Y - 14, 4), black); c.position.set(x, (ROOF_Y - 12.2) / 2 + 1.8, z); jumbo.add(c); }
  stadium.screens = { canvas: jc, tex: jt, key: '' };
  // Moving-head spotlights on the rig, with visible beams in the haze
  const n = IS_TOUCH ? 3 : 6, colors = [0xff2e93, 0x20e3b2, 0x7a5cff, 0xffb03a, 0x28b4ff, 0xff2e93];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.4, fx = Math.cos(a) * 13, fz = Math.sin(a) * 13, fy = 13.6;
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.38, 0.6, 12), black); head.position.set(fx, fy + 0.3, fz); scene.add(head);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.3, 14), new THREE.MeshBasicMaterial({ color: colors[i] })); lens.rotation.x = Math.PI / 2; lens.position.set(fx, fy - 0.01, fz); scene.add(lens);
    const spot = new THREE.SpotLight(colors[i], 5, 60, 0.32, 0.55, 0);
    spot.position.set(fx, fy, fz); scene.add(spot); scene.add(spot.target);
    const len = 14, beamGeo = new THREE.CylinderGeometry(0.25, 4.6, len, 20, 1, true).translate(0, -len / 2, 0).rotateX(-Math.PI / 2);
    const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: colors[i], transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    beam.position.copy(spot.position); scene.add(beam);
    stadium.spots.push({ spot, beam, lens, len, phase: i * 1.7, base: colors[i] });
  }
}
function drawJumbotron() {
  const s = stadium.screens, key = `${match.you}-${match.bot}-${match.round}-${match.state === 'menu'}`;
  if (s.key === key) return; s.key = key;
  const g = s.canvas.getContext('2d'), w = s.canvas.width, h = s.canvas.height;
  g.fillStyle = '#0c0a14'; g.fillRect(0, 0, w, h);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (match.state === 'menu') {
    g.font = '900 96px "Bangers", Impact, sans-serif'; g.fillStyle = '#ffe600'; g.fillText('DUSTLINE', w / 2, h / 2 - 20);
    g.font = '900 40px "Bangers", Impact, sans-serif'; g.fillStyle = '#ff2e93'; g.fillText('FIGHT NIGHT', w / 2, h / 2 + 60);
  } else {
    g.font = '900 54px "Bangers", Impact, sans-serif';
    g.fillStyle = '#20e3b2'; g.fillText('YOU', w * 0.22, 70); g.fillStyle = '#ff2e93'; g.fillText('VOLT', w * 0.78, 70);
    g.font = '900 120px "Bangers", Impact, sans-serif'; g.fillStyle = '#fff'; g.fillText(`${match.you} – ${match.bot}`, w / 2, 150);
    g.font = '900 36px "Bangers", Impact, sans-serif'; g.fillStyle = '#ffe600'; g.fillText(`ROUND ${match.round}`, w / 2, 225);
  }
  s.tex.needsUpdate = true;
}
const _tgt = new THREE.Vector3();
function updateStadium(dt) {
  stadium.t += dt;
  const t = stadium.t, hypeLvl = Math.min(1, crowd.excite + Math.max(crowd.mint, crowd.pink) * 0.6);
  for (const s of stadium.spots) {
    // sweep across the arena floor; sweep faster and brighter when the crowd is hyped
    const sp = 0.25 + hypeLvl * 0.6;
    _tgt.set(Math.sin(t * sp + s.phase) * 15, 0, Math.cos(t * sp * 0.8 + s.phase * 1.3) * 15);
    s.spot.target.position.copy(_tgt);
    s.spot.intensity = 3 + hypeLvl * 6;
    s.beam.lookAt(_tgt);
    s.beam.scale.z = s.spot.position.distanceTo(_tgt) / s.len;
    s.beam.material.opacity = 0.045 + hypeLvl * 0.07;
  }
  const pulse = 0.5 + 0.5 * Math.sin(t * (1.5 + hypeLvl * 6));
  for (const l of stadium.leds) l.material.color.setHSL((0.92 + t * 0.03) % 1, 1, 0.35 + 0.25 * pulse * (0.4 + hypeLvl));
  for (const r of stadium.ring) r.material.color.setHSL((0.45 + t * 0.05) % 1, 0.9, 0.45 + 0.15 * pulse);
  drawJumbotron();
}

// ---------- Street clutter: dumpsters, trash bags, puddles, pipes, vents, cameras ----------
function dumpster() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new RoundedBoxGeometry(1.9, 1.2, 1.05, 2, 0.06), toon(0x2f5d3a)); body.position.y = 0.75; outline(body, 0.03); g.add(body);
  const lid = new THREE.Mesh(new RoundedBoxGeometry(1.95, 0.08, 1.1, 2, 0.03), toon(0x1f3f28)); lid.position.set(0, 1.38, -0.02); lid.rotation.x = -0.08; g.add(lid);
  for (const sx of [-0.75, 0.75]) for (const sz of [-0.38, 0.38]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 10).rotateZ(Math.PI / 2), toon(0x14101e)); wh.position.set(sx, 0.1, sz); g.add(wh); }
  const label = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.18), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 })); label.position.set(0, 0.95, 0.53); g.add(label);
  return g;
}
{
  const spots = [[-13.2, -ARENA + 0.65, 0], [13.2, ARENA - 0.65, Math.PI], [-ARENA + 0.65, 4.4, Math.PI / 2], [ARENA - 0.65, -4.4, -Math.PI / 2]];
  const bagMat = [toon(0x1c1a22), toon(0x2a2834), toon(0x3b5a8e)];
  for (const [x, z, ry] of spots) {
    const d = dumpster(); d.rotation.y = ry; addProp(d, x, z, 0.75, 1.4);
    for (let i = 0; i < 3; i++) { // trash bags piled beside it
      const off = 1.3 + i * 0.45, side = new THREE.Vector3(Math.cos(ry), 0, -Math.sin(ry)).multiplyScalar(off);
      const bag = new THREE.Mesh(new THREE.SphereGeometry(0.32, 12, 10), pick(bagMat)); bag.scale.set(1, 0.8 + Math.random() * 0.3, 0.9);
      bag.position.set(x + side.x, 0.26, z + side.z); bag.rotation.y = Math.random() * 3; bag.castShadow = true; outline(bag, 0.02); scene.add(bag);
      const knot = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.15, 6), bag.material); knot.position.set(0, 0.34, 0); bag.add(knot);
    }
  }
  // puddles reflecting the mood lights
  const pud = new THREE.MeshBasicMaterial({ color: 0x6a5c9e, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  for (const [x, z, r] of [[4, 8, 1.2], [-4, -8, 1.2], [-12, -2, 0.9], [12, 2, 0.9], [17, -12, 1], [-17, 12, 1]]) {
    const p = new THREE.Mesh(new THREE.CircleGeometry(r, 20), pud); p.rotation.x = -Math.PI / 2; p.scale.set(1, 0.6, 1); p.position.set(x, 0.008, z); scene.add(p);
  }
  // pipes, vents and security cameras along the top of every street wall
  const pipeMat = toon(0x6e6a7a), ventMat = toon(0x8c8898), black = toon(0x14101e);
  for (const [nx, nz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    const wall = new THREE.Group(); wall.position.set(-nx * ARENA, 0, -nz * ARENA); wall.rotation.y = Math.atan2(nx, nz); scene.add(wall);
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, ARENA * 2, 10).rotateZ(Math.PI / 2), pipeMat); pipe.position.set(0, WALL_H - 0.35, 0.2); wall.add(pipe);
    for (let u = -ARENA + 3; u < ARENA; u += 6) { const br = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.25, 0.2), black); br.position.set(u, WALL_H - 0.2, 0.12); wall.add(br); }
    for (const u of [-13.2, 4.4]) {
      if (nx === -1 && Math.abs(u) < 3) continue;
      const v = new THREE.Mesh(new RoundedBoxGeometry(0.9, 0.6, 0.18, 2, 0.04), ventMat); v.position.set(u, 3.6, 0.1); outline(v, 0.015); wall.add(v);
      for (let k = 0; k < 4; k++) { const sl = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.04, 0.04), black); sl.position.set(0, -0.2 + k * 0.13, 0.1); v.add(sl); }
    }
    const cam = new THREE.Group(); cam.position.set(ARENA - 2, WALL_H - 0.7, 0.35); wall.add(cam);
    const cb = new THREE.Mesh(new RoundedBoxGeometry(0.22, 0.2, 0.42, 2, 0.05), toon(0xe0e0e8)); cb.rotation.x = 0.4; outline(cb, 0.01); cam.add(cb);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff2020 })); led.position.set(0.06, 0.05, 0.2); cb.add(led);
  }
}

// ---------- Collision helpers ----------
function resolveCircle(pos, r) {
  for (const c of colliders) {
    const cx = Math.max(c.minX, Math.min(pos.x, c.maxX));
    const cz = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
    const dx = pos.x - cx, dz = pos.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2), push = r - d;
        pos.x += (dx / d) * push; pos.z += (dz / d) * push;
      } else { // centre inside box: push out on the shallowest axis
        const o = [pos.x - c.minX, c.maxX - pos.x, pos.z - c.minZ, c.maxZ - pos.z];
        const i = o.indexOf(Math.min(...o));
        if (i === 0) pos.x = c.minX - r; else if (i === 1) pos.x = c.maxX + r;
        else if (i === 2) pos.z = c.minZ - r; else pos.z = c.maxZ + r;
      }
    }
  }
}
const ray = new THREE.Raycaster();
function blocked(from, to) {
  const dir = to.clone().sub(from); const dist = dir.length(); dir.normalize();
  ray.set(from, dir); ray.far = dist;
  return ray.intersectObjects(solids, true).length > 0;
}

// ---------- Audio (synthesized) ----------
let actx = null;
let crowdGain = null, crowdT = 0;
function crowdSound() {
  if (!actx || (crowdT += 1) % 6) return;
  if (!crowdGain) { // looping filtered noise = crowd roar; its volume follows the hype
    const len = 2 * actx.sampleRate, buf = actx.createBuffer(1, len, actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = actx.createBufferSource(); src.buffer = buf; src.loop = true;
    const bp = actx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 850; bp.Q.value = 0.7;
    crowdGain = actx.createGain(); crowdGain.gain.value = 0;
    src.connect(bp).connect(crowdGain).connect(actx.destination); src.start();
  }
  const h = Math.min(1, crowd.excite + Math.max(crowd.mint, crowd.pink) * 0.7);
  const duck = caster.playing ? 0.35 : 1;
  crowdGain.gain.setTargetAtTime(match.state === 'menu' || paused ? 0 : (0.015 + h * h * 0.2) * duck, actx.currentTime, 0.3);
}
function sfx(type, vol = 1) {
  if (!actx) return;
  const t = actx.currentTime;
  if (type === 'shot') {
    const len = 0.18, buf = actx.createBuffer(1, actx.sampleRate * len, actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    const src = actx.createBufferSource(); src.buffer = buf;
    const f = actx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2400;
    const g = actx.createGain(); g.gain.value = 0.35 * vol;
    src.connect(f).connect(g).connect(actx.destination); src.start(t);
  } else {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type === 'hit' || type === 'magout' || type === 'magin' || type === 'rack' ? 'square' : 'sine';
    o.frequency.value = { hit: 900, head: 1400, magout: 420, magin: 760, rack: 1500 }[type] ?? 220;
    g.gain.setValueAtTime(0.08 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.1);
  }
}

// ---------- Rival character: "VOLT", an original street skater ----------
function makeRival(c = {}) {
  const g = new THREE.Group();
  const jacket = toon(c.jacket ?? 0xff2e93), pants = toon(c.pants ?? 0x2f2a44), shoe = toon(c.shoe ?? 0xffe600), sole = toon(0xffffff);
  const skin = toon(c.skin ?? 0x9a6a4a), hair = toon(c.hair ?? 0x20e3b2), phones = toon(0x14101e), visor = toon(c.visor ?? 0x28b4ff);
  const stripe = toon(c.stripe ?? 0xffe600);
  const part = (geo, mat, x, y, z, tag, parent = g, t = 0.022) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.userData.part = tag;
    outline(m, t); parent.add(m); return m;
  };
  const joint = (x, y, z) => { const j = new THREE.Group(); j.position.set(x, y, z); g.add(j); return j; };
  const cap = (r, len) => new THREE.CapsuleGeometry(r, len, 6, 14);
  const ball = (r) => new THREE.SphereGeometry(r, 18, 14);

  // [0],[1] legs: pivot at the hip so they swing naturally (animated in updateBot)
  for (const sx of [-1, 1]) {
    const hip = joint(sx * 0.13, 0.95, 0);
    part(cap(0.125, 0.3), pants, 0, -0.24, 0, 'body', hip);                         // thigh (baggy)
    const shin = part(cap(0.115, 0.28), pants, 0, -0.6, 0.01, 'body', hip);        // shin
    shin.scale.set(1.05, 1, 1.05);
    part(new THREE.TorusGeometry(0.1, 0.03, 8, 16).rotateX(Math.PI / 2), stripe, 0, -0.78, 0.01, 'body', hip, 0.01); // cuff
    const sneaker = part(cap(0.1, 0.2).rotateX(Math.PI / 2), shoe, 0, -0.87, 0.06, 'body', hip); // chunky sneaker
    sneaker.scale.set(1.25, 0.85, 1);
    part(new THREE.CylinderGeometry(0.13, 0.13, 0.04, 16).scale(1, 1, 1.75), sole, 0, -0.935, 0.06, 'body', hip, 0.012);
  }
  // [2] torso: rounded jacket, slightly flattened front-to-back
  const torso = part(cap(0.25, 0.32), jacket, 0, 1.27, 0, 'body'); torso.scale.set(1, 1, 0.78);
  // [3] waist band
  part(new THREE.TorusGeometry(0.23, 0.05, 10, 24).rotateX(Math.PI / 2).scale(1, 1, 0.8), stripe, 0, 1.02, 0, 'body', g, 0.015);
  // [4],[5] arms: pivot at the shoulder
  for (const sx of [-1, 1]) {
    const sh = joint(sx * 0.32, 1.47, 0);
    part(ball(0.1), jacket, 0, 0, 0, 'body', sh);                                  // shoulder
    part(cap(0.08, 0.2), jacket, 0, -0.16, 0, 'body', sh);                          // upper arm
    part(new THREE.TorusGeometry(0.075, 0.022, 8, 14).rotateX(Math.PI / 2), stripe, 0, -0.28, 0, 'body', sh, 0.01); // sleeve band
    part(cap(0.068, 0.2), skin, 0, -0.42, 0, 'body', sh);                           // forearm
    part(ball(0.075), skin, 0, -0.58, 0.01, 'body', sh);                            // hand
    sh.rotation.x = -0.35; sh.rotation.z = sx * 0.08;
  }
  // head and face
  part(new THREE.CylinderGeometry(0.08, 0.09, 0.12, 12), skin, 0, 1.58, 0, 'head');  // neck
  part(new THREE.TorusGeometry(0.13, 0.045, 8, 20).rotateX(Math.PI / 2), jacket, 0, 1.55, 0, 'body', g, 0.015); // collar
  const head = part(ball(0.18), skin, 0, 1.75, 0, 'head'); head.scale.set(0.95, 1.05, 1);
  part(ball(0.035), skin, 0, 1.73, 0.18, 'head', g, 0.01);                          // nose
  part(cap(0.05, 0.22).rotateZ(Math.PI / 2), visor, 0, 1.78, 0.155, 'head', g, 0.015); // wraparound shades
  const crown = part(ball(0.19), hair, 0, 1.82, -0.02, 'head'); crown.scale.set(1, 0.62, 1.02);
  for (let i = 0; i < 5; i++) {                                                     // spiky hair, swept back
    const sp = part(new THREE.ConeGeometry(0.07, 0.3, 8), hair, -0.14 + i * 0.07, 1.95, -0.06, 'head', g, 0.012);
    sp.rotation.x = -0.5; sp.rotation.z = (2 - i) * 0.18;
  }
  part(new THREE.TorusGeometry(0.2, 0.024, 8, 24, Math.PI), phones, 0, 1.76, -0.01, 'head', g, 0.01); // headphone band
  for (const sx of [-1, 1]) part(new THREE.CylinderGeometry(0.085, 0.085, 0.07, 16).rotateZ(Math.PI / 2), phones, sx * 0.2, 1.74, 0, 'head', g, 0.012);
  // last child: the blaster (rounded body, barrel, mag)
  const gun = new THREE.Group(); gun.position.set(0.14, 1.28, 0.42); g.add(gun);
  part(cap(0.065, 0.45).rotateX(Math.PI / 2), toon(0x7a5cff), 0, 0, 0, 'body', gun, 0.015);
  part(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 10).rotateX(Math.PI / 2), toon(0x2f2a44), 0, 0.01, 0.38, 'body', gun, 0.01);
  part(cap(0.035, 0.1), toon(0x20e3b2), 0, -0.1, 0.05, 'body', gun, 0.01);
  return g;
}

// ---------- Player weapon view model: a chunky paint-splashed blaster ----------
const viewGun = new THREE.Group();
{
  const body = toon(0x7a5cff), trim = toon(0xffe600), grip = toon(0x2f2a44), tip = toon(0x20e3b2);
  const add = (geo, m, x, y, z) => { const b = new THREE.Mesh(geo, m); b.position.set(x, y, z); outline(b, 0.006); viewGun.add(b); return b; };
  const rb = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 3, r);
  const tube = (r, len) => new THREE.CylinderGeometry(r, r, len, 16).rotateX(Math.PI / 2);
  add(rb(0.085, 0.11, 0.55, 0.035), body, 0, 0, -0.2);                 // receiver
  add(rb(0.09, 0.03, 0.46, 0.012), trim, 0, 0.04, -0.2);               // stripe
  add(tube(0.022, 0.34), grip, 0, 0.012, -0.62);                        // barrel
  add(tube(0.035, 0.1), tip, 0, 0.012, -0.8);                          // muzzle brake
  add(new THREE.TorusGeometry(0.03, 0.008, 6, 14), trim, 0, 0.012, -0.72); // barrel ring
  add(rb(0.07, 0.095, 0.24, 0.03), trim, 0, -0.02, 0.15);              // stock
  const mag = add(new THREE.CapsuleGeometry(0.03, 0.11, 4, 10), tip, 0, -0.12, -0.12); mag.rotation.x = 0.25; // curved mag
  viewGun.userData.mag = mag; mag.userData.home = mag.position.clone();
  add(new THREE.CapsuleGeometry(0.024, 0.07, 4, 10), grip, 0, -0.085, 0.02).rotation.x = -0.3; // grip
  add(tube(0.025, 0.13), grip, 0, 0.09, -0.18);                        // scope
  add(new THREE.TorusGeometry(0.035, 0.008, 6, 14), tip, 0, 0.09, -0.245); // scope ring
}
const HIP = new THREE.Vector3(0.17, -0.16, -0.3), ADS = new THREE.Vector3(0, -0.085, -0.25);
viewGun.position.copy(HIP);
viewGun.scale.setScalar(0.7);
camera.add(viewGun);
const flash = new THREE.PointLight(0xff5ac8, 0, 6);
flash.position.set(0, 0.02, -0.95); viewGun.add(flash);
const flashMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.07), new THREE.MeshBasicMaterial({ color: 0xfff27a }));
flashMesh.position.copy(flash.position); flashMesh.visible = false; viewGun.add(flashMesh);

// ---------- Stands and crowd ----------
// Tiered stands rise above the perimeter wall on every side. Fans are instanced so hundreds stay cheap.
const crowd = { excite: 0.15, mint: 0, pink: 0, fans: [] }; // mint/pink: extra hype for each side's fans
const MC_GAP = 4; // no fans in front of the announcer booth (east side, middle)
{
  const TIERS = 4, SPACING = IS_TOUCH ? 1.15 : 0.9;
  const standMat = toon(0x2f2a44);
  for (let side = 0; side < 4; side++) {
    for (let t = 0; t < TIERS; t++) {
      const dist = ARENA + 1.6 + t * 1.2, top = WALL_H + 0.2 + t * 0.9, len = (ARENA + 1 + t * 1.2) * 2;
      const step = new THREE.Mesh(new THREE.BoxGeometry(len, top, 1.2), standMat);
      const ang = side * Math.PI / 2;
      step.position.set(Math.sin(ang) * dist, top / 2, Math.cos(ang) * dist); step.rotation.y = ang;
      outline(step, 0.05); scene.add(step);
      for (let u = -len / 2 + 0.5; u < len / 2 - 0.5; u += SPACING) {
        const along = u + (Math.random() - 0.5) * 0.2;
        if (side === 1 && Math.abs(along) < MC_GAP) continue; // booth
        if (Math.random() < 0.12) continue; // a few empty seats
        const x = Math.sin(ang) * dist + Math.cos(ang) * along, z = Math.cos(ang) * dist - Math.sin(ang) * along;
        crowd.fans.push({ x, y: top, z, face: ang + Math.PI, team: Math.random() < 0.5 ? 'mint' : 'pink', phase: Math.random() * 10, s: 0.85 + Math.random() * 0.3 });
      }
    }
  }
  const n = crowd.fans.length;
  const mk = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, n); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; scene.add(m); return m; };
  crowd.bodies = mk(new THREE.CapsuleGeometry(0.2, 0.4, 3, 10).scale(1.1, 1, 0.75), toon(0xffffff));
  crowd.heads = mk(new THREE.SphereGeometry(0.16, 12, 10), toon(0xffffff));
  crowd.arms = mk(new THREE.CapsuleGeometry(0.055, 0.55, 3, 8).rotateZ(Math.PI / 2), toon(0xffffff));
  const c = new THREE.Color(), skins = [0x9a6a4a, 0xe0a77e, 0x6b4630, 0xf0c8a0];
  crowd.fans.forEach((f, i) => {
    c.set(f.team === 'mint' ? pick([0x20e3b2, 0x1fc79c, 0x7affd9, 0xffe600]) : pick([0xff2e93, 0xe0207a, 0xff7ac0, 0x7a5cff]));
    crowd.bodies.setColorAt(i, c); crowd.arms.setColorAt(i, c);
    crowd.heads.setColorAt(i, c.set(pick(skins)));
  });
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
function updateCrowd(dt) {
  crowd.excite = Math.max(0.12, crowd.excite - dt * 0.18);
  crowd.mint = Math.max(0, crowd.mint - dt * 0.35); crowd.pink = Math.max(0, crowd.pink - dt * 0.35);
  const now = performance.now() / 1000;
  crowd.fans.forEach((f, i) => {
    const hype = Math.min(1, crowd.excite + (f.team === 'mint' ? crowd.mint : crowd.pink));
    const bounce = Math.abs(Math.sin(now * (3 + hype * 6) + f.phase)) * hype * 0.45;
    _q.setFromAxisAngle(_up, f.face + Math.sin(now * 0.7 + f.phase) * 0.15);
    _s.set(f.s, f.s, f.s);
    _p.set(f.x, f.y + 0.4 * f.s + bounce, f.z); crowd.bodies.setMatrixAt(i, _m.compose(_p, _q, _s));
    _p.y += 0.53 * f.s; crowd.heads.setMatrixAt(i, _m.compose(_p, _q, _s));
    // arms: at chest when calm, thrown overhead when hyped
    _p.y += hype > 0.45 ? 0.3 * f.s : -0.4 * f.s; crowd.arms.setMatrixAt(i, _m.compose(_p, _q, _s));
  });
  crowd.bodies.instanceMatrix.needsUpdate = crowd.heads.instanceMatrix.needsUpdate = crowd.arms.instanceMatrix.needsUpdate = true;
  crowdSound();
}
// team: 'mint' (player's fans), 'pink' (VOLT's fans) or null for everyone
function hype(amount, team = null) {
  if (team) crowd[team] = Math.min(1, crowd[team] + amount); else crowd.excite = Math.min(1, crowd.excite + amount);
}

// ---------- Announcer: MC DECIBEL, on a booth at the east side ----------
const mc = makeRival({ jacket: 0xffe600, stripe: 0x14101e, hair: 0x14101e, shoe: 0xffffff, skin: 0x6b4630, visor: 0xff2e93, pants: 0x14101e });
{
  const bx = ARENA + 3.2, bh = WALL_H + 1.4;
  const booth = new THREE.Mesh(new THREE.BoxGeometry(3, bh, 4), toon(0xff2e93));
  booth.position.set(bx, bh / 2, 0); outline(booth, 0.06); scene.add(booth);
  const front = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.9, 3.2), toon(0x14101e));
  front.position.set(bx - 1.4, bh + 0.45, 0); outline(front, 0.03); scene.add(front);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), new THREE.MeshBasicMaterial({ map: canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = '#14101e'; g.fillRect(0, 0, w, h);
    g.font = '900 84px "Bangers", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 10; g.strokeStyle = '#ff2e93'; g.strokeText('MC DECIBEL', w / 2, h / 2 + 4); g.fillStyle = '#ffe600'; g.fillText('MC DECIBEL', w / 2, h / 2 + 4);
  }) }));
  sign.position.set(bx - 1.52, bh + 0.45, 0); sign.rotation.y = -Math.PI / 2; scene.add(sign);
  mc.position.set(bx, bh, 0); mc.scale.setScalar(1.25);
  mc.children[mc.children.length - 1].visible = false; // no blaster for the MC
  // top hat and microphone
  const hatMat = toon(0x14101e);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.04, 16), hatMat); brim.position.set(0, 1.97, 0); mc.add(brim);
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.38, 16), toon(0xff2e93)); hat.position.set(0, 2.17, 0); outline(hat, 0.02); mc.add(hat);
  mc.children.forEach((ch) => { if (ch.geometry?.type === 'ConeGeometry') ch.visible = false; }); // no spikes under the hat
  const micArm = mc.children[5]; // right arm
  const mic = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), toon(0xdddddd)); mic.position.set(0, -0.68, 0.06); micArm.add(mic);
  const micH = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.14, 8), toon(0x14101e)); micH.position.set(0, -0.6, 0.06); micArm.add(micH);
  micArm.rotation.x = -2.4;
  mc.traverse((ch) => { ch.userData.part = null; });
  scene.add(mc);
}
const caster = { talk: 0, voice: true };
try { caster.voice = localStorage.getItem('dustline.voice') !== 'off'; } catch (e) { /* storage unavailable */ }
// Pre-generated voice clips (audio/mc/*.mp3) played through Web Audio, so they work everywhere sound does.
const MC_CLIPS = ['intro', 'mint', 'pink', 'round1', 'round2', 'final', 'fight', 'head1', 'head2', 'head3', 'voltlow', 'youlow',
  'won1', 'won2', 'lost1', 'lost2', 'matchwon', 'matchlost'];
const clipBuf = {}; let clipSrc = null, mcBus = null;
function loadVoice() {
  if (!actx || mcBus) return;
  mcBus = actx.createGain(); mcBus.gain.value = 1.0; mcBus.connect(actx.destination);
  for (const id of MC_CLIPS) {
    fetch(`audio/mc/${id}.mp3`).then((r) => r.arrayBuffer()).then((b) => actx.decodeAudioData(b)).then((buf) => { clipBuf[id] = buf; }).catch(() => {});
  }
}
function say(id, { urgent = false } = {}) {
  const buf = clipBuf[id];
  caster.talk = buf ? buf.duration : 1.5;
  if (!caster.voice || !actx || !buf) return;
  if (clipSrc && urgent) { try { clipSrc.stop(); } catch (e) { /* already stopped */ } }
  else if (clipSrc && caster.playing) return; // don't talk over himself
  const src = actx.createBufferSource(); src.buffer = buf; src.connect(mcBus); src.start();
  caster.playing = true; src.onended = () => { if (clipSrc === src) caster.playing = false; };
  clipSrc = src;
  if (crowdGain) crowdGain.gain.setTargetAtTime(0.01, actx.currentTime, 0.1); // duck the crowd under the MC
}
function stopVoice() { try { clipSrc?.stop(); } catch (e) { /* not playing */ } caster.playing = false; }
const oneOf = (a) => a[(Math.random() * a.length) | 0];
function updateMC(dt) {
  caster.talk = Math.max(0, caster.talk - dt);
  const t = performance.now() / 1000;
  const target = match.state === 'menu' ? 0 : Math.atan2(player.pos.x - mc.position.x, player.pos.z - mc.position.z);
  mc.rotation.y += (Math.atan2(Math.sin(target - mc.rotation.y), Math.cos(target - mc.rotation.y))) * Math.min(1, dt * 3);
  const talking = caster.talk > 0;
  mc.position.y = WALL_H + 1.4 + (talking ? Math.abs(Math.sin(t * 9)) * 0.08 : 0);
  mc.children[4].rotation.x = talking ? -1.2 - Math.sin(t * 6) * 0.9 : -0.2; // free arm gestures
}

// ---------- Effects ----------
const fx = [];
function tracer(a, b, color = 0xff5ac8) {
  const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }));
  scene.add(line); fx.push({ obj: line, life: 0.06, max: 0.06 });
}
function impact(p, color = 0x333333) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 5, 5), new THREE.MeshBasicMaterial({ color, transparent: true }));
  m.position.copy(p); scene.add(m); fx.push({ obj: m, life: 0.5, max: 0.5 });
}
// Blood: a spray of droplets, splats left on the ground, and a pool that spreads under a body.
const BLOOD = 0xb0001e, decals = [];
const decalMat = new THREE.MeshBasicMaterial({ color: 0x7a0014, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
function groundSplat(x, z, r) {
  const d = new THREE.Mesh(new THREE.CircleGeometry(r, 12), decalMat);
  d.rotation.x = -Math.PI / 2; d.position.set(x, 0.012 + decals.length * 0.0002, z); d.scale.set(1, 0.6 + Math.random() * 0.8, 1); d.rotation.z = Math.random() * 6;
  scene.add(d); decals.push(d);
  if (decals.length > 120) { const old = decals.shift(); scene.remove(old); old.geometry.dispose(); }
  return d;
}
function bloodSpray(point, dir, amount = 10) {
  for (let i = 0; i < amount; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.03 + Math.random() * 0.04, 5, 4), new THREE.MeshBasicMaterial({ color: BLOOD, transparent: true }));
    m.position.copy(point);
    const vel = dir.clone().multiplyScalar(1.5 + Math.random() * 2.5).add(new THREE.Vector3((Math.random() - 0.5) * 2.5, 1 + Math.random() * 2, (Math.random() - 0.5) * 2.5));
    scene.add(m); fx.push({ obj: m, life: 0.7, max: 0.7, vel });
  }
  for (let i = 0; i < 2; i++) groundSplat(point.x + dir.x * (0.4 + Math.random()) + (Math.random() - 0.5) * 0.5, point.z + dir.z * (0.4 + Math.random()) + (Math.random() - 0.5) * 0.5, 0.08 + Math.random() * 0.16);
}
function clearBlood() { for (const d of decals) { scene.remove(d); d.geometry.dispose(); } decals.length = 0; }
function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i]; f.life -= dt; f.obj.material.opacity = Math.max(0, f.life / f.max);
    if (f.vel) { f.obj.position.addScaledVector(f.vel, dt); f.vel.y -= 12 * dt; if (f.obj.position.y < 0.03) { f.obj.position.y = 0.03; f.vel.set(0, 0, 0); } }
    if (f.grow) { f.obj.scale.setScalar(Math.min(f.grow, f.obj.scale.x + dt * 0.5)); f.life = f.max; }
    if (f.life <= 0) { scene.remove(f.obj); f.obj.geometry.dispose(); f.obj.material.dispose(); fx.splice(i, 1); }
  }
}

// ---------- HUD ----------
const $ = (id) => document.getElementById(id);
const hud = { menu: $('menu'), hud: $('hud'), pause: $('pause'), banner: $('banner') };
let hitTimer = 0;
function showHit(head) { $('hitmarker').className = head ? 'head' : ''; $('hitmarker').style.opacity = 1; hitTimer = 0.12; }
function hurtFlash(big) {
  $('damage').style.boxShadow = 'inset 0 0 160px 40px rgba(170,0,20,.65)';
  setTimeout(() => $('damage').style.boxShadow = 'inset 0 0 160px 40px rgba(170,0,20,0)', 140);
  // blood splatter on the screen edges
  const el = $('splat'), blobs = [];
  for (let i = 0; i < (big ? 7 : 3); i++) {
    const edge = Math.random() < 0.5, x = edge ? (Math.random() < 0.5 ? 4 : 96) : Math.random() * 100, y = edge ? Math.random() * 100 : (Math.random() < 0.5 ? 6 : 94);
    blobs.push(`radial-gradient(circle at ${x}% ${y}%, rgba(150,0,18,.85) 0, rgba(150,0,18,.75) ${2 + Math.random() * 5}%, transparent ${4 + Math.random() * 7}%)`);
  }
  el.style.transition = 'none'; el.style.background = blobs.join(','); el.style.opacity = 1;
  requestAnimationFrame(() => { el.style.transition = 'opacity 1.4s'; el.style.opacity = 0; });
}
function banner(text, sub = '') { hud.banner.innerHTML = text ? `${text}${sub ? `<small>${sub}</small>` : ''}` : ''; }
function updateHud() {
  const hpPct = Math.max(0, player.hp) / MAX_HP;
  $('hpFill').style.width = hpPct * 100 + '%';
  $('hpFill').style.background = hpPct > 0.5 ? '#20e3b2' : hpPct > 0.25 ? '#ffe600' : '#ff2e93';
  $('hpNum').textContent = '✚ ' + Math.ceil(Math.max(0, player.hp));
  $('health').classList.toggle('low', hpPct <= 0.25 && player.hp > 0);
  $('ammoCount').textContent = player.ammo;
  $('sYou').textContent = match.you; $('sBot').textContent = match.bot;
  $('roundLbl').textContent = 'ROUND ' + match.round;
  $('reloading').classList.toggle('hidden', !(player.reload > 0));
  if (!$('board').classList.contains('hidden')) renderBoard();
  if (IS_TOUCH) { $('tCrouch').classList.toggle('on', player.crouch); $('tAim').classList.toggle('on', player.ads); }
}

// ---------- Game state ----------
const keys = {};
const player = { pos: new THREE.Vector3(), vy: 0, yaw: 0, pitch: 0, hp: MAX_HP, ammo: MAG, reload: 0, cd: 0, ads: false, crouch: false, eye: EYE_STAND, vel: new THREE.Vector3(), mouseDown: false, recoil: 0 };
const botMesh = makeRival();
// The player's own character (seen in third person): a mint-and-violet look so it reads differently from VOLT.
// Floating health bar over VOLT's head (always faces the camera).
const botBar = new THREE.Group();
{
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.24), new THREE.MeshBasicMaterial({ color: 0x14101e }));
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.14), new THREE.MeshBasicMaterial({ color: 0xff2e93 }));
  fill.position.z = 0.001; botBar.add(bg, fill); botBar.userData.fill = fill;
  scene.add(botBar);
}
function updateBotBar() {
  botBar.visible = match.state !== 'menu' && !bot.dead;
  if (!botBar.visible) return;
  botBar.position.set(bot.pos.x, 2.45, bot.pos.z);
  botBar.quaternion.copy(camera.quaternion);
  const f = Math.max(0, bot.hp) / MAX_HP, fill = botBar.userData.fill;
  fill.scale.x = Math.max(0.001, f); fill.position.x = -0.65 * (1 - f);
  fill.material.color.set(f > 0.5 ? 0xff2e93 : f > 0.25 ? 0xff7a1a : 0xffe600);
}
const playerMesh = makeRival({ jacket: 0x20e3b2, stripe: 0x7a5cff, hair: 0xffe600, shoe: 0xff2e93, skin: 0xe0a77e, visor: 0xff7a1a, pants: 0x3b2a6e });
playerMesh.visible = false;
scene.add(playerMesh);
const playerGunTip = new THREE.Object3D(); playerGunTip.position.set(0.14, 1.3, 0.85); playerMesh.add(playerGunTip);
let thirdPerson = false;
try { thirdPerson = localStorage.getItem('dustline.view') === '3p'; } catch (e) { /* storage unavailable */ }
function setView(tp) {
  thirdPerson = tp;
  try { localStorage.setItem('dustline.view', tp ? '3p' : '1p'); } catch (e) { /* storage unavailable */ }
  const sel = document.getElementById('view'); if (sel) sel.value = tp ? '3p' : '1p';
}
scene.add(botMesh);
const bot = { pos: botMesh.position, hp: MAX_HP, yaw: 0, target: null, seeTime: 0, cd: 0, burst: 0, strafe: 1, strafeT: 0, stuckT: 0, lastPos: new THREE.Vector3(), lastSeen: null, diff: DIFF.normal, dead: false };
const match = { you: 0, bot: 0, round: 1, state: 'menu', timer: 0 };

const waypoints = [];
for (let x = -ARENA + 1.5; x <= ARENA - 1.5; x += 2) for (let z = -ARENA + 1.5; z <= ARENA - 1.5; z += 2) {
  const p = new THREE.Vector3(x, 0, z), q = p.clone(); resolveCircle(q, 0.9);
  if (q.distanceToSquared(p) < 1e-6) waypoints.push(p);
}

function resetRound() {
  const flip = match.round % 2 === 0; // swap sides each round
  const ps = SPAWNS[flip ? 1 : 0], bs = SPAWNS[flip ? 0 : 1];
  Object.assign(player, { hp: MAX_HP, ammo: MAG, reload: 0, cd: 0, vy: 0, yaw: ps.yaw, pitch: 0, recoil: 0 });
  player.pos.set(ps.x, 0, ps.z); player.vel.set(0, 0, 0);
  bot.hp = MAX_HP; bot.dead = false; bot.pos.set(bs.x, 0, bs.z); bot.yaw = bs.yaw === 0 ? Math.PI : 0;
  bot.target = null; bot.seeTime = 0; bot.cd = 0.5; bot.lastSeen = null;
  botMesh.rotation.set(0, bot.yaw, 0); botMesh.visible = true; bot.death = null; player.death = null;
  resetPose(botMesh); resetPose(playerMesh); clearBlood();
  for (let i = fx.length - 1; i >= 0; i--) if (fx[i].grow) fx.splice(i, 1);
  match.state = 'countdown'; match.lowYou = match.lowBot = false;
  const n = match.round;
  if (n === 1) {
    match.timer = 12;
    match.intro = [
      { t: 11.9, b: 'FIGHT NIGHT', sub: 'LIVE FROM DUSTLINE', say: 'intro', hype: 0.5 },
      { t: 8.0, b: 'YOU', sub: 'THE CHALLENGER', say: 'mint', team: 'mint' },
      { t: 5.5, b: 'VOLT', sub: 'THE SPARK OF THE STREETS', say: 'pink', team: 'pink' },
      { t: 2.1, say: 'round1' },
    ];
  } else {
    match.timer = 4;
    match.intro = [{ t: 3.9, say: n >= 3 ? 'final' : 'round2', hype: 0.4 }];
  }
  updateHud();
}
// ---------- Scoreboard ----------
const blank = () => ({ kills: 0, dmg: 0, shots: 0, hits: 0, heads: 0 });
const stats = { you: blank(), bot: blank(), diff: 'normal' };
const RECORD_KEY = 'dustline.record.v1';
function loadRecord() { try { return JSON.parse(localStorage.getItem(RECORD_KEY)) || {}; } catch (e) { return {}; } }
function saveResult(won) {
  const r = loadRecord(), k = stats.diff;
  r[k] = r[k] || { w: 0, l: 0 }; r[k][won ? 'w' : 'l']++;
  try { localStorage.setItem(RECORD_KEY, JSON.stringify(r)); } catch (e) { /* storage unavailable */ }
  showRecord();
}
function showRecord() {
  const r = loadRecord(), names = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };
  const parts = Object.keys(names).filter((k) => r[k]).map((k) => `${names[k]} ${r[k].w}–${r[k].l}`);
  $('record').textContent = parts.length ? 'Your record vs VOLT (W–L): ' + parts.join(' · ') : 'No matches played yet';
}
function renderBoard() {
  const acc = (s) => (s.shots ? Math.round((s.hits / s.shots) * 100) : 0) + '%';
  const row = (name, cls, wins, s) => `<tr class="${cls}"><td>${name}</td><td>${wins}</td><td>${s.kills}</td><td>${Math.round(s.dmg)}</td><td>${acc(s)}</td><td>${s.heads}</td></tr>`;
  $('boardBody').innerHTML = row('YOU', 'you', match.you, stats.you) + row('VOLT', 'bot', match.bot, stats.bot);
  $('boardRound').textContent = match.state === 'matchEnd' ? 'FINAL' : `ROUND ${match.round} · ${stats.diff.toUpperCase()}`;
}
function setBoard(on) { if (on) renderBoard(); $('board').classList.toggle('hidden', !on); }

function startMatch(diff) {
  lockPointer(); // first, while the tap still counts as a user gesture
  bot.diff = DIFF[diff] || DIFF.normal;
  stats.you = blank(); stats.bot = blank(); stats.diff = DIFF[diff] ? diff : 'normal';
  setBoard(false);
  match.you = 0; match.bot = 0; match.round = 1;
  hud.menu.classList.add('hidden'); hud.hud.classList.remove('hidden');
  document.body.classList.add('ingame'); if (IS_TOUCH) $('touch').classList.remove('hidden');
  paused = false;
  if (!actx) { try { actx = new AudioContext(); } catch (e) { /* no audio */ } }
  actx?.resume?.(); loadVoice();
  resetRound();
}
function endRound(playerWon) {
  if (playerWon) match.you++; else match.bot++;
  updateHud();
  if (match.you >= WINS_NEEDED || match.bot >= WINS_NEEDED) {
    match.state = 'matchEnd'; match.timer = 8;
    banner(match.you > match.bot ? 'VICTORY' : 'DEFEAT', `${match.you} – ${match.bot}`);
    saveResult(match.you > match.bot); setBoard(true);
    hype(1); hype(1, match.you > match.bot ? 'mint' : 'pink');
    say(match.you > match.bot ? 'matchwon' : 'matchlost', { urgent: true });
  } else {
    match.state = 'roundEnd'; match.timer = 3;
    banner(playerWon ? 'ROUND WON' : 'ROUND LOST', `${match.you} – ${match.bot}`);
    hype(0.7); hype(1, playerWon ? 'mint' : 'pink');
    say(playerWon ? oneOf(['won1', 'won2']) : oneOf(['lost1', 'lost2']), { urgent: true });
  }
}

// ---------- Input ----------
let paused = false;
// Phones: fullscreen first (browsers only allow an orientation lock while fullscreen), then lock sideways.
function goFullscreenLandscape() {
  const el = document.documentElement;
  const lockSideways = () => { try { screen.orientation?.lock?.('landscape').catch(() => {}); } catch (e) { /* unsupported */ } };
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) { lockSideways(); return; }
    const req = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.();
    Promise.resolve(req).then(lockSideways).catch(() => {});
  } catch (e) { /* fullscreen refused: the "turn your phone" screen covers portrait */ }
}
if (IS_TOUCH) {
  // Leaving fullscreen mid-match (back gesture) pauses; tapping resume goes fullscreen again.
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && match.state !== 'menu' && match.state !== 'matchEnd') setPaused(true); });
}
function lockPointer() {
  if (IS_TOUCH) { goFullscreenLandscape(); return; }
  try { const r = renderer.domElement.requestPointerLock?.(); r?.catch?.(() => {}); } catch (e) { /* refused */ }
}
function setPaused(on) { paused = on; hud.pause.classList.toggle('hidden', !on); if (on) { player.mouseDown = false; touch.mx = touch.my = 0; } }
$('playBot').onclick = () => startMatch($('difficulty').value);
$('view').value = thirdPerson ? '3p' : '1p';
$('view').onchange = () => setView($('view').value === '3p');
const voiceBtn = $('voice');
const showVoice = () => { voiceBtn.textContent = 'ANNOUNCER VOICE: ' + (caster.voice ? 'ON' : 'OFF'); };
showVoice();
voiceBtn.onclick = () => { caster.voice = !caster.voice; try { localStorage.setItem('dustline.voice', caster.voice ? 'on' : 'off'); } catch (e) { /* storage unavailable */ } if (!caster.voice) stopVoice(); showVoice(); };
hud.pause.onclick = () => { setPaused(false); lockPointer(); };
$('rotate').onclick = () => goFullscreenLandscape();
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (!locked && match.state !== 'menu' && !IS_TOUCH) setPaused(true);
});
function jump() { if (player.pos.y <= 0.001 && match.state === 'playing') player.vy = 5; }
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyR') startReload();
  if (e.code === 'KeyV' && match.state !== 'menu') setView(!thirdPerson);
  if (e.code === 'Tab') { e.preventDefault(); if (match.state !== 'menu') setBoard(true); }
  if (e.code === 'KeyC') player.crouch = !player.crouch;
  if (e.code === 'Space') jump();
});
addEventListener('keyup', (e) => { keys[e.code] = false; if (e.code === 'Tab' && match.state !== 'matchEnd') setBoard(false); });
addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== renderer.domElement) return;
  const s = player.ads ? 0.0012 : 0.0022;
  player.yaw -= e.movementX * s; player.pitch -= e.movementY * s;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
});
addEventListener('mousedown', (e) => {
  if (document.pointerLockElement !== renderer.domElement) return;
  if (e.button === 0) player.mouseDown = true;
  if (e.button === 2) player.ads = true;
});
addEventListener('mouseup', (e) => { if (IS_TOUCH) return; if (e.button === 0) player.mouseDown = false; if (e.button === 2) player.ads = false; });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// Reload timeline (0..1): tilt the gun in, drop the old mag, bring a new one up, slap it home, rack, tilt back.
function reloadCurve() {
  if (!(player.reload > 0)) return { tilt: 0, drop: 0, jolt: 0, r: -1 };
  const r = 1 - player.reload / RELOAD_TIME, ss = (x) => x * x * (3 - 2 * x);
  const tilt = ss(r < 0.15 ? r / 0.15 : r > 0.85 ? (1 - r) / 0.15 : 1);
  const drop = r < 0.2 ? 0 : r < 0.42 ? ss((r - 0.2) / 0.22) : r < 0.5 ? 1 : r < 0.72 ? 1 - ss((r - 0.5) / 0.22) : 0;
  const jolt = r > 0.72 && r < 0.8 ? Math.sin((r - 0.72) / 0.08 * Math.PI) : r > 0.86 && r < 0.92 ? -0.6 * Math.sin((r - 0.86) / 0.06 * Math.PI) : 0;
  return { tilt, drop, jolt, r };
}
function applyReloadPose() {
  const { tilt, drop, jolt, r } = reloadCurve(), mag = viewGun.userData.mag;
  viewGun.rotation.set(0.18 * tilt + 0.12 * jolt, 0.08 * tilt, 0.75 * tilt);
  viewGun.position.y -= 0.03 * tilt; viewGun.position.y += 0.015 * jolt;
  mag.position.y = mag.userData.home.y - 0.4 * drop; mag.position.z = mag.userData.home.z + 0.1 * drop;
  mag.visible = drop < 0.97;
  // sounds at each step
  const steps = [[0.2, 'magout'], [0.72, 'magin'], [0.86, 'rack']];
  while (r >= 0 && player.reloadStep < steps.length && r >= steps[player.reloadStep][0]) sfx(steps[player.reloadStep++][1], 1.2);
}
function startReload() { if (player.reload <= 0 && player.ammo < MAG && match.state === 'playing') { player.reload = RELOAD_TIME; player.reloadStep = 0; } }

// ---------- Touch controls (phones / tablets) ----------
const touch = { mx: 0, my: 0, stickId: null, sx: 0, sy: 0, look: new Map() };
if (IS_TOUCH) {
  document.body.classList.add('touch');
  $('ctlDesktop').classList.add('hidden'); $('ctlTouch').classList.remove('hidden');
  const stick = $('stick'), knob = $('knob'), R = 60;
  const lookStart = (e) => touch.look.set(e.pointerId, { x: e.clientX, y: e.clientY });
  $('touch').addEventListener('pointerdown', (e) => {
    if (e.target.closest('.tb') || paused) return;
    if (e.clientX < innerWidth * 0.45 && touch.stickId === null) {
      touch.stickId = e.pointerId; touch.sx = e.clientX; touch.sy = e.clientY;
      stick.style.left = e.clientX + 'px'; stick.style.top = e.clientY + 'px'; stick.style.display = 'block';
      $('moveHint').classList.add('hidden');
    } else lookStart(e);
  });
  addEventListener('pointermove', (e) => {
    if (e.pointerId === touch.stickId) {
      let dx = e.clientX - touch.sx, dy = e.clientY - touch.sy; const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      knob.style.transform = `translate(${dx}px,${dy}px)`;
      touch.mx = dx / R; touch.my = -dy / R;
    }
    const l = touch.look.get(e.pointerId);
    if (l) {
      const s = player.ads ? 0.0028 : 0.0055;
      player.yaw -= (e.clientX - l.x) * s; player.pitch -= (e.clientY - l.y) * s;
      player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
      l.x = e.clientX; l.y = e.clientY;
    }
  });
  const end = (e) => {
    if (e.pointerId === touch.stickId) { touch.stickId = null; touch.mx = touch.my = 0; stick.style.display = 'none'; knob.style.transform = ''; }
    touch.look.delete(e.pointerId);
    if (e.pointerId === touch.fireId) { player.mouseDown = false; touch.fireId = null; $('tFire').classList.remove('on'); }
  };
  addEventListener('pointerup', end); addEventListener('pointercancel', end);
  const btn = (id, fn) => $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (!paused) fn(e); });
  btn('tFire', (e) => { touch.fireId = e.pointerId; player.mouseDown = true; lookStart(e); $('tFire').classList.add('on'); });
  btn('tAim', () => { player.ads = !player.ads; $('tAim').classList.toggle('on', player.ads); });
  btn('tJump', () => jump());
  btn('tCrouch', () => { player.crouch = !player.crouch; $('tCrouch').classList.toggle('on', player.crouch); });
  btn('tReload', () => startReload());
  btn('tCam', () => setView(!thirdPerson));
  $('tBoard').addEventListener('pointerdown', (e) => { e.stopPropagation(); if (match.state !== 'matchEnd') setBoard($('board').classList.contains('hidden')); });
  $('tPause').addEventListener('pointerdown', (e) => { e.stopPropagation(); setPaused(true); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && match.state !== 'menu') setPaused(true); });
}

// ---------- Player ----------
const tmpV = new THREE.Vector3();
function playerShoot() {
  player.ammo--; player.cd = FIRE_GAP; stats.you.shots++;
  sfx('shot');
  flash.intensity = 4; flashMesh.visible = true; setTimeout(() => { flash.intensity = 0; flashMesh.visible = false; }, 40);
  const moving = player.vel.length() > 0.5;
  const spread = (player.ads ? 0.002 : 0.012) + (moving ? 0.015 : 0) + (player.pos.y > 0.01 ? 0.04 : 0) + player.recoil * 0.02;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  dir.x += (Math.random() - 0.5) * spread; dir.y += (Math.random() - 0.5) * spread; dir.z += (Math.random() - 0.5) * spread;
  dir.normalize();
  // In third person the camera sits behind the player: start the ray level with the player so nothing behind them is hit.
  const origin = camera.position.clone();
  if (thirdPerson) {
    const eye = new THREE.Vector3(player.pos.x, player.pos.y + player.eye, player.pos.z);
    origin.addScaledVector(dir, Math.max(0, eye.sub(camera.position).dot(dir)));
  }
  ray.set(origin, dir); ray.far = 200;
  const hits = ray.intersectObjects([...solids, ...(bot.dead ? [] : [botMesh])], true);
  const muzzle = (thirdPerson ? playerGunTip : flash).getWorldPosition(tmpV).clone();
  const end = hits.length ? hits[0].point : origin.clone().addScaledVector(dir, 200);
  tracer(muzzle, end);
  if (hits.length) {
    const h = hits[0];
    if (h.object.userData.part) {
      const head = h.object.userData.part === 'head';
      const dmg = Math.min(Math.max(bot.hp, 0), head ? DMG_HEAD : DMG_BODY);
      stats.you.hits++; stats.you.dmg += dmg; if (head) stats.you.heads++;
      bot.hp -= head ? DMG_HEAD : DMG_BODY;
      showHit(head); sfx(head ? 'head' : 'hit');
      hype(head ? 0.5 : 0.12, 'mint'); if (head) hype(0.15);
      if (head && bot.hp > 0 && caster.talk <= 0) say(oneOf(['head1', 'head2', 'head3']));
      if (bot.hp > 0 && bot.hp <= MAX_HP * 0.3 && !match.lowBot) { match.lowBot = true; if (caster.talk <= 0) say('voltlow'); }
      bloodSpray(h.point, dir.clone().setY(0).normalize(), head ? 18 : 9);
      bot.lastSeen = player.pos.clone(); bot.seeTime = Math.max(bot.seeTime, bot.diff.react * 0.6); // getting shot alerts the bot
      if (bot.hp <= 0) killBot();
    } else impact(h.point, 0xffe600);
  }
  // recoil
  player.pitch += 0.012 + Math.random() * 0.006; player.yaw += (Math.random() - 0.5) * 0.008;
  player.recoil = Math.min(1, player.recoil + 0.15);
  if (player.ammo <= 0) startReload();
}
function killBot() {
  bot.dead = true; bot.hp = 0; stats.you.kills++;
  bot.death = startDeath(botMesh, bot.yaw);
  endRound(true);
}
// Knocked backwards off their feet: body tips over from the ankles, arms fly up, then a pool of blood spreads.
function startDeath(mesh, faceYaw) {
  mesh.rotation.order = 'YXZ';
  return { t: 0, x: mesh.position.x, z: mesh.position.z, yaw: faceYaw, pooled: false, twist: (Math.random() - 0.5) * 0.6 };
}
function updateDeath(mesh, d, dt) {
  d.t += dt;
  const k = Math.min(1, d.t / 0.6), e = 1 - Math.pow(1 - k, 3);
  const settle = k < 1 ? 0 : Math.max(0, 0.06 * Math.sin((d.t - 0.6) * 18) * Math.exp(-(d.t - 0.6) * 8)); // small bounce on landing
  mesh.rotation.set(-Math.PI / 2 * e + settle, d.yaw + d.twist * e, Math.sin(k * Math.PI) * 0.25);
  const back = 0.8 * e;
  mesh.position.set(d.x - Math.sin(d.yaw) * back, 0.14 * e, d.z - Math.cos(d.yaw) * back);
  mesh.scale.y = 1;
  mesh.children[4].rotation.set(-0.35 - 2.5 * e, 0, -0.5 * e);
  mesh.children[5].rotation.set(-0.35 - 2.0 * e, 0, 0.6 * e);
  mesh.children[0].rotation.x = 0.45 * e; mesh.children[1].rotation.x = -0.2 * e;
  if (k >= 1 && !d.pooled) {
    d.pooled = true;
    const along = 0.8 + 0.9; // under the torso once fallen
    const pool = groundSplat(d.x - Math.sin(d.yaw) * along, d.z - Math.cos(d.yaw) * along, 1.3);
    pool.scale.set(0.05, 0.05, 1); fx.push({ obj: pool, life: 1, max: 1, grow: 1.1, keep: true });
  }
}
function resetPose(mesh) {
  mesh.scale.set(1, 1, 1);
  mesh.children[4].rotation.set(-0.35, 0, -0.08); mesh.children[5].rotation.set(-0.35, 0, 0.08);
  mesh.children[0].rotation.set(0, 0, 0); mesh.children[1].rotation.set(0, 0, 0);
}
function updatePlayer(dt) {
  const canMove = match.state === 'playing' || match.state === 'roundEnd';
  const fwd = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) + touch.my;
  const side = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + touch.mx;
  const touchSprint = Math.hypot(touch.mx, touch.my) > 0.95 && touch.my > 0.7;
  const sprint = (keys.ShiftLeft || touchSprint) && fwd > 0 && !player.ads && !player.crouch;
  if (sprint) player.crouch = false;
  const speed = player.crouch ? 2.2 : player.ads ? 3 : sprint ? 6.6 : 4.5;
  const wish = new THREE.Vector3(
    -Math.sin(player.yaw) * fwd + Math.cos(player.yaw) * side, 0,
    -Math.cos(player.yaw) * fwd - Math.sin(player.yaw) * side);
  if (wish.lengthSq() > 1) wish.normalize();
  wish.multiplyScalar(speed);
  if (!canMove || player.hp <= 0) wish.set(0, 0, 0);
  player.vel.lerp(wish, Math.min(1, dt * 12));
  player.pos.addScaledVector(player.vel, dt);
  player.vy -= 14 * dt; player.pos.y += player.vy * dt;
  if (player.pos.y < 0) { player.pos.y = 0; player.vy = 0; }
  resolveCircle(player.pos, PLAYER_R);

  player.eye += ((player.crouch ? EYE_CROUCH : EYE_STAND) - player.eye) * Math.min(1, dt * 12);
  player.recoil = Math.max(0, player.recoil - dt * 2.5);
  camera.position.set(player.pos.x, player.pos.y + player.eye, player.pos.z);
  camera.rotation.set(player.pitch, player.yaw, 0);
  viewGun.visible = !thirdPerson && player.hp > 0;
  playerMesh.visible = thirdPerson;
  if (thirdPerson) {
    // Over-the-shoulder camera, pulled in if a wall is in the way.
    const pivot = camera.position.clone();
    const want = new THREE.Vector3(player.ads ? 0.55 : 0.75, 0.35, player.ads ? 1.5 : 3.0).applyQuaternion(camera.quaternion);
    const dist = want.length(); want.normalize();
    ray.set(pivot, want); ray.far = dist;
    const hit = ray.intersectObjects(solids, false)[0];
    camera.position.copy(pivot).addScaledVector(want, hit ? Math.max(0.3, hit.distance - 0.25) : dist);
    playerMesh.position.set(player.pos.x, player.pos.y, player.pos.z);
    playerMesh.rotation.set(0, player.yaw + Math.PI, 0);
    playerMesh.scale.y = player.eye / EYE_STAND;
    const sw = player.vel.length() > 0.5 && player.pos.y === 0 ? Math.sin(performance.now() / (sprint ? 80 : 110)) * 0.5 : 0;
    playerMesh.children[0].rotation.x = sw; playerMesh.children[1].rotation.x = -sw;
    if (player.hp > 0) { // reload in third person: support hand drops to the belt for a fresh mag, then slaps it in
      const r = reloadCurve();
      playerMesh.children[4].rotation.set(-0.35 - 1.1 * r.drop + 0.5 * r.tilt, 0, -0.08 - 0.4 * r.drop);
      playerMesh.children[playerMesh.children.length - 2].rotation.z = 0.5 * r.tilt; // the blaster (last child is the aim helper)
    }
  }
  if (player.hp <= 0) {
    if (!player.death) { player.death = startDeath(playerMesh, player.yaw + Math.PI); player.death.x = player.pos.x; player.death.z = player.pos.z; }
    updateDeath(playerMesh, player.death, dt);
    if (!thirdPerson) { // first person: drop to the floor and roll over
      const k = Math.min(1, player.death.t / 0.6);
      camera.position.y = player.pos.y + EYE_STAND + (0.3 - EYE_STAND) * k;
      camera.rotation.set(player.pitch + 0.5 * k, player.yaw, 0.9 * k);
    }
  }

  // weapon sway / ADS
  const bob = player.vel.length() > 0.5 && player.pos.y === 0 ? Math.sin(performance.now() / (sprint ? 90 : 130)) * 0.012 : 0;
  const target = (player.ads ? ADS : HIP).clone(); target.y += bob; target.z += player.cd > 0.05 ? 0.03 : 0;
  viewGun.position.lerp(target, Math.min(1, dt * 14));
  applyReloadPose();
  camera.fov += ((player.ads ? (thirdPerson ? 58 : 50) : 75) - camera.fov) * Math.min(1, dt * 14); camera.updateProjectionMatrix();
  $('crosshair').style.opacity = player.ads && !thirdPerson ? 0 : 1;

  player.cd -= dt;
  if (player.reload > 0) { player.reload -= dt; if (player.reload <= 0) { player.ammo = MAG; player.reload = 0; } }
  if (match.state === 'playing' && player.mouseDown && player.cd <= 0 && player.reload <= 0 && player.ammo > 0) playerShoot();
}

// ---------- Bot AI ----------
function botEye() { return new THREE.Vector3(bot.pos.x, 1.65, bot.pos.z); }
function playerAimPoint() { return new THREE.Vector3(player.pos.x, player.pos.y + player.eye - 0.25, player.pos.z); }
function pickWaypoint(nearPlayer) {
  let best = null, bestScore = Infinity;
  for (let i = 0; i < 25; i++) {
    const w = waypoints[(Math.random() * waypoints.length) | 0];
    const ref = nearPlayer ? (bot.lastSeen || player.pos) : bot.pos;
    const score = w.distanceTo(ref) + Math.random() * 6 + (nearPlayer ? 0 : -w.distanceTo(bot.pos) * 0.3);
    if (score < bestScore && !blocked(new THREE.Vector3(bot.pos.x, 0.5, bot.pos.z), new THREE.Vector3(w.x, 0.5, w.z))) { best = w; bestScore = score; }
  }
  return best ? best.clone() : null;
}
function updateBot(dt) {
  if (bot.dead) { if (bot.death) updateDeath(botMesh, bot.death, dt); return; }
  if (match.state !== 'playing') return;
  const D = bot.diff;
  const eye = botEye(), aim = playerAimPoint();
  const toPlayer = aim.clone().sub(eye);
  const dist = toPlayer.length();
  const facing = new THREE.Vector3(Math.sin(bot.yaw), 0, Math.cos(bot.yaw));
  const inView = facing.dot(toPlayer.clone().setY(0).normalize()) > -0.2 || dist < 6;
  const sees = player.hp > 0 && inView && !blocked(eye, aim);

  let desiredYaw = bot.yaw;
  let move = new THREE.Vector3();
  if (sees) {
    bot.seeTime += dt; bot.lastSeen = player.pos.clone();
    desiredYaw = Math.atan2(toPlayer.x, toPlayer.z);
    // strafe while fighting
    bot.strafeT -= dt;
    if (bot.strafeT <= 0) { bot.strafe = Math.random() < 0.5 ? -1 : 1; bot.strafeT = 0.6 + Math.random() * 1.2; }
    const right = new THREE.Vector3(toPlayer.z, 0, -toPlayer.x).normalize();
    move.copy(right).multiplyScalar(bot.strafe * D.speed * 0.6);
    if (dist > 18) move.addScaledVector(toPlayer.clone().setY(0).normalize(), D.speed * 0.5);
    bot.target = null;
    // shooting
    bot.cd -= dt;
    if (bot.seeTime > D.react && bot.cd <= 0) {
      bot.cd = D.gap; bot.burst++;
      if (bot.burst > 5) { bot.burst = 0; bot.cd = 0.45; }
      botShoot(dist, aim);
    }
  } else {
    bot.seeTime = Math.max(0, bot.seeTime - dt * 2);
    if (!bot.target || bot.pos.distanceTo(bot.target) < 0.8) bot.target = pickWaypoint(true);
    if (bot.target) {
      const d = bot.target.clone().sub(bot.pos).setY(0);
      move.copy(d.normalize().multiplyScalar(D.speed));
      desiredYaw = Math.atan2(d.x, d.z);
    }
  }
  // turn smoothly
  let dy = desiredYaw - bot.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  bot.yaw += dy * Math.min(1, dt * 8);
  botMesh.rotation.y = bot.yaw;
  // move + collide
  bot.pos.addScaledVector(move, dt); bot.pos.y = 0;
  resolveCircle(bot.pos, PLAYER_R);
  // unstick
  bot.stuckT += dt;
  if (bot.stuckT > 1) { if (bot.pos.distanceTo(bot.lastPos) < 0.3 && !sees) bot.target = pickWaypoint(false); bot.lastPos.copy(bot.pos); bot.stuckT = 0; }
  // simple walk animation
  const legs = [botMesh.children[0], botMesh.children[1]];
  const sw = move.lengthSq() > 0.1 ? Math.sin(performance.now() / 110) * 0.5 : 0;
  legs[0].rotation.x = sw; legs[1].rotation.x = -sw;
}
function botShoot(dist, aim) {
  const D = bot.diff;
  const muzzle = new THREE.Vector3(0.12, 1.3, 0.9).applyAxisAngle(new THREE.Vector3(0, 1, 0), bot.yaw).add(bot.pos);
  let chance = D.hit * Math.max(0.25, 1 - dist / 45);
  if (player.vel.length() > 3) chance *= 0.65;
  if (player.crouch) chance *= 0.85;
  if (player.pos.y > 0.1) chance *= 0.6;
  const hit = Math.random() < chance;
  stats.bot.shots++;
  const vol = Math.max(0.15, 1 - dist / 50);
  sfx('shot', vol);
  const end = aim.clone();
  if (!hit) end.add(new THREE.Vector3((Math.random() - 0.5) * 1.5, (Math.random() - 0.3) * 1.2, (Math.random() - 0.5) * 1.5));
  tracer(muzzle, end, 0x20e3b2);
  if (hit) {
    const head = Math.random() < 0.12, dmg = BOT_DMG * (head ? 2.5 : 1);
    stats.bot.hits++; stats.bot.dmg += Math.min(player.hp, dmg); if (head) stats.bot.heads++;
    player.hp -= dmg;
    hurtFlash(head); sfx('hurt');
    const chest = playerAimPoint(); bloodSpray(chest, chest.clone().sub(bot.pos).setY(0).normalize(), head ? 14 : 7);
    hype(head ? 0.5 : 0.12, 'pink');
    if (player.hp > 0 && player.hp <= MAX_HP * 0.3 && !match.lowYou) { match.lowYou = true; if (caster.talk <= 0) say('youlow'); }
    if (player.hp <= 0) { player.hp = 0; stats.bot.kills++; endRound(false); }
    updateHud();
  }
}

// ---------- Main loop ----------
const clock = new THREE.Clock();
function tick() {
  const dt = Math.min(0.05, clock.getDelta());
  if (paused) { /* frozen */ } else if (match.state !== 'menu') {
    if (match.state === 'countdown') {
      match.timer -= dt;
      while (match.intro?.length && match.timer <= match.intro[0].t) {
        const e = match.intro.shift();
        if (e.say) say(e.say, { urgent: true });
        if (e.b === 'YOU' || e.b === 'VOLT') { /* fighter intro */ }
        if (e.b) banner(e.b, e.sub);
        if (e.hype) hype(e.hype);
        if (e.team) hype(0.9, e.team);
      }
      if (match.timer <= 3) banner(match.timer > 0 ? String(Math.ceil(match.timer)) : '', `ROUND ${match.round}`);
      if (match.timer <= 0) { match.state = 'playing'; banner(''); say('fight', { urgent: true }); hype(0.6); }
    } else if (match.state === 'roundEnd') {
      match.timer -= dt;
      if (match.timer <= 0) { match.round++; banner(''); resetRound(); }
    } else if (match.state === 'matchEnd') {
      match.timer -= dt;
      if (match.timer <= 0) {
        match.state = 'menu'; banner(''); stopVoice();
        hud.hud.classList.add('hidden'); setPaused(false); setBoard(false); hud.menu.classList.remove('hidden');
        $('touch').classList.add('hidden'); document.body.classList.remove('ingame');
        document.exitPointerLock?.();
      }
    }
    updatePlayer(dt);
    updateBot(dt);
    updateHud();
  } else {
    // menu: slow orbit camera
    const t = performance.now() / 9000;
    camera.position.set(Math.cos(t) * 28, 14, Math.sin(t) * 28); camera.lookAt(0, 0, 0);
  }
  hitTimer -= dt; if (hitTimer <= 0) $('hitmarker').style.opacity = 0;
  updateFx(dt);
  if (!paused) { updateCrowd(dt); updateMC(dt); updateStadium(dt); }
  updateBotBar();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
resetRound(); match.state = 'menu'; showRecord();
tick();

// Debug/test hook
window.__dustline = { player, bot, match, startMatch, touch, stats, endRound, setBoard, killBot, clipBuf };
