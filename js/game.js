// DEAD AIR (デッド・エアー) — 1v1 death-row broadcast arena shooter (vs bot).
import * as THREE from 'three';
import { RoundedBoxGeometry } from '../vendor/addons/RoundedBoxGeometry.js';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from '../vendor/addons/utils/SkeletonUtils.js';
import { initAudio, voiceOut, duckMusic, sfx, uiSound, footsteps, stepAt, STEP_HEAR, jumpSound, landSound, slideLoop } from './audio.js?v=wcall4'; // all sound lives in js/audio.js
import { createLearner, SQUAD_GENES } from './botlearn.js?v=squad1'; // self-learning bot DNA (see BOT LEARNING below)
import { TRAINED } from './trained-dna.js?v=wcall4'; // best DNA from bot-vs-bot training (tools/train-bots.cjs)

// ---------- Config ----------
let ARENA = 30;                // half-size of the square arena (the big team map widens it while it is up)
const ARENA_STD = 30, BIG_HALF = 56, RUSH_HALF = 120, RUSH_W = 16; let BIG_BUILD = false, BIG_FIT = 62;
const BOOST_PADS = []; // OVERTIME EXPRESSWAY: { x0, x1, z0, z1, kind: 'strip' | 'jump', axis: 'x' | 'z' }
const LOBBY_SPOT = { x: -(ARENA - 7), z: -(ARENA - 7) }, _zeroV = { x: 0, y: 0, z: 0 }, lobbyAnim = {}; // lobby: where your convict stands
const WALL_H = 4.5;
const PLAYER_R = 0.4;
const EYE_STAND = 1.6, EYE_CROUCH = 1.05;
const MAG = 30, RELOAD_TIME = 2.0, FIRE_GAP = 0.105;
// the rival's gun: its own magazine + reload; slow guns fire slower but hit harder so rival damage per second stays the same
function botGun() { return (bot && bot.gun && WEAPONS[bot.gun]) || null; }
function botMag() { const g = botGun(); return g ? g.mag : MAG; }
function botReload() { const g = botGun(); return (g ? g.reload : RELOAD_TIME) * 1.1; }

const DMG_BODY = 24, DMG_HEAD = 80;
const WINS_NEEDED = 2;
const MAX_HP = 150;
const DIFF = {
  // react: s before first shot · settle: s for aim to fully lock · track: how well it follows moving targets
  // cover/push/flank/dodge: how often it uses those tactics · range: preferred fighting distance
  // expose: s a bot stays in the open before ducking to re-peek · read: how well it reads your weapon, reloads and incoming shots
  easy:   { react: 0.6,  hit: 0.3,  gap: 0.15, speed: 4.4, settle: 1.1, track: 0.5,  head: 0.07, turn: 7,  cover: 0.45, push: 0.25, flank: 0.3,  dodge: 0.35, strafeMin: 0.7,  range: 10, expose: 3.5, read: 0.35 },
  normal: { react: 0.35, hit: 0.45, gap: 0.12, speed: 5.3, settle: 0.7, track: 0.7,  head: 0.13, turn: 10, cover: 0.85, push: 0.55, flank: 0.6,  dodge: 0.7,  strafeMin: 0.4,  range: 11, expose: 2.2, read: 0.7 },
  hard:   { react: 0.2,  hit: 0.58, gap: 0.1,  speed: 6.0, settle: 0.4, track: 0.88, head: 0.2,  turn: 14, cover: 1.01, push: 0.85, flank: 0.85, dodge: 0.95, strafeMin: 0.22, range: 12, expose: 1.5, read: 1 },
};
const BOT_DMG = 13;
// ---------- Bot fighting styles ----------
// How a bot plays comes partly from its gun (2 times in 3) and partly from a dice roll.
// careful: slower, holds cover, leans and peeks corners, keeps its distance (slow / precise guns)
// rusher: charges you, slide-jumps in, hardly takes cover (SMGs, shotguns, close-range guns)
// balanced: the old all-round bot
// Each knob scales (x) or adds to (+) the difficulty values in DIFF; the other knobs are read in updateBot.
const BOT_STYLES = {
  careful:  { name: 'CAREFUL', speed: 0.8, cover: 0.3, push: 0.3, flank: 0.75, expose: 0.55, dodge: 0.85, range: [16, 26], peekSpeed: 0.45, hold: 1.8, lean: 0.95, leans: 5, slide: 0.35, rush: 0 },
  balanced: { name: 'BALANCED', speed: 1, cover: 0, push: 1, flank: 1, expose: 1, dodge: 1, range: null, peekSpeed: 0.7, hold: 1, lean: 0.7, leans: 3, slide: 1, rush: 0 },
  rusher:   { name: 'RUSHER', speed: 1.15, cover: -0.45, push: 1.9, flank: 0.5, expose: 3, dodge: 1.1, range: [3, 6], peekSpeed: 1, hold: 0.4, lean: 0.25, leans: 1, slide: 2.2, rush: 1 },
};
const GUN_STYLE = { rail: 'careful', capsule: 'careful', sixer: 'careful', splatter: 'careful', slinger: 'careful',
  smg: 'rusher', flash: 'rusher', jump: 'rusher', stitcher: 'rusher',
  rifle: 'balanced', plasma: 'balanced', holdout: 'balanced' };
function pickBotStyle(gunId) { // weapon-led, with some surprise
  const lean = GUN_STYLE[gunId] || 'balanced';
  if (Math.random() < 0.67) return lean;
  const others = Object.keys(BOT_STYLES).filter((k) => k !== lean); return others[(Math.random() * others.length) | 0];
}
const _styled = new Map();
function styledDiff(D, styleId) { // DIFF row with a style's multipliers baked in (cached)
  const S = BOT_STYLES[styleId] || BOT_STYLES.balanced, key = D;
  let m = _styled.get(key); if (!m) _styled.set(key, (m = {}));
  if (!m[styleId]) m[styleId] = { ...D, speed: D.speed * S.speed, cover: Math.max(0, Math.min(1.05, D.cover + S.cover)), push: Math.min(1, D.push * S.push), flank: Math.min(1, D.flank * S.flank), expose: D.expose * S.expose, dodge: Math.min(1, D.dodge * S.dodge), style: S, styleId };
  return m[styleId];
}
function styleRange(S, r) { return S.range ? Math.max(S.range[0], Math.min(S.range[1], r)) : r; }

// ---------- Renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
const IS_TOUCH = matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch');
renderer.setPixelRatio(Math.min(devicePixelRatio, IS_TOUCH ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.BasicShadowMap; // hard-edged shadows suit the cel look
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x140c26); // indoors: the roof and hall walls close everything in
scene.fog = new THREE.Fog(0x24163f, 38, 92); // twilight-purple haze

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 300);
camera.rotation.order = 'YXZ';
scene.add(camera);

scene.add(new THREE.HemisphereLight(0xc8a8ff, 0x3a2050, 1.05));
const sun = new THREE.DirectionalLight(0xfff2dc, 1.9); // overhead house lights
sun.position.set(6, 30, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(IS_TOUCH ? 1024 : 2048, IS_TOUCH ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -38, right: 38, top: 38, bottom: -38, near: 1, far: 90 });
sun.shadow.bias = -0.001;
scene.add(sun);

// ---------- Cel shading ----------
const steps = new THREE.DataTexture(new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]), 3, 1);
steps.minFilter = steps.magFilter = THREE.NearestFilter; steps.needsUpdate = true;
const toon = (color, map) => { // environment: hard bands, shadows tinted indigo/purple
  const m = new THREE.MeshToonMaterial({ color, map: map || null, gradientMap: steps });
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>',
    'float lum_ = dot(outgoingLight, vec3(0.299,0.587,0.114)); vec3 base_ = diffuseColor.rgb; outgoingLight = mix(outgoingLight * vec3(0.62,0.5,1.0), outgoingLight, smoothstep(0.05, 0.4, lum_ / max(0.05, dot(base_, vec3(0.299,0.587,0.114)))));\n outgoingLight = mix(vec3(dot(outgoingLight, vec3(0.299,0.587,0.114))) * vec3(0.92,0.95,1.08), outgoingLight, 0.55) * 0.8; // muted, slate-leaning\n float hatch_ = step(0.72, fract((gl_FragCoord.x + gl_FragCoord.y) / 7.0)) * (1.0 - smoothstep(0.08, 0.3, lum_)); outgoingLight *= 1.0 - 0.35 * hatch_; // ink grime hatching in the shadows\n#include <opaque_fragment>'); };
  m.customProgramCacheKey = () => 'envTint'; return m;
};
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
Promise.all([document.fonts?.load('40px "Russo One"'), document.fonts?.load('italic 700 40px "Chakra Petch"'), document.fonts?.load('40px "Share Tech Mono"'), document.fonts?.load('900 40px "Noto Sans JP"', 'ラーメン脱獄恩赦看守電波夜行自由禁止監視中電池麺鍵屋放送中第四区無料危険修理ラジオ質屋弁当薬局囚局')]).then(() => redrawables.forEach((f) => f())).catch(() => {});
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  redrawables.push(() => { const g = c.getContext('2d'); g.clearRect(0, 0, w, h); draw(g, w, h); t.needsUpdate = true; });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
// District colour script (this arena): dominant twilight purple, indigo shadows, neon orange accent.
const DISTRICT = { surface: '#5e4a8a', shadow: '#241a52', accent: '#ff7a1a' };
// Clean, flat, painted surfaces with hard "baked" light and shadow bands; no photo noise.
function bakedBands(g, w, h) {
  g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, 0, w, h * 0.12);          // light catching the top
  g.fillStyle = 'rgba(36,26,82,0.45)'; g.fillRect(0, h * 0.82, w, h * 0.18);      // indigo contact shadow at the base
}
function bricks(g, w, h, base) {
  g.fillStyle = DISTRICT.shadow; g.fillRect(0, 0, w, h); // mortar = shadow colour
  const bw = 64, bh = 24, alt = new THREE.Color(base).offsetHSL(0, 0, -0.05).getStyle();
  for (let row = 0; row * bh < h; row++) for (let col = -1; col * bw < w; col++) {
    const x = col * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
    g.fillStyle = (row * 7 + col * 3) % 5 === 0 ? alt : base; g.fillRect(x + 3, y + 3, bw - 6, bh - 6);
  }
  bakedBands(g, w, h);
}
const tex = {
  ground: canvasTex(256, 256, (g, w, h) => { // flat painted asphalt slab with crisp seams
    g.fillStyle = '#3e3560'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#352d55'; g.fillRect(0, 0, w / 2, h / 2); g.fillRect(w / 2, h / 2, w / 2, h / 2);
    g.strokeStyle = DISTRICT.shadow; g.lineWidth = 3; g.strokeRect(1.5, 1.5, w - 3, h - 3);
  }),
  wood: canvasTex(128, 128, (g, w, h) => { // chunky toy crate, accent-orange planks
    g.fillStyle = '#e0853a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#b8612a'; for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 4);
    g.strokeStyle = '#7a3a1a'; g.lineWidth = 10; g.beginPath(); g.moveTo(6, 6); g.lineTo(w - 6, h - 6); g.stroke();
    g.strokeRect(5, 5, w - 10, h - 10);
  }),
  concrete: canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#8f86b0'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#6e6494'; g.lineWidth = 4; g.strokeRect(2, 2, w - 4, h - 4);
    g.fillStyle = '#6e6494'; for (let x = 32; x < w; x += 64) for (let y = 32; y < h; y += 64) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    bakedBands(g, w, h);
  }),
};
tex.ground.repeat.set(45, 45);
const wallTexes = ['#5e4a8a', '#6b5694', '#55427e'].map((c) => canvasTex(512, 256, (g, w, h) => bricks(g, w, h, c)));
const contTexes = ['#ff7a1a', '#6b4fb0', '#3b2d6e'].map((base) => canvasTex(512, 256, (g, w, h) => {
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  const dark = new THREE.Color(base).offsetHSL(0, 0, -0.12).getStyle();
  for (let x = 0; x < w; x += 32) { g.fillStyle = dark; g.fillRect(x, 0, 10, h); } // corrugation as flat bands
  g.font = '900 44px "Russo One", Impact, sans-serif'; g.fillStyle = '#ffffff';
  g.fillText('SECTOR 4', 26, 64); g.font = '900 30px "Russo One", "Noto Sans JP", sans-serif'; g.fillText('第四区画  貨物', 26, 104);
  bakedBands(g, w, h);
}));


// ---------- Arena ----------
const solids = [];      // meshes bullets collide with
const colliders = [];   // AABBs for movement {minX,maxX,minZ,maxZ,h}

const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), toon(0xffffff, tex.ground)); // 300 m: the Flag Rush street is 240 m long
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
const hazardTex = canvasTex(64, 32, (g, w, h) => { g.fillStyle = '#ffd400'; g.fillRect(0, 0, w, h); g.fillStyle = '#14101e'; for (let x = -h; x < w + h; x += 32) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 16, h); g.lineTo(x + 16 + h, 0); g.lineTo(x + h, 0); g.closePath(); g.fill(); } });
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
  const hz = hazardTex.clone(); hz.needsUpdate = true; hz.repeat.set(Math.max(2, long * 2), 1); if (w <= d) hz.rotation = Math.PI / 2;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(w > d ? long - 0.2 : 0.3 * t, 0.1, w > d ? 0.3 * t : long - 0.2), toon(0xffffff, hz));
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
const BUILT = { tower: 0x8d8a94, stair: 0x9b978f, rail: 0x6c6876, shack: 0xa39e96, roof: 0x5d5966, dock: 0x8f8a80, lintel: 0xa39e96 };
function addBox(x, z, w, d, h, kind, y0 = 0) {
  let mat;
  if (BUILT[kind]) {
    const t = tex.concrete.clone(); t.needsUpdate = true; t.repeat.set(Math.max(1, Math.round(Math.max(w, d) / 2.5)), Math.max(1, Math.round((h - y0) / 2)));
    mat = toon(BUILT[kind], t);
  } else if (kind === 'container') {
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
    const r = Math.min(kind === 'wall' ? 0.18 : kind === 'container' ? 0.1 : 0.07, Math.min(w, d, h - y0) * 0.3);
    m = new THREE.Mesh(new RoundedBoxGeometry(w, h - y0, d, BUILT[kind] ? 2 : 3, r), mat);
    m.position.set(x, y0 + (h - y0) / 2, z);
  }
  m.position.x = x; m.position.z = z;
  m.castShadow = m.receiveShadow = true;
  if (kind !== 'wall' || (w < 4 && d < 4)) outline(m, 0.035); // ink only on cover you can use, not the backdrop walls
  scene.add(m); solids.push(m);
  if (kind === 'container') containerDetail(m, w, d, h);
  if (kind === 'crate') crateDetail(m, w, d, h);
  colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, h, y0 });
  return m;
}

// Perimeter walls
addBox(0, -ARENA - 0.5, ARENA * 2 + 2, 1, WALL_H, 'wall');
addBox(0, ARENA + 0.5, ARENA * 2 + 2, 1, WALL_H, 'wall');
addBox(-ARENA - 0.5, 0, 1, ARENA * 2, WALL_H, 'wall');
addBox(ARENA + 0.5, 0, 1, ARENA * 2, WALL_H, 'wall');

// Point-symmetric cover layout (fair for both spawns)
const _yardMark = { sc: scene.children.length, col: colliders.length, sol: solids.length }; // everything from here to the pillars is the LOCKDOWN YARD layout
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

// ---------- Outer yard (bigger map): high ground you can climb, a cell shack with doors and windows, more cover ----------
// Everything is point-symmetric (x,z) -> (-x,-z), so both spawns stay fair. STRUCTS tell the bots how to climb each one.
const STRUCTS = [], doors = [];
function stairs(ex, ez, dx, dz, wide, n, top, run = 0.72) { // ex,ez = edge of the platform; (dx,dz) = way down
  const path = [new THREE.Vector3(ex + dx * run * (n + 0.8), 0, ez + dz * run * (n + 0.8))];
  for (let k = 1; k <= n; k++) {
    const off = run * (n - k + 0.5), cx = ex + dx * off, cz = ez + dz * off, h = top * k / (n + 1);
    addBox(cx, cz, dx ? run : wide, dx ? wide : run, h, 'stair'); path.push(new THREE.Vector3(cx, h, cz));
  }
  return path;
}
for (const s of [1, -1]) {
  const X = (v) => v * s, Z = (v) => v * s, B = (x, z, w, d, h, k, y0) => addBox(X(x), Z(z), w, d, h, k, y0);
  const box = (x0, x1, z0, z1) => ({ minX: Math.min(X(x0), X(x1)), maxX: Math.max(X(x0), X(x1)), minZ: Math.min(Z(z0), Z(z1)), maxZ: Math.max(Z(z0), Z(z1)) });
  // 1) WATCHTOWER: 2.8 m concrete block, stairs on the yard side, waist-high rails for cover
  B(-22, -14, 3.2, 3.2, 2.8, 'tower');
  const tp = stairs(X(-20.4), Z(-14), s, 0, 1.6, 4, 2.8);
  tp.push(new THREE.Vector3(X(-22.2), 2.8, Z(-14)));
  B(-23.5, -14, 0.2, 3.2, 3.75, 'rail', 2.8); B(-22, -15.5, 3.2, 0.2, 3.75, 'rail', 2.8); B(-22, -12.5, 3.2, 0.2, 3.75, 'rail', 2.8);
  STRUCTS.push({ ...box(-23.6, -20.4, -15.6, -12.4), top: 2.8, path: tp });
  // 2) CELL SHACK: 6 x 5 m room, door toward the middle, three windows, roof reached by outside stairs
  const W = 0.3, H = 2.6, RT = 2.85;
  B(19, -0.05, W, 1.9, H, 'shack'); B(19, 3.05, W, 1.9, H, 'shack'); B(19, 1.5, W, 1.2, H, 'lintel', 2.1);         // west wall + door gap
  B(20.1, -1, 2.2, W, H, 'shack'); B(23.9, -1, 2.2, W, H, 'shack'); B(22, -1, 1.6, W, 1.0, 'shack'); B(22, -1, 1.6, W, H, 'lintel', 1.9); // north + window
  B(19.3, 4, 0.6, W, H, 'shack'); B(22.9, 4, 4.2, W, H, 'shack'); B(20.2, 4, 1.2, W, 1.0, 'shack'); B(20.2, 4, 1.2, W, H, 'lintel', 1.9);   // south + window
  B(25, -0.1, W, 1.8, H, 'shack'); B(25, 3.15, W, 1.7, H, 'shack'); B(25, 1.5, W, 1.6, 1.0, 'shack'); B(25, 1.5, W, 1.6, H, 'lintel', 1.9); // east + window
  B(22, 1.5, 6.3, 5.3, RT, 'roof', H);
  B(19.0, 0.2, 0.25, 2.4, 3.55, 'rail', RT); B(19.0, 3.3, 0.25, 1.4, 3.55, 'rail', RT);                                // roof parapet facing the yard
  const sp = stairs(X(24.55 + 0.36), Z(4.95), -s, 0, 1.6, 4, RT); // runs along the south wall, top landing at the east end
  addBox(X(25.33), Z(4.95), 0.84, 1.6, RT, 'stair'); sp.push(new THREE.Vector3(X(25.2), RT, Z(4.95)), new THREE.Vector3(X(24.4), RT, Z(3.2)));
  STRUCTS.push({ ...box(18.85, 25.15, -1.15, 4.15), top: RT, path: sp });
  { // door: swings open when anyone walks up to it
    const pivot = new THREE.Group(); pivot.position.set(X(19), 0, Z(0.9)); scene.add(pivot);
    const panel = new THREE.Mesh(new RoundedBoxGeometry(0.08, 2.05, 1.18, 2, 0.02), toon(0x4f5e74)); panel.position.set(0, 1.03, s * 0.59); pivot.add(panel); outline(panel, 0.02);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.06), toon(0xffd400)); bar.position.set(0.06, 1.0, s * 1.0); pivot.add(bar);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.5), toon(0x14101e)); slot.position.set(0.06, 1.6, s * 0.59); pivot.add(slot);
    solids.push(panel); panel.userData.dynamic = pivot.userData.dynamic = true;
    doors.push({ pivot, cx: X(19), cz: Z(1.5), open: 0, dir: s });
  }
  // window frames (visual)
  const frame = toon(0x2b2733);
  for (const [fx, fz, alongX] of [[22, -1, 1], [20.2, 4, 1], [25, 1.5, 0]]) {
    const len = alongX ? (fx === 22 ? 1.6 : 1.2) : 1.6, bar = new THREE.Mesh(new THREE.BoxGeometry(alongX ? len : 0.08, 0.06, alongX ? 0.08 : len), frame);
    bar.position.set(X(fx), 1.45, Z(fz)); scene.add(bar);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 0.06), frame); post.position.set(X(fx), 1.45, Z(fz)); scene.add(post);
  }
  // 3) LOADING DOCK by the wall: 1.2 m slab you can vault, one step, crates on top
  B(20, -28, 8, 3, 1.2, 'dock'); B(15.4, -28, 1.2, 3, 0.6, 'stair');
  B(18, -28.6, 1.2, 1.2, 2.4, 'crate', 1.2); B(22.4, -27.4, 1.4, 1.4, 2.6, 'crate', 1.2);
  STRUCTS.push({ ...box(16, 24, -29.5, -26.5), top: 1.2, path: [new THREE.Vector3(X(14.2), 0, Z(-28)), new THREE.Vector3(X(15.4), 0.6, Z(-28)), new THREE.Vector3(X(16.8), 1.2, Z(-28))] });
  // 4) CONTAINER CLIMB: two crates as steps up onto the container roof
  B(-7.9, -15.9, 1.2, 1.2, 1.4, 'crate'); B(-7.9, -14.6, 1.2, 1.2, 2.0, 'crate');
  STRUCTS.push({ ...box(-11.2, -8.8, -17, -11), top: 2.6, path: [new THREE.Vector3(X(-6.6), 0, Z(-15.9)), new THREE.Vector3(X(-7.9), 1.4, Z(-15.9)), new THREE.Vector3(X(-7.9), 2.0, Z(-14.6)), new THREE.Vector3(X(-9.6), 2.6, Z(-14.3))] });
  // 5) more cover out in the new ground
  B(24, -10, 1.2, 4, 1.1, 'barrier'); B(14, -23, 1.4, 1.4, 1.4, 'crate'); B(-26, -24, 2.4, 6, 2.6, 'container');
  B(-6, -23.5, 4, 1, 1.1, 'barrier'); B(26, -19, 1.4, 1.4, 1.4, 'crate'); B(12, -24.8, 1.2, 1.2, 1.2, 'crate'); B(-17.5, -8, 1, 3, 1.1, 'barrier');
  B(5, -20, 1.4, 1.4, 1.4, 'crate'); B(-13, -24, 1.2, 3.5, 1.1, 'barrier');
}
function updateDoors(dt) {
  for (const d of doors) {
    let near = false;
    for (const b of [player.pos, bot.pos]) if (Math.hypot(b.x - d.cx, b.z - d.cz) < 1.9 && b.y < 1.5) near = true;
    d.open += ((near ? 1 : 0) - d.open) * Math.min(1, dt * 7);
    d.pivot.rotation.y = d.open * 1.75;
  }
}
// Props (point-symmetric, so both spawns stay fair)
for (const sgn of [1, -1]) {
  addProp(barrel(0x3b2d6e), sgn * 12, sgn * -14, 0.38, 1.05);
  addProp(barrel(0xff7a1a), sgn * 12.8, sgn * -14.6, 0.38, 1.05);
  addProp(barrel(0x6b4fb0), sgn * -6, sgn * -17.5, 0.38, 1.05);
  addProp(tireStack(4), sgn * 20.3, sgn * -20.3, 0.6, 1.3);
  addProp(tireStack(3), sgn * -20.3, sgn * -20.3, 0.6, 1.0);
  for (const [cx, cz] of [[3.6, -14.8], [-3.6, -14.8], [-15.2, 0]]) { const c = cone(); c.position.set(sgn * cx, 0, sgn * cz); c.rotation.y = Math.random(); scene.add(c); }
}
// ---------- ARENA MAPS: each map owns its cover layout (meshes, colliders, bullet solids, climbable structures) ----------
const mapReg = {};
function mapCollect(id, mk) {
  const g = new THREE.Group(); g.userData.mapId = id;
  for (const k of scene.children.slice(mk.sc)) g.add(k);
  scene.add(g);
  mapReg[id] = { group: g, colliders: colliders.slice(mk.col), solids: solids.slice(mk.sol), structs: STRUCTS.slice(mk.st ?? 0) };
}
mapCollect('yard', _yardMark);
// Rounded pillars along the perimeter walls
for (let u = -ARENA; u <= ARENA; u += 8.8) for (const [px, pz] of [[u, -ARENA - 0.5], [u, ARENA + 0.5], [-ARENA - 0.5, u], [ARENA + 0.5, u]]) {
  if (Math.abs(px) > ARENA && Math.abs(u) < 3) continue; // leave the announcer side clear
  const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.6, WALL_H + 0.3, 20), toon(0x9a968f)); pil.position.set(px, (WALL_H + 0.3) / 2, pz);
  pil.castShadow = true; scene.add(pil);
  const capb = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), toon(0x4a4655)); capb.position.y = (WALL_H + 0.3) / 2; pil.add(capb);
}

const SPAWNS = [{ x: 0, z: -26, yaw: Math.PI }, { x: 0, z: 26, yaw: 0 }];

// ---------- Urban street: shopfronts, doors, windows, signs on the inner faces of the perimeter ----------
{
  const ink = toon(0x14101e), white = toon(0xf2f2f2), grey = toon(0xb8b8c8);
  const glassDark = new THREE.MeshBasicMaterial({ color: 0x2a3c8e }), glassLit = new THREE.MeshBasicMaterial({ color: 0xffe98a });
  const rb = (w, h, d, r = 0.04) => new RoundedBoxGeometry(w, h, d, 2, r);
  const put = (parent, geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; }; // backdrop: no ink lines
  function door(g, x) {
    const col = toon(pick([0xff7a1a, 0x5e4a8a, 0x3b2d6e, 0xf2eee8]));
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
      c.font = '900 72px "Russo One", "Russo One", "Noto Sans JP", "Hiragino Sans", "Yu Gothic", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.shadowColor = color; c.shadowBlur = 18; c.fillStyle = color; c.fillText(text, w / 2, h / 2 + 4, w - 24); c.shadowBlur = 0; c.fillStyle = '#fff'; c.globalAlpha = 0.5; c.fillText(text, w / 2, h / 2 + 4, w - 24);
    }) }), x, y, 0.17);
  }
  const NAMES = ['ラーメン NOODLES', 'レコード RECORDS', 'ゲーム ARCADE', '24時間 DELI', 'カラオケ', 'スニーカー', 'ピザ PIZZA', '理容 BARBER', 'ランドリー', 'タトゥー INK'];
  const NEON = ['#ff7a1a', '#ffa24a', '#b48cff', '#ff7a1a'];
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
  const hallMat = toon(0x2a1a4a), steel = toon(0x4a3a68), black = toon(0x14101e);
  for (let side = 0; side < 4; side++) { // hall walls with an LED ribbon at the top of the stands
    const ang = side * Math.PI / 2;
    const w = new THREE.Mesh(new THREE.BoxGeometry(HALL * 2 + 2, ROOF_Y, 1), hallMat);
    w.position.set(Math.sin(ang) * (HALL + 0.5), ROOF_Y / 2, Math.cos(ang) * (HALL + 0.5)); w.rotation.y = ang; scene.add(w);
    const led = new THREE.Mesh(new THREE.BoxGeometry(HALL * 2, 0.35, 0.1), new THREE.MeshBasicMaterial({ color: 0xff7a1a }));
    led.position.set(Math.sin(ang) * HALL, 9.2, Math.cos(ang) * HALL); led.rotation.y = ang; scene.add(led); stadium.leds = (stadium.leds || []).concat(led);
    for (const off of [-14, 14]) { // exit signs over the tunnels
      const ex = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.5), new THREE.MeshBasicMaterial({ map: canvasTex(128, 46, (g, cw, ch) => { g.fillStyle = '#0a7a3a'; g.fillRect(0, 0, cw, ch); g.fillStyle = '#fff'; g.font = 'bold 30px sans-serif'; g.textAlign = 'center'; g.fillText('EXIT', cw / 2, 34); }) }));
      ex.position.set(Math.sin(ang) * (HALL - 0.05) + Math.cos(ang) * off, 11, Math.cos(ang) * (HALL - 0.05) - Math.sin(ang) * off); ex.rotation.y = ang + Math.PI; scene.add(ex);
    }
  }
  const roofShape = new THREE.Shape(); const R_ = HALL + 1; roofShape.moveTo(-R_, -R_); roofShape.lineTo(R_, -R_); roofShape.lineTo(R_, R_); roofShape.lineTo(-R_, R_); roofShape.lineTo(-R_, -R_);
  const hole_ = new THREE.Path(); hole_.absarc(0, 0, 9, 0, Math.PI * 2, true); roofShape.holes.push(hole_);
  const roofMat = toon(0x241a52); roofMat.side = THREE.DoubleSide;
  const roof = new THREE.Mesh(new THREE.ShapeGeometry(roofShape, 32), roofMat);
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
  const n = IS_TOUCH ? 3 : 6, colors = [0xff7a1a, 0x9a5cff, 0xff2e93, 0xffb03a, 0x7a5cff, 0xff7a1a];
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
  if (warden.on > 0 && match.state !== 'menu') { // Warden cut-in, redrawn ~20 fps for the waveform
    const s = stadium.screens, now = performance.now(); if (now - (s.wt || 0) < 50) return; s.wt = now; s.key = 'warden';
    drawWardenJumbo(s.canvas.getContext('2d'), s.canvas.width, s.canvas.height); s.tex.needsUpdate = true; return;
  }
  const lead = match.state === 'menu' ? '' : player.hp > bot.hp + 0.5 ? 'you' : bot.hp > player.hp + 0.5 ? 'bot' : 'even';
  const s = stadium.screens, key = `${match.you}-${match.bot}-${match.round}-${match.state === 'menu'}-${lead}-${Math.ceil(match.clock ?? 0)}-${match.sd}`;
  if (s.key === key) return; s.key = key;
  const g = s.canvas.getContext('2d'), w = s.canvas.width, h = s.canvas.height;
  g.fillStyle = '#0c0a14'; g.fillRect(0, 0, w, h);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (match.state === 'menu') {
    g.font = '900 104px "Russo One", Impact, sans-serif'; g.fillStyle = '#ffe600'; g.fillText('DEAD AIR', w / 2, h / 2 - 34);
    g.font = '900 34px "Russo One", "Noto Sans JP", sans-serif'; g.fillStyle = '#ffffff'; g.fillText('デッド・エアー', w / 2, h / 2 + 22);
    g.font = '900 40px "Russo One", Impact, sans-serif'; g.fillStyle = '#ff2e93'; g.fillText('● DEATH ROW LIVE', w / 2, h / 2 + 60);
  } else {
    // whoever is winning the duel takes over the big screen
    if (lead === 'you' || lead === 'bot') { g.fillStyle = lead === 'you' ? '#1fa6a0' : '#ff2e93'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,0.25)'; for (let x = -h; x < w; x += 60) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 26, h); g.lineTo(x + 26 + h, 0); g.lineTo(x + h, 0); g.fill(); } }
    g.font = '900 30px "Russo One", Impact, sans-serif'; g.fillStyle = match.sd ? '#ffe600' : '#ff2e55'; g.fillText(match.sd ? '☠ DEAD AIR · SUDDEN DEATH' : '● LIVE · DEAD AIR', w / 2, 30);
    g.font = '900 92px "Russo One", Impact, sans-serif'; g.fillStyle = '#ffffff'; g.strokeStyle = '#14101e'; g.lineWidth = 10;
    const name = lead === 'you' ? F().name : lead === 'bot' ? rival.name : 'DEAD EVEN';
    g.strokeText(name, w / 2, 108, w - 30); g.fillText(name, w / 2, 108, w - 30);
    g.font = '900 34px "Russo One", Impact, sans-serif'; g.fillStyle = '#ffe600';
    g.fillText(lead === 'even' ? `ROUND ${match.round}` : `LEADS THE DUEL · ROUND ${match.round}`, w / 2, 168, w - 30);
    g.font = '900 46px "Russo One", Impact, sans-serif'; g.fillStyle = '#fff'; g.fillText(`${match.you} – ${match.bot}   ·   ${fmtClock(match.clock ?? 0)}`, w / 2, 222);
  }
  s.tex.needsUpdate = true;
}
const _tgt = new THREE.Vector3();
function updateStadium(dt) {
  stadium.t += dt;
  const t = stadium.t, hypeLvl = Math.min(1, crowd.excite + Math.max(crowd.mint, crowd.pink) * 0.6);
  for (const s of stadium.spots) {
    // sweep across the arena floor; sweep faster and brighter when the crowd is hyped
    const sp = 0.12; // slow, steady sweep
    if (s.fixed) _tgt.copy(s.fixed); else _tgt.set(Math.sin(t * sp + s.phase) * 15, 0, Math.cos(t * sp * 0.8 + s.phase * 1.3) * 15);
    s.spot.target.position.copy(_tgt);
    s.spot.intensity = s.fixed ? 9 * (s.lvl ?? 1) : 3.5;
    s.beam.lookAt(_tgt);
    s.beam.scale.z = s.spot.position.distanceTo(_tgt) / s.len;
    s.beam.material.opacity = 0.05 * (s.lvl ?? 1); s.lens.visible = (s.lvl ?? 1) > 0.3;
  }
  const pulse = 0.5 + 0.5 * Math.sin(t * 0.4); // gentle breathing
  for (const l of stadium.leds) l.material.color.setHSL(0.06, 1, 0.45 + 0.05 * pulse); // neon orange
  for (const r of stadium.ring) r.material.color.setHSL(0.06, 0.95, 0.5 + 0.05 * pulse);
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

{
  const ADS_ = [
    ['RHYTHM IS LAW', 'リズムは法律だ', '#ff7a1a', '#2a1a4a'],
    ['STAY IN LINE.', 'STAY IN TUNE. 整列せよ', '#9a5cff', '#ffe600'],
    ['VOLTAGE+', 'エナジー全開 ⚡ DRINK LOUD', '#ffe600', '#14101e'],
    ['DEAD AIR', 'デッド・エアー 毎晩LIVE', '#ff2e93', '#ffffff'],
    ['WIN YOUR PARDON', '恩赦は視聴率しだい', '#20e3b2', '#14101e'],
    ['NO PARDON BEYOND THIS LINE', '死刑囚チャンネル', '#ff7a1a', '#ffffff'],
  ];
  let i = 0;
  for (let side = 0; side < 4; side++) for (const off of [-9, 9]) {
    const [big, small, bg, fg] = ADS_[i++ % ADS_.length], ang = side * Math.PI / 2;
    const t = canvasTex(512, 220, (g, w, h) => {
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(0,0,0,0.25)'; for (let x = -h; x < w; x += 40) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 18, h); g.lineTo(x + 18 + h, 0); g.lineTo(x + h, 0); g.fill(); } // hazard-stripe texture
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = '900 96px "Russo One", Impact, sans-serif'; g.fillText(big, w / 2, 90, w - 30);
      g.font = '900 40px "Russo One", "Noto Sans JP", "Hiragino Sans", "Yu Gothic", sans-serif'; g.fillText(small, w / 2, 172, w - 30);
    });
    const b = new THREE.Mesh(new THREE.PlaneGeometry(11, 4.7), new THREE.MeshBasicMaterial({ map: t }));
    b.position.set(Math.sin(ang) * (HALL - 0.1) + Math.cos(ang) * off, 14.2, Math.cos(ang) * (HALL - 0.1) - Math.sin(ang) * off);
    b.rotation.y = ang + Math.PI; scene.add(b);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(11.5, 5.2, 0.2), toon(0x14101e)); frame.position.copy(b.position).addScaledVector(new THREE.Vector3(Math.sin(ang), 0, Math.cos(ang)), 0.12); frame.rotation.y = ang; scene.add(frame);
  }
}

// ---------- Y2K street clutter: toy-like cars, vending machines, CRTs, power lines, stencil type ----------
{
  const rb = (w, h, d, r = 0.08) => new RoundedBoxGeometry(w, h, d, 2, r);
  const accent = toon(0xff7a1a), purple = toon(0x6b4fb0), ink = toon(0x14101e), glass = new THREE.MeshBasicMaterial({ color: 0x2a2060 });
  function toyCar(color) { // squat, chunky, slightly cartoonish
    const g = new THREE.Group();
    const body = new THREE.Mesh(rb(1.35, 0.75, 2.5, 0.22), toon(color)); body.position.y = 0.62; outline(body, 0.03); g.add(body);
    const cab = new THREE.Mesh(rb(1.15, 0.62, 1.35, 0.2), toon(color)); cab.position.set(0, 1.25, -0.15); outline(cab, 0.03); g.add(cab);
    for (const [w, h, x, z, ry] of [[1.0, 0.42, 0, 0.53, 0], [1.0, 0.42, 0, -0.83, Math.PI], [1.0, 0.4, 0.58, -0.15, Math.PI / 2], [1.0, 0.4, -0.58, -0.15, -Math.PI / 2]]) {
      const wnd = new THREE.Mesh(new THREE.PlaneGeometry(w, h), glass); wnd.position.set(x, 1.28, z); wnd.rotation.y = ry; g.add(wnd);
    }
    for (const sx of [-0.62, 0.62]) for (const sz of [-0.8, 0.8]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.3, 10).rotateZ(Math.PI / 2), ink); wh.position.set(sx, 0.34, sz); g.add(wh); const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.32, 8).rotateZ(Math.PI / 2), toon(0xeeeeee)); hub.position.copy(wh.position); g.add(hub); }
    for (const sx of [-0.45, 0.45]) { const hl = new THREE.Mesh(new THREE.CircleGeometry(0.13, 10), new THREE.MeshBasicMaterial({ color: 0xfff3a0 })); hl.position.set(sx, 0.72, 1.26); g.add(hl); }
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.16), new THREE.MeshBasicMaterial({ color: 0xffffff })); plate.position.set(0, 0.45, 1.26); g.add(plate);
    return g;
  }
  for (const [x, z, col] of [[-21.0, -9, 0xff7a1a], [21.0, 9, 0x6b4fb0]]) { const c = toyCar(col); addProp(c, x, z, 0.0, 1.6); colliders.pop(); colliders.push({ minX: x - 0.7, maxX: x + 0.7, minZ: z - 1.3, maxZ: z + 1.3, h: 1.6 }); }
  // vending machines with a glowing drinks panel
  function vending() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(rb(1.05, 1.95, 0.85, 0.08), toon(0xf2f0ff)); body.position.y = 0.975; outline(body, 0.025); g.add(body);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 1.15), new THREE.MeshBasicMaterial({ map: canvasTex(128, 176, (c, w, h) => {
      c.fillStyle = '#1a1240'; c.fillRect(0, 0, w, h);
      const cols = ['#ff7a1a', '#9a5cff', '#ffffff', '#ff7a1a'];
      for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) { c.fillStyle = cols[(r + k) % 4]; c.fillRect(10 + k * 28, 14 + r * 46, 20, 32); c.fillStyle = '#ffffff'; c.fillRect(12 + k * 28, 50 + r * 46, 16, 4); }
      c.fillStyle = '#ff7a1a'; c.font = '900 22px "Russo One", "Noto Sans JP", sans-serif'; c.fillText('つめた〜い', 8, 170);
    }) }));
    panel.position.set(0, 1.25, 0.43); g.add(panel);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.18, 0.05), ink); slot.position.set(0, 0.35, 0.44); g.add(slot);
    return g;
  }
  for (const [x, z, ry] of [[6, -ARENA + 0.45, 0], [-6, ARENA - 0.45, Math.PI]]) { const v = vending(); v.rotation.y = ry; addProp(v, x, z, 0.55, 1.95); }
  // stacked CRT TVs showing colour bars, next to the vending machines
  const bars = canvasTex(64, 48, (c, w, h) => { ['#ffffff', '#ffe600', '#20e3b2', '#28b4ff', '#ff2e93', '#ff7a1a', '#6b4fb0'].forEach((col, i) => { c.fillStyle = col; c.fillRect(i * w / 7, 0, w / 7 + 1, h); }); });
  for (const [x, z, ry] of [[7.4, -ARENA + 0.4, 0], [-7.4, ARENA - 0.4, Math.PI]]) for (let k = 0; k < 2; k++) {
    const tv = new THREE.Group(); tv.position.set(x + (k ? 0.1 : 0), 0.33 + k * 0.62, z); tv.rotation.y = ry + (k ? 0.15 : -0.05); scene.add(tv);
    const shell = new THREE.Mesh(rb(0.75, 0.6, 0.6, 0.1), toon(k ? 0x6b4fb0 : 0xd8d0f0)); tv.add(shell);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.38), new THREE.MeshBasicMaterial({ map: bars })); scr.position.z = 0.305; tv.add(scr);
  }
  // tangled overhead power lines strung between the street walls
  const wire = new THREE.MeshBasicMaterial({ color: 0x14101e });
  for (const x0 of [-12, 2, 15]) for (let k = 0; k < 3; k++) {
    const y = WALL_H + 0.3 + k * 0.25, sag = 1.2 + k * 0.4, dx = (k - 1) * 0.6;
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(x0 + dx, y, -ARENA), new THREE.Vector3(x0 + dx * 3, y - sag * 2, 0), new THREE.Vector3(x0 - dx, y, ARENA));
    scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.025, 4), wire));
  }
  // stencilled floor typography: SECTOR 4, CAUTION, arrows
  const stencil = (text, sub, w, h, color) => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, map: canvasTex(512, 256, (c, cw, ch) => {
    c.clearRect(0, 0, cw, ch); c.fillStyle = color; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '900 120px "Russo One", Impact, sans-serif'; c.fillText(text, cw / 2, ch * 0.42, cw - 20);
    if (sub) { c.font = '900 56px "Russo One", "Noto Sans JP", sans-serif'; c.fillText(sub, cw / 2, ch * 0.82, cw - 20); }
  }) });
  for (const sgn of [1, -1]) {
    const sec = new THREE.Mesh(new THREE.PlaneGeometry(6, 3), stencil('SECTOR 4', '第四区画', 6, 3, 'rgba(255,122,26,0.75)'));
    sec.rotation.x = -Math.PI / 2; sec.rotation.z = sgn > 0 ? 0 : Math.PI; sec.position.set(sgn * 9.5, 0.012, sgn * -2); scene.add(sec);
    const cau = new THREE.Mesh(new THREE.PlaneGeometry(4, 2), stencil('CAUTION', '注意', 4, 2, 'rgba(255,255,255,0.6)'));
    cau.rotation.x = -Math.PI / 2; cau.rotation.z = sgn > 0 ? Math.PI : 0; cau.position.set(-4.6 * sgn, 0.012, sgn * -19.5); scene.add(cau);
    const arrow = new THREE.Shape(); arrow.moveTo(-0.35, -1); arrow.lineTo(0.35, -1); arrow.lineTo(0.35, 0.2); arrow.lineTo(0.8, 0.2); arrow.lineTo(0, 1.1); arrow.lineTo(-0.8, 0.2); arrow.lineTo(-0.35, 0.2); arrow.closePath();
    for (const ax of [-2.2, 2.2]) { const ar = new THREE.Mesh(new THREE.ShapeGeometry(arrow), new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 })); ar.rotation.x = -Math.PI / 2; ar.rotation.z = sgn > 0 ? Math.PI : 0; ar.position.set(ax, 0.012, sgn * -16.4); scene.add(ar); }
  }
}

// ---------- Sci-fi megastructures looming over the street ----------
{
  const white = toon(0xf4f2ff), chrome = toon(0xb8b4d0), neon = new THREE.MeshBasicMaterial({ color: 0xff7a1a });
  // white-and-chrome corporate monoliths in the hall corners, laced with neon tubes
  for (const [x, z] of [[-28.5, -28.5], [28.5, -28.5], [-28.5, 28.5], [28.5, 28.5]]) {
    const m = new THREE.Mesh(new RoundedBoxGeometry(3.2, ROOF_Y, 3.2, 2, 0.4), white); m.position.set(x, ROOF_Y / 2, z); scene.add(m);
    for (let y = 3; y < ROOF_Y; y += 4) { const band = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.3, 3.3), chrome); band.position.set(x, y, z); scene.add(band); }
    for (const [ox, oz] of [[1.62, 0], [-1.62, 0], [0, 1.62], [0, -1.62]]) { const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, ROOF_Y - 2, 6), neon); tube.position.set(x + ox, ROOF_Y / 2, z + oz); scene.add(tube); }
  }
  // glass dome skylight in the roof, showing the night outside
  const dome = new THREE.Mesh(new THREE.SphereGeometry(9, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x8fa8ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }));
  dome.position.y = ROOF_Y; scene.add(dome);
  for (let i = 0; i < 12; i++) { // dome ribs
    const rib = new THREE.Mesh(new THREE.TorusGeometry(9, 0.08, 4, 24, Math.PI / 2), chrome); rib.position.y = ROOF_Y; rib.rotation.y = (i / 12) * Math.PI * 2; rib.rotation.z = Math.PI / 2; rib.rotation.order = 'YZX'; scene.add(rib);
  }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(9, 0.25, 6, 48).rotateX(Math.PI / 2), chrome); ring.position.y = ROOF_Y; scene.add(ring);
  const stars = new THREE.BufferGeometry(), sp = [];
  for (let i = 0; i < 160; i++) { const a = Math.random() * Math.PI * 2, r = Math.random() * 60; sp.push(Math.cos(a) * r, ROOF_Y + 25 + Math.random() * 20, Math.sin(a) * r); }
  stars.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  scene.add(new THREE.Points(stars, new THREE.PointsMaterial({ color: 0xffffff, size: 0.35, fog: false })));
  // surreal authoritarian monument: a giant white watching eye hung over the west stands
  const eye = new THREE.Group(); eye.position.set(-HALL + 1.5, 15.5, 0); eye.rotation.y = Math.PI / 2; scene.add(eye);
  const lid = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.45, 6, 24), white); lid.scale.set(1.4, 0.75, 1); eye.add(lid);
  const ball = new THREE.Mesh(new THREE.CircleGeometry(3.0, 24), white); ball.scale.set(1.4, 0.72, 1); ball.position.z = -0.05; eye.add(ball);
  const iris = new THREE.Mesh(new THREE.CircleGeometry(1.25, 24), neon); iris.position.z = 0.05; eye.add(iris);
  const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.55, 20), new THREE.MeshBasicMaterial({ color: 0x14101e })); pupil.position.z = 0.08; eye.add(pupil);
  stadium.eye = { iris, pupil };
}

// ---------- Collision helpers ----------
// Heights: a collider can be stood on (top = h) and can float (bottom = y0, for lintels, roofs, railings).
const STEP_UP = 0.62, MANTLE = 0.8, BODY_H = 1.8;
function groundAt(x, z, y, r = PLAYER_R, reach = STEP_UP) {
  let g = 0; const m = r * 0.5;
  for (const c of colliders) {
    if (c.h > y + reach || c.h <= g || c.noTop) continue;
    if (x > c.minX - m && x < c.maxX + m && z > c.minZ - m && z < c.maxZ + m) g = c.h;
  }
  return g;
}
function ceilingAt(x, z, y) { // lowest floating underside above the head
  let top = Infinity;
  for (const c of colliders) { const y0 = c.y0 || 0; if (y0 > 0 && y0 >= y + 0.5 && y0 < top && x > c.minX && x < c.maxX && z > c.minZ && z < c.maxZ) top = y0; }
  return top;
}
// ---- parkour probes (box colliders + arena edge): the nearest wall beside you, and a ledge you can pull up onto ----
function wallNear(pos, dist = 0.32) {
  let best = null, bd = PLAYER_R + dist;
  for (const c of colliders) {
    if (c.h < pos.y + 0.9 || (c.y0 || 0) > pos.y + 1.2) continue; // must be a real wall at chest height
    const cx = Math.max(c.minX, Math.min(pos.x, c.maxX)), cz = Math.max(c.minZ, Math.min(pos.z, c.maxZ)), dx = pos.x - cx, dz = pos.z - cz, d = Math.hypot(dx, dz);
    if (d < bd && d > 1e-4) { bd = d; best = { nx: dx / d, nz: dz / d, c }; }
  }
  const L = ARENA - 0.4; // the arena's outer walls count too
  for (const [v, nx, nz] of [[L - pos.x, -1, 0], [pos.x + L, 1, 0], [L - pos.z, 0, -1], [pos.z + L, 0, 1]]) if (v < bd) { bd = v; best = { nx, nz, c: null }; }
  return best;
}
function ledgeAhead(pos, dx, dz, maxUp) { // top of the box just in front of you, if it is a climbable height
  const x = pos.x + dx * (PLAYER_R + 0.35), z = pos.z + dz * (PLAYER_R + 0.35);
  const top = groundAt(x, z, pos.y, 0.05, maxUp);
  if (top <= pos.y + MANTLE * 0.9 || top > pos.y + maxUp) return null;
  if (ceilingAt(x, z, top) < top + BODY_H) return null; // no headroom up there
  return { top, x: pos.x + dx * (PLAYER_R + 0.45), z: pos.z + dz * (PLAYER_R + 0.45) };
}
function resolveCircle(pos, r, reach = STEP_UP) {
  for (const c of colliders) {
    if (pos.y >= c.h - reach || pos.y + BODY_H <= (c.y0 || 0)) continue; // over it (or can step up) / under it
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
const ray = new THREE.Raycaster(); ray.layers.enableAll(); // merged static meshes keep raycasting on a hidden layer
function blocked(from, to) {
  const dir = to.clone().sub(from); const dist = dir.length(); dir.normalize();
  ray.set(from, dir); ray.far = dist;
  return ray.intersectObjects(solids, true).length > 0 || (smokes.length > 0 && smokeBlocks(from, to));
}

// ---------- Audio (synthesized) ----------
let actx = null;
// Sound effects, music and volume: see js/audio.js

// ---------- Rival character: "VOLT", an original street skater ----------
// Character shading: hard 3-band toon ramp + high self-illumination + a crisp rim light so fighters pop off dark backdrops.
function charMat(color, rim = 0xffffff, map = null) {
  const m = new THREE.MeshToonMaterial({ color, map, gradientMap: steps });
  m.emissive = new THREE.Color(color).multiplyScalar(0.2);
  m.userData.rim = new THREE.Color(rim);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rimColor = { value: m.userData.rim };
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform vec3 rimColor;\nvoid main() {')
      .replace('#include <opaque_fragment>', `
        float rimF = 1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0);
        outgoingLight += rimColor * step(0.68, rimF) * 0.6;
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'charRim';
  return m;
}
// Skin: 3-step cel ramp with colour: lit base, warm mid-shadow transition, deep cool shadow (brow, nose, chin)
function skinMat(color, rim = 0xffffff) {
  const m = new THREE.MeshToonMaterial({ color, gradientMap: steps }); m.emissive = new THREE.Color(color).multiplyScalar(0.16); m.userData.rim = new THREE.Color(rim);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rimColor = { value: m.userData.rim };
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec3 rimColor;\nvoid main() {').replace('#include <opaque_fragment>', `
      float lum = dot(outgoingLight, vec3(.299, .587, .114)) / max(dot(diffuseColor.rgb, vec3(.299, .587, .114)), 0.001);
      vec3 warm = outgoingLight * vec3(1.1, 0.94, 0.86), deep = outgoingLight * vec3(0.8, 0.84, 1.14);
      outgoingLight = lum < 0.42 ? deep : lum < 0.8 ? warm : outgoingLight;
      float rimF = 1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0);
      outgoingLight += rimColor * step(0.7, rimF) * 0.5;
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'skinRamp';
  return m;
}
// Face structure presets: geometry (jaw, chin, cheekbones, brow ridge, nose) + paint (hollows, lines, tired eyes)
const FACES = {
  youth:   { label: 'YOUTHFUL STREET-RUNNER', jaw: 0.92, chin: 0.9,  cheek: 0.9,  brow: 0.8,  nose: 0.9,  hollow: 0.15, lines: 0,   tired: 0.1,  tension: 0.3 },
  angular: { label: 'ANGULAR / GAUNT',        jaw: 0.86, chin: 1.0,  cheek: 1.2,  brow: 1.05, nose: 1.05, hollow: 0.7,  lines: 0.3, tired: 0.45, tension: 0.6 },
  square:  { label: 'SQUARE-JAWED',           jaw: 1.2,  chin: 1.2,  cheek: 1.0,  brow: 1.2,  nose: 1.1,  hollow: 0.2,  lines: 0.2, tired: 0.2,  tension: 0.7 },
  sharp:   { label: 'SHARP-FEATURED',         jaw: 0.95, chin: 1.12, cheek: 1.25, brow: 1.0,  nose: 1.18, hollow: 0.4,  lines: 0.1, tired: 0.15, tension: 0.8 },
  veteran: { label: 'WEATHERED VETERAN',      jaw: 1.1,  chin: 1.0,  cheek: 1.05, brow: 1.3,  nose: 1.15, hollow: 0.45, lines: 1,   tired: 0.75, tension: 0.5 },
  soft:    { label: 'ROUND & SOFT',           jaw: 1.06, chin: 0.85, cheek: 0.85, brow: 0.85, nose: 0.95, hollow: 0.05, lines: 0.1, tired: 0.3,  tension: 0.2 },
};
const faceOf = (c) => FACES[c.face] || FACES[Object.keys(FACES)[(parseInt(c.inmate, 10) || 7) % 6]];
// Realistic cel-shaded face paint, lit from upper left: cool shadow shapes (sockets, nose side, under nose/lip/chin, cheek hollows),
// almond eyes with limbal ring, pupil, lid shadow and catchlights, tapered brows with tension, drawn lips, optional wear
function faceTex(iris, F = FACES.youth, o = {}) {
  return canvasTex(512, 320, (g) => {
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 512, 320); g.setTransform(2, 0, 0, 2, 0, 0); // redraws reuse this context: reset, never stack scales
    const cool = (a) => `rgba(38,26,66,${a})`, ink = '#120e16', E = (x, y, rx, ry, rot, fill) => { g.fillStyle = fill; g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, 7); g.fill(); };
    for (const sx of [-1, 1]) {
      E(128 + sx * 46, 70, 29, 15, 0, cool(0.26 + F.hollow * 0.08));
      E(128 + sx * 62, 118, 20, 8 + F.hollow * 4, sx * 0.5, cool((0.08 + F.hollow * 0.26) * (o.fem ? 0.45 : 1)));
      E(128 + sx * 47, 91, 15, 4, 0, cool(0.1 + F.tired * 0.22 + (o.tired ? 0.18 : 0)));
    }
    const fem = !!o.fem; // female face paint: softer nose and chin shading, lashes, finer arched brows, fuller tinted lips, a little blush
    g.fillStyle = cool(fem ? 0.18 : 0.32); g.beginPath(); g.moveTo(133, 74); g.quadraticCurveTo(142, 96, 140, 112); g.lineTo(128, 118); g.lineTo(131, 80); g.fill();
    E(128, 121, fem ? 9 : 13, fem ? 2.6 : 3.4, 0, cool(fem ? 0.28 : 0.4)); E(128, 143, 13, 4, 0, cool(fem ? 0.16 : 0.3)); E(128, 157, 22, 5, 0, cool(fem ? 0.12 : 0.24));
    if (fem) for (const sx of [-1, 1]) E(128 + sx * 50, 106, 13, 7, 0, 'rgba(214,92,104,.12)');
    if (o.bruise) { E(78, 112, 15, 10, -0.3, 'rgba(120,110,40,0.22)'); E(78, 112, 9, 6, -0.3, 'rgba(90,40,90,0.2)'); }
    for (const sx of [-1, 1]) { // mirrored frame: +x is always the outer corner
      g.save(); g.translate(128 + sx * 46, 0); g.scale(sx, 1);
      const almond = () => { g.beginPath(); g.moveTo(-19, 77); g.quadraticCurveTo(-3, 64, 19, 73); g.quadraticCurveTo(3, 86, -19, 77); g.closePath(); };
      const lens = o.lens && sx > 0;
      g.save(); almond(); g.fillStyle = '#e4ddd2'; g.fill(); g.clip();
      g.fillStyle = lens ? '#1c2026' : iris; g.beginPath(); g.arc(0, 75, 8.5, 0, 7); g.fill();
      if (lens) { g.strokeStyle = iris; g.lineWidth = 1.6; for (const r of [7, 4.5]) { g.beginPath(); g.arc(0, 75, r, 0, 7); g.stroke(); } g.fillStyle = iris; g.beginPath(); g.arc(0, 75, 2, 0, 7); g.fill(); }
      else { g.strokeStyle = 'rgba(10,8,14,.7)'; g.lineWidth = 1.6; g.beginPath(); g.arc(0, 75, 8, 0, 7); g.stroke();
        g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.arc(0, 77, 6, 0.2, Math.PI - 0.2); g.fill();
        g.fillStyle = '#0c0a12'; g.beginPath(); g.arc(0, 75, 3.6, 0, 7); g.fill(); }
      g.fillStyle = 'rgba(30,20,40,.5)'; g.fillRect(-22, 60, 44, 9);
      g.restore();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(-3, 72, 1.9, 0, 7); g.fill(); g.globalAlpha = 0.7; g.beginPath(); g.arc(3.5, 78.5, 0.9, 0, 7); g.fill(); g.globalAlpha = 1;
      g.strokeStyle = ink; g.lineCap = 'round'; g.lineWidth = fem ? 4.2 : 3.2; g.beginPath(); g.moveTo(-20, 77); g.quadraticCurveTo(-3, 63, 20, 73); g.stroke();
      g.lineWidth = fem ? 5.5 : 4.5; g.beginPath(); g.moveTo(10, 67.5); g.quadraticCurveTo(17, 69, 21, 73); g.stroke();
      if (fem) { g.lineWidth = 2.4; g.beginPath(); g.moveTo(19, 72.5); g.quadraticCurveTo(25, 70, 28, 65.5); g.stroke(); // winged outer lashes
        g.lineWidth = 1.8; for (const [x0, y0, x1, y1] of [[13, 68, 17, 62], [6, 66.5, 8.5, 60.5]]) { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); } }
      g.lineWidth = 1.2; g.strokeStyle = 'rgba(18,14,22,.55)'; g.beginPath(); g.moveTo(-18, 78); g.quadraticCurveTo(3, 87, 18, 75); g.stroke();
      g.beginPath(); g.moveTo(-14, 64); g.quadraticCurveTo(0, 57, 17, 63); g.stroke();
      const t = F.tension * (fem ? 2.5 : 6), bw = (fem ? 2.6 : 5) * F.brow, ba = fem ? -4 : 0; // female brows: thinner, higher arch, tapered tail
      if (!o.noBrow) { g.fillStyle = o.browCol || '#1a1416'; g.beginPath(); g.moveTo(-20, 55 + t + ba * 0.5); g.quadraticCurveTo(fem ? 8 : 0, 44 - t * 0.3 + ba, 27, 49 + (fem ? 2 : 0)); g.quadraticCurveTo(fem ? 8 : 0, 48 + bw - t * 0.3 + ba, -20, 55 + t + bw + ba * 0.5); g.closePath(); g.fill(); } // 3D brows replace the painted ones
      if (F.lines > 0.4) { g.strokeStyle = cool(0.35 * F.lines); g.lineWidth = 1; for (let k = 0; k < 3; k++) { g.beginPath(); g.moveTo(23, 72 + k * 4); g.lineTo(30, 70 + k * 6); g.stroke(); } }
      g.restore();
    }
    g.strokeStyle = fem ? 'rgba(18,14,22,.3)' : 'rgba(18,14,22,.6)'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(134, fem ? 94 : 84); g.quadraticCurveTo(141, 101, 138, 113); g.stroke();
    if (fem) { E(123, 116, 2.4, 1.3, 0.3, 'rgba(18,10,16,.6)'); E(133, 116, 2.4, 1.3, -0.3, 'rgba(18,10,16,.6)'); } else { E(121, 116, 3.4, 1.8, 0.3, 'rgba(18,10,16,.75)'); E(135, 116, 3.4, 1.8, -0.3, 'rgba(18,10,16,.75)'); } E(126, 108, 4, 2.5, 0, 'rgba(255,240,225,.22)');
    if (fem) { // fuller, narrower lips in a muted rose: cupid's-bow upper lip, rounder lower lip, soft shine
      g.save(); g.translate(128, 132); g.scale(1.3, 1.45); g.translate(-128, -132);
      g.fillStyle = 'rgba(150,52,66,.9)'; g.beginPath(); g.moveTo(114, 132); g.quadraticCurveTo(122, 124.5, 128, 127); g.quadraticCurveTo(134, 124.5, 142, 132); g.quadraticCurveTo(128, 131, 114, 132); g.fill();
      g.fillStyle = 'rgba(168,64,78,.85)'; g.beginPath(); g.moveTo(115, 132.5); g.quadraticCurveTo(128, 143, 141, 132.5); g.quadraticCurveTo(128, 134, 115, 132.5); g.fill();
      g.strokeStyle = ink; g.lineWidth = 1.8; g.beginPath(); g.moveTo(114, 132.3); g.quadraticCurveTo(128, 130.5, 142, 132.3); g.stroke();
      E(130, 136.5, 5, 1.6, 0, 'rgba(255,230,230,.35)'); g.restore();
    } else {
    g.fillStyle = 'rgba(90,30,36,.38)'; g.beginPath(); g.moveTo(111, 131); g.quadraticCurveTo(122, 125, 128, 127.5); g.quadraticCurveTo(134, 125, 145, 131); g.quadraticCurveTo(128, 132, 111, 131); g.fill();
    g.strokeStyle = ink; g.lineWidth = 2.4; g.beginPath(); g.moveTo(110, 132.5); g.quadraticCurveTo(128, 130, 146, 132.5); g.stroke();
    g.lineWidth = 1.4; g.beginPath(); g.moveTo(110, 132.5); g.lineTo(107, 135); g.moveTo(146, 132.5); g.lineTo(149, 135); g.stroke();
    E(128, 137, 9, 2.4, 0, 'rgba(255,228,210,.24)'); }
    if (F.lines > 0) { g.strokeStyle = cool(0.3 * F.lines + 0.05); g.lineWidth = 1.2; for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(128 + sx * 14, 112); g.quadraticCurveTo(128 + sx * 22, 124, 128 + sx * 20, 136); g.stroke(); } }
    if (F.lines > 0.6) { g.lineWidth = 0.9; for (let k = 0; k < 2; k++) { g.beginPath(); g.moveTo(98, 22 + k * 7); g.quadraticCurveTo(128, 18 + k * 7, 158, 22 + k * 7); g.stroke(); } }
    if (o.seam) { g.strokeStyle = 'rgba(170,182,196,.85)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(170, 96); g.quadraticCurveTo(194, 104, 210, 124); g.stroke();
      g.fillStyle = 'rgba(200,210,220,.9)'; for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(174 + k * 11, 99 + k * 6, 1.1, 0, 7); g.fill(); } }
    if (o.cheektape) { g.fillStyle = 'rgba(226,218,198,.95)'; g.save(); g.translate(184, 112); g.rotate(-0.25); g.fillRect(-13, -5, 26, 10); g.fillStyle = 'rgba(160,150,130,.6)'; for (let k = -9; k <= 9; k += 4.5) g.fillRect(k, -3, 1.4, 6); g.restore(); }
  });
}
const faceCache = {};
// Salvaged look for every weapon: bolted plates, a pressure tank, taped grip and a glowing high-voltage coil
function salvage(mk, b) {
  if (b.raw) return; // junk guns from the Gun Lab already wear their own scrap
  const tz = b.tip.z, ty = b.tip.y;
  for (let k = 0; k < 3; k++) mk(new THREE.TorusGeometry(0.042, 0.011, 6, 16), 0x2bf0ff, 0, ty, tz * 0.72 + k * 0.035, { glow: true }); // HV coil
  mk(new THREE.CylinderGeometry(0.032, 0.032, 0.16, 12).rotateX(Math.PI / 2), 0x6b4a3a, 0.075, ty - 0.06, tz * 0.4);                // pressure tank
  mk(new THREE.SphereGeometry(0.02, 8, 6), 0xff2e55, 0.075, ty - 0.03, tz * 0.4 - 0.06, { glow: true });                              // gauge
  for (const sx of [-1, 1]) for (const zz of [0.3, 0.55]) mk(new THREE.SphereGeometry(0.008, 6, 4), 0x8a8e98, sx * 0.05, ty + 0.03, tz * zz); // rivets
  // street-painted stickers + hazard tape slapped on both sides of the body (pixel textures, no outlines on planes)
  const host = b.tip.parent || mk(new THREE.SphereGeometry(0.001), 0, 0, 0, 0, { glass: true }).parent;
  let x0 = 0.05;
  host.children.forEach((m) => { if (!m.isMesh || !m.geometry) return; m.geometry.computeBoundingBox(); const bb = m.geometry.boundingBox; if (bb.max.z - bb.min.z > 0.12) x0 = Math.max(x0, Math.min(0.085, m.position.x + bb.max.x * m.scale.x)); });
  const stick = (kind, w, h, x, y, z, ry) => { const st = mk(new THREE.PlaneGeometry(w, h), 0xffffff, x, y, z, { glass: true }); st.material = new THREE.MeshBasicMaterial({ map: stickerTex(kind), transparent: true, alphaTest: 0.1, color: 0xcfcfcf, side: THREE.DoubleSide }); st.rotation.y = ry; st.rotation.z = (Math.random() - 0.5) * 0.4; return st; };
  for (const sx of [-1, 1]) {
    stick(sx < 0 ? 'icon' : 'num', 0.042, 0.042, sx * (x0 + 0.004), ty + 0.005, tz * 0.22, sx * Math.PI / 2);
    stick('tape', 0.09, 0.02, sx * (x0 + 0.005), ty - 0.035, tz * 0.5, sx * Math.PI / 2);
  }
}
const stickerC = {};
function stickerTex(kind) { // small cached pixel stickers for guns: pictogram, number, hazard tape
  if (stickerC[kind]) return stickerC[kind];
  return (stickerC[kind] = pixelTex(kind === 'tape' ? 32 : 16, kind === 'tape' ? 8 : 16, (g, w, h) => {
    if (kind === 'tape') { for (let x = -8; x < w; x += 6) { g.fillStyle = '#d8b02a'; g.fillRect(0, 0, w, h); break; } g.fillStyle = '#14101e'; for (let x = -8; x < w + 8; x += 6) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 3, h); g.lineTo(x + 3 + h, 0); g.lineTo(x + h, 0); g.fill(); } return; }
    g.fillStyle = '#14101e'; g.fillRect(0, 0, w, h); g.fillStyle = kind === 'icon' ? '#c8662a' : '#e3d6b0'; g.fillRect(1, 1, w - 2, h - 2);
    if (kind === 'icon') { g.fillStyle = '#14101e'; ['....##..', '...##...', '..##....', '.#####..', '...##...', '..##....', '.##.....', '##......'].forEach((row, j) => [...row].forEach((ch, i) => { if (ch === '#') g.fillRect(4 + i, 4 + j, 1, 1); })); }
    else { g.fillStyle = '#a8322e'; g.font = '400 8px "Russo One", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('13', w / 2, h / 2 + 1); }
  }));
}
const grimeTexC = [];
function grimeTex(level = 1) { // painted wear: oil stains, scuffs, ink hatching and rust runs (multiplies the outfit color)
  if (grimeTexC[level]) return grimeTexC[level];
  const n = [0.35, 1, 1.8][level];
  grimeTexC[level] = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    const many = (k) => Math.round(k * n);
    for (let i = 0; i < many(26); i++) { const x = Math.random() * w, y = Math.random() * h, r = 6 + Math.random() * 22; const gr = g.createRadialGradient(x, y, 1, x, y, r); gr.addColorStop(0, 'rgba(40,34,38,.45)'); gr.addColorStop(1, 'rgba(40,34,38,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
    g.strokeStyle = 'rgba(30,24,34,.45)'; g.lineWidth = 1.5;
    for (let i = 0; i < many(14); i++) { const x = Math.random() * w, y = Math.random() * h; for (let k = 0; k < 5; k++) { g.beginPath(); g.moveTo(x + k * 4, y); g.lineTo(x + k * 4 + 8, y + 10); g.stroke(); } }
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 1; for (let i = 0; i < 30; i++) { const x = Math.random() * w, y = Math.random() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 30, y + (Math.random() - 0.5) * 10); g.stroke(); }
    if (level === 2) { g.strokeStyle = 'rgba(20,14,18,.8)'; g.lineWidth = 3; for (let i = 0; i < 10; i++) { const x = Math.random() * w, y = Math.random() * h; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 5; k++) g.lineTo(x + k * 6, y + (k % 2 ? 7 : -7)); g.stroke(); } } // rips
    for (let i = 0; i < many(8); i++) { const x = Math.random() * w, gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(150,72,30,.35)'); gr.addColorStop(1, 'rgba(150,72,30,0)'); g.fillStyle = gr; g.fillRect(x, Math.random() * h * 0.5, 2 + Math.random() * 4, 40 + Math.random() * 80); }
  });
  return grimeTexC[level];
}
function makeRival(c = {}) {
  const g = new THREE.Group();
  const rim = c.rim ?? 0xffffff;
  // Muted, grounded base colors; MA keeps a color at full strength for accents (trims, visors, glows)
  const mute = (col) => { const k = new THREE.Color(col), h = {}; k.getHSL(h); return k.setHSL(h.h, h.s * 0.62, h.l * 0.78); };
  const M = (col) => charMat(mute(col), rim, grimeTex(c.grime ?? 1)), MA = (col) => charMat(col, rim);
  const jacket = M(c.jacket ?? 0xff2e93), pants = M(c.pants ?? 0x2f2a44), shoe = M(c.shoe ?? 0xffe600), white = M(0xf4f4f4);
  const skin = skinMat(c.skin ?? 0x9a6a4a, rim), hair = M(c.hair ?? 0x20e3b2), phones = M(0x14101e), visor = MA(c.visor ?? 0x28b4ff);
  const stripe = MA(c.stripe ?? 0xffe600), glove = M(c.glove ?? 0x14101e), sole = M(0xf2eee8);
  // smooth mid-poly: boxes become rounded, curved parts get enough segments, smooth normals (no facets)
  const facet = (geo) => {
    if (geo.type !== 'BoxGeometry') return geo;
    geo.computeBoundingBox(); const bb = geo.boundingBox, sz = new THREE.Vector3(), ctr = new THREE.Vector3(); bb.getSize(sz); bb.getCenter(ctr);
    return new RoundedBoxGeometry(sz.x, sz.y, sz.z, 3, Math.min(sz.x, sz.y, sz.z) * 0.32).translate(ctr.x, ctr.y, ctr.z);
  };
  const part = (geo, mat, x, y, z, tag, parent = g, t = 0.022) => {
    const m = new THREE.Mesh(facet(geo), mat); m.position.set(x, y, z); m.castShadow = true; m.userData.part = tag;
    outline(m, t * (0.75 + Math.random() * 0.6)); parent.add(m); return m; // hand-inked: slightly uneven line weight
  };
  const joint = (x, y, z) => { const j = new THREE.Group(); j.position.set(x, y, z); g.add(j); return j; };
  const cap = (r, len, seg = 6) => new THREE.CapsuleGeometry(r, len, 4, seg);
  const ball = (r) => new THREE.SphereGeometry(r, 18, 14);
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

  // [0],[1] legs: baggy cargo pants into chunky platform boots
  for (const sx of [-1, 1]) {
    const hip = joint(sx * 0.13, 1.0, 0);
    part(cap(0.135, 0.3), pants, 0, -0.25, 0, 'body', hip);
    part(box(0.1, 0.16, 0.2), pants, sx * 0.13, -0.3, 0.02, 'body', hip, 0.012);         // cargo pocket
    part(cap(0.12, 0.26), pants, 0, -0.58, 0.01, 'body', hip);
    part(box(0.28, 0.3, 0.44), shoe, 0, -0.8, 0.07, 'body', hip, 0.028);                   // chunky boot (oversized)
    part(box(0.32, 0.1, 0.5), sole, 0, -0.95, 0.08, 'body', hip, 0.016);                   // thick platform sole
    part(box(0.29, 0.05, 0.2), stripe, 0, -0.7, 0.1, 'body', hip, 0.01);                   // laces strap
  }
  // [2] cropped jacket: broad shoulders tapering to a thin waist
  const torso = part(new THREE.CylinderGeometry(0.3, 0.2, 0.42, 18), jacket, 0, 1.43, 0, 'body', g, 0.026); torso.scale.set(1, 1, 0.72);
  // [3] bare waist / tee under the cropped jacket
  part(new THREE.CylinderGeometry(0.16, 0.17, 0.2, 18), white, 0, 1.12, 0, 'body');
  // [4],[5] arms: skinny sleeves, oversized gloved hands
  for (const sx of [-1, 1]) {
    const sh = joint(sx * 0.33, 1.58, 0);
    part(ball(0.11), jacket, 0, 0, 0, 'body', sh);
    part(cap(0.085, 0.16), jacket, 0, -0.15, 0, 'body', sh);
    part(box(0.18, 0.06, 0.18), stripe, 0, -0.27, 0, 'body', sh, 0.01);                   // cuff
    part(cap(0.055, 0.2), skin, 0, -0.42, 0, 'body', sh);
    if (sx < 0) { // analog-future wrist gadget with a glowing screen
      part(box(0.14, 0.1, 0.16), phones, 0, -0.44, 0, 'body', sh, 0.01);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.07), new THREE.MeshBasicMaterial({ color: 0xff7a1a })); scr.position.set(-0.071, -0.44, 0); scr.rotation.y = -Math.PI / 2; sh.add(scr);
    }
    part(box(0.19, 0.22, 0.14), glove, 0, -0.62, 0.02, 'body', sh, 0.022);                  // oversized gloved hand
    [-0.34, -0.4, -0.46].forEach((y, k) => part(new THREE.CylinderGeometry(0.066, 0.066, 0.045, 14), k % 2 ? phones : stripe, 0, y, 0, 'body', sh, 0.004)); // striped arm warmer
    sh.rotation.x = -0.35; sh.rotation.z = sx * 0.08;
  }
  part(new THREE.CylinderGeometry(0.17, 0.18, 0.08, 18), stripe, 0, 1.01, 0, 'body', g, 0.012); // belt
  { // printed back graphic: block glyph + inmate number, like a hand-painted team jacket
    const key = `print${c.print ?? '囚'}${c.stripe ?? 0}`;
    const PC = makeRival.pc = makeRival.pc || {};
    const pt = PC[key] || (PC[key] = pixelTex(32, 32, (pg, w, h) => {
      pg.fillStyle = '#' + new THREE.Color(c.stripe ?? 0xffe600).getHexString(); pg.fillRect(2, 2, 28, 22);
      pg.fillStyle = '#14101e'; pg.font = '900 20px "Noto Sans JP", sans-serif'; pg.textAlign = 'center'; pg.textBaseline = 'middle'; pg.fillText(c.print ?? '囚', 16, 14);
      pg.fillStyle = '#e8e2d0'; pg.font = '700 7px "Share Tech Mono", monospace'; pg.fillText(c.inmate ?? '0000', 16, 29);
    }));
    const bp = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), new THREE.MeshBasicMaterial({ map: pt, transparent: true, alphaTest: 0.1, color: 0xb8b8b8 }));
    bp.position.set(0, 1.45, -0.19); bp.rotation.y = Math.PI; bp.rotation.x = 0.12; bp.userData.part = 'body'; g.add(bp);
  }
  part(new THREE.CylinderGeometry(0.05, 0.05, 0.18, 18), M(0xc0c0d0), 0.2, 0.95, -0.06, 'body', g, 0.01); // spray can on the belt
  // head: angular jaw, painted face, visor pushed up, chunky spikes, oversized headphones
  part(new THREE.CylinderGeometry(0.07, 0.08, 0.12, 18), skin, 0, 1.68, 0, 'head');
  const jawW = part(new THREE.CylinderGeometry(0.15, 0.06, 0.28, 18), skin, 0, 1.84, 0.01, 'head');  // jaw wedge
  const head = part(ball(0.19), skin, 0, 1.9, 0, 'head'); head.scale.set(0.95, 0.95, 1);
  const fk = `${c.iris ?? '#20e3b2'}`;
  const FF = faceOf(c), fm = new Set(c.faceMarks || []), fo = { lens: c.kind === 'Humanoid', seam: c.kind === 'Humanoid', tired: fm.has('tired'), bruise: fm.has('bruise'), cheektape: fm.has('cheektape'), browCol: '#' + new THREE.Color(c.hair ?? 0x1a1416).multiplyScalar(0.55).getHexString() };
  const fk2 = fk + JSON.stringify(fo) + (c.face || c.inmate || '');
  faceCache[fk2] = faceCache[fk2] || faceTex(c.iris ?? '#20e3b2', FF, fo);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.19), new THREE.MeshBasicMaterial({ map: faceCache[fk2], transparent: true, alphaTest: 0.04, depthWrite: false }));
  face.position.set(0, 1.87, 0.188); face.userData.part = 'head'; face.renderOrder = 2; g.add(face);
  { // facial planes: brow ridge, nasal bridge + tip, cheekbones, chin, ears (tagged feat so masks can hide them)
    const feat = (geo, x, y, z, kind, ink = false) => { const m = ink ? part(geo, skin, x, y, z, 'head', g, 0.002) : new THREE.Mesh(geo, skin); if (!ink) { m.position.set(x, y, z); m.userData.part = 'head'; g.add(m); } m.userData.feat = kind; return m; };
    jawW.scale.x = FF.jaw; head.scale.x = 0.95 * (0.96 + FF.jaw * 0.04);
    const nb = feat(new THREE.ConeGeometry(0.017 * FF.nose, 0.06, 4), 0, 1.86, 0.183, 'nose'); nb.rotation.set(-0.28, Math.PI / 4, 0); nb.scale.set(0.8, 1, 0.55); // nasal bridge: a sharp wedge, lit on one plane
    for (const sx of [-1, 1]) {
      feat(ball(0.04), sx * 0.182, 1.872, -0.012, 'ear', true).scale.set(0.38, 1, 0.68);                       // ears
    }
    feat(ball(0.045), 0, 1.728, 0.07, 'chin').scale.set(1.15 * FF.chin, 0.75, 0.85);                         // chin
  }
  part(box(0.36, 0.08, 0.1), visor, 0, 2.03, 0.13, 'head', g, 0.012).rotation.x = -0.6;  // visor shades pushed up
  const crown = part(ball(0.2), hair, 0, 1.99, -0.03, 'head'); crown.scale.set(1, 0.6, 1.05);
  for (let i = 0; i < 6; i++) {                                                             // chunky swept-back spikes
    const sp = part(new THREE.ConeGeometry(0.085, 0.4, 16), hair, -0.15 + i * 0.06, 2.12, -0.1, 'head', g, 0.012);
    sp.rotation.x = -0.9; sp.rotation.z = (2.5 - i) * 0.2; sp.userData.spike = true;
  }
  part(new THREE.TorusGeometry(0.22, 0.03, 10, 24, Math.PI), phones, 0, 1.92, -0.01, 'head', g, 0.01);
  for (const sx of [-1, 1]) {
    part(new THREE.CylinderGeometry(0.12, 0.12, 0.1, 18).rotateZ(Math.PI / 2), phones, sx * 0.22, 1.88, 0, 'head', g, 0.014);
    part(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 18).rotateZ(Math.PI / 2), stripe, sx * 0.28, 1.88, 0, 'head', g, 0.006);
  }
  // tech strap across the chest + belt pouch (added before the blaster so it stays the last child)
  const strap = part(box(0.07, 0.62, 0.05), phones, 0, 1.36, 0.2, 'body', g, 0.008); strap.rotation.z = 0.75;
  part(box(0.12, 0.08, 0.06), stripe, 0.04, 1.38, 0.23, 'body', g, 0.008);              // buckle
  part(box(0.18, 0.14, 0.1), phones, -0.2, 1.05, 0.12, 'body', g, 0.012);             // gadget pouch
  if (c.convict !== false) {
    const glow = new THREE.MeshBasicMaterial({ color: c.stripe ?? 0xffe600 });
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.04, 10, 24).rotateX(Math.PI / 2), glow); collar.position.set(0, 1.71, 0); outline(collar, 0.012); g.add(collar);
    const tag = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.04), new THREE.MeshBasicMaterial({ color: 0xff2e55 })); tag.position.set(0, 1.69, 0.15); g.add(tag); // blinking tracker light
    for (const hipJ of [g.children[0], g.children[1]]) { const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.035, 10, 24).rotateX(Math.PI / 2), glow); cuff.position.set(0, -0.66, 0.02); outline(cuff, 0.01); hipJ.add(cuff); }
  }
  if (c.convict !== false) { // heavy bolted restraint collar with a severed chain and cut wires
    const iron = M(0x3a3d44), boltM = M(0x9a9ea8);
    part(new THREE.TorusGeometry(0.15, 0.05, 10, 20).rotateX(Math.PI / 2), iron, 0, 1.7, 0, 'body', g, 0.016);
    for (let k = 0; k < 4; k++) part(ball(0.025), boltM, Math.cos(k * 1.57 + 0.78) * 0.19, 1.7, Math.sin(k * 1.57 + 0.78) * 0.19, 'body', g, 0.005);
    for (let k = 0; k < 3; k++) { const l = part(new THREE.TorusGeometry(0.035, 0.011, 6, 12), iron, 0.02 * k, 1.6 - k * 0.06, 0.19, 'body', g, 0.005); l.rotation.y = k % 2 ? Math.PI / 2 : 0; }
    for (const [x, col] of [[-0.08, 0xff2e55], [0.08, 0xffd400]]) { const wv = part(new THREE.CylinderGeometry(0.008, 0.008, 0.14, 6), MA(col), x, 1.6, 0.16, 'body', g, 0.003); wv.rotation.z = x * 4; }
    for (const sx of [-1, 1]) { const arm = g.children[sx < 0 ? 4 : 5]; // taped-up knuckles
      for (const y of [-0.56, -0.64]) part(box(0.17, 0.035, 0.13), M(0xe8e2d0), 0, y, 0.02, 'body', arm, 0.004).position.y = -0.6 + (y + 0.6); }
    const pad = part(box(0.2, 0.1, 0.22), M(0x6a6458), 0, 0.03, 0, 'body', g.children[4], 0.012); pad.rotation.z = 0.35; // scavenged shoulder padding
    part(box(0.05, 0.12, 0.24), M(0xe8e2d0), -0.02, 0.03, 0, 'body', g.children[4], 0.004).rotation.z = 0.35;
    if (c.kind === 'Humanoid') { // rough welds and a leaking coolant line
      for (let k = 0; k < 6; k++) part(ball(0.018), M(0x8a6a50), -0.12 + k * 0.05, 1.76 + Math.sin(k) * 0.01, 0.09, 'body', g, 0.003);
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0.12, 1.5, -0.2), new THREE.Vector3(0.3, 1.66, -0.16), new THREE.Vector3(0.38, 1.6, 0.02)]);
      const line = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.02, 6), new THREE.MeshBasicMaterial({ color: 0x2bf0ff })); g.add(line);
    }
    if (c.kind === 'Robot') { // welded scrap armor and exposed wiring
      const plate = part(box(0.26, 0.2, 0.04), M(0x5a4a40), -0.1, 1.42, 0.24, 'body', g, 0.008); plate.rotation.z = 0.25;
      for (let k = 0; k < 5; k++) part(ball(0.015), M(0x9a9ea8), -0.22 + k * 0.06, 1.33 + k * 0.015, 0.25, 'body', g, 0.003);
      [0xff2e55, 0xffd400, 0x2bf0ff].forEach((col, k) => { const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0.26, 1.3, 0.05 * k), new THREE.Vector3(0.34, 1.16, 0.06 * k), new THREE.Vector3(0.3, 1.02 - k * 0.03, 0.02)]);
        g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 8, 0.011, 5), new THREE.MeshBasicMaterial({ color: col }))); });
    }
  }
  if (c.extras) c.extras({ part, M, MA, box, ball, cap, g, hideSpikes: () => g.children.forEach((ch) => { if (ch.userData.spike) ch.visible = false; }) });
  // street-style silhouette (inspired by the reference lineup): flared pant cuffs, then lanky proportions with a smaller head
  const flr = g.userData.flare ?? 1;
  if (flr > 0) for (const hipJ of [g.children[0], g.children[1]]) { const fl = part(new THREE.CylinderGeometry(0.13, 0.13 + 0.06 * flr, 0.16, 18), g.userData.flareMat || pants, 0, -0.62, 0.02, 'body', hipJ, 0.014); fl.userData.flare = true; }
  // anatomy pass: real knee and elbow joints (lower limb parts move into a child joint), clavicles, kneecaps, robot gimbals
  {
    const tm = g.children[2].material, mech = c.kind === 'Robot', cyb = c.kind === 'Humanoid', jm = M(0x3a3d44);
    const split = (limb, y) => { const j = new THREE.Group(); j.position.set(0, y, 0); j.userData.joint = true;
      [...limb.children].forEach((k) => { if (k.position.y < y + 0.005) { limb.remove(k); k.position.y -= y; j.add(k); } }); limb.add(j); limb.userData.lower = j; return j; };
    for (const hip of [g.children[0], g.children[1]]) {
      const shin = hip.children.find((k) => k.geometry?.type === 'CapsuleGeometry' && k.position.y < -0.5);
      const knee = split(hip, -0.43);
      const cap_ = part(ball(0.07), mech ? jm : shin?.material || pants, 0, 0, 0.07, 'body', knee, 0.008); cap_.scale.set(0.9, 1, 0.55); // kneecap
      if (mech) part(new THREE.TorusGeometry(0.1, 0.022, 8, 18).rotateY(Math.PI / 2), jm, 0, 0, 0, 'body', knee, 0.006);   // knee gimbal
      part(cap(0.03, 0.05), mech ? jm : skin, 0, -0.49, -0.04, 'body', knee, 0.004).visible = false;                      // ankle (hidden under boots)
    }
    for (const arm of [g.children[4], g.children[5]]) {
      const elbow = split(arm, -0.29);
      if (mech) part(new THREE.TorusGeometry(0.075, 0.018, 8, 16).rotateY(Math.PI / 2), jm, 0, 0, 0, 'body', elbow, 0.005);  // elbow gimbal
      else if (cyb && arm === g.children[5]) part(new THREE.TorusGeometry(0.065, 0.016, 8, 16).rotateX(Math.PI / 2), jm, 0, -0.04, 0, 'body', elbow, 0.004); // prosthetic socket ring
      part(ball(0.06), mech ? jm : arm.children[0]?.material || jacket, 0, 0, 0, 'body', elbow, 0.006);               // elbow
      if (mech) part(new THREE.TorusGeometry(0.12, 0.022, 8, 18), jm, 0, 0, 0, 'body', arm, 0.006);                       // shoulder ball-and-socket gimbal
    }
    for (const sx of [-1, 1]) { // clavicles: the collar line from the sternum notch out to each shoulder
      const cl = part(cap(0.024, 0.17, 8), mech ? jm : tm, sx * 0.13, 1.6, 0.13, 'body', g, 0.005); cl.rotation.z = sx * 1.32; cl.rotation.y = sx * 0.35;
      const tr = part(cap(0.045, 0.1, 8), mech ? jm : tm, sx * 0.13, 1.65, -0.02, 'body', g, 0.006); tr.rotation.z = sx * 1.1;  // trapezius slope neck → shoulder
    }
    if (mech) for (let k = 0; k < 4; k++) part(new THREE.CylinderGeometry(0.055, 0.055, 0.035, 14), jm, 0, 1.2 + k * 0.1, -0.15, 'body', g, 0.004); // spine segments
  }
  // slender street-runner proportions: long tapered legs, narrow waist, lean chest, thin limbs, grounded head size
  const HP = new THREE.Vector3(0, 1.72, 0), HS = 0.69, NECK = 0.045, LEG = 0.15, LIFT = 0.97 * 1.07 * LEG; // ≈ 7.5 heads tall
  const hipJ = [g.children[0], g.children[1]], armJ = [g.children[4], g.children[5]];
  const taper = (y) => 0.74 + 0.12 * THREE.MathUtils.clamp((y - 1.15) / 0.3, 0, 1); // waist 0.74 → chest 0.86
  g.children.forEach((ch) => {
    const isHead = ch.userData.part === 'head' || (ch.isMesh && ch.position.y > 1.74 && !ch.userData.part);
    if (isHead) { ch.position.sub(HP).multiplyScalar(HS).add(HP); ch.scale.multiplyScalar(HS); ch.position.y += NECK; // a real neck under a smaller skull
      if (ch.geometry?.parameters?.radiusTop === 0.07 && ch.geometry.parameters.radiusBottom === 0.08) { ch.scale.y *= 1.9; ch.position.y -= NECK * 0.45; } }
    else if (ch.position.y > 1.55 && ch.position.y < 1.76 && Math.abs(ch.position.x) < 0.26) { ch.position.x *= 0.72; ch.position.z *= 0.72; ch.scale.x *= 0.7; ch.scale.z *= 0.7; ch.scale.y *= 0.8; } // collar hardware hugs the slimmer neck
    else if (hipJ.includes(ch)) { ch.position.x *= 0.8; ch.scale.x *= 0.74; ch.scale.z *= 0.84; ch.scale.y *= 1 + LEG;
      ch.userData.lower.children.forEach((k) => { if (k.position.y < -0.25) { k.scale.x *= 0.9; k.scale.z *= 0.84; k.position.z *= 0.6; } }); } // sleeker, sharper footwear
    else if (armJ.includes(ch)) { ch.position.x *= 0.82; ch.scale.x *= 0.74; ch.scale.z *= 0.74; ch.scale.y *= 1.06;
      ch.userData.lower.children.forEach((k) => { if (k.position.y < -0.25) { k.position.y = -0.31 + (k.position.y + 0.31) * 0.8; k.scale.multiplyScalar(0.82); } }); } // grounded hand size
    else if (ch.position.y > 0.8 && ch.position.y < 1.74 && ch.position.lengthSq() > 0) { const f = taper(ch.position.y); ch.position.x *= f; ch.position.z *= 0.9 + 0.1 * f; ch.scale.x *= f; ch.scale.z *= 0.86 + 0.1 * f; }
    ch.position.y *= 1.07; ch.position.x *= 0.94; ch.position.z *= 0.94; ch.scale.y *= 1.07; ch.scale.x *= 0.94; ch.scale.z *= 0.94;
    ch.position.y += LIFT;
  });
  if (c.fem) { // female frame: narrower shoulders and waist, fuller hips, slightly shorter
    g.children.forEach((ch) => {
      if (armJ.includes(ch)) ch.position.x *= 0.9;
      else if (hipJ.includes(ch)) ch.position.x *= 1.1;
      else if (ch.position.y > 1.05 && ch.position.y < 1.4 && ch.userData.part !== 'head') { ch.scale.x *= 0.9; ch.position.x *= 0.9; }
      else if (ch.position.y > 0.85 && ch.position.y <= 1.05) { ch.scale.x *= 1.08; }
    });
    g.children.forEach((ch) => { ch.position.multiplyScalar(0.97); ch.scale.multiplyScalar(0.97); });
  }
  // last child: the weapon
  const gun = new THREE.Group(); gun.position.set(0.13, 1.46, 0.4); g.add(gun);
  if (c.weapon) {
    const w = new THREE.Group(); w.rotation.y = Math.PI; w.scale.setScalar(1.4); gun.add(w);
    const mkW = (geo, col, x, y, z, o = {}) => o.glass
      ? (() => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthWrite: false })); m.position.set(x, y, z); w.add(m); return m; })()
      : part(geo, o.glow ? new THREE.MeshBasicMaterial({ color: col }) : M(col), x, y, z, 'body', w, 0.008);
    const built = c.weapon(mkW); if (built?.tip) salvage(mkW, built);
    return g;
  }
  part(box(0.12, 0.14, 0.55), M(0x7a5cff), 0, 0, 0, 'body', gun, 0.015);
  part(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 18).rotateX(Math.PI / 2), M(0x2f2a44), 0, 0.01, 0.4, 'body', gun, 0.01);
  part(box(0.06, 0.18, 0.08), M(0x20e3b2), 0, -0.13, 0.05, 'body', gun, 0.01);
  return g;
}

// ---------- Rigged .glb convicts (GLTFLoader + SkeletonUtils + AnimationMixer) ----------
// Drop-in: assets/models/human.glb (or robot.glb) replaces the bundled base. Expected bones: Hips, Spine, Spine1, Spine2, Neck,
// Head, Left/Right Shoulder, Arm, ForeArm, Hand, UpLeg, Leg, Foot; sub-meshes Skin, Face, Hair, Top, Sleeves, Bottom, Shoes; clips Idle, Rest.
// Bundled: convict_base.glb (original, generated by tools/convict_base.mjs) and RobotExpressive.glb (Tomás Laulhé, CC0 1.0).
const RIG = { human: null, robot: null, ready: false, scale: 1.24, ink: 0x0c0a12 };
// Quaternius "Universal Base Characters" hair, beard and brow meshes (CC0, see CREDITS.md), refitted onto our bigger JSRF head
const QH = { ready: false, src: null, geo: {} };
const QFIT = { s: [1.4, 1.1, 1.18], c: [0, 1.72, -0.0125], t: [0, 0.1, 0.008], fem: 0.0425 }; // Quaternius head space -> our head group
const QHAIR = { scarpart: ['parted', { flip: true, sx: 0.97 }], }; // long (2026-12-18) is our own layered style now; the rest are shrink-wrapped in fitHair()
const QBEARD = { beard: ['beard', { sx: 0.8, sz: 0.88, sh: 0.85, dy: 0.012, dz: -0.004 }], goatee: ['beard', { goatee: true, sx: 0.8, sz: 0.85, sh: 0.85, dy: 0.014, dz: -0.004 }], stubble: ['beard', { stubble: true, sx: 0.78, sz: 0.86, sh: 0.85, dy: 0.012, dz: -0.008 }] };
const QBROW = { thick: ['eyebrows_m', { sx: 0.74, dz: -0.02 }], arched: ['eyebrows_f', { sx: 0.74, dz: -0.02 }] };
const QH_LOAD = fetch('assets/models/quaternius/hair_parts.json').then((r) => r.json()).then((j) => { QH.src = j.pieces; QH.ready = true; if (RIG.ready) rigRefreshAll(); }).catch(() => { /* optional pack: base hair is used */ });
function qGeo(key, opt = {}) { // one cached BufferGeometry per piece + variant, in head-group coordinates
  const ck = key + JSON.stringify(opt); if (QH.geo[ck]) return QH.geo[ck];
  const P = QH.src && QH.src[key]; if (!P) return null;
  const F = QFIT, n = P.pos.length / 3, a = new Float32Array(P.pos.length), dy = P.fem ? F.fem : 0, keep = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let x = P.pos[i * 3]; const y = P.pos[i * 3 + 1] + dy, z = P.pos[i * 3 + 2]; if (opt.flip) x = -x;
    keep[i] = opt.goatee ? (Math.abs(x) < 0.03 ? 1 : 0) : 1;
    a[i * 3] = (x - F.c[0]) * F.s[0] * (opt.sx || 1) + F.t[0]; a[i * 3 + 1] = (y - F.c[1]) * F.s[1] * (opt.sh || 1) + F.t[1] + (opt.dy || 0); a[i * 3 + 2] = (z - F.c[2]) * F.s[2] * (opt.sz || 1) + F.t[2] + (opt.dz || 0);
  }
  const idx = []; for (let i = 0; i < P.idx.length; i += 3) { const p = P.idx[i], q = P.idx[i + 1], r = P.idx[i + 2]; if (keep[p] && keep[q] && keep[r]) { if (opt.flip) idx.push(p, r, q); else idx.push(p, q, r); } }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(a, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  return (QH.geo[ck] = geo);
}
{
  const loader = new GLTFLoader();
  const first = async (urls) => { for (const u of urls) { try { return await loader.loadAsync(u); } catch (e) { /* try the next file */ } } return null; };
  // bundled models load first (no 404 probe delay); a drop-in .glb is only tried if the bundled file is missing
  Promise.all([first(['assets/models/convict_base.json', 'assets/models/human.glb']), first(['assets/models/RobotExpressive.json', 'assets/models/robot.glb'])])
    .then(([h, r]) => { RIG.human = h; RIG.robot = r; RIG.ready = !!h; if (RIG.ready) { rigRefreshAll(); } })
    .catch(() => { /* stay on procedural bodies */ })
    .then(() => QH_LOAD).finally(() => { RIG.done = true; if (RIG.ready) rigRefreshAll(); const q = RIG.queued; RIG.queued = null; if (q) q(); }); // models settled: show bodies, run a Play pressed while loading
}
// JSRF-style realistic cel shader for skinned meshes: crisp 3-band ramp (lit base, warm mid-shadow, deep cool indigo),
// sharp Fresnel rim pow(1 - N.V, 3) tinted to the arena floodlights, flat emissive lift so shadows never go muddy
function celMat(color, { map = null, rim = 0x7fe8ff, rimAmt = 0.55, warm = [1.08, 0.95, 0.88], deep = [0.62, 0.64, 1.0], skinned = true } = {}) {
  const m = new THREE.MeshToonMaterial({ color, map, gradientMap: steps });
  m.emissive = new THREE.Color(color).multiplyScalar(0.12); m.userData.rim = new THREE.Color(rim); if (map) m.emissiveMap = map;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.rimColor = { value: m.userData.rim }; sh.uniforms.rimAmt = { value: rimAmt };
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec3 rimColor; uniform float rimAmt;\nvoid main() {').replace('#include <opaque_fragment>', `
      float lum = dot(outgoingLight, vec3(.299, .587, .114)) / max(dot(diffuseColor.rgb, vec3(.299, .587, .114)), 0.001);
      outgoingLight = lum < 0.42 ? outgoingLight * vec3(${deep.join(',')}) : lum < 0.8 ? outgoingLight * vec3(${warm.join(',')}) : outgoingLight;
      float fres = pow(1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0), 3.0);
      outgoingLight += rimColor * step(0.32, fres) * rimAmt;
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'cel' + deep.join() + warm.join();
  return m;
}
// inverted-hull ink outline that follows the skeleton: BackSide copy of the skinned mesh, pushed out along its normals
const inkMat = (() => { const m = new THREE.MeshBasicMaterial({ color: RIG.ink, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = vec3(position) + normal * 0.0105;'); };
  m.customProgramCacheKey = () => 'inkHull'; return m; })();
function inkHull(mesh) {
  if (mesh.isSkinnedMesh) { const o = new THREE.SkinnedMesh(mesh.geometry, inkMat); o.bind(mesh.skeleton, mesh.bindMatrix); o.name = mesh.name + '_ink'; o.frustumCulled = false; mesh.parent.add(o); o.userData.ink = true; return o; }
  const o = new THREE.Mesh(mesh.geometry, inkMat); o.userData.ink = true; mesh.add(o); return o;
}
// female frame for the rigged base (2026-12-18, Bort: "male and female don't look different enough"): reshape the bind pose:
// clearly narrower shoulders, ribcage and waist, fuller hips and seat, a modest chest form, slimmer neck, arms and calves, softer jaw
const FEM_SH = 0.03, FEM_H = 0.955; // shoulder pull-in (model units), overall height
function femGeo(o) {
  RIG.fem = RIG.fem || {}; const key = o.name + '|' + o.geometry.uuid; if (RIG.fem[key]) return RIG.fem[key];
  const geo = o.geometry.clone(), pos = geo.attributes.position, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight, bn = o.skeleton.bones.map((b) => b.name);
  const gs = (v, c, w) => Math.exp(-((v - c) * (v - c)) / (2 * w * w)), sm = THREE.MathUtils.smoothstep;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), armW = 0, headW = 0;
    for (let k = 0; k < 4; k++) { const n = bn[si.getComponent(i, k)] || '', w = sw.getComponent(i, k); if (/Arm|Hand/.test(n)) armW += w; if (n === 'Head') headW += w; }
    if (armW > 0.5) { // pull the arms in with the shoulders, and slim them around the bone line (hands come out smaller too)
      const ax = Math.sign(x) * (0.16 + (1.365 - Math.min(1.365, y)) * 0.107);
      x = ax - Math.sign(x) * FEM_SH + (x - ax) * 0.84; z *= 0.84;
    } else if (headW > 0.5 || y > 1.47) { // softer, narrower jaw and chin; the skull (where hair and hats sit) is untouched
      x *= 1 - 0.09 * gs(y, 1.535, 0.03); if (z > 0) y += 0.012 * (1 - sm(y, 1.47, 1.54)) * sm(z, 0.0, 0.08); // narrower jaw angles, shorter chin
    } else {
      const sc = 1 + 0.15 * gs(y, 0.91, 0.075) - 0.21 * gs(y, 1.1, 0.055) - 0.06 * gs(y, 1.25, 0.06) - 0.15 * gs(y, 1.41, 0.045);
      if (y > 0.22) x *= sc;
      if (y > 1.37 && Math.abs(x) < 0.1) { const t = sm(y, 1.37, 1.42) * 0.14; x *= 1 - t; z *= 1 - t; } // slimmer neck
      if (z > 0) z += 0.026 * gs(y, 1.29, 0.042) * gs(Math.abs(x), 0.066, 0.04); // modest chest form
      else z -= 0.022 * gs(y, 0.9, 0.06); // seat
      if (y > 0.22 && y < 0.62) { const lx = Math.sign(x) * 0.098, k = 1 - 0.12 * gs(y, 0.36, 0.1); x = lx + (x - lx) * k; z *= k; } // slimmer calves
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingSphere();
  return (RIG.fem[key] = geo);
}
const hx2 = (h) => (typeof h === 'string' ? hexN(h) : h);
// build one rigged convict from a fighter (preset or custom). Returns a Group with .userData { mixer, actions, bones, play(name) }
function makeRig(f, { weapon = null, clip = 'Idle' } = {}) {
  const robot = f.kind === 'Robot', src = RIG.human; if (!src) return null; // one JSRF base for every species: robots get a chassis finish + visor
  const root = new THREE.Group(), model = SkeletonUtils.clone(src.scene); root.add(model);
  const look = f.look || {}, c = f.src || null, wash = (k, d) => (c && c[k] !== undefined ? hexN(colHex(c[k])) : d);
  const bones = {}; model.traverse((o) => { if (o.isBone) bones[o.name] = o; o.frustumCulled = false; });
  const B = (...names) => names.map((n) => bones[n]).find(Boolean);
  if (robot && src === RIG.robot) { // RobotExpressive: normalise size, dark cel tint from the chassis finish
    model.scale.setScalar(0.25); // RobotExpressive is ~9 units tall; 0.25 gives ~2.3
    const chassis = c ? hexN(SKINS.Robot[c.skin][0]) : (look.jacket ?? 0x8a8e98);
    const meshes = []; model.traverse((o) => { if (o.isMesh) meshes.push(o); }); meshes.forEach((o) => { const n = o.material.name;
      o.material = celMat(n === 'Main' ? new THREE.Color(chassis).multiplyScalar(0.8).getHex() : n === 'Grey' ? 0x5a5e68 : 0x16141c, { rim: 0xffb84a }); inkHull(o);
      if (o.morphTargetDictionary?.Angry !== undefined) o.morphTargetInfluences[o.morphTargetDictionary.Angry] = 0.7; }); // optic shutters narrowed: focus
  } else {
    model.scale.setScalar(RIG.scale);
    const skin = robot ? (c ? hexN(SKINS.Robot[c.skin]?.[0] || '#8a8e98') : (look.jacket ?? 0x8a8e98)) : look.skin ?? 0x9a6a4a, sh = c ? c.shirt : null, longS = !c || ['thermal', 'flannel', 'hoodie', 'hoodup', 'track', 'denim', 'canvas', 'bomber'].includes(sh), bare = c && ['tank', 'jersey'].includes(sh);
    const pr = c && c.print && c.print !== 'none' ? c.print : null, ppr = c && c.pprint && c.pprint !== 'none' ? c.pprint : null; // graffiti prints (flat, no realistic textures)
    const qBrow = !!(c && QBROW[c.brows]), fk = `${look.iris}|${look.face || look.inmate}|${f.kind}|${(look.faceMarks || []).join()}|${look.hair}|${qBrow}|${!!look.fem}`;
    const FF = faceOf(look), fm = new Set(look.faceMarks || []);
    RIG.faces = RIG.faces || {}; RIG.faces[fk] = RIG.faces[fk] || faceTex(look.iris ?? '#20e3b2', FF, { lens: f.kind === 'Humanoid', seam: f.kind === 'Humanoid', tired: fm.has('tired'), bruise: fm.has('bruise'), cheektape: fm.has('cheektape'), noBrow: qBrow, fem: !!look.fem, browCol: '#' + new THREE.Color(look.hair ?? 0x1a1416).multiplyScalar(0.55).getHexString() });
    if (robot) RIG.faces[fk] = RIG.faces['robot|' + (look.visor ?? 0x2bf0ff)] || (RIG.faces['robot|' + (look.visor ?? 0x2bf0ff)] = visorTex('#' + new THREE.Color(look.visor ?? 0x2bf0ff).getHexString()));
    const rc = robot && c, rh = rc ? RHEAD[c.rhead] || RHEAD.dome : null; // robot convicts: chassis kit (ROBOT CHASSIS KIT block)
    const ft = rc ? robotFaceTex(c.rface || 'visor', colHex(c.rglow ?? 0, RGLOW)) : RIG.faces[fk]; if (!rc) { ft.wrapS = ft.wrapT = THREE.ClampToEdgeWrapping; ft.flipY = !robot; ft.needsUpdate = true; } // the base head's Face UVs run bottom-up: painted faces need flipY (they were upside down); the visor keeps its old mapping
    const mats = {
      Skin: robot && c ? celMat(0xffffff, { map: robotPaintTex(c.rpaint || 'panels', colHex(SKINS.Robot[c.skin]?.[0] || '#8a8e98'), colHex(c.rcol2 ?? 3), c.rwear || 'scuffed'), rim: 0x9ff8ff, rimAmt: 0.5 }) : robot ? celMat(skin, { rim: 0x9ff8ff, rimAmt: 0.5 }) : celMat(skin, { rim: 0xffc890, rimAmt: 0.35, deep: [0.8, 0.74, 1.0] }),
      Hair: celMat(look.hair ?? 0x1a1416, { rimAmt: 0.3 }),
      Top: celMat(pr ? 0xffffff : c ? wash('shirtCol', 0x4f6a8c) : (look.jacket ?? 0x4f6a8c), { map: pr ? printTex(pr, c ? colHex(c.shirtCol ?? 0) : '#4f6a8c', c ? colHex(c.hatCol ?? 0) : '#ff2e93') : null }),
      Bottom: celMat(ppr ? 0xffffff : c ? wash('pantsCol', 0x5a6040) : (look.pants ?? 0x3a3e30), { map: ppr ? printTex(ppr, c ? colHex(c.pantsCol ?? 0) : '#3a3e30', c ? colHex(c.shoesCol ?? 0) : '#ffe03a') : null }),
      Shoes: celMat(c ? wash('shoesCol', 0xe8e2d0) : (look.shoe ?? 0xe8e2d0), { rimAmt: 0.35 }),
      Soles: celMat(c && ['work', 'combat', 'steel', 'tactical'].includes(c.shoes) ? 0x24201c : 0xf4f1ea, { rimAmt: 0.2 }),
    };
    mats.Sleeves = mats.Hood = mats.Top; mats.BottomSlim = mats.Shorts = mats.Bottom;
    const pants = c ? c.pants : 'cargo', skirt = pants === 'skirt', slim = ['raw', 'chino', 'moto', 'skirt'].includes(pants), shorts = pants === 'cutoffs' || pants === 'shorts', hood = !c || ['hoodie', 'hoodup'].includes(sh);
    if (c) { // wardrobe fit: every garment gets its own painted details on the base meshes (see shirtTex / pantsTex / shoeTex)
      const sb = colHex(c.shirtCol ?? 0), acc = colHex(c.hatCol ?? 0), prT = pr ? printTex(pr, sb, acc) : null, pb = colHex(c.pantsCol ?? 0), prP = ppr ? printTex(ppr, pb, colHex(c.shoesCol ?? 0)) : null;
      mats.Top = celMat(0xffffff, { map: shirtTex(sh, sb, acc, prT) }); mats.Sleeves = celMat(0xffffff, { map: sleeveTex(sh, sb, acc, prT) }); mats.Hood = celMat(hexN(sb));
      mats.Bottom = mats.BottomSlim = mats.Shorts = celMat(0xffffff, { map: pantsTex(pants, pb, acc, prP) });
      if (skirt) mats.BottomSlim = celMat(hexN(shadeC(pb, 0.42)), { rimAmt: 0.3 }); // leggings under the skirt: a deep shade of the skirt wash
      if (pants === 'cutoffs') mats.BottomSlim = celMat(0xffffff, { map: shirtTex('thermal', '#d8d2c2', '#d8d2c2', null) }); // long johns under the cut-offs
      mats.Shoes = celMat(0xffffff, { map: shoeTex(c.shoes, colHex(c.shoesCol ?? 0), acc), rimAmt: 0.35 });
    }
    const meshes = []; model.traverse((o) => { if (o.isMesh) meshes.push(o); });
    if (look.fem) { meshes.forEach((o) => { if (o.isSkinnedMesh) o.geometry = femGeo(o); }); for (const n of ['LeftArm', 'RightArm']) if (bones[n]) bones[n].position.x -= Math.sign(bones[n].position.x) * FEM_SH; model.scale.multiplyScalar(FEM_H); }
    if (c) meshes.forEach((o) => { // geometry variants: sleeveless tops, low / boot / steel-toe shoes
      if (o.name === 'Top' && bare) o.geometry = geoVariant(o, 'noarms', (g, bn) => dropArms(g, bn));
      if (o.name === 'Top' && skirt) o.geometry = geoVariant(o, 'tuck', (g) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y < 1.0) { const k = 1 - 0.25 * THREE.MathUtils.smoothstep(1.0 - y, 0, 0.08); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); p.setY(i, Math.max(y, 0.93)); } } }); // hem tucked into the skirt
      if (o.name === 'Shoes' || o.name === 'Soles') o.geometry = geoVariant(o, 'shoe|' + c.shoes, (g) => shoeShape(g, c.shoes));
      if (rc && !rh.keep && o.name === 'Skin') o.geometry = geoVariant(o, 'nohead', (g, bn) => dropHead(g, bn)); // shell heads replace the base head
    });
    meshes.forEach((o) => {
      if (o.name === 'Face') { o.visible = !rc || rh.keep; o.material = new THREE.MeshBasicMaterial({ map: ft, transparent: true, alphaTest: 0.04, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }); o.renderOrder = 2; return; }
      if (mats[o.name]) o.material = mats[o.name];
      if (o.name === 'Sleeves') o.visible = longS && !bare;
      if (o.name === 'Hood') o.visible = hood && sh !== 'hoodup'; // hood up is its own shell (fitHood)
      if (o.name === 'Hair') o.visible = !robot && !c; // custom convicts: every style is built in rigGear (fitHair / Quaternius)
      if (o.name === 'Bottom') o.visible = !slim && !shorts; if (o.name === 'BottomSlim') o.visible = slim || pants === 'cutoffs'; if (o.name === 'Shorts') o.visible = shorts;
      if (o.visible) inkHull(o);
    });
    if (c && skirt) { const leg = meshes.find((o) => o.name === 'BottomSlim'); if (leg) { // pleated skirt over the leggings, carried by the hips
      const sm = celMat(0xffffff, { map: pantsTex('skirt', colHex(c.pantsCol ?? 0), colHex(c.hatCol ?? 0), ppr ? printTex(ppr, colHex(c.pantsCol ?? 0), colHex(c.shoesCol ?? 0)) : null) }); sm.side = THREE.DoubleSide;
      const top = meshes.find((o) => o.name === 'Top'), gs = [leg.geometry, top && top.geometry].filter(Boolean), sKey = 'skirt|' + gs.map((g) => g.uuid).join('|');
      const k = leg.skeleton.bones.findIndex((b) => b.name === 'Hips'), sg = RIG.var?.[sKey] || ((RIG.var = RIG.var || {})[sKey] = skirtGeo(gs, Math.max(0, k)));
      const sk2 = new THREE.SkinnedMesh(sg, sm); sk2.name = 'Skirt'; sk2.frustumCulled = false; leg.parent.add(sk2); sk2.bind(leg.skeleton, leg.bindMatrix); inkHull(sk2); } }
    if (c && sh === 'vest') { const top = meshes.find((o) => o.name === 'Top'); if (top) { // utility vest over the tee: sleeveless shell, open front
      const vm = celMat(0xffffff, { map: vestTex(colHex(c.shirtCol ?? 0), colHex(c.hatCol ?? 0)) }); vm.alphaTest = 0.5; vm.side = THREE.DoubleSide;
      const v = new THREE.SkinnedMesh(geoVariant(top, 'vest', (g, bn) => dropArms(g, bn, 0.014)), vm); v.name = 'Vest'; v.frustumCulled = false; top.parent.add(v); v.bind(top.skeleton, top.bindMatrix); inkHull(v); } }
  }
  if (c) rigBuild(bones, c);
  for (const S of ['Left', 'Right']) { const ft = bones[S + 'Foot'], k = SHOE_K * (look.fem ? 0.92 : 1); if (ft) { ft.scale.x *= k; ft.scale.z *= k; } } // shoes a size smaller (Bort 2026-12-17); length/width only, soles stay on the floor
  root.userData.rig = true; root.userData.bones = bones;
  root.userData.rest = Object.fromEntries(Object.entries(bones).map(([n, b]) => [n, b.quaternion.clone()])); // bind pose: rigAnimate resets the bones it bends to this every frame
  rigGear(root, f, B, { weapon });
  const mixer = new THREE.AnimationMixer(model), actions = {};
  for (const a of src.animations) actions[a.name] = mixer.clipAction(a);
  root.userData.mixer = mixer; root.userData.actions = actions;
  root.userData.play = (name) => { const a = actions[name] || actions.Idle || Object.values(actions)[0]; if (!a || root.userData.cur === a) return; if (root.userData.cur) root.userData.cur.fadeOut(0.25); a.reset().fadeIn(0.25).play(); root.userData.cur = a; };
  root.userData.play(clip); mixer.update(Math.random() * 2);
  return root;
}
// ---------- WARDROBE FIT (2026-12-12): every worn item is built on the CURRENT JSRF base body ----------
// Head items live in a "skull" frame: origin = centre of the head blob (tools/convict_base.mjs HC/HR), model units, +z = face.
// Shells are shrink-wrapped over the real sculpted head (same formula as the generator), so hats and hair always sit on it.
// Body items use bind-pose offsets per bone (the base's bones carry no bind rotation).
const BIND = { Hips: [0, 0.98, 0], Spine2: [0, 1.27, 0.005], Neck: [0, 1.41, 0], Head: [0, 1.48, 0.01], Arm: [0.16, 1.365, -0.005], ForeArm: [0.19, 1.1, -0.012], Hand: [0.215, 0.85, 0.008], UpLeg: [0.088, 0.95, 0], Leg: [0.096, 0.52, 0.005], Foot: [0.1, 0.115, -0.02] };
function bindOff(bone, x, y, z) { const s = bone.startsWith('Right') ? -1 : 1, b = BIND[bone.replace(/^(Left|Right)/, '')]; return new THREE.Vector3(x - b[0] * s, y - b[1], z - b[2]); }
const SKULL = { y: 0.13, z: 0.002, r: [0.113, 0.142, 0.125] };
const _sm = (x, a, b) => THREE.MathUtils.smoothstep(x, a, b);
const _gs = (x, y, sx, sy) => Math.exp(-((x / sx) ** 2 + (y / sy) ** 2));
function skullSculpt(l) { // identical to sculpt() in tools/convict_base.mjs
  const R = SKULL.r, fr = _sm(l.z, 0.0, 0.07);
  if (l.y < 0) { const t = Math.min(1, -l.y / R[1]); l.x *= 1 - 0.32 * t ** 1.6; if (l.z < 0) l.z *= 1 - 0.25 * t; else l.z += 0.014 * t * fr; }
  if (l.y > 0.04) l.z *= 1 + 0.04 * _sm(l.y, 0.04, 0.1);
  l.z += fr * (0.009 * _gs(l.x, l.y - 0.014, 0.066, 0.013) - 0.011 * _gs(Math.abs(l.x) - 0.038, l.y + 0.012, 0.019, 0.014)
    + 0.024 * _gs(l.x, l.y + 0.034, 0.012 + 0.006 * _sm(-l.y, 0.0, 0.05), 0.024) + 0.006 * _gs(l.x, l.y + 0.07, 0.022, 0.006) + 0.008 * _gs(l.x, l.y + 0.106, 0.024, 0.013));
  l.x += Math.sign(l.x) * 0.006 * fr * _gs(Math.abs(l.x) - 0.066, l.y + 0.034, 0.022, 0.022);
  return l;
}
// az: 0 = face, +PI/2 = character's left (+x), PI = back; p: polar angle from the crown
function skullPt(az, p) { const R = SKULL.r; return skullSculpt(new THREE.Vector3(Math.sin(p) * Math.sin(az) * R[0], Math.cos(p) * R[1], Math.sin(p) * Math.cos(az) * R[2])); }
function skullN(P) { const R = SKULL.r; return new THREE.Vector3(P.x / (R[0] * R[0]), P.y / (R[1] * R[1]), P.z / (R[2] * R[2])).normalize(); }
function skullP(az, y) { // polar angle where the surface reaches height y along this azimuth
  let a = 0, b = Math.PI * 0.97; if (skullPt(az, b).y > y) return b;
  for (let k = 0; k < 22; k++) { const m = (a + b) / 2; if (skullPt(az, m).y > y) a = m; else b = m; }
  return (a + b) / 2;
}
let _front = null;
function frontAt(x, y) { // surface point + normal on the face side nearest to (x, y)
  if (!_front) { _front = []; for (let i = 0; i <= 100; i++) for (let j = 0; j <= 100; j++) { const P = skullPt(-1.5 + 3 * i / 100, 0.5 + 2.1 * j / 100); _front.push(P); } }
  let best = null, bd = 1e9; for (const P of _front) { const d = (P.x - x) ** 2 + (P.y - y) ** 2; if (d < bd) { bd = d; best = P; } }
  return { P: best.clone(), n: skullN(best) };
}
const fsx = (az, f, s, b) => { const t = Math.abs(az) / (Math.PI / 2), e = (x) => x * x * (3 - 2 * x); return t < 1 ? f + (s - f) * e(t) : s + (b - s) * e(Math.min(1, t - 1)); };
const tri01 = (x) => { const f = x - Math.floor(x); return 1 - 2 * Math.abs(f - 0.5); };
const jagz = (az, n, a) => -a * tri01((az * n) / (Math.PI * 2) + 0.5); // saw-tooth tips pointing down, one tip centred on the face
const FITC = {}; // geometry cache
function outward(g, c = new THREE.Vector3()) { // make triangle winding (and so normals, ink hulls, single-sided faces) point away from c
  g.computeVertexNormals(); const p = g.attributes.position, n = g.attributes.normal; let d = 0;
  for (let i = 0; i < p.count; i++) d += (p.getX(i) - c.x) * n.getX(i) + (p.getY(i) - c.y) * n.getY(i) + (p.getZ(i) - c.z) * n.getZ(i);
  if (d < 0) { const a = g.index.array.slice(); for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } g.setIndex(Array.from(a)); g.computeVertexNormals(); }
  return g;
}
// shrink-wrapped cap: from the crown (or top(az)) down to the hairline hl(az); below yd it hangs straight down (long hair, hoods)
function capGeo({ hl, th, top = null, yd = 0.0, flare = 0.012, A = 72, R = 32, tip = 0.45, fx = null }) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= A; i++) {
    const az = -Math.PI + (i / A) * Math.PI * 2, yb = hl(az), yS = Math.max(yb, yd), p1 = skullP(az, yS), p0 = top ? skullP(az, top(az)) : 0, L = Math.max(0, yS - yb);
    const S = [0]; let prev = skullPt(az, p0); for (let k = 1; k <= 16; k++) { const q = skullPt(az, p0 + (p1 - p0) * k / 16); S.push(S[k - 1] + q.distanceTo(prev)); prev = q; }
    const surf = S[16], tot = surf + L; let base = null, out = null, t0 = 0;
    for (let r = 0; r <= R; r++) {
      const s = (r / R) * tot, v = r / R, taper = 1 - (1 - tip) * _sm(v, 0.84, 1); let q;
      if (s <= surf + 1e-9 || !base) {
        let k = 0; while (k < 15 && S[k + 1] < s) k++; const f = S[k + 1] > S[k] ? (s - S[k]) / (S[k + 1] - S[k]) : 0, pp = p0 + (p1 - p0) * (k + Math.min(1, f)) / 16;
        const P = skullPt(az, pp), n = skullN(P), t = th(az, P, v); q = P.clone().addScaledVector(n, t * taper);
        if (s >= surf - 1e-9 || r === R) { base = P.clone().addScaledVector(n, t); out = new THREE.Vector3(n.x, 0, n.z).normalize(); t0 = t; }
        if (fx) fx(q, az, v, P);
      } else { const k = (s - surf) / Math.max(L, 1e-6); q = base.clone().addScaledVector(out, flare * k - t0 * (1 - taper)); q.y -= s - surf; if (fx) fx(q, az, v, null); }
      pos.push(q.x, q.y, q.z); uv.push(i / A, 1 - v);
    }
  }
  for (let i = 0; i < A; i++) for (let r = 0; r < R; r++) { const a = i * (R + 1) + r, b = a + R + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return outward(g);
}
// surface patch: every grid triangle whose corners pass mask(P) (beards, stubble)
function patchGeo(mask, th, { A = 120, R = 80, p0 = 1.0, p1 = 3.1, fx = null } = {}) {
  const pos = [], ok = [], idx = [];
  for (let i = 0; i <= A; i++) for (let r = 0; r <= R; r++) { const az = -Math.PI + (i / A) * Math.PI * 2, P = skullPt(az, p0 + (p1 - p0) * r / R), n = skullN(P), q = P.clone().addScaledVector(n, th(P)); if (fx) fx(q, P); pos.push(q.x, q.y, q.z); ok.push(mask(P)); }
  for (let i = 0; i < A; i++) for (let r = 0; r < R; r++) { const a = i * (R + 1) + r, b = a + R + 1; if (ok[a] && ok[b] && ok[a + 1]) idx.push(a, b, a + 1); if (ok[a + 1] && ok[b] && ok[b + 1]) idx.push(a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return outward(g);
}
// tube through points with a radius profile r(t) (braids, dreads, tails, headphone bands, straps)
function taperTube(pts, rf, { seg = 28, rad = 7, close = true } = {}) {
  const cv = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), fr = cv.computeFrenetFrames(seg, false), pos = [], idx = [];
  for (let i = 0; i <= seg; i++) { const t = i / seg, c = cv.getPointAt(t), r = rf(t); for (let k = 0; k < rad; k++) { const a = (k / rad) * Math.PI * 2; const d = fr.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(fr.binormals[i], Math.sin(a)); pos.push(c.x + d.x * r, c.y + d.y * r, c.z + d.z * r); } }
  for (let i = 0; i < seg; i++) for (let k = 0; k < rad; k++) { const a = i * rad + k, b = i * rad + (k + 1) % rad; idx.push(a, a + rad, b, b, a + rad, b + rad); }
  if (close) for (const [i, e] of [[0, 0], [seg, 1]]) { const c = cv.getPointAt(e), ci = pos.length / 3; pos.push(c.x, c.y, c.z); for (let k = 0; k < rad; k++) { const a = i * rad + k, b = i * rad + (k + 1) % rad; e ? idx.push(ci, a, b) : idx.push(ci, b, a); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const n0 = new THREE.Vector3().fromBufferAttribute(g.attributes.normal, rad * Math.floor(seg / 2)), q0 = new THREE.Vector3().fromBufferAttribute(g.attributes.position, rad * Math.floor(seg / 2));
  if (n0.dot(q0.sub(cv.getPointAt(Math.floor(seg / 2) / seg))) < 0) { const a = g.index.array.slice(); for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } g.setIndex(Array.from(a)); g.computeVertexNormals(); }
  return g;
}
// flat slab ribbon from the crown edge outward (cap brims, bucket brim)
function brimGeo(a0, a1, hl, th, len, dy, segs = 48) {
  const pos = [], idx = [], T = 0.006;
  for (let i = 0; i <= segs; i++) {
    const az = a0 + (a1 - a0) * i / segs, P = skullPt(az, skullP(az, hl(az))), n = skullN(P), inn = P.clone().addScaledVector(n, th * 0.8), o = new THREE.Vector3(Math.sin(az), 0, Math.cos(az)), L = len(az, i / segs);
    const out = inn.clone().addScaledVector(o, L); out.y += dy(az, i / segs);
    for (const q of [inn, out, out.clone().setY(out.y - T), inn.clone().setY(inn.y - T)]) pos.push(q.x, q.y, q.z);
  }
  for (let i = 0; i < segs; i++) for (let k = 0; k < 4; k++) { const a = i * 4 + k, b = i * 4 + (k + 1) % 4; idx.push(a, a + 4, b, b, a + 4, b + 4); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return outward(g, new THREE.Vector3(0, 0.05, 0));
}
const _Y = new THREE.Vector3(0, 1, 0);
function fitAdd(parent, geo, mat, ink = true) { const m = new THREE.Mesh(geo, mat); parent.add(m); if (ink) inkHull(m); return m; }
function fitCache(key, make) { return FITC[key] || (FITC[key] = make()); }
function aimY(m, dir) { m.quaternion.setFromUnitVectors(_Y, dir.clone().normalize()); return m; }
function rod(parent, a, b, r, mat, ink = true) { const d = b.clone().sub(a), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), mat); m.position.copy(a).addScaledVector(d, 0.5); aimY(m, d); parent.add(m); if (ink) outline(m, 0.004); return m; }
// ---- hats: return the hat's lower edge hl(az) so hair underneath gets pressed flat ----
const HAT_FIT = {
  beanie: { hl: (az) => fsx(az, 0.058, 0.03, -0.035), th: 0.03 },
  beanielow: { hl: (az) => fsx(az, 0.036, 0.012, -0.055), th: 0.032 },
  snapback: { hl: (az) => fsx(az, 0.066, 0.04, -0.004), th: 0.026 },
  dadcap: { hl: (az) => fsx(az, 0.058, 0.034, -0.01), th: 0.025 },
  bucket: { hl: (az) => fsx(az, 0.046, 0.02, -0.036), th: 0.03 },
};
function fitHat(sk, c, hatM) {
  const hat = c.hat, H = HAT_FIT[hat], K = 'hat|' + hat;
  if (hat === 'bandana') { // folded band across the forehead, knot + two tails at the back
    const hl = (az) => fsx(az, 0.045, 0.03, 0.0);
    fitAdd(sk, fitCache(K, () => capGeo({ hl, top: (az) => hl(az) + 0.036, th: () => 0.014, tip: 1, R: 6 })), hatM);
    const P = skullPt(Math.PI, skullP(Math.PI, 0.02)), n = skullN(P), kn = fitAdd(sk, new THREE.IcosahedronGeometry(0.019, 1), hatM); kn.position.copy(P).addScaledVector(n, 0.02);
    for (const s of [-1, 1]) { const t = fitAdd(sk, new THREE.BoxGeometry(0.026, 0.07, 0.006), hatM); t.position.copy(kn.position).add(new THREE.Vector3(s * 0.018, -0.035, -0.012)); t.rotation.set(-0.35, 0, s * 0.35); }
    return null;
  }
  if (!H) return null;
  const crownTh = (az, P) => H.th + (hat === 'beanie' ? 0.012 * _sm(P.y, 0.06, 0.14) : 0);
  const fx = hat === 'beanielow' ? (q, az, v, P) => { if (!P) return; const k = _sm(-P.z, -0.02, 0.12) * _sm(P.y, -0.02, 0.12); q.z -= 0.04 * k; q.y -= 0.012 * k; } // slouch falls to the back
    : hat === 'bucket' ? (q) => { if (q.y > 0.168) q.y = 0.168 + (q.y - 0.168) * 0.15; } : null; // flat crown
  const crown = fitAdd(sk, fitCache(K, () => capGeo({ hl: H.hl, th: crownTh, tip: 0.9, fx })), hatM);
  if (hat === 'beanie' || hat === 'beanielow') { const rib = wardTex('rib').clone(); rib.repeat.set(10, 1); rib.needsUpdate = true; crown.material = celMat(hatM.color.getHex(), { skinned: false, map: rib }); crown.material.side = THREE.DoubleSide; }
  if (hat === 'beanie') fitAdd(sk, fitCache(K + 'cuff', () => capGeo({ hl: H.hl, top: (az) => H.hl(az) + 0.04, th: () => H.th + 0.01, tip: 1, R: 6 })), hatM); // folded cuff
  if (hat === 'snapback' || hat === 'dadcap') {
    const back = hat === 'snapback', a0 = back ? Math.PI - 1.05 : -1.05, a1 = back ? Math.PI + 1.05 : 1.05, mid = back ? Math.PI : 0;
    const len = (az) => { const d = Math.min(1, Math.abs(az - mid) / 1.05); return (back ? 0.088 : 0.082) * Math.sqrt(1 - d * d) * (back ? 1 : 1 - 0.05 * tri01(az * 2.2)); };
    const dy = (az) => { const d = (az - mid) / 1.05; return back ? 0.012 : -0.008 - 0.024 * d * d; };
    fitAdd(sk, fitCache(K + 'brim', () => brimGeo(a0, a1, H.hl, H.th, len, dy)), celMat(hatM.color.getHex(), { skinned: false, rimAmt: 0.12 }));
    const top = fitAdd(sk, new THREE.SphereGeometry(0.011, 10, 8), hatM); top.position.set(0, SKULL.r[1] + H.th - 0.002, 0.0);
  }
  if (hat === 'bucket') { const bm = celMat(hatM.color.getHex(), { skinned: false, rimAmt: 0.12 }); bm.side = THREE.DoubleSide; fitAdd(sk, fitCache(K + 'brim', () => brimGeo(-Math.PI, Math.PI, H.hl, H.th, () => 0.058, () => -0.03, 64)), bm); }
  return H.hl;
}
// ---- hair: own shells for every style that the Quaternius pieces do not cover ----
// painted strands for hair shells (2026-12-18 hair pass): clumped streaks running crown -> tips, a broken cel highlight band
// and darker roots/tips; u wraps around the head, v runs from the crown (top of the texture) to the hair ends
let _strandTex = null;
function strandTex() {
  return _strandTex || (_strandTex = canvasTex(512, 256, (g, w, h) => {
    let x0 = 7; const rnd = () => ((x0 = (x0 * 16807) % 2147483647) / 2147483647);
    g.fillStyle = '#d0d0d0'; g.fillRect(0, 0, w, h);
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(0,0,0,.22)'); gr.addColorStop(0.18, 'rgba(0,0,0,0)'); gr.addColorStop(0.85, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.18)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 150; k++) { const x = rnd() * w, wd = 1 + rnd() * 2.5, y0 = rnd() * h * 0.3, y1 = h * (0.6 + rnd() * 0.4), bend = (rnd() - 0.5) * 10; // clump shadow lines
      g.strokeStyle = `rgba(20,12,24,${0.16 + rnd() * 0.22})`; g.lineWidth = wd; g.beginPath(); g.moveTo(x, y0); g.quadraticCurveTo(x + bend, (y0 + y1) / 2, x + bend * 0.4, y1); g.stroke(); }
    for (let x = 0; x < w; x += 6 + rnd() * 10) { const y = h * (0.26 + 0.05 * Math.sin(x * 0.05)), L = 18 + rnd() * 26, wd = 2 + rnd() * 3; // highlight band, broken into strands
      g.fillStyle = `rgba(255,255,255,${0.55 + rnd() * 0.35})`; g.beginPath(); g.moveTo(x, y - L * 0.5); g.lineTo(x + wd, y - L * 0.3); g.lineTo(x + wd * 0.6, y + L * 0.5); g.lineTo(x - wd * 0.2, y + L * 0.2); g.closePath(); g.fill(); }
  }));
}
function fitHair(sk, c, hairM, hatHl) {
  const s = c.hair, hc = new THREE.Color(hairM.color), K = 'hair|' + s + (hatHl ? '|' + c.hat : '');
  hairM.side = THREE.DoubleSide;
  const shaved = () => { const m = celMat(hc.clone().multiplyScalar(0.62).getHex(), { skinned: false, rimAmt: 0.15 }); m.side = THREE.DoubleSide; return m; };
  const press = (th) => (az, P, v) => { const t = th(az, P, v); return hatHl && P.y > hatHl(az) - 0.006 ? Math.min(t, 0.007) : t; };
  const hairS = celMat(hc.clone().multiplyScalar(1.15).getHex(), { skinned: false, rimAmt: 0.3, map: strandTex() }); hairS.side = THREE.DoubleSide; // shells get painted strands; tubes and cones stay flat
  const cap = (k, spec, mat = hairS, ink = true) => fitAdd(sk, fitCache(K + k, () => capGeo({ ...spec, th: press(spec.th) })), mat, ink);
  const clump = (az, P) => 1 + 0.22 * Math.sin(az * 9 + P.y * 40);
  const slick = (k = '') => cap('slick' + k, { hl: (az) => fsx(az, 0.058, 0.022, -0.06), th: () => 0.009, tip: 0.6 });
  const shave = () => cap('shave', { hl: (az) => fsx(az, 0.058, 0.024, -0.068), th: () => 0.0035, tip: 1 }, shaved(), false);
  const tube = (pts, r0, r1, mat = hairM, bump = 0) => fitAdd(sk, taperTube(pts, (t) => (r0 + (r1 - r0) * t) * (1 + bump * Math.abs(Math.sin(t * 34)))), mat);
  const onHead = (az, y, off = 0.008) => { const P = skullPt(az, skullP(az, y)), n = skullN(P); return { P, n, q: P.clone().addScaledVector(n, off), o: new THREE.Vector3(n.x, 0, n.z).normalize() }; };
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  switch (s) {
    case 'mullet': cap('', { hl: (az) => { const a = Math.abs(az); return a < 1.7 ? fsx(az, 0.052, 0.012, 0.012) : 0.012 - 0.215 * _sm(a, 1.7, 2.35); }, th: (az, P) => (0.011 + 0.014 * _sm(P.y, 0.02, 0.12)) * clump(az, P), yd: -0.025, flare: 0.022, tip: 0.3 }); break;
    case 'buzz': cap('', { hl: (az) => fsx(az, 0.062, 0.026, -0.07) + jagz(az, 60, 0.004), th: () => 0.0045, tip: 0.9 }); break; // own shells (2026-12-18): the old pack pieces floated off the crown
    case 'fade': shave(); cap('top', { hl: (az) => fsx(az, 0.064, 0.06, 0.035) + jagz(az, 50, 0.005), th: (az, P) => 0.006 + 0.004 * _sm(P.y, 0.04, 0.12), tip: 0.6 }); break;
    case 'undercut': shave(); cap('top', { hl: (az) => fsx(az, 0.064, 0.085, 0.03), th: (az, P) => 0.01 + 0.022 * _sm(P.z, -0.04, 0.12), tip: 0.25, fx: (q, az, v) => { q.z -= 0.01 * (1 - v); } }); break;
    case 'cornrows': {
      shave(); const m = hairM;
      for (let k = -3; k <= 3; k++) { const xn = k * 0.023 / SKULL.r[0], pts = []; for (let i = 0; i <= 14; i++) { const e = 0.5 + (i / 14) * (Math.PI + 0.05); const d = V3(xn, Math.sin(e), Math.cos(e)).normalize(); const p = Math.acos(d.y), az = Math.atan2(d.x, d.z), P = skullPt(az, p); pts.push(P.addScaledVector(skullN(P), hatHl ? 0.004 : 0.007)); }
        if (!hatHl || true) tube(pts, 0.0085, 0.006, m, 0.25); }
      break; }
    case 'braids': case 'dreads': {
      const br = s === 'braids'; cap('', { hl: (az) => fsx(az, 0.056, 0.02, -0.06), th: () => (br ? 0.006 : 0.01), tip: 0.7 });
      const n = br ? 22 : 16, bead = new THREE.MeshBasicMaterial({ color: hexN(colHex(c.hatCol ?? 9)) });
      for (let k = 0; k < n; k++) {
        const az = (k % 2 ? 1 : -1) * (0.95 + (Math.floor(k / 2) / Math.ceil(n / 2 - 1)) * (Math.PI - 0.95)), a = Math.abs(az);
        const h = onHead(az, fsx(az, 0.056, 0.02, -0.06) + 0.01, 0.006), L = (br ? 0.27 : 0.23) - 0.05 * _sm(Math.PI - a, 0, 0.6) * 0, f = br ? 0.02 : 0.03;
        const p0 = h.q, p1 = p0.clone().addScaledVector(h.o, f).add(V3(0, -0.05, 0)), p2 = p1.clone().addScaledVector(h.o, 0.012).add(V3(0, -L * 0.45, 0)), p3 = p2.clone().addScaledVector(h.o, 0.006).add(V3(0, -L * 0.5, 0));
        tube([p0, p1, p2, p3], br ? 0.0085 : 0.015, br ? 0.006 : 0.012, hairM, br ? 0.28 : 0.12);
        if (br && k % 3 === 0) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.014, 8), bead); b.position.copy(p3); sk.add(b); }
      }
      break; }
    case 'bun': slick(); if (!hatHl) { const h = onHead(Math.PI, 0.105, 0.03); for (const [x, y, z, r] of [[0, 0, 0, 0.044], [0.02, 0.012, 0.01, 0.026], [-0.018, 0.016, -0.004, 0.024]]) { const b = fitAdd(sk, new THREE.IcosahedronGeometry(r, 1), hairM); b.position.copy(h.q).add(V3(x, y, z)); } } break;
    case 'pony': { slick(); if (!hatHl) cap('bang', { top: (az) => 0.118, hl: (az) => (az > -1.1 && az < 0.95 ? 0.118 - (0.118 - (0.07 - 0.075 * _sm(az, -0.9, 0.85) + jagz(az, 34, 0.012))) * _sm(az, -1.1, -0.8) * (1 - _sm(az, 0.75, 0.95)) : 0.118), th: (az, P, v) => 0.012 + 0.008 * Math.sin(v * Math.PI), tip: 0.3 }); const h = onHead(Math.PI, -0.02, 0.012), tie = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.007, 6, 14), celMat(hexN(colHex(c.hatCol ?? 9)), { skinned: false })); tie.position.copy(h.q); sk.add(tie);
      const p0 = h.q.clone().add(V3(0, 0, -0.012)); tube([p0, p0.clone().add(V3(0, -0.05, -0.03)), p0.clone().add(V3(0, -0.15, -0.03)), p0.clone().add(V3(0, -0.24, -0.02))], 0.03, 0.01, hairM, 0.05); break; }
    case 'curtains': cap('', { hl: (az) => { const a = Math.abs(az); return a < 0.12 ? 0.075 : a < 0.75 ? 0.075 - 0.05 * _sm(a, 0.12, 0.75) : 0.025 - 0.125 * _sm(a, 0.75, 1.05); }, th: (az, P) => (0.012 + 0.012 * _sm(P.y, 0.0, 0.12)) * (1 + 0.25 * Math.sin(az * 6)), yd: 0.0, flare: 0.018, tip: 0.3 }); break;
    case 'afro': cap('', { hl: (az) => fsx(az, 0.07, 0.006, -0.085), th: (az, P) => { let t = 0.022 + 0.052 * _sm(P.y, -0.06, 0.11); t *= 1 - 0.6 * _sm(P.z, 0.02, 0.12) * (1 - _sm(P.y, 0.07, 0.14)); return t * (1 + 0.14 * Math.sin(P.x * 95) * Math.sin(P.y * 88 + 1) * Math.sin(P.z * 92 + 2)); }, tip: 0.2, A: 96, R: 40 }); break;
    case 'spikes': cap('', { hl: (az) => fsx(az, 0.052, 0.016, -0.07) + jagz(az, 22, 0.012), th: (az, P) => 0.01 * clump(az, P), tip: 0.5 });
      if (!hatHl) { const S = [[0, 0.75, 0.12], [0.55, 0.62, 0.11], [-0.55, 0.62, 0.11], [1.2, 0.7, 0.1], [-1.2, 0.7, 0.1], [1.9, 0.8, 0.105], [-1.9, 0.8, 0.105], [2.6, 0.95, 0.1], [-2.6, 0.95, 0.1], [Math.PI, 0.7, 0.11], [0.9, 0.25, 0.12], [-0.9, 0.25, 0.12], [2.4, 0.4, 0.12], [-2.4, 0.4, 0.12]];
        for (const [az, p, L] of S) { const P = skullPt(az, p), n = skullN(P), d = n.clone().add(V3(0, 0.55, 0)).add(V3(0, 0, -0.25)).normalize(); const m = fitAdd(sk, new THREE.ConeGeometry(0.03, L, 5).translate(0, L / 2, 0), hairM); m.position.copy(P).addScaledVector(n, 0.004); aimY(m, d); } }
      break;
    case 'mohawk': shave(); if (!hatHl) for (let k = 0; k < 14; k++) { const t = k / 13, a = -0.9 + t * 2.4, az = a < 0 ? 0 : Math.PI, P = skullPt(az, Math.abs(a)), n = skullN(P), h = 0.075 + 0.07 * Math.sin(Math.PI * (0.15 + 0.7 * t)); const g = new THREE.ConeGeometry(0.048, h, 6).scale(0.32, 1, 1).translate(0, h / 2, 0); const m = fitAdd(sk, g, hairM); m.position.copy(P).addScaledVector(n, 0.002); const d = n.clone().add(V3(0, 0.6, -0.15)).normalize(); m.rotation.x = Math.atan2(d.z, d.y); }
      else cap('flat', { hl: (az) => fsx(az, 0.058, 0.09, -0.06), th: () => 0.006 }); break;
    case 'twintails': { slick(); for (const sx of [-1, 1]) { const az = sx * 2.0, h = onHead(az, 0.06, 0.014); const tie = fitAdd(sk, new THREE.SphereGeometry(0.02, 10, 8), celMat(hexN(colHex(c.hatCol ?? 9)), { skinned: false })); tie.position.copy(h.q);
        const p0 = h.q, o = h.o; tube([p0, p0.clone().addScaledVector(o, 0.045).add(V3(0, 0.0, -0.01)), p0.clone().addScaledVector(o, 0.07).add(V3(0, -0.09, -0.02)), p0.clone().addScaledVector(o, 0.06).add(V3(0, -0.2, -0.01)), p0.clone().addScaledVector(o, 0.03).add(V3(0, -0.28, 0.01))], 0.034, 0.008, hairM, 0.06); } break; }
    case 'bob': cap('', { hl: (az) => { const a = Math.abs(az); return (a < 0.72 ? 0.03 : 0.03 - 0.14 * _sm(a, 0.72, 0.98)) + jagz(az, a < 0.72 ? 40 : 30, a < 0.72 ? 0.009 : 0.014); }, th: (az, P) => (0.015 + 0.008 * _sm(P.y, 0.02, 0.12)) * clump(az, P), yd: 0.0, flare: 0.006, tip: 0.55, A: 120,
        fx: (q, az, v, P) => { if (!P) { const d = Math.max(0, -q.y - 0.06) * 0.35; q.x -= Math.sign(q.x) * d * Math.abs(Math.sin(az)); q.z -= d * Math.cos(az) * 0.5; } } }); break; // tips curl in under the jaw
    case 'long': cap('', { hl: (az) => { const a = Math.abs(az); // long layered hair: soft side-parted fringe, face-framing layers, ends past the shoulders
        if (a < 0.62) return 0.05 - 0.02 * _sm(az, -0.6, 0.6) + jagz(az, 36, 0.012);
        return 0.04 - 0.3 * _sm(a, 0.62, 1.05) + 0.06 * _sm(a, 2.2, Math.PI) + jagz(az, 26, 0.04); },
        th: (az, P) => (0.013 + 0.012 * _sm(P.y, 0.0, 0.12)) * clump(az, P), yd: 0.0, flare: 0.03, tip: 0.35, A: 120, R: 40,
        fx: (q, az, v, P) => { if (!P && Math.abs(az) < 1.3) { const d = Math.max(0, -q.y - 0.12); q.z += d * 0.25; } } }); break; // front layers fall forward over the shoulders
    case 'buns': slick(); if (!hatHl) for (const sx of [-1, 1]) { const P = skullPt(sx * 1.0, 0.42), n = skullN(P); for (const [r, o] of [[0.04, 0.028], [0.022, 0.05]]) { const b = fitAdd(sk, new THREE.IcosahedronGeometry(r, 1), hairM); b.position.copy(P).addScaledVector(n, o); } } break;
    default: cap('', { hl: (az) => fsx(az, 0.05, 0.016, -0.075) + jagz(az, 22, 0.016), th: (az, P) => (0.01 + 0.016 * _sm(P.y, 0.02, 0.12)) * clump(az, P), tip: 0.4 }); // crop and unknown
  }
}
function fitHood(sk, mat) { // hood up: frames the face, hangs to the shoulders
  return fitAdd(sk, fitCache('hoodup', () => capGeo({ hl: (az) => { const a = Math.abs(az); return a < 0.55 ? 0.088 : a < 1.0 ? 0.088 - 0.26 * _sm(a, 0.55, 1.0) : -0.172 - 0.06 * _sm(a, 1.6, Math.PI); }, th: (az, P) => 0.04 + 0.012 * _sm(P.y, 0.0, 0.14), yd: -0.01, flare: 0.03, tip: 0.85, A: 80 })), mat);
}
function fitEyewear(sk, kind) {
  const dark = new THREE.MeshBasicMaterial({ color: 0x14101a, transparent: true, opacity: 0.92 }), clear = new THREE.MeshBasicMaterial({ color: 0xb8d8e8, transparent: true, opacity: 0.18, depthWrite: false });
  const metal = celMat(kind === 'aviator' ? 0xc8a24a : 0x9aa2ac, { skinned: false }), black = celMat(0x16141c, { skinned: false });
  const frame = kind === 'y2k' ? black : metal, lensZ = (x) => frontAt(x, -0.016).P.z + 0.016;
  for (const sx of [-1, 1]) {
    const x = sx * 0.034, z = lensZ(x); let lens;
    if (kind === 'y2k') { lens = new THREE.Mesh(new RoundedBoxGeometry(0.052, 0.024, 0.006, 2, 0.004), dark); outline(lens, 0.004); }
    else if (kind === 'aviator') { const sh = new THREE.Shape(); sh.moveTo(-0.024, 0.014); sh.quadraticCurveTo(0, 0.02, 0.024, 0.013); sh.quadraticCurveTo(0.028, -0.012, 0.008, -0.02); sh.quadraticCurveTo(-0.02, -0.022, -0.024, 0.014); const g = new THREE.ExtrudeGeometry(sh, { depth: 0.003, bevelEnabled: false }); if (sx < 0) g.scale(-1, 1, 1); lens = new THREE.Mesh(g, dark); outline(lens, 0.003); }
    else { lens = new THREE.Mesh(new THREE.CircleGeometry(0.018, 20), clear); const ring = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.0016, 6, 24), metal); lens.add(ring); }
    lens.position.set(x, -0.016, z); lens.rotation.y = sx * 0.16; sk.add(lens);
    const ear = new THREE.Vector3(sx * 0.116, -0.004, -0.012), hinge = new THREE.Vector3(sx * 0.062, -0.01, z - 0.012);
    rod(sk, hinge, ear, 0.0022, frame, kind === 'y2k');
  }
  const bz = frontAt(0, -0.006).P.z + 0.01; rod(sk, new THREE.Vector3(-0.012, -0.008, bz), new THREE.Vector3(0.012, -0.008, bz), 0.0022, frame, false);
  if (kind === 'aviator') rod(sk, new THREE.Vector3(-0.014, 0.0, bz), new THREE.Vector3(0.014, 0.0, bz), 0.0016, frame, false);
}
function fitBrows(sk, kind, col) {
  const m = celMat(col, { skinned: false, rimAmt: 0.1 });
  for (const sx of [-1, 1]) {
    const P = kind === 'arched' ? [[0.014, 0.0], [0.034, 0.013], [0.056, 0.006]] : [[0.014, 0.002], [0.034, 0.008], [0.058, 0.004]];
    const pts = P.map(([x, y]) => { const f = frontAt(sx * x, y); return f.P.addScaledVector(f.n, 0.006); });
    const g = taperTube(pts, (t) => (kind === 'arched' ? 0.0062 - 0.0032 * t : 0.0092 - 0.003 * t), { seg: 12, rad: 6 }); const b = new THREE.Mesh(g, m); sk.add(b); outline(b, 0.002);
  }
}
function fitBeard(sk, kind, col) {
  const front = (P) => P.z > -0.03;
  const top = (P) => -0.064 + 0.068 * _sm(Math.abs(P.x), 0.05, 0.095); // cheek line rises into sideburns
  const lips = (P) => Math.abs(P.x) < 0.026 && P.y > -0.094 && P.y < -0.074;
  let mask, th, fx = null;
  if (kind === 'goatee') { mask = (P) => P.z > 0.05 && ((Math.abs(P.x) < 0.034 && P.y < -0.063 && P.y > -0.075) || (Math.abs(P.x) < 0.024 && P.y < -0.094)); th = () => 0.007; fx = (q, P) => { if (P.y < -0.115) q.y -= 0.012 * (1 - Math.abs(P.x) / 0.024); }; }
  else { mask = (P) => front(P) && P.y < top(P) && !lips(P) && P.y > -0.16; th = kind === 'stubble' ? () => 0.0022 : (P) => 0.006 + 0.012 * _sm(-P.y, 0.08, 0.13); if (kind === 'beard') fx = (q, P) => { if (P.y < -0.11) q.y -= 0.016 * Math.max(0, 1 - Math.abs(P.x) / 0.05); }; }
  const geo = fitCache('beard|' + kind, () => patchGeo(mask, th, { fx }));
  if (kind === 'stubble') { sk.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(0.55), transparent: true, opacity: 0.42, depthWrite: false }))); return; }
  const m = celMat(col, { skinned: false, rimAmt: 0.25 }); m.side = THREE.DoubleSide; fitAdd(sk, geo, m);
}
function fitPhones(sk, onHat, accent) { // over-ear headphones: cups on the ears, band over the crown
  const dark = celMat(0x1c1a20, { skinned: false }), acc = new THREE.MeshBasicMaterial({ color: accent });
  for (const sx of [-1, 1]) { const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.032, 18).rotateZ(Math.PI / 2), dark); cup.position.set(sx * 0.136, -0.01, -0.014); outline(cup, 0.006); sk.add(cup); const cap2 = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.004, 18).rotateZ(Math.PI / 2), acc); cap2.position.set(sx * 0.154, -0.01, -0.014); sk.add(cap2); }
  const pts = []; for (let i = 0; i <= 12; i++) { const a = -Math.PI / 2 + Math.PI * i / 12, az = a < 0 ? -Math.PI / 2 : Math.PI / 2, p = Math.abs(a) < 1e-6 ? 0 : Math.abs(a); const P = skullPt(az, Math.min(p, 1.45)); P.z = -0.014; pts.push(P.addScaledVector(skullN(P), onHat ? 0.045 : 0.024)); }
  pts[0].set(-0.136, 0.03, -0.014); pts[12].set(0.136, 0.03, -0.014);
  fitAdd(sk, taperTube(pts, () => 0.009, { seg: 30 }), dark);
}
function fitGoggles(sk, accent, lift) {
  const hl = (az) => fsx(az, 0.068, 0.045, 0.0), black = celMat(0x16141c, { skinned: false });
  fitAdd(sk, fitCache('goggles|' + lift, () => capGeo({ hl, top: (az) => hl(az) + 0.022, th: () => 0.012 + lift, tip: 1, R: 5 })), black);
  for (const sx of [-1, 1]) { const f = frontAt(sx * 0.036, 0.084), l = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.028, 0.024, 18), black); l.position.copy(f.P).addScaledVector(f.n, 0.024 + lift); aimY(l, f.n); outline(l, 0.005); sk.add(l);
    const g = new THREE.Mesh(new THREE.CircleGeometry(0.021, 18), new THREE.MeshBasicMaterial({ color: accent })); g.position.set(0, 0.0125, 0); g.rotation.x = -Math.PI / 2; l.add(g); }
}
// ---- clothes: one painted texture per garment on the base meshes' sweep UVs ----
// Top/Sleeves: u 0.25 = front centre, 0.75 = back, 0 / 0.5 = side seams; v 0 = hem, 1 = neckline (canvas top).
// Pants legs: u 0.25 = front, 0 / 0.5 = outer seams; canvas top = ankle hem AND waistband. Shoes: u 0.25 = laces, canvas top = toe + collar.
const FITT = {};
const shadeC = (hex, k) => { const c = new THREE.Color(hex); if (k > 1) c.lerp(new THREE.Color(0xffffff), k - 1); else c.multiplyScalar(k); return '#' + c.getHexString(); };
function clothTex(key, draw) { return FITT[key] || (FITT[key] = canvasTex(256, 256, (g, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); draw(g, w, h); })); }
function clothBase(g, base, kind, pr) {
  if (pr) g.drawImage(pr.image, 0, 0, 256, 256); else { g.fillStyle = base; g.fillRect(0, 0, 256, 256); }
  g.lineWidth = 1;
  if (kind === 'waffle') { g.fillStyle = 'rgba(0,0,0,.12)'; for (let i = 0; i < 256; i += 6) { g.fillRect(i, 0, 1.5, 256); g.fillRect(0, i, 256, 1.5); } }
  if (kind === 'rib') { g.fillStyle = 'rgba(0,0,0,.11)'; for (let i = 0; i < 256; i += 5) g.fillRect(i, 0, 2, 256); }
  if (kind === 'mesh') { g.fillStyle = 'rgba(0,0,0,.2)'; for (let y = 2; y < 256; y += 6) for (let x = (y / 6 % 2) * 3 + 2; x < 256; x += 6) g.fillRect(x, y, 2, 2); }
  if (kind === 'twill') { g.strokeStyle = 'rgba(255,255,255,.07)'; for (let i = -256; i < 256; i += 5) { g.beginPath(); g.moveTo(i, 256); g.lineTo(i + 256, 0); g.stroke(); } }
  if (kind === 'leather') { g.fillStyle = 'rgba(255,255,255,.08)'; for (let i = 0; i < 9; i++) g.fillRect((i * 53) % 256, (i * 97) % 256, 30 + (i % 3) * 12, 3); g.fillStyle = 'rgba(0,0,0,.1)'; for (let i = 0; i < 7; i++) g.fillRect((i * 71 + 20) % 256, (i * 37 + 9) % 256, 2, 26); }
}
const mtext = (g, t, x, y, stroke) => { g.save(); g.translate(x, y); g.scale(-1, 1); if (stroke) g.strokeText(t, 0, 0); g.fillText(t, 0, 0); g.restore(); }; // sweep UVs run right-to-left seen from outside
const band = (g, y0, y1, col) => { g.fillStyle = col; g.fillRect(0, y0, 256, y1 - y0); };
const vline = (g, x, col, wd = 2, y0 = 0, y1 = 256) => { g.fillStyle = col; g.fillRect(x - wd / 2, y0, wd, y1 - y0); };
const stitch = (g, x0, y0, x1, y1, col) => { g.strokeStyle = col; g.lineWidth = 1.2; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.setLineDash([]); };
const SHIRT_PAT = { babytee: 'rib', thermal: 'waffle', tank: 'rib', jersey: 'mesh', denim: 'twill', canvas: 'twill', bomber: 'leather' };
function shirtTex(kind, base, acc, pr) {
  return clothTex(`shirt|${kind}|${base}|${acc}|${pr ? pr.uuid : ''}`, (g) => {
    const dk = shadeC(base, 0.68), lt = shadeC(base, 1.25), F = 64;
    if (kind === 'vest') { g.fillStyle = '#cfc8b8'; g.fillRect(0, 0, 256, 256); band(g, 0, 10, '#b8b0a0'); return; } // the tee under the vest
    clothBase(g, base, SHIRT_PAT[kind], pr);
    if (kind === 'flannel') { // plaid, open over a bone tee
      g.fillStyle = 'rgba(10,8,14,.32)'; for (let i = 0; i < 256; i += 32) { g.fillRect(i, 0, 10, 256); g.fillRect(0, i, 256, 10); }
      g.fillStyle = acc + '55'; for (let i = 16; i < 256; i += 32) { g.fillRect(i, 0, 3, 256); g.fillRect(0, i, 256, 3); }
      g.fillStyle = '#d8d2c2'; g.fillRect(F - 10, 0, 20, 256); vline(g, F - 11, dk, 3); vline(g, F + 11, dk, 3);
    }
    band(g, 0, 9, dk); // neckline rib
    if (kind === 'tee' || kind === 'teetuck' || kind === 'tank') band(g, 247, 256, dk);
    if (kind === 'teetuck') { band(g, 236, 256, '#1c1a20'); g.fillStyle = '#b8bcc4'; g.fillRect(F - 9, 238, 18, 14); g.fillStyle = '#1c1a20'; g.fillRect(F - 5, 242, 10, 6); }
    if (kind === 'hoodie' || kind === 'hoodup') { g.fillStyle = dk; g.fillRect(F - 34, 170, 68, 54); g.fillStyle = base; g.fillRect(F - 31, 176, 62, 46); g.strokeStyle = dk; g.lineWidth = 3; g.beginPath(); g.moveTo(F - 30, 176); g.lineTo(F - 22, 222); g.moveTo(F + 30, 176); g.lineTo(F + 22, 222); g.stroke();
      vline(g, F - 7, '#e8e2d0', 3, 6, 50); vline(g, F + 7, '#e8e2d0', 3, 6, 56); band(g, 240, 256, dk); }
    if (kind === 'track') { band(g, 0, 14, acc); vline(g, F, '#c8ccd4', 3, 0, 256); vline(g, F, '#30343c', 1, 0, 256); for (const x of [0, 128, 256]) { vline(g, x - 6, acc, 5); vline(g, x + 6, acc, 5); vline(g, x, '#f4f1ea', 3); } band(g, 244, 256, acc); }
    if (kind === 'denim' || kind === 'canvas') {
      const sc = kind === 'denim' ? '#e0a040' : shadeC(base, 1.4);
      vline(g, F, dk, 4); for (let y = 30; y < 250; y += 36) { g.fillStyle = '#c8b070'; g.beginPath(); g.arc(F, y, 3.5, 0, 7); g.fill(); }
      for (const s of [-1, 1]) { g.fillStyle = dk; g.fillRect(F + s * 26 - 14, 60, 28, 30); g.fillStyle = base; g.fillRect(F + s * 26 - 12, 70, 24, 18); stitch(g, F + s * 26 - 12, 70, F + s * 26 + 12, 70, sc); }
      stitch(g, 0, 50, 256, 50, sc); stitch(g, 0, 246, 256, 246, sc); for (const x of [0, 128]) stitch(g, x + 2, 0, x + 2, 256, sc);
      band(g, 0, 12, kind === 'canvas' ? '#4a3424' : dk);
    }
    if (kind === 'bomber') { band(g, 0, 14, '#1c1a20'); band(g, 236, 256, '#1c1a20'); for (let y = 238; y < 256; y += 4) band(g, y, y + 1, '#2c2a30'); vline(g, F, '#b8bcc4', 3); g.fillStyle = acc; g.fillRect(F + 30, 60, 10, 22); }
    if (kind === 'button') { vline(g, F, dk, 6); for (let y = 24; y < 250; y += 30) { g.fillStyle = '#f4f1ea'; g.beginPath(); g.arc(F, y, 3, 0, 7); g.fill(); } g.fillStyle = dk; g.fillRect(F + 18, 64, 26, 3); g.strokeStyle = dk; g.strokeRect(F + 18, 64, 26, 30);
      g.fillStyle = shadeC(base, 0.8); g.beginPath(); g.moveTo(F - 30, 0); g.lineTo(F - 4, 26); g.lineTo(F, 0); g.moveTo(F + 30, 0); g.lineTo(F + 4, 26); g.lineTo(F, 0); g.fill(); g.font = 'bold 14px monospace'; g.fillStyle = dk; mtext(g, 'D-' + (100 + (base.charCodeAt(2) * 7) % 900), F - 12, 80); }
    if (kind === 'jersey') { for (const x of [0, 128, 256]) { g.fillStyle = acc; g.fillRect(x - 10, 0, 20, 256); } g.font = 'bold 86px Impact, sans-serif'; g.textAlign = 'center'; g.lineWidth = 6; g.strokeStyle = '#14101e'; g.fillStyle = acc;
      for (const x of [F, 192]) mtext(g, '07', x, 170, true); g.fillStyle = '#14101e'; for (const [x, y] of [[40, 210], [150, 120], [210, 226]]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + 9, y + 4); g.lineTo(x + 3, y + 12); g.fill(); } band(g, 0, 10, acc); }
    if (kind === 'thermal') band(g, 240, 256, dk);
    if (kind === 'babytee') { band(g, 0, 12, acc); band(g, 244, 256, acc); g.fillStyle = acc; g.strokeStyle = '#14101e'; g.lineWidth = 2.5; g.beginPath(); // ringer trims + a small chest star
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2, r = i % 2 ? 6 : 14; g.lineTo(F + 22 + Math.sin(a) * r, 74 - Math.cos(a) * r); } g.closePath(); g.fill(); g.stroke(); }
  });
}
function sleeveTex(kind, base, acc, pr) {
  return clothTex(`sleeve|${kind}|${base}|${acc}|${pr ? pr.uuid : ''}`, (g) => {
    const dk = shadeC(base, 0.68); clothBase(g, base, SHIRT_PAT[kind], pr);
    if (kind === 'flannel') { g.fillStyle = 'rgba(10,8,14,.32)'; for (let i = 0; i < 256; i += 32) { g.fillRect(i, 0, 10, 256); g.fillRect(0, i, 256, 10); } }
    if (kind === 'track') for (const x of [0, 128, 256]) { vline(g, x - 6, acc, 5); vline(g, x + 6, acc, 5); vline(g, x, '#f4f1ea', 3); }
    band(g, 0, 22, ['bomber', 'track', 'hoodie', 'hoodup'].includes(kind) ? '#1c1a20' : dk); // cuff (sleeve end = canvas top)
    if (kind === 'bomber' || kind === 'thermal') for (let y = 2; y < 22; y += 4) band(g, y, y + 1, 'rgba(255,255,255,.12)');
  });
}
function vestTex(base, acc) {
  return clothTex(`vest|${base}|${acc}`, (g) => {
    const dk = shadeC(base, 0.65), F = 64; clothBase(g, base, 'twill', null);
    g.clearRect(F - 16, 0, 32, 256); // open front shows the tee
    for (const s of [-1, 1]) { for (const y of [120, 180]) { g.fillStyle = dk; g.fillRect(F + s * 34 - 15, y, 30, 38); g.fillStyle = base; g.fillRect(F + s * 34 - 13, y + 10, 26, 26); } g.fillStyle = acc; g.fillRect(F + s * 30 - 8, 40, 16, 5); }
    g.fillStyle = '#f4f1ea'; g.font = 'bold 26px monospace'; g.textAlign = 'center'; mtext(g, 'D-ROW', 192, 110); band(g, 248, 256, dk); vline(g, F - 17, dk, 3); vline(g, F + 17, dk, 3);
  });
}
const PANTS_PAT = { carpenter: 'twill', raw: 'twill', cargo: 'twill', chino: 'twill', moto: 'leather', coverall: 'twill' };
function pantsTex(kind, base, acc, pr) {
  return clothTex(`pants|${kind}|${base}|${acc}|${pr ? pr.uuid : ''}`, (g) => {
    const dk = shadeC(base, 0.66), lt = shadeC(base, 1.3); clothBase(g, base, PANTS_PAT[kind], pr);
    band(g, 0, 6, dk); // hem / waistband edge
    if (kind === 'carpenter' || kind === 'raw') { for (const x of [0, 128]) stitch(g, x + 3, 0, x + 3, 256, '#e0a040'); }
    if (kind === 'carpenter') for (const x of [8, 136]) { g.fillStyle = dk; g.fillRect(x, 150, 12, 40); }
    if (kind === 'raw') { band(g, 0, 26, lt); g.fillStyle = '#c03030'; g.fillRect(0, 22, 256, 2); }
    if (kind === 'cargo') for (const x of [0, 128, 256]) { g.fillStyle = dk; g.fillRect(x - 22, 120, 44, 52); g.fillStyle = base; g.fillRect(x - 20, 130, 40, 40); g.fillStyle = dk; g.fillRect(x - 22, 128, 44, 3); }
    if (kind === 'cargo' || kind === 'moto') { g.fillStyle = dk; g.fillRect(40, 108, 48, 3); }
    if (kind === 'skirt') { for (let x = 0; x < 256; x += 256 / 24) { vline(g, x, dk, 2, 34, 256); vline(g, x + 2, lt, 1, 34, 256); } band(g, 0, 16, dk); band(g, 222, 232, acc); band(g, 236, 240, acc); } // waistband + two hem stripes
    if (kind === 'sweats' || kind === 'trackp') { band(g, 0, 20, dk); for (let y = 2; y < 20; y += 4) band(g, y, y + 1, 'rgba(255,255,255,.12)'); }
    if (kind === 'trackp') for (const x of [0, 128, 256]) { vline(g, x - 5, '#f4f1ea', 4); vline(g, x + 5, '#f4f1ea', 4); }
    if (kind === 'chino') vline(g, 64, shadeC(base, 0.85), 2);
    if (kind === 'prison') { g.save(); g.translate(14, 60); g.rotate(Math.PI / 2); g.fillStyle = '#14101e'; g.font = 'bold 22px monospace'; g.fillText('D-ROW', 0, 0); g.restore(); g.fillStyle = '#14101e'; g.font = 'bold 18px monospace'; mtext(g, '#' + (300 + base.charCodeAt(3) % 600), 84, 180); }
    if (kind === 'moto') { g.fillStyle = 'rgba(0,0,0,.25)'; for (let y = 120; y < 160; y += 7) g.fillRect(40, y, 48, 2); }
    if (kind === 'coverall') { g.fillStyle = dk; g.fillRect(44, 130, 40, 34); g.fillStyle = acc; g.fillRect(48, 134, 32, 4); }
    if (kind === 'cutoffs' || kind === 'shorts') { g.fillStyle = lt; for (let x = 0; x < 256; x += 6) g.fillRect(x, 0, 3, 8 + (x * 7) % 10); }
  });
}
const SHOE_LOW = ['court', 'slipon', 'runner', 'skate'], SHOE_BOOT = { work: 1.75, combat: 2.0, steel: 1.7, tactical: 1.5 };
function shoeTex(kind, base, acc) {
  return clothTex(`shoe|${kind}|${base}|${acc}`, (g) => {
    const dk = shadeC(base, 0.6), lt = shadeC(base, 1.45), F = 64; g.fillStyle = base; g.fillRect(0, 0, 256, 256);
    if (kind === 'slipon') { g.fillStyle = '#14101e'; for (let y = 0; y < 256; y += 16) for (let x = (y / 16 % 2) * 16; x < 256; x += 32) g.fillRect(x, y, 16, 16); }
    if (kind === 'hitop' || kind === 'court' || kind === 'bball') { band(g, 0, 46, '#f4f1ea'); band(g, 44, 48, dk); }
    if (kind === 'steel') { band(g, 0, 50, '#9aa0a8'); band(g, 48, 52, '#2a2830'); }
    if (kind !== 'slipon') { g.strokeStyle = kind in SHOE_BOOT ? '#1c1a20' : '#f4f1ea'; g.lineWidth = 3; for (let y = 70; y < 190; y += 16) { g.beginPath(); g.moveTo(F - 12, y); g.lineTo(F + 12, y + 10); g.moveTo(F + 12, y); g.lineTo(F - 12, y + 10); g.stroke(); } }
    if (kind === 'combat' || kind === 'work') { g.fillStyle = '#b8bcc4'; for (let y = 68; y < 200; y += 14) { g.fillRect(F - 16, y, 4, 4); g.fillRect(F + 12, y, 4, 4); } }
    if (kind === 'runner') for (const x of [0, 128]) { g.fillStyle = acc; for (let k = 0; k < 3; k++) { g.beginPath(); g.moveTo(x + 8 + k * 14, 200); g.lineTo(x + 30 + k * 14, 90); g.lineTo(x + 38 + k * 14, 90); g.lineTo(x + 16 + k * 14, 200); g.fill(); } }
    if (kind === 'skate') for (const x of [0, 128]) { g.fillStyle = acc; g.beginPath(); g.moveTo(x + 4, 190); g.quadraticCurveTo(x + 60, 150, x + 40, 90); g.lineTo(x + 52, 90); g.quadraticCurveTo(x + 72, 160, x + 16, 200); g.fill(); }
    if (kind === 'tactical') for (const x of [0, 128]) { g.fillStyle = dk; g.fillRect(x + 10, 90, 50, 80); g.fillStyle = 'rgba(0,0,0,.25)'; for (let y = 92; y < 170; y += 5) g.fillRect(x + 10, y, 50, 2); }
    if (kind === 'court') { g.fillStyle = dk; for (let k = 0; k < 12; k++) g.fillRect(F - 22 + (k % 6) * 8, 20 + Math.floor(k / 6) * 8, 3, 3); g.fillStyle = acc; g.fillRect(180, 230, 24, 26); }
    band(g, 0, 10, kind in SHOE_BOOT ? dk : lt); // collar / toe tip
    g.fillStyle = 'rgba(30,20,20,.18)'; for (let i = 0; i < 14; i++) g.fillRect((i * 67) % 256, (i * 41) % 256, 6, 2); // scuffs
  });
}
// geometry variants of the skinned base meshes (cached per source geometry)
// pleated skirt (2026-12-18): rings shrink-wrapped over the hips of the (possibly reshaped) leggings mesh, flaring below the seat; skinned to Hips
function skirtGeo(geos, hipsIdx) { // geos: leggings + top, so the top's hem tucks inside the waistband
  const A = 64, N = 16, Y0 = 1.03, Y1 = 0.69, YC = 0.86, cz = -0.01, rad = (y) => {
    const r = new Array(A).fill(0);
    for (const G of geos) { const P = G.attributes.position; for (let i = 0; i < P.count; i++) { const vy = P.getY(i); if (Math.abs(vy - y) > 0.02) continue; const dx = P.getX(i), dz = P.getZ(i) - cz, a = Math.atan2(dx, dz), d = Math.hypot(dx, dz);
      const j = ((Math.round((a / (Math.PI * 2)) * A) % A) + A) % A; for (const q of [j - 1, j, j + 1]) { const jj = (q + A) % A; r[jj] = Math.max(r[jj], d); } } }
    for (let j = 0; j < A; j++) if (!r[j]) { const a = (j / A) * Math.PI * 2; r[j] = 1 / Math.hypot(Math.sin(a) / 0.17, Math.cos(a) / 0.12); } // gaps: plain ellipse
    return r;
  };
  const pos = [], uv = [], idx = [], skI = [], skW = []; let prev = null, rc = null;
  for (let n = 0; n <= N; n++) {
    const y = Y0 + (Y1 - Y0) * (n / N);
    if (y >= YC) { let r0 = rad(y); if (prev) r0 = r0.map((v, j) => Math.max(v, prev[j])); // never narrower going down: no inward folds at the crotch
      for (let it = 0; it < 2; it++) r0 = r0.map((v, j) => Math.max(v, (r0[(j + A - 1) % A] + r0[(j + 1) % A]) / 2)); prev = rc = r0; }
    const r = rc, fl = y < YC ? 1 + (YC - y) * 1.15 : 1, pl = THREE.MathUtils.smoothstep(Y0 - y, 0.05, 0.14);
    for (let j = 0; j <= A; j++) { const a = (j / A) * Math.PI * 2, f = 1 - 2 * Math.abs(((j * 24 / A) % 1) - 0.5), R = (r[j % A] + 0.012) * fl * (1 + 0.04 * pl * (f - 0.5));
      pos.push(Math.sin(a) * R, y, cz + Math.cos(a) * R); uv.push(j / A, 1 - n / N); skI.push(hipsIdx, 0, 0, 0); skW.push(1, 0, 0, 0); }
  }
  for (let n = 0; n < N; n++) for (let j = 0; j < A; j++) { const a = n * (A + 1) + j, b = a + A + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skI, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skW, 4)); g.setIndex(idx);
  return outward(g, new THREE.Vector3(0, 0.9, cz));
}
function geoVariant(o, key, fn) {
  RIG.var = RIG.var || {}; const k = o.name + '|' + o.geometry.uuid + '|' + key; if (RIG.var[k]) return RIG.var[k];
  const geo = o.geometry.clone(); fn(geo, o.skeleton.bones.map((b) => b.name)); geo.computeVertexNormals(); geo.computeBoundingSphere(); return (RIG.var[k] = geo);
}
function dropArms(geo, bn, inflate = 0) { // sleeveless (tank, jersey, vest): drop the triangles carried by the arm bones
  const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight, n = si.count, army = new Uint8Array(n);
  for (let i = 0; i < n; i++) { let w = 0; for (let k = 0; k < 4; k++) if (/(Arm|Hand)$/.test(bn[si.getComponent(i, k)] || '') ) w += sw.getComponent(i, k); army[i] = w > 0.3 ? 1 : 0; }
  const src = geo.index ? Array.from(geo.index.array) : [...Array(n).keys()], out = [];
  for (let i = 0; i < src.length; i += 3) if (!army[src[i]] && !army[src[i + 1]] && !army[src[i + 2]]) out.push(src[i], src[i + 1], src[i + 2]);
  geo.setIndex(out);
  if (inflate) { geo.computeVertexNormals(); const p = geo.attributes.position, nn = geo.attributes.normal; for (let i = 0; i < n; i++) p.setXYZ(i, p.getX(i) + nn.getX(i) * inflate, p.getY(i) + nn.getY(i) * inflate, p.getZ(i) + nn.getZ(i) * inflate); p.needsUpdate = true; }
}
function dropHead(geo, bn) { // robot shell heads: remove the skull + ears (all-Head-weighted triangles above the neck)
  const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight, p = geo.attributes.position, n = si.count, hd = new Uint8Array(n);
  for (let i = 0; i < n; i++) { let w = 0; for (let k = 0; k < 4; k++) if (bn[si.getComponent(i, k)] === 'Head') w += sw.getComponent(i, k); hd[i] = w > 0.97 && p.getY(i) > 1.5 ? 1 : 0; }
  const src = geo.index ? Array.from(geo.index.array) : [...Array(n).keys()], out = [];
  for (let i = 0; i < src.length; i += 3) if (!(hd[src[i]] && hd[src[i + 1]] && hd[src[i + 2]])) out.push(src[i], src[i + 1], src[i + 2]);
  geo.setIndex(out);
}
const SHOE_K = 0.8;
function shoeShape(geo, kind) {
  const p = geo.attributes.position, low = SHOE_LOW.includes(kind), boot = SHOE_BOOT[kind], H = 0.122;
  for (let i = 0; i < p.count; i++) { let y = p.getY(i), x = p.getX(i), z = p.getZ(i);
    if (y > H) { if (low) y = H + (y - H) * 0.28; else if (boot) { y = H + (y - H) * boot; const sx = Math.sign(x) * 0.1; x = sx + (x - sx) * 0.92; z = -0.03 + (z + 0.03) * 0.92; } }
    if (kind === 'steel' && z > 0.13) { const sx = Math.sign(x) * 0.1; x = sx + (x - sx) * 1.08; y = 0.07 + (y - 0.07) * 1.1; }
    if (kind === 'skate' || kind === 'bball') { const sx = Math.sign(x) * 0.1; x = sx + (x - sx) * 1.06; }
    p.setXYZ(i, x, y, z); }
  p.needsUpdate = true;
}
// carry-ons, street gear and garment extras on bones (bind-pose offsets)
function fitBody(root, B, c, look) {
  const P = new Set(c.props || []), G = new Set(c.gear || []), at = (bone, x, y, z) => bindOff(bone, x, y, z);
  const put = (bone, geo, mat, x, y, z, ink = true) => { const b = B(bone); if (!b) return null; const m = new THREE.Mesh(geo, mat); m.position.copy(at(bone, x, y, z)); b.add(m); if (ink) outline(m, 0.006); return m; };
  const tube = (bone, pts, r, mat) => { const b = B(bone); if (!b) return null; const o = at(bone, 0, 0, 0); const m = new THREE.Mesh(taperTube(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z).add(o)), () => r, { seg: 32, rad: 6 }), mat); b.add(m); outline(m, 0.004); return m; };
  const acc = celMat(hexN(colHex(c.hatCol ?? 9)), { skinned: false }), black = celMat(0x16141c, { skinned: false }), steel = celMat(0xa8acb4, { skinned: false }), fem = c.body === 'f';
  const pants = c.pants, slim = ['raw', 'chino', 'moto'].includes(pants), shorts = pants === 'cutoffs' || pants === 'shorts', legR = shorts && pants !== 'cutoffs' ? 0.05 : slim || pants === 'cutoffs' ? 0.066 : 0.1;
  const hipX = fem ? 0.172 : 0.162; // pants waist half-width at the belt
  if (P.has('walkman')) { const w = put('LeftUpLeg', new RoundedBoxGeometry(0.03, 0.078, 0.058, 2, 0.006), celMat(0x3a4a5a, { skinned: false }), 0.092 + legR + 0.018, 0.85, 0.02); if (w) { const d = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.03, 0.04), new THREE.MeshBasicMaterial({ color: look.stripe ?? 0xffe600 })); d.position.x = 0.016; w.add(d); } }
  if (P.has('keys')) { const r = put('Hips', new THREE.TorusGeometry(0.022, 0.004, 6, 14), steel, -0.11, 0.93, 0.112); for (let k = 0; k < 3; k++) { const kk = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.034, 0.003), steel); kk.position.set(-0.01 + k * 0.01, -0.03, 0.003); kk.rotation.z = (k - 1) * 0.35; r && r.add(kk); } }
  if (P.has('map')) { const m = put('Hips', new THREE.CylinderGeometry(0.017, 0.017, 0.15, 10), celMat(0xd8cfae, { skinned: false }), -0.085, 0.9, -0.125); if (m) m.rotation.set(0.25, 0, 0.35); }
  if (P.has('cigs')) { const m = put('LeftArm', new RoundedBoxGeometry(0.02, 0.05, 0.036, 2, 0.004), celMat(0xf4f1ea, { skinned: false }), 0.245, 1.31, -0.002); if (m) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.012, 0.037), celMat(0xc8302a, { skinned: false })); s.position.y = 0.012; m.add(s); } }
  if (P.has('spray')) { const s = put('RightUpLeg', new THREE.CylinderGeometry(0.022, 0.022, 0.1, 12), celMat(0xd8d2c2, { skinned: false }), -(0.09 + legR + 0.004), 0.83, 0.01); if (s) { const cp = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.02, 0.026, 12), acc); cp.position.y = 0.06; s.add(cp); } }
  if (P.has('tape')) { const t = put('Hips', new THREE.TorusGeometry(0.028, 0.013, 8, 16), celMat(0x8a8e94, { skinned: false }), hipX - 0.03, 0.9, -0.1); if (t) t.rotation.y = 0.9; put('Hips', new THREE.TorusGeometry(0.014, 0.003, 6, 12), acc, hipX - 0.01, 0.94, -0.085, false); }
  if (P.has('fingerless')) for (const [S, s] of [['Left', 1], ['Right', -1]]) { const g = put(S + 'Hand', new THREE.CylinderGeometry(1, 1, 0.07, 14, 1, true), black, s * 0.218, 0.81, 0.012); if (g) { g.scale.set(0.04, 1, 0.073); g.material = black.clone(); g.material.side = THREE.DoubleSide; } }
  if (P.has('watch')) { const w = put('LeftForeArm', new THREE.TorusGeometry(0.035, 0.008, 6, 18).rotateX(Math.PI / 2), black, 0.211, 0.895, 0.006); if (w) { const f = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.008, 14).rotateZ(Math.PI / 2), steel); f.position.x = 0.04; w.add(f); } }
  if (P.has('chain')) { const X = -(0.092 + legR + 0.01); tube('RightUpLeg', [[-0.13, 0.89, 0.1], [X, 0.8, 0.05], [X, 0.77, -0.02], [-0.14, 0.86, -0.1]], 0.005, steel); }
  if (P.has('scanner')) { const r = put('Spine2', new RoundedBoxGeometry(0.036, 0.07, 0.02, 2, 0.004), black, 0.082, 1.29, 0.13 + (fem ? 0.024 : 0)); if (r) { const a = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.07, 6), black); a.position.set(0.01, 0.065, 0); r.add(a); const l = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.006, 0.004), new THREE.MeshBasicMaterial({ color: 0xff3a3a })); l.position.set(0, 0.022, 0.011); r.add(l); } }
  // street gear
  if (G.has('backpack')) { put('Spine2', new RoundedBoxGeometry(0.24, 0.28, 0.12, 3, 0.03), acc, 0, 1.25, -0.19); put('Spine2', new RoundedBoxGeometry(0.2, 0.1, 0.05, 2, 0.015), black, 0, 1.19, -0.265);
    for (const s of [-1, 1]) tube('Spine2', [[s * 0.075, 1.36, -0.135], [s * 0.082, 1.42, -0.04], [s * 0.084, 1.4, 0.07], [s * 0.082, 1.32, 0.135 + (fem ? 0.02 : 0)], [s * 0.08, 1.2, 0.13]], 0.009, black); }
  if (G.has('chainneck')) { const ch = put('Neck', new THREE.TorusGeometry(0.134, 0.01, 6, 30), celMat(0xe8c24a, { skinned: false }), 0, 1.36, 0.02 + (fem ? 0.01 : 0)); if (ch) { ch.rotation.x = Math.PI / 2 + 0.46; ch.scale.set(0.85, 1, 1); } }
  for (const [S, s] of [['Left', 1], ['Right', -1]]) {
    if (G.has('kneepads')) { const k = put(S + 'Leg', new THREE.SphereGeometry(0.058, 14, 10, 0, Math.PI * 2, 0, 1.5).rotateX(Math.PI / 2), acc, s * 0.096, 0.53, 0.005 + legR * 0.95); if (k) k.scale.set(1.15, 1.25, 0.7); }
    if (G.has('wristbands')) put(S + 'ForeArm', new THREE.CylinderGeometry(0.041, 0.041, 0.05, 16), acc, s * 0.209, 0.91, 0.004);
  }
  if (pants === 'coverall') { const m = celMat(hexN(colHex(c.pantsCol ?? 0)), { skinned: false }); const t = put('Hips', new THREE.TorusGeometry(1, 0.026, 8, 30).rotateX(Math.PI / 2), m, 0, 1.0, 0.0); if (t) t.scale.set(hipX + 0.03, 1, 0.13);
    for (const s of [-1, 1]) { const sl = put('Hips', new THREE.CapsuleGeometry(0.024, 0.11, 4, 8), m, s * 0.035, 0.94, 0.135); if (sl) sl.rotation.z = s * 0.25; } put('Hips', new THREE.IcosahedronGeometry(0.03, 1), m, 0, 1.0, 0.135); }
  if (c.shoes === 'bball') for (const [S, s] of [['Left', 1], ['Right', -1]]) { const st = put(S + 'Foot', new THREE.TorusGeometry(0.072, 0.012, 6, 20, Math.PI).rotateX(Math.PI / 2), acc, s * 0.1, 0.13, 0.0); if (st) st.rotation.set(0, 0, 0); }
}
// ---------- ROBOT CHASSIS KIT (2026-12-12): heads, screen faces, antennas, ear units, chest/limb hardware, paint, decals, wear ----------
// All original, flat cel colours + ink. Glow parts never animate (no strobing). Robot slots live in WARD (r* ids) and show in the CHASSIS tab.
const RGLOW = [['#2bf0ff', 'CYAN'], ['#ffb02e', 'AMBER'], ['#ff2e4a', 'RED'], ['#3aff7a', 'GREEN'], ['#b06aff', 'VIOLET'], ['#f4f1ea', 'WHITE']];
const RHEAD = { // top: antenna base height, ear: ear-unit x, keep: the base head stays (shell heads replace it)
  dome: { top: 0.142, ear: 0.113, keep: true }, skull: { top: 0.15, ear: 0.118, keep: true }, tank: { top: 0.185, ear: 0.17, keep: true },
  crt: { top: 0.125, ear: 0.142 }, bucket: { top: 0.165, ear: 0.142 }, cam: { top: 0.1, ear: 0.112 }, mono: { top: 0.145, ear: 0.142 },
};
const rFaceC = {};
function robotFaceTex(kind, hex, screen = false) { // 512x320, same frame as the painted human face (eyes around y 150)
  const key = kind + hex + screen; if (rFaceC[key]) return rFaceC[key];
  const t = canvasTex(512, 320, (g, w, h) => {
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h);
    const ink = '#0c0a12', glow = hex, dim = hex + '55';
    if (screen) { g.fillStyle = '#0e1418'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.05)'; for (let y = 0; y < h; y += 6) g.fillRect(0, y, w, 2); }
    const plate = (x, y, ww, hh, r) => { g.fillStyle = ink; g.beginPath(); g.roundRect(x, y, ww, hh, r); g.fill(); };
    const pill = (x, y, ww, hh) => { g.fillStyle = glow; g.beginPath(); g.roundRect(x - ww / 2, y - hh / 2, ww, hh, hh / 2); g.fill(); g.fillStyle = 'rgba(255,255,255,.65)'; g.fillRect(x - ww / 2 + 8, y - hh / 2 + 5, ww * 0.3, 5); };
    const dot = (x, y, r, c = glow) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (kind === 'visor') { if (!screen) plate(70, 100, 372, 100, 46); for (const x of [170, 342]) pill(x, 150, 104, 36); g.fillStyle = dim; for (let k = 0; k < 5; k++) g.fillRect(208 + k * 21, 236, 12, 8); }
    if (kind === 'eyes') for (const x of [168, 344]) { dot(x, 150, 50, ink); dot(x, 150, 34); dot(x - 10, 140, 9, 'rgba(255,255,255,.75)'); }
    if (kind === 'mono') { dot(256, 150, 74, ink); dot(256, 150, 52, dim); dot(256, 150, 34); dot(256, 150, 12, ink); dot(242, 136, 8, 'rgba(255,255,255,.8)'); }
    if (kind === 'grid') { if (!screen) plate(80, 92, 352, 176, 26); g.fillStyle = glow; for (const cx of [176, 336]) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (i || j || true) g.fillRect(cx + i * 20 - 7, 140 + j * 20 - 7, 14, 14);
      for (let k = -3; k <= 3; k++) g.fillRect(256 + k * 20 - 7, 232 - (3 - Math.abs(k)) * 0 + (Math.abs(k) === 3 ? -14 : 0), 14, 14); }
    if (kind === 'x') { if (!screen) plate(90, 100, 332, 110, 40); g.strokeStyle = glow; g.lineWidth = 18; for (const x of [176, 336]) { g.beginPath(); g.moveTo(x - 28, 122); g.lineTo(x + 28, 178); g.moveTo(x + 28, 122); g.lineTo(x - 28, 178); g.stroke(); } g.lineWidth = 10; g.beginPath(); g.moveTo(216, 244); g.lineTo(296, 244); g.stroke(); }
    if (kind === 'angry') { if (!screen) plate(80, 100, 352, 110, 30); g.fillStyle = glow; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(256 + s * 44, 156); g.lineTo(256 + s * 140, 124); g.lineTo(256 + s * 140, 150); g.lineTo(256 + s * 44, 176); g.closePath(); g.fill(); }
      g.strokeStyle = glow; g.lineWidth = 9; g.beginPath(); g.moveTo(200, 248); for (let k = 0; k < 6; k++) g.lineTo(212 + k * 18, k % 2 ? 236 : 252); g.stroke(); }
    if (kind === 'scan') { if (!screen) plate(60, 122, 392, 58, 29); g.fillStyle = dim; g.fillRect(80, 145, 352, 12); g.fillStyle = glow; g.beginPath(); g.roundRect(286, 136, 110, 30, 15); g.fill(); g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(300, 142, 40, 6); }
    if (kind === 'glitch') { if (!screen) plate(70, 96, 372, 120, 20); for (const [x, y, ww, c] of [[130, 128, 90, glow], [300, 132, 96, glow], [118, 150, 70, '#ff2e93'], [316, 154, 80, '#ff2e93'], [150, 170, 40, dim], [340, 176, 56, dim], [200, 112, 26, '#ffffff']]) { g.fillStyle = c; g.fillRect(x, y, ww, 16); }
      g.fillStyle = dim; for (let k = 0; k < 4; k++) g.fillRect(212 + k * 24, 240, 16, 8); }
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.flipY = true; t.needsUpdate = true;
  return (rFaceC[key] = t);
}
// chassis paint on the base Skin UVs (head: u around / v up; limbs: u around / v along): scheme + second colour + wear
function robotPaintTex(paint, base, c2, wear) {
  return clothTex(`rpaint|${paint}|${base}|${c2}|${wear}`, (g) => {
    g.fillStyle = base; g.fillRect(0, 0, 256, 256); const dk = shadeC(base, 0.62), lt = shadeC(base, 1.3);
    if (paint === 'twotone') { g.fillStyle = c2; g.fillRect(0, 0, 256, 112); g.fillStyle = dk; g.fillRect(0, 110, 256, 4); }
    if (paint === 'hazard') { g.save(); g.beginPath(); g.rect(0, 96, 256, 64); g.clip(); g.fillStyle = '#14101e'; g.fillRect(0, 96, 256, 64); g.fillStyle = c2; for (let x = -64; x < 320; x += 32) { g.beginPath(); g.moveTo(x, 160); g.lineTo(x + 16, 160); g.lineTo(x + 80, 96); g.lineTo(x + 64, 96); g.fill(); } g.restore(); }
    if (paint === 'racing') for (const x of [64, 128, 192]) { g.fillStyle = c2; g.fillRect(x - 10, 0, 20, 256); g.fillStyle = '#f4f1ea'; g.fillRect(x - 2, 0, 4, 256); }
    if (paint === 'camo') { const B = [[30, 40, 36], [120, 20, 30], [200, 70, 40], [60, 150, 44], [170, 170, 34], [240, 230, 30], [20, 230, 28], [110, 100, 26]]; for (const [x, y, r] of B) { g.fillStyle = c2; g.beginPath(); g.ellipse(x, y, r, r * 0.6, x * 0.03, 0, 7); g.fill(); g.fillStyle = dk; g.beginPath(); g.ellipse(x + r * 0.7, y + r * 0.4, r * 0.45, r * 0.3, 0.4, 0, 7); g.fill(); } }
    if (paint === 'checker') { g.fillStyle = c2; for (let x = 0; x < 256; x += 32) for (let y = 0; y < 64; y += 32) if (((x + y) / 32) % 2 === 0) g.fillRect(x, y, 32, 32); g.fillStyle = '#14101e'; for (let x = 0; x < 256; x += 32) for (let y = 0; y < 64; y += 32) if (((x + y) / 32) % 2 === 1) g.fillRect(x, y, 32, 32); }
    if (paint !== 'solid') { g.fillStyle = dk; for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 2, 256); for (const y of [44, 128, 210]) g.fillRect(0, y, 256, 2); g.fillStyle = lt; for (let x = 2; x < 256; x += 64) g.fillRect(x, 0, 1, 256); // panel seams + rivets
      g.fillStyle = shadeC(base, 0.5); for (let x = 8; x < 256; x += 64) for (const y of [52, 136, 218]) { g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fill(); } }
    if (wear !== 'mint') { g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 1.2; for (let i = 0; i < 26; i++) { const x = (i * 83) % 256, y = (i * 47) % 256; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 6 + (i % 5) * 4, y + (i % 3) - 1); g.stroke(); } }
    if (wear === 'rusty' || wear === 'battle') for (let i = 0; i < 11; i++) { const x = (i * 97 + 13) % 256, y = (i * 61 + 30) % 256, r = 6 + (i % 4) * 5; g.fillStyle = 'rgba(138,74,42,.75)'; g.beginPath(); g.ellipse(x, y, r, r * 0.7, i, 0, 7); g.fill(); g.fillStyle = 'rgba(90,44,24,.6)'; g.beginPath(); g.ellipse(x + 2, y + 1, r * 0.5, r * 0.35, i, 0, 7); g.fill(); g.fillStyle = 'rgba(138,74,42,.5)'; g.fillRect(x, y, 2, r * 2.4); }
    if (wear === 'battle') { for (let i = 0; i < 6; i++) { const x = (i * 71 + 40) % 256, y = (i * 113 + 70) % 256, rg = g.createRadialGradient(x, y, 2, x, y, 16); rg.addColorStop(0, 'rgba(10,8,12,.6)'); rg.addColorStop(1, 'rgba(10,8,12,0)'); g.fillStyle = rg; g.fillRect(x - 26, y - 26, 52, 52); }
      g.strokeStyle = '#0c0a12'; g.lineWidth = 2; for (let i = 0; i < 4; i++) { const x = (i * 59 + 90) % 256, y = (i * 89 + 20) % 256; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 8, y + 10); g.lineTo(x + 3, y + 18); g.lineTo(x + 12, y + 28); g.stroke(); } }
  });
}
function rDecalTex(id) {
  if (DECALS.some((d) => d[0] === id)) return decalTex(id);
  return clothTex('rdecal|' + id, (g) => {
    g.clearRect(0, 0, 256, 256); g.textAlign = 'center'; g.textBaseline = 'middle';
    if (id === 'unit') { g.fillStyle = '#f4f1ea'; g.font = "bold 96px 'Russo One', Impact, sans-serif"; g.fillText('U-' + (10 + (id.length * 7) % 89), 128, 128); g.fillStyle = '#14101e'; g.fillRect(40, 180, 176, 10); }
    if (id === 'hazard') { g.fillStyle = '#ffe03a'; g.beginPath(); g.moveTo(128, 24); g.lineTo(236, 220); g.lineTo(20, 220); g.closePath(); g.fill(); g.strokeStyle = '#14101e'; g.lineWidth = 12; g.stroke(); g.fillStyle = '#14101e'; g.fillRect(118, 90, 20, 80); g.fillRect(118, 182, 20, 20); }
    if (id === 'barcode') { g.fillStyle = '#f4f1ea'; g.fillRect(28, 60, 200, 136); g.fillStyle = '#14101e'; for (let x = 40, k = 0; x < 216; x += 6 + (k % 3) * 3, k++) g.fillRect(x, 72, 2 + (k % 4), 96); g.font = 'bold 20px monospace'; g.fillText('D-ROW 042', 128, 184); }
  });
}
// robot head unit, ear units and antenna in the skull frame; returns { top, ear } for later parts
function fitRobotHead(sk, c, M) {
  const h = c.rhead in RHEAD ? c.rhead : 'dome', H = RHEAD[h], { paint, dark, glow, metal } = M, face = c.rface || 'visor', glowHex = colHex(c.rglow ?? 0, RGLOW);
  const box = (w, hh, d, r, mat, x, y, z) => { const m = new THREE.Mesh(new RoundedBoxGeometry(w, hh, d, 3, r), mat); m.position.set(x, y, z); sk.add(m); outline(m, 0.006); return m; };
  const screen = (w, hh, z, y = 0) => { const s = new THREE.Mesh(new THREE.PlaneGeometry(w, hh), new THREE.MeshBasicMaterial({ map: robotFaceTex(face, glowHex, true) })); s.position.set(0, y, z); sk.add(s); return s; };
  if (h === 'crt') { box(0.28, 0.25, 0.25, 0.03, paint, 0, 0.0, -0.005); box(0.2, 0.17, 0.12, 0.02, dark, 0, 0.0, -0.17); box(0.236, 0.186, 0.02, 0.012, dark, 0, 0.004, 0.118); screen(0.214, 0.164, 0.129, 0.004);
    for (const y of [-0.06, -0.02]) { const k = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 12).rotateZ(Math.PI / 2), metal); k.position.set(0.146, y, 0.06); sk.add(k); } }
  if (h === 'bucket') { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.148, 0.27, 28), paint); b.position.y = 0.01; sk.add(b); outline(b, 0.006); const top = new THREE.Mesh(new THREE.SphereGeometry(0.14, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2), paint); top.position.y = 0.145; top.scale.y = 0.18; sk.add(top);
    box(0.2, 0.034, 0.03, 0.01, dark, 0, 0.02, 0.135); box(0.17, 0.014, 0.012, 0.006, glow, 0, 0.02, 0.15);
    for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI * 2, r = new THREE.Mesh(new THREE.SphereGeometry(0.007, 6, 5), metal); r.position.set(Math.sin(a) * 0.146, -0.1, Math.cos(a) * 0.146); sk.add(r); } }
  if (h === 'cam') { box(0.2, 0.17, 0.25, 0.025, paint, 0, -0.02, -0.02); box(0.22, 0.02, 0.2, 0.008, dark, 0, 0.075, 0.03);
    const l = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.072, 0.08, 24).rotateX(Math.PI / 2), dark); l.position.set(0, -0.02, 0.135); sk.add(l); outline(l, 0.006);
    const gl = new THREE.Mesh(new THREE.CircleGeometry(0.05, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(glowHex).multiplyScalar(0.5) })); gl.position.set(0, -0.02, 0.176); sk.add(gl); const iris = new THREE.Mesh(new THREE.CircleGeometry(0.022, 20), new THREE.MeshBasicMaterial({ color: glowHex })); iris.position.set(0, -0.02, 0.177); sk.add(iris);
    const rec = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2e4a })); rec.position.set(0.07, 0.03, 0.106); sk.add(rec); }
  if (h === 'mono') { const s = new THREE.Mesh(new THREE.SphereGeometry(0.142, 28, 20), paint); s.scale.set(1, 1.02, 1); sk.add(s); outline(s, 0.006);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.016, 10, 28), dark); ring.position.set(0, 0.0, 0.128); sk.add(ring); const lens = new THREE.Mesh(new THREE.CircleGeometry(0.062, 28), new THREE.MeshBasicMaterial({ color: 0x101018 })); lens.position.set(0, 0, 0.137); sk.add(lens); const halo = new THREE.Mesh(new THREE.RingGeometry(0.036, 0.046, 28), new THREE.MeshBasicMaterial({ color: new THREE.Color(glowHex).multiplyScalar(0.55) })); halo.position.set(0, 0, 0.139); sk.add(halo); const iris = new THREE.Mesh(new THREE.CircleGeometry(0.024, 20), glow); iris.position.set(0, 0, 0.14); sk.add(iris); const glint = new THREE.Mesh(new THREE.CircleGeometry(0.007, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); glint.position.set(-0.012, 0.012, 0.141); sk.add(glint);
    const seam = new THREE.Mesh(new THREE.TorusGeometry(0.143, 0.005, 6, 40), dark); seam.position.z = -0.01; sk.add(seam); for (const sx of [-1, 1]) { const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 14).rotateZ(Math.PI / 2), metal); bolt.position.set(sx * 0.142, 0, 0); sk.add(bolt); } }
  if (h === 'tank') { const gl = new THREE.Mesh(new THREE.SphereGeometry(0.18, 28, 20), new THREE.MeshBasicMaterial({ color: 0xd8f4ff, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.FrontSide })); gl.position.y = 0.015; gl.renderOrder = 2; sk.add(gl); const shine = new THREE.Mesh(new THREE.SphereGeometry(0.181, 20, 10, -0.9, 0.5, 0.5, 0.5), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false })); shine.position.y = 0.015; shine.renderOrder = 3; sk.add(shine);
    const col = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.012, 10, 32).rotateX(Math.PI / 2), dark); col.position.y = -0.125; sk.add(col); outline(col, 0.005);
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 10), glow); core.position.set(0, 0.155, -0.04); sk.add(core); }
  if (h === 'skull') { box(0.2, 0.05, 0.05, 0.015, paint, 0, 0.045, 0.105); // brow ridge
    for (const s of [-1, 1]) { const j = box(0.05, 0.11, 0.1, 0.015, paint, s * 0.1, -0.075, 0.04); j.rotation.y = s * 0.25; for (let k = 0; k < 3; k++) box(0.012, 0.006, 0.04, 0.002, dark, s * 0.127, -0.05 - k * 0.018, 0.04); }
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.05, 0.2), paint); crest.position.set(0, 0.14, -0.02); sk.add(crest); outline(crest, 0.005);
    box(0.06, 0.03, 0.03, 0.008, dark, 0, -0.115, 0.1); }
  // ear units
  const ex = H.ear, ear = c.rears || 'vents';
  for (const s of [-1, 1]) {
    if (ear === 'vents') { const v = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.03, 18).rotateZ(Math.PI / 2), dark); v.position.set(s * (ex + 0.012), -0.01, -0.012); sk.add(v); outline(v, 0.005); for (let k = -1; k <= 1; k++) { const sl = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.006, 0.04), metal); sl.position.set(s * (ex + 0.028), -0.01 + k * 0.014, -0.012); sk.add(sl); } }
    if (ear === 'bolts') { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.024, 6).rotateZ(Math.PI / 2), metal); b.position.set(s * (ex + 0.008), -0.01, -0.012); sk.add(b); outline(b, 0.004); }
    if (ear === 'fins') { const f = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.12, 3).rotateX(-Math.PI / 2 - 0.5), paint); f.scale.set(0.35, 1, 1); f.position.set(s * (ex + 0.008), 0.02, -0.06); sk.add(f); outline(f, 0.005); }
    if (ear === 'mic' && s > 0) { const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.026, 16).rotateZ(Math.PI / 2), dark); cup.position.set(ex + 0.012, -0.01, -0.012); sk.add(cup); outline(cup, 0.005);
      rod(sk, new THREE.Vector3(ex + 0.02, -0.03, 0.0), new THREE.Vector3(0.05, -0.085, 0.13), 0.004, dark, false); const m = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), glow); m.position.set(0.045, -0.088, 0.135); sk.add(m); }
  }
  // antenna
  const ant = c.rant || 'whip', T = H.top;
  if (ant === 'whip') { rod(sk, new THREE.Vector3(0.05, T - 0.01, -0.03), new THREE.Vector3(0.07, T + 0.13, -0.05), 0.0045, metal); const b = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), glow); b.position.set(0.07, T + 0.135, -0.05); sk.add(b); }
  if (ant === 'twin') for (const s of [-1, 1]) { rod(sk, new THREE.Vector3(s * 0.05, T - 0.01, -0.02), new THREE.Vector3(s * 0.065, T + 0.06, -0.03), 0.005, metal); const b = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 6), glow); b.position.set(s * 0.065, T + 0.065, -0.03); sk.add(b); }
  if (ant === 'rabbit') for (const s of [-1, 1]) rod(sk, new THREE.Vector3(s * 0.015, T - 0.005, -0.03), new THREE.Vector3(s * 0.13, T + 0.2, -0.06), 0.004, metal);
  if (ant === 'fin') { const f = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.012, 3, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), paint); f.position.set(0, T - 0.03, -0.03); f.scale.set(1, 1, 0.9); sk.add(f); outline(f, 0.005); }
  if (ant === 'beacon') { const base = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.016, 16), dark); base.position.set(0, T + 0.005, -0.01); sk.add(base); const d = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: glowHex, transparent: true, opacity: 0.85 })); d.position.set(0, T + 0.013, -0.01); sk.add(d); outline(d, 0.004); }
  if (ant === 'dish') { const ex = H.ear, P = new THREE.Vector3(-ex * 0.72, T * 0.68, -0.02), o = new THREE.Vector3(-0.7, 0.72, 0).normalize(), C = P.clone().addScaledVector(o, 0.06);
    rod(sk, P.clone().addScaledVector(o, -0.01), C, 0.006, dark, false); const dm = metal.clone(); dm.side = THREE.DoubleSide; const d = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.01, 0.026, 20, 1, true), dm); d.position.copy(C).addScaledVector(o, 0.012); d.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), o); sk.add(d); outline(d, 0.004);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), glow); tip.position.copy(C).addScaledVector(o, 0.03); sk.add(tip); }
  // decal on the left side of the head unit
  if (c.rdecal && c.rdecal !== 'none') { const shell = !H.keep, dx = h === 'crt' || h === 'bucket' ? 0.146 : h === 'mono' ? 0.128 : h === 'cam' ? 0.104 : 0.1, dy = shell ? 0.05 : 0.065, dm = new THREE.MeshBasicMaterial({ map: rDecalTex(c.rdecal), transparent: true, alphaTest: 0.1, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const s of [-1, 1]) { const d = new THREE.Mesh(new THREE.PlaneGeometry(0.062, 0.062), dm); d.position.set(s * dx, dy, -0.04); d.rotation.z = 0; d.rotation.y = s * Math.PI / 2; sk.add(d); } }
  return H;
}
// chest / back hardware and limb types on bones (bind-pose offsets), over whatever clothes are worn
function fitRobotBody(B, c, M) {
  const { paint, dark, glow, metal } = M, fem = c.body === 'f', fz = fem ? 0.024 : 0, ch = c.rchassis || 'bare', lb = c.rlimbs || 'std';
  const put = (bone, geo, mat, x, y, z, ink = true) => { const b = B(bone); if (!b) return null; const m = new THREE.Mesh(geo, mat); m.position.copy(bindOff(bone, x, y, z)); b.add(m); if (ink) outline(m, 0.006); return m; };
  const tube = (bone, pts, r, mat) => { const b = B(bone); if (!b) return; const o = bindOff(bone, 0, 0, 0), m = new THREE.Mesh(taperTube(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z).add(o)), () => r, { seg: 20, rad: 6 }), mat); b.add(m); outline(m, 0.004); };
  const pants = c.pants, slim = ['raw', 'chino', 'moto'].includes(pants), legR = pants === 'shorts' ? 0.05 : slim || pants === 'cutoffs' ? 0.066 : 0.1;
  if (ch === 'plate' || ch === 'heavy') { put('Spine2', new RoundedBoxGeometry(0.25, 0.17, 0.04, 3, 0.012), paint, 0, 1.31, 0.14 + fz); put('Spine2', new RoundedBoxGeometry(0.26, 0.2, 0.04, 3, 0.012), paint, 0, 1.29, -0.13);
    for (const s of [-1, 1]) { put('Spine2', new THREE.BoxGeometry(0.018, 0.12, 0.012), dark, s * 0.09, 1.31, 0.162 + fz, false); put('Spine2', new THREE.BoxGeometry(0.034, 0.012, 0.006), glow, s * 0.045, 1.37, 0.163 + fz, false); } }
  if (ch === 'heavy') for (const [S, s] of [['Left', 1], ['Right', -1]]) { const p = put(S + 'Arm', new THREE.SphereGeometry(0.09, 20, 12, 0, Math.PI * 2, 0, 1.4), paint, s * 0.19, 1.37, -0.005); if (p) { p.scale.set(1.1, 0.8, 1); p.rotation.z = -s * 0.35; } put(S + 'Arm', new THREE.BoxGeometry(0.12, 0.012, 0.1), dark, s * 0.2, 1.33, 0.0, false); }
  if (ch === 'cage') { for (let k = 0; k < 4; k++) { const r = put('Spine2', new THREE.TorusGeometry(0.16 - k * 0.006, 0.008, 6, 22, Math.PI * 0.9), metal, 0, 1.22 + k * 0.04, 0.0); if (r) { r.rotation.set(Math.PI / 2, 0, Math.PI * 0.05); r.scale.set(1.0, 0.85 + fz * 2, 1); } } put('Spine2', new THREE.BoxGeometry(0.03, 0.2, 0.02), metal, 0, 1.28, 0.145 + fz); }
  if (ch === 'core') { const ring = put('Spine2', new THREE.TorusGeometry(0.05, 0.014, 8, 24), dark, 0, 1.3, 0.14 + fz); const core = put('Spine2', new THREE.SphereGeometry(0.042, 16, 12), glow, 0, 1.3, 0.13 + fz, false); if (core) core.scale.z = 0.6; for (let k = 0; k < 4; k++) { const b = put('Spine2', new THREE.BoxGeometry(0.006, 0.1, 0.006), metal, -0.03 + k * 0.02, 1.3, 0.152 + fz, false); void b; } void ring; }
  if (ch === 'reactor') { put('Spine2', new THREE.CylinderGeometry(0.075, 0.075, 0.26, 18), paint, 0, 1.27, -0.2); put('Spine2', new RoundedBoxGeometry(0.06, 0.16, 0.02, 2, 0.006), glow, 0, 1.27, -0.276, false); for (const y of [1.15, 1.39]) put('Spine2', new THREE.TorusGeometry(0.078, 0.012, 6, 20).rotateX(Math.PI / 2), dark, 0, y, -0.2);
    for (const s of [-1, 1]) { tube('Spine2', [[s * 0.06, 1.38, -0.2], [s * 0.1, 1.42, -0.12], [s * 0.12, 1.38, -0.06]], 0.008, dark); tube('Spine2', [[s * 0.08, 1.4, -0.14], [s * 0.1, 1.47, -0.02], [s * 0.085, 1.42, 0.12 + fz], [s * 0.06, 1.3, 0.155 + fz]], 0.011, dark); }
    put('Spine2', new RoundedBoxGeometry(0.06, 0.04, 0.02, 2, 0.006), metal, 0, 1.3, 0.16 + fz); put('Spine2', new THREE.BoxGeometry(0.034, 0.012, 0.006), glow, 0, 1.3, 0.171 + fz, false); }
  for (const [S, s] of [['Left', 1], ['Right', -1]]) {
    if (lb === 'piston') { const a = new THREE.Vector3(s * 0.19, 1.06, 0.035), b = new THREE.Vector3(s * 0.212, 0.9, 0.04); const fo = B(S + 'ForeArm'); if (fo) { const o = bindOff(S + 'ForeArm', 0, 0, 0); rod(fo, a.clone().add(o), a.clone().lerp(b, 0.55).add(o), 0.013, dark); rod(fo, a.clone().lerp(b, 0.45).add(o), b.clone().add(o), 0.007, metal); }
      const lg = B(S + 'Leg'); if (lg) { const o = bindOff(S + 'Leg', 0, 0, 0), p = new THREE.Vector3(s * 0.098, 0.46, 0.012 + legR + 0.012), q = new THREE.Vector3(s * 0.1, 0.22, 0.004 + legR + 0.012); rod(lg, p.clone().add(o), p.clone().lerp(q, 0.55).add(o), 0.016, dark); rod(lg, p.clone().lerp(q, 0.45).add(o), q.clone().add(o), 0.009, metal); } }
    if (lb === 'plated') { const f = put(S + 'ForeArm', new RoundedBoxGeometry(0.075, 0.17, 0.085, 3, 0.02), paint, s * 0.205, 0.97, 0.0); if (f) f.rotation.z = s * 0.1; put(S + 'Leg', new RoundedBoxGeometry(0.1, 0.24, 0.035, 3, 0.012), paint, s * 0.098, 0.33, legR + 0.02); put(S + 'Leg', new THREE.SphereGeometry(0.05, 12, 8, 0, Math.PI * 2, 0, 1.4).rotateX(Math.PI / 2), dark, s * 0.097, 0.52, legR + 0.012); }
    if (lb === 'cable') { tube(S + 'ForeArm', [[s * 0.2, 1.08, -0.03], [s * 0.225, 0.99, -0.035], [s * 0.225, 0.88, -0.02]], 0.008, dark); tube(S + 'ForeArm', [[s * 0.18, 1.08, 0.03], [s * 0.2, 0.98, 0.04], [s * 0.212, 0.88, 0.03]], 0.006, glow);
      tube(S + 'Leg', [[s * 0.1, 0.5, -(legR + 0.008)], [s * 0.104, 0.36, -(legR + 0.014)], [s * 0.1, 0.2, -(legR + 0.004)]], 0.009, dark); }
    if (lb === 'clamp') { const h = B(S + 'Hand'); if (h) { const o = bindOff(S + 'Hand', s * 0.22, 0.76, 0.012); for (const z of [-0.045, 0.045]) { const p = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.13, 0.028, 2, 0.008), dark); p.position.copy(o).add(new THREE.Vector3(0, 0, z)); p.rotation.x = z > 0 ? 0.25 : -0.25; h.add(p); outline(p, 0.005); }
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 16), metal); w.position.copy(bindOff(S + 'Hand', s * 0.215, 0.84, 0.01)); h.add(w); outline(w, 0.005); } }
  }
}
// modular gear on real bones: restraint collar (Neck), headwear/eyewear/headphones (Head), carry-ons (Hips), weapon (RightHand)
function rigGear(root, f, B, { weapon }) {
  const look = f.look || {}, c = f.src || null, robot = f.kind === 'Robot';
  const add = (bone, geo, mat, x, y, z, ink = true) => { if (!bone) return null; const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); bone.add(m); if (ink) outline(m, 0.011); return m; };
  const headB = B('Head'), head = headB && new THREE.Group(); if (head) { head.position.set(0, 0.01, 0); head.scale.setScalar(1.21); headB.add(head); } // JSRF base: bigger head, center 0.12 above the bone
  const _h0 = 0, neck = B('Neck'), hips = B('Hips'), hand = B('RightHand', 'Palm2.R', 'LowerArm.R');
  const iron = celMat(0x3a3d44, { rimAmt: 0.5, skinned: false }), bolt = celMat(0x9a9ea8, { skinned: false }), glowM = new THREE.MeshBasicMaterial({ color: look.stripe ?? 0xffe600 }), red = new THREE.MeshBasicMaterial({ color: 0xff2e55 });
  if (!robot) { // bolted restraint collar + tracker light + severed chain
    const col = add(neck, new THREE.TorusGeometry(0.066, 0.017, 10, 28).rotateX(Math.PI / 2), iron, 0, 0.035, 0.004);
    add(neck, new THREE.TorusGeometry(0.07, 0.006, 6, 28).rotateX(Math.PI / 2), glowM, 0, 0.022, 0.004, false);
    for (let k = 0; k < 4; k++) add(neck, new THREE.SphereGeometry(0.009, 8, 6), bolt, Math.cos(k * 1.57 + 0.78) * 0.082, 0.035, Math.sin(k * 1.57 + 0.78) * 0.082 + 0.004);
    add(neck, new THREE.BoxGeometry(0.024, 0.018, 0.014), red, 0, 0.03, 0.084, false);
    for (let k = 0; k < 3; k++) { const l = add(neck, new THREE.TorusGeometry(0.012, 0.004, 6, 12), iron, 0.006 * k, 0.005 - k * 0.02, 0.086, false); if (l) l.rotation.y = k % 2 ? Math.PI / 2 : 0; }
  }
  const sk = headB && new THREE.Group(); if (sk) { sk.position.set(0, SKULL.y, SKULL.z); headB.add(sk); } // skull frame for every fitted head item
  if (!robot && sk) { // headwear, hair, eyewear, beard, headphones: all shrink-wrapped on the current head (WARDROBE FIT block)
    const hatC = c ? hexN(colHex(c.hatCol ?? 0)) : (look.visor ?? 0x2b2b30), hatM = celMat(hatC, { skinned: false }); hatM.side = THREE.DoubleSide;
    const hoodUp = !!c && c.shirt === 'hoodup', neckW = c ? c.neck : 'phonesears', hairCol = look.hair ?? 0x1a1416;
    const hatHl = c && !hoodUp && c.hat && c.hat !== 'none' ? fitHat(sk, c, hatM) : null;
    if (c) {
      const hairM = celMat(hairCol, { skinned: false, rimAmt: 0.3 });
      if (QH.ready && QHAIR[c.hair] && head) { const spec = QHAIR[c.hair], geo = qGeo(spec[0], spec[1]); if (geo) { const m = new THREE.Mesh(geo, hairM); if (spec[1].two) hairM.side = THREE.DoubleSide; head.add(m); inkHull(m); } }
      else fitHair(sk, { ...c, hair: QHAIR[c.hair] ? 'undercut' : c.hair }, hairM, hatHl || (hoodUp ? () => -0.02 : null)); // no pack: nearest own style
      if (hoodUp) { const hm = celMat(hexN(colHex(c.shirtCol ?? 0)), { skinned: false }); hm.side = THREE.DoubleSide; fitHood(sk, hm); }
      if (c.eyes && c.eyes !== 'none') fitEyewear(sk, c.eyes);
      if (QBROW[c.brows]) fitBrows(sk, c.brows, new THREE.Color(hairCol).multiplyScalar(0.38).getHex());
      if (c.body !== 'f' && ['beard', 'goatee', 'stubble'].includes(c.beard)) fitBeard(sk, c.beard, hairCol);
      if ((c.gear || []).includes('goggles')) fitGoggles(sk, hexN(colHex(c.hatCol ?? 9)), hatHl ? 0.032 : hoodUp ? 0.045 : 0);
    }
    if ((neckW === 'phonesears' || !c) && !hoodUp) fitPhones(sk, !!hatHl, look.stripe ?? 0xffe600);
    if (neckW === 'phonesneck' && neck) { // resting on the collar, band behind the neck
      const dark = celMat(0x1c1a20, { skinned: false }), o = bindOff('Neck', 0, 0, 0), V3 = (x, y, z) => new THREE.Vector3(x, y, z).add(o);
      for (const sx of [-1, 1]) { const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.028, 16), dark); cup.position.copy(V3(sx * 0.098, 1.455, 0.03)); cup.rotation.set(0.5, 0, sx * 1.1); outline(cup, 0.005); neck.add(cup);
        const cp = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.004, 16), new THREE.MeshBasicMaterial({ color: look.stripe ?? 0xffe600 })); cp.position.y = 0.016; cup.add(cp); }
      const band = new THREE.Mesh(taperTube([V3(-0.1, 1.47, 0.01), V3(-0.085, 1.49, -0.06), V3(0, 1.5, -0.095), V3(0.085, 1.49, -0.06), V3(0.1, 1.47, 0.01)], () => 0.008, { seg: 24 }), dark); neck.add(band); outline(band, 0.004);
    }
    if (neckW === 'gaiter' && neck) { // pulled-down gaiter bunched under the collar
      const g = new THREE.Mesh(new THREE.LatheGeometry([[0.07, -0.035], [0.093, -0.02], [0.1, 0.0], [0.096, 0.02], [0.08, 0.034]].map(([x, y]) => new THREE.Vector2(x, y)), 24), celMat(hexN(colHex(c.hatCol ?? 0)), { skinned: false }));
      g.position.copy(bindOff('Neck', 0, 1.425, 0.006)); g.scale.set(1.05, 1, 0.95); neck.add(g); outline(g, 0.006);
    }
    if (f.kind === 'Humanoid') { // slim translucent eyepiece on a fine arm to an ear implant
      const fp = frontAt(-0.034, -0.016), ep = new THREE.Mesh(new RoundedBoxGeometry(0.044, 0.022, 0.006, 2, 0.003), new THREE.MeshBasicMaterial({ color: look.visor ?? 0x2bf0ff, transparent: true, opacity: 0.45 })); ep.position.copy(fp.P).add(new THREE.Vector3(0, 0, 0.014)); ep.rotation.y = -0.16; sk.add(ep);
      rod(sk, new THREE.Vector3(-0.058, -0.012, ep.position.z - 0.01), new THREE.Vector3(-0.115, -0.006, -0.012), 0.002, bolt, false);
    }
  }
  if (c) fitBody(root, B, c, look); // carry-ons, street gear, coverall tie, ball straps
  if (c) for (const S of ['Left', 'Right']) { const foot = B(S + 'Foot'); if (c.shoes === 'skates' && foot) { // inline skate frame + four wheels under the sneaker (look only)
    const black = celMat(0x16141c, { skinned: false }); add(foot, new THREE.BoxGeometry(0.03, 0.035, 0.3), black, 0, -0.105, 0.08);
    for (let k = 0; k < 4; k++) add(foot, new THREE.CylinderGeometry(0.03, 0.03, 0.022, 14).rotateZ(Math.PI / 2), celMat(hexN(colHex(c.hatCol ?? 9)), { skinned: false }), 0, -0.125, -0.04 + k * 0.08); } }
  if (robot && sk) { // chassis kit: head unit, screen face, ear units, antenna, decal; chest + limb hardware (presets get the plain dome)
    const chassis = c ? hexN(SKINS.Robot[c.skin]?.[0] || '#8a8e98') : (look.jacket ?? 0x8a8e98), gHex = c ? colHex(c.rglow ?? 0, RGLOW) : '#' + new THREE.Color(look.visor ?? 0x2bf0ff).getHexString();
    const M = { paint: celMat(chassis, { skinned: false, rim: 0x9ff8ff, rimAmt: 0.45 }), dark: celMat(0x24222a, { skinned: false, rimAmt: 0.3 }), metal: celMat(0x9aa0ac, { skinned: false }), glow: new THREE.MeshBasicMaterial({ color: gHex }) };
    const rcx = c || { rhead: 'dome', rface: 'visor', rant: 'whip', rears: 'vents', rdecal: 'none' };
    fitRobotHead(sk, rcx, M); if (c) fitRobotBody(B, c, M);
  }
  if (weapon && hand) { // weapon in the right hand: barrel along the forearm, grip in the palm
    const g = new THREE.Group(), w = new THREE.Group(); w.rotation.y = Math.PI; g.add(w);
    const mkW = (geo, col, x, y, z, o = {}) => { const m = new THREE.Mesh(geo, o.glass ? new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthWrite: false }) : o.glow ? new THREE.MeshBasicMaterial({ color: col }) : celMat(col, { skinned: false })); m.position.set(x, y, z); if (!o.glass && !o.glow) outline(m, 0.006); w.add(m); return m; };
    const built = weapon(mkW); if (built?.tip) salvage(mkW, built);
    g.rotation.x = Math.PI / 2; g.position.set(0, robot ? 0 : -0.075, robot ? 0 : 0.03); g.scale.setScalar(robot && RIG.robot ? 1.1 / root.children[0].scale.x : 1.05);
    hand.add(g); root.userData.gun = g;
  }
}
// rig body types: bone scales from the BUILDS table (shoulder spread, arm/torso/leg mass, hands)
function rigBuild(bones, c) {
  const b = BUILDS[c.build]; if (!b) return;
  const sp = bones.Spine2, nk = bones.Neck; if (sp) { sp.scale.set(b.torso[0], b.torso[1], b.torso[2]); if (nk) nk.scale.set(1 / b.torso[0], 1 / b.torso[1], 1 / b.torso[2]); }
  for (const S of ['Left', 'Right']) {
    const a = bones[S + 'Arm'], h = bones[S + 'Hand'], u = bones[S + 'UpLeg'], sh = bones[S + 'Shoulder'];
    if (sh) sh.position.x *= b.sh; if (a) a.scale.set(b.arm[0] / b.torso[0], b.arm[1] / b.torso[1], b.arm[2] / b.torso[2]);
    if (h && b.hands) h.scale.setScalar(b.hands);
    if (u) u.scale.set(b.leg, 1, b.leg);
    const f = bones[S + 'Foot']; if (f && u) f.scale.set(1 / b.leg, 1, 1 / b.leg); // sneakers keep their size
  }
}
// LED visor face for robots on the shared base
function visorTex(hex) {
  return canvasTex(512, 320, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = '#0c0a12'; g.beginPath(); g.roundRect(70, 90, 372, 110, 50); g.fill();
    g.fillStyle = hex; for (const x of [170, 342]) { g.beginPath(); g.roundRect(x - 50, 125, 100, 34, 16); g.fill(); }
    g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(130, 130, 30, 8); g.fillRect(302, 130, 30, 8);
    g.fillStyle = '#0c0a12'; g.fillRect(200, 230, 112, 16); g.fillStyle = hex; for (let k = 0; k < 5; k++) g.fillRect(208 + k * 21, 234, 12, 8);
  });
}
// graffiti prints for clothes: flat base color + original street marks in an accent color (no realistic textures)
const printC = {};
function printTex(kind, base, acc) {
  const key = kind + base + acc; if (printC[key]) return printC[key];
  return (printC[key] = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h); g.lineCap = 'round'; g.lineJoin = 'round';
    const rnd = (() => { let x = key.length * 9301; return () => ((x = (x * 9301 + 49297) % 233280) / 233280); })();
    if (kind === 'tags') for (let k = 0; k < 7; k++) { g.strokeStyle = k % 2 ? acc : '#14101e'; g.lineWidth = 5; g.beginPath(); let x = rnd() * w, y = rnd() * h; g.moveTo(x, y); for (let i = 0; i < 6; i++) { x += 10 + rnd() * 18; y += (rnd() - 0.5) * 36; g.quadraticCurveTo(x - 8, y - 20 * (i % 2 ? 1 : -1), x, y); } g.stroke(); }
    if (kind === 'stars') for (let k = 0; k < 14; k++) { const x = rnd() * w, y = rnd() * h, r = 8 + rnd() * 12; g.fillStyle = k % 3 ? acc : '#f4f1ea'; g.strokeStyle = '#14101e'; g.lineWidth = 3; g.beginPath(); for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2, rr = i % 2 ? r * 0.45 : r; i ? g.lineTo(x + Math.sin(a) * rr, y - Math.cos(a) * rr) : g.moveTo(x, y - rr); } g.closePath(); g.fill(); g.stroke(); }
    if (kind === 'drips') { g.fillStyle = acc; g.fillRect(0, 0, w, 50); for (let x = 6; x < w; x += 18 + rnd() * 10) { const L = 30 + rnd() * 120; g.fillRect(x, 40, 9, L); g.beginPath(); g.arc(x + 4.5, 40 + L, 7, 0, Math.PI * 2); g.fill(); } }
    if (kind === 'stickers') for (let k = 0; k < 10; k++) { const x = rnd() * (w - 50), y = rnd() * (h - 34); g.fillStyle = '#14101e'; g.fillRect(x - 3, y - 3, 56, 40); g.fillStyle = k % 2 ? acc : '#f4f1ea'; g.fillRect(x, y, 50, 34); g.fillStyle = '#14101e'; g.beginPath(); g.arc(x + 17, y + 17, 9, 0, Math.PI * 2); g.fill(); g.fillRect(x + 30, y + 10, 14, 5); g.fillRect(x + 30, y + 19, 10, 5); }
    if (kind === 'check') { g.fillStyle = '#14101e'; for (let y = 0; y < h; y += 32) for (let x = (y / 32 % 2) * 32; x < w; x += 64) g.fillRect(x, y, 32, 32); g.fillStyle = acc; g.fillRect(0, 112, w, 32); }
    if (kind === 'stripes') { g.fillStyle = acc; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 18, h); g.fillStyle = '#f4f1ea'; for (let x = 24; x < w; x += 64) g.fillRect(x, 0, 6, h); }
  }));
}
function rigUpdate(m, dt) { if (m?.userData.mixer) m.userData.mixer.update(dt); }
function rigDispose(m) { if (!m) return; m.userData.mixer?.stopAllAction(); m.userData.mixer?.uncacheRoot(m.userData.mixer.getRoot()); m.parent?.remove(m); freeTree(m); }
// Free the GPU copies (geometry, textures, bone textures, materials) of bodies taken out of the scene. Anything still used
// by an object in the scene is kept; cached parts that come back later are simply uploaded again. Without this every new
// rival / squad bot / corpse left its buffers and painted textures on the GPU for the whole session.
function freeTree(...roots) {
  const geos = new Set(), mats = new Set(), texs = new Set(), skels = new Set();
  const matsOf = (o) => (Array.isArray(o.material) ? o.material : o.material ? [o.material] : []);
  const texOf = (m, f) => { for (const k in m) { const v = m[k]; if (v && v.isTexture) f(v); } };
  for (const r of roots) r?.traverse((o) => { if (o.geometry) geos.add(o.geometry); if (o.skeleton) skels.add(o.skeleton); for (const m of matsOf(o)) { mats.add(m); texOf(m, (t) => texs.add(t)); } });
  if (!geos.size && !mats.size && !skels.size) return;
  scene.traverse((o) => { geos.delete(o.geometry); skels.delete(o.skeleton); for (const m of matsOf(o)) { mats.delete(m); texOf(m, (t) => texs.delete(t)); } });
  geos.forEach((g) => g.dispose()); texs.forEach((t) => t.dispose()); mats.forEach((m) => m.dispose()); skels.forEach((k) => k.dispose());
}
let lobbyRig = null, lobbyRigKey = '';
function rigRefreshAll() { lobbyRigKey = ''; if (cr.open) crModel(); try { applyLoadout(); if (rival.f) dressBot(rival.w || pick(GEAR_ORDER)); } catch (e) { /* bodies refresh on the next match */ } }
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
function starShape(points, rOut, rIn) {
  const sh = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) { const r = i % 2 ? rIn : rOut, a = (i / (points * 2)) * Math.PI * 2; i ? sh.lineTo(Math.cos(a) * r, Math.sin(a) * r) : sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
  return new THREE.ShapeGeometry(sh);
}
const flashMesh = new THREE.Mesh(starShape(7, 0.12, 0.045), new THREE.MeshBasicMaterial({ color: 0xfff27a, side: THREE.DoubleSide }));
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
      scene.add(step);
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
}
// team: 'mint' (player's fans), 'pink' (VOLT's fans) or null for everyone
function hype(amount, team = null) {
  if (team) crowd[team] = Math.min(1, crowd[team] + amount); else crowd.excite = Math.min(1, crowd.excite + amount);
}

// ---------- Announcer: MC DECIBEL, on a booth at the east side ----------
const mc = makeRival({ convict: false, jacket: 0xffe600, stripe: 0x14101e, hair: 0x14101e, shoe: 0xffffff, skin: 0x6b4630, visor: 0xff2e93, pants: 0x14101e, iris: '#ffb03a', rim: 0xffd9a0 });
{
  const bx = ARENA + 3.2, bh = WALL_H + 1.4;
  const booth = new THREE.Mesh(new THREE.BoxGeometry(3, bh, 4), toon(0xff2e93));
  booth.position.set(bx, bh / 2, 0); outline(booth, 0.06); scene.add(booth);
  const front = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.9, 3.2), toon(0x14101e));
  front.position.set(bx - 1.4, bh + 0.45, 0); outline(front, 0.03); scene.add(front);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), new THREE.MeshBasicMaterial({ map: canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = '#14101e'; g.fillRect(0, 0, w, h);
    g.font = '900 84px "Russo One", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 10; g.strokeStyle = '#ff2e93'; g.strokeText('MC DECIBEL', w / 2, h / 2 + 4); g.fillStyle = '#ffe600'; g.fillText('MC DECIBEL', w / 2, h / 2 + 4);
  }) }));
  sign.position.set(bx - 1.52, bh + 0.45, 0); sign.rotation.y = -Math.PI / 2; scene.add(sign);
  mc.position.set(bx, bh, 0); mc.scale.setScalar(1.25);
  mc.children[mc.children.length - 1].visible = false; // no blaster for the MC
  // top hat and microphone
  const hatMat = toon(0x14101e);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.04, 8), hatMat); brim.position.set(0, 2.1, 0); mc.add(brim);
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.21, 0.38, 8), charMat(0xff7a1a)); hat.position.set(0, 2.3, 0); outline(hat, 0.02); mc.add(hat);
  mc.children.forEach((ch) => { if (ch.userData.spike) ch.visible = false; }); // no spikes under the hat
  const micArm = mc.children[5]; // right arm
  const mic = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), toon(0xdddddd)); mic.position.set(0, -0.68, 0.06); micArm.add(mic);
  const micH = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.14, 8), toon(0x14101e)); micH.position.set(0, -0.6, 0.06); micArm.add(micH);
  micArm.rotation.x = -2.4;
  mc.traverse((ch) => { ch.userData.part = null; });
  scene.add(mc); mc.visible = false; // the Warden broadcasts from the booth; no MC on the wall
}
const caster = { talk: 0, voice: true };
try { caster.voice = localStorage.getItem('dustline.voice') !== 'off'; } catch (e) { /* storage unavailable */ }
// Pre-generated voice clips (audio/mc/*.mp3) played through Web Audio, so they work everywhere sound does.
const MC_CLIPS = []; // MC DECIBEL clips (audio/mc) are no longer loaded: the Warden is the voice now
const clipBuf = {}; let clipSrc = null, mcBus = null;
function loadVoice() {
  if (!actx || mcBus) return;
  mcBus = actx.createGain(); mcBus.gain.value = 1.0; mcBus.connect(voiceOut());
  for (const id of MC_CLIPS) {
    fetch(`audio/mc/${id}.mp3`).then((r) => r.arrayBuffer()).then((b) => actx.decodeAudioData(b)).then((buf) => { clipBuf[id] = buf; }).catch(() => {});
  }
  loadWarden();
}
function wakeAudio() { actx = initAudio(); if (actx) loadVoice(); }
function say(id) { // MC DECIBEL retired: old cues route to the Warden, the rest stay silent
  const w = WMAP[id] || (WARDEN_IDS.includes(id) ? id : null); if (w) wardenSay(w, { urgent: true });
}
function sayMC(id, { urgent = false } = {}) {
  const buf = clipBuf[id];
  caster.talk = buf ? buf.duration : 1.5;
  if (!caster.voice || !actx || !buf) return;
  if (clipSrc && urgent) { try { clipSrc.stop(); } catch (e) { /* already stopped */ } }
  else if (clipSrc && caster.playing) return; // don't talk over himself
  const src = actx.createBufferSource(); src.buffer = buf; src.connect(mcBus); src.start();
  caster.playing = true; src.onended = () => { if (clipSrc === src) caster.playing = false; };
  clipSrc = src;
}
function stopVoice() { try { clipSrc?.stop(); } catch (e) { /* not playing */ } caster.playing = false; }
const oneOf = (a) => a[(Math.random() * a.length) | 0];
// ---------- THE WARDEN: punk pirate-broadcaster voice + ON AIR // WARDEN FEED (face + waveform only, no text) ----------
// Voice clips: audio/warden/<id>.mp3 (Piper, LibriTTS voice, CC BY 4.0). Line ids follow the design doc.
const WARDEN_IDS = ['in_welcome', 'in_human', 'in_humanoid', 'in_robot', 'in_random', 'lo_tether', 'lo_slug', 'lo_orb', 'lo_glob', 'lo_wave', 'lo_flak',
  'ms_start1', 'ms_start2', 'ms_final', 'ht_first_blood', 'ht_tether', 'ht_orb_bank', 'ht_slug', 'ht_wall_slam', 'ht_blind', 'lw_low_hp', 'lw_stall1', 'lw_stall2',
  'lw_comeback', 'sd_start', 'sd_10', 'sd_3', 'pg_win', 'pg_win_flawless', 'da_lose', 'pg_beat_volt', 'da_timeout', 'rs_filed', 'lo_rail',
  'mo_tdm', 'mo_ctf', 'mo_rush', 'mo_drones', 'mo_flag10', 'mo_flagdown', 'mo_rushwin', 'mo_captured', 'mo_taken'];
const MODE_LINES = new Set(['mo_flag10', 'mo_flagdown', 'mo_rushwin', 'mo_captured', 'mo_taken']);
const MODE_OPENER = { tdm: 'mo_tdm', ctf: 'mo_ctf', rush: 'mo_rush', drones: 'mo_drones' }; // modes that are not a 1v1 get their own opener
const WMAP = { intro: 'ms_start1', round2: 'ms_start2', final: 'ms_final', youlow: 'lw_low_hp' }; // old MC cue -> Warden line
const LO_LINE = { jump: 'lo_tether', capsule: 'lo_slug', slinger: 'lo_orb', splatter: 'lo_glob', rail: 'lo_rail', flash: 'lo_flak' };
const warden = { on: 0, last: -99, an: null, data: null, cut: 0, sd: false };
function loadWarden() {
  if (!actx || warden.an) return;
  warden.an = actx.createAnalyser(); warden.an.fftSize = 512; warden.data = new Uint8Array(warden.an.fftSize);
  for (const id of WARDEN_IDS) fetch(`audio/warden/${id}.mp3`).then((r) => r.arrayBuffer()).then((b) => actx.decodeAudioData(b)).then((buf) => { clipBuf[id] = buf; }).catch(() => {});
  fetch('audio/warden/fn/index.json').then((r) => r.json()).then((ids) => { for (const id of ids) fetch(`audio/warden/fn/${id}.mp3`).then((r) => r.arrayBuffer()).then((b) => actx.decodeAudioData(b)).then((buf) => { clipBuf['fn/' + id] = buf; }).catch(() => {}); }).catch(() => {});
}
// ---------- FIGHT NIGHT INTRO: "In the red corner..." (you) / "And in the blue corner..." (the rival) ----------
// Stitched from audio/warden/fn clips (tools/warden_fightnight.py): corner + species line, name, crime.
const FN_CRIME = { 'PIRATE BROADCASTING': 'c_pirate', 'MEGACORP DATA HEIST': 'c_heist', 'ILLEGAL CHASSIS MODS': 'c_chassis', 'VANDALIZING OMNIPARDON PROPERTY': 'c_vandal',
  'CONTRABAND MUSIC RUNNING': 'c_music', 'SABOTAGING THE CORP VENDING GRID': 'c_vending', 'PHOTOGRAPHING CLASSIFIED SITES': 'c_photo', 'RIGGING THE STATE LOTTERY': 'c_lottery',
  'ILLEGAL BIO-MODIFICATION': 'c_biomod', 'ROGUE AI · REFUSED SHUTDOWN': 'c_shutdown' };
const fnHas = (id) => !!clipBuf['fn/' + id];
function fnNum(n) { // 1-99 as spoken number clips
  if (n < 20) return ['n_' + n];
  const t = n - (n % 10); return n % 10 ? ['n_' + t, 'n_' + (n % 10)] : ['n_' + t];
}
function fnName(f) { // the convict's name as clips; unknown words fall back to "Inmate number 0-4-5-1"
  const name = String(f?.name || '').toUpperCase().trim();
  const whole = 'p_' + name.toLowerCase().replace(/\s+/g, '_');
  if (fnHas(whole)) return [whole];
  const out = [];
  for (const tk of name.replace(/LO-FI/g, 'LO~FI').split(/[\s-]+/).filter(Boolean)) {
    const w = 'w_' + tk.toLowerCase().replace('~', '-');
    if (fnHas(w)) out.push(w);
    else if (/^\d{1,2}$/.test(tk) && +tk > 0) out.push(...fnNum(+tk));
    else if (/^\d+$/.test(tk)) out.push(...[...tk].map((d) => 'n_' + d));
    else { out.length = 0; break; }
  }
  if (out.length) return out;
  const num = String(f?.inmate || '').replace(/\D/g, '');
  return num ? ['inmate', ...[...num].map((d) => 'n_' + d)] : [];
}
function fnBuild(maxDur = 99) { // one AudioBuffer for the whole intro, or null if the clips aren't loaded
  if (!actx) return null;
  const P = F(), R = rival.f || rival;
  const side = (f, c) => { const k = String(f?.kind || 'Human').toLowerCase(), cr = FN_CRIME[f?.crime]; return [[`${c}_${KINDS.map((x) => x.toLowerCase()).includes(k) ? k : 'human'}`], fnName(f), cr ? [cr] : []].filter((g) => g.length); };
  const groups = [...side(P, 'red'), ...side(R, 'blue')]; // the countdown is the closer
  return fnStitch(groups, maxDur);
}
function fnStitch(groups, maxDur = 99) { // concatenate clip groups (short gaps inside a group, longer between) into one buffer
  if (!actx || groups.flat().some((id) => !fnHas(id))) return null;
  const GAP = 0.2, WGAP = 0.03, rate = actx.sampleRate;
  const dur = (gs) => gs.reduce((a, g) => a + g.reduce((b, id) => b + clipBuf['fn/' + id].duration + WGAP, 0) + GAP, 0);
  while (groups.length > 1 && dur(groups) > maxDur) groups.splice(groups.length - 1, 1); // online: trim from the end to fit the shared countdown
  const out = actx.createBuffer(1, Math.ceil(dur(groups) * rate), rate), d = out.getChannelData(0);
  let at = 0;
  for (const g of groups) { for (const id of g) { const b = clipBuf['fn/' + id]; d.set(b.getChannelData(0).subarray(0, Math.min(b.length, d.length - at)), at); at += b.length + Math.round(WGAP * rate); } at += Math.round(GAP * rate); }
  return out;
}
// ENDLESS WAVES: quick kill confirm when the rival drops, then a one-line intro of the next convict ("Next up! STATIC RAT!")
const KILL_LINES = ['k_1', 'k_2', 'k_3', 'k_4', 'k_5', 'k_6', 'k_7', 'k_8', 'k_9', 'k_10', 'k_11', 'k_12'];
const wavesCall = { recent: [] };
const wavesVoice = () => MODE().waves && !MODE().gungame && caster.voice;
function wavesKillCall() {
  if (!wavesVoice()) return;
  const pool = bot.lastHead ? ['k_head1', 'k_head2'] : KILL_LINES.filter((k) => !wavesCall.recent.includes(k)); // no repeats within the last 5 kills
  bot.lastHead = false; const id = oneOf(pool); wavesCall.recent = [id, ...wavesCall.recent].slice(0, 5);
  const buf = fnStitch([[id]]); if (buf) wardenPlay(buf);
}
function wavesIntroCall() {
  if (!wavesVoice() || match.state !== 'playing') return;
  const name = fnName(rival.f || rival); if (!name.length) return;
  const lead = oneOf(['nx_1', 'nx_2', 'nx_3', 'nx_4']);
  const buf = lead === 'nx_4' ? fnStitch([[lead, ...name]]) : fnStitch([[lead], name]); if (buf) wardenPlay(buf);
}
function wardenPlay(buf) { // play a stitched buffer on the Warden feed (waveform + ducking), ignores the in-match silence rule
  warden.last = performance.now() / 1000; warden.on = buf.duration + 0.4; warden.cut = 1; caster.talk = warden.on;
  if (!caster.voice || !actx) return;
  try { clipSrc?.stop(); } catch (e) { /* not playing */ }
  const src = actx.createBufferSource(); src.buffer = buf; src.connect(warden.an); warden.an.connect(mcBus); src.start(); duckMusic(buf.duration + 0.3);
  caster.playing = true; src.onended = () => { if (clipSrc === src) caster.playing = false; };
  clipSrc = src;
}
const escH = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// Play a Warden line and cut the feed in for its length. Rate-limited to one cut-in per 6 s unless urgent.
function wardenSay(id, { urgent = false, start = false } = {}) {
  if (['countdown', 'playing', 'roundEnd'].includes(match.state) && !(start && match.state === 'countdown')) return false; // silent during the match; only the opening announcement plays in the first countdown
  const now = performance.now() / 1000;
  if (!urgent && (now - warden.last < 6 || caster.playing)) return false;
  const buf = clipBuf[id]; warden.last = now;
  warden.on = buf ? buf.duration + 0.4 : 2.5; warden.cut = 1;
  caster.talk = warden.on;
  if (!caster.voice || !actx || !buf) return true;
  try { clipSrc?.stop(); } catch (e) { /* not playing */ }
  const src = actx.createBufferSource(); src.buffer = buf; src.connect(warden.an); warden.an.connect(mcBus); src.start(); duckMusic(buf.duration + 0.3);
  caster.playing = true; src.onended = () => { if (clipSrc === src) caster.playing = false; };
  clipSrc = src; return true;
}
// Gaunt punk warden portrait: flat cel shapes with ink lines (original design)
function drawWarden(g, cx, cy, s, t, open) {
  g.save(); g.translate(cx, cy); g.scale(s, s); g.lineJoin = 'round'; g.lineWidth = 3; g.strokeStyle = '#06040a';
  const poly = (pts, fill) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fillStyle = fill; g.fill(); g.stroke(); };
  // trench coat collar with studs + hazard armband stripe
  poly([[-60, 100], [-46, 52], [-18, 66], [0, 100]], '#1a1820'); poly([[60, 100], [46, 52], [18, 66], [0, 100]], '#1a1820');
  g.fillStyle = '#c9c2b0'; for (const [x, y] of [[-40, 66], [-34, 80], [40, 66], [34, 80]]) { g.beginPath(); g.arc(x, y, 2.6, 0, 7); g.fill(); }
  // neck + throat mic
  poly([[-12, 40], [12, 40], [10, 66], [-10, 66]], '#a89f8c'); poly([[-6, 52], [6, 52], [6, 60], [-6, 60]], '#2a2730');
  // gaunt head: long jaw, sunken cheeks (2-step cel shading)
  poly([[-30, -34], [30, -34], [32, 6], [18, 40], [0, 48], [-18, 40], [-32, 6]], '#cfc6b2');
  g.fillStyle = '#8f8676'; g.beginPath(); g.moveTo(-30, 0); g.lineTo(-14, 14); g.lineTo(-18, 38); g.lineTo(-31, 6); g.fill();
  g.beginPath(); g.moveTo(30, 0); g.lineTo(14, 14); g.lineTo(18, 38); g.lineTo(31, 6); g.fill();
  g.fillStyle = '#5c5468'; g.beginPath(); g.moveTo(-30, -34); g.lineTo(30, -34); g.lineTo(30, -26); g.lineTo(-30, -26); g.fill(); // brow shadow (indigo)
  // slicked spiked hair
  poly([[-34, -30], [-30, -56], [-18, -46], [-8, -70], [2, -50], [16, -74], [20, -48], [34, -58], [34, -28]], '#141218');
  // headset band + ear cup + mic boom
  g.lineWidth = 5; g.strokeStyle = '#2a2730'; g.beginPath(); g.arc(0, -20, 40, Math.PI * 1.05, Math.PI * 1.95); g.stroke();
  g.lineWidth = 3; g.strokeStyle = '#06040a'; poly([[-44, -16], [-32, -16], [-32, 10], [-44, 10]], '#2a2730');
  g.beginPath(); g.moveTo(-36, 8); g.quadraticCurveTo(-30, 34, -6, 34); g.stroke(); g.fillStyle = '#d0263a'; g.beginPath(); g.arc(-6, 34, 3.4, 0, 7); g.fill();
  // eyes: one sunken eye, one glowing red optic visor
  g.fillStyle = '#06040a'; g.beginPath(); g.moveTo(-22, -14); g.lineTo(-6, -12); g.lineTo(-9, -8); g.lineTo(-21, -9); g.fill();
  const glow = 0.75 + 0.25 * Math.sin(t * 3);
  poly([[2, -18], [30, -18], [30, -6], [4, -6]], `rgba(${Math.round(220 * glow)},30,48,1)`); g.fillStyle = '#ffd0d6'; g.fillRect(18, -15, 6, 3);
  // scarred grin: steel tooth, scar across the mouth
  const m = 3 + open * 9;
  poly([[-16, 22], [16, 20], [14, 22 + m], [-14, 23 + m]], '#2a0c12');
  g.fillStyle = '#e8e2d2'; g.fillRect(-14, 22, 28, 3); g.fillStyle = '#9aa3ad'; g.fillRect(4, 22, 5, 4);
  g.strokeStyle = '#7a2230'; g.lineWidth = 2; g.beginPath(); g.moveTo(-24, 10); g.lineTo(-6, 34); g.stroke();
  g.restore();
}
// Waveform from the live voice (or a flat line when he is quiet)
function drawWave(g, x, y, w, h, color) {
  g.strokeStyle = color; g.lineWidth = 2; g.beginPath();
  const d = warden.data, live = warden.an && caster.playing;
  if (live) warden.an.getByteTimeDomainData(d);
  const n = 64;
  for (let i = 0; i <= n; i++) { const v = live ? (d[Math.floor(i / n * (d.length - 1))] - 128) / 128 : 0; const px = x + (i / n) * w, py = y + v * h * 1.6; i ? g.lineTo(px, py) : g.moveTo(px, py); }
  g.stroke();
}
function wardenLevel() { if (!warden.an || !caster.playing) return 0; warden.an.getByteTimeDomainData(warden.data); let m = 0; for (let i = 0; i < warden.data.length; i += 8) m = Math.max(m, Math.abs(warden.data[i] - 128)); return Math.min(1, m / 60); }
// HUD/menu feed: portrait + waveform canvas inside the slash banner
function updateWardenFeed(dt) {
  warden.on = Math.max(0, warden.on - dt);
  const el = $('wfeed'); if (!el) return;
  const menus = !$('creator').classList.contains('hidden') || !$('loadout').classList.contains('hidden');
  const live = warden.on > 0;
  el.classList.toggle('show', live || menus); el.classList.toggle('live', live); el.classList.toggle('menu', menus);
  if (!live && !menus) return;
  const c = $('wfCv'), g = c.getContext('2d'), t = performance.now() / 1000, lvl = wardenLevel();
  g.setTransform(2, 0, 0, 2, 0, 0); const W2 = c.width / 2, H2 = c.height / 2;
  g.fillStyle = '#0d0b12'; g.fillRect(0, 0, W2, H2);
  drawWarden(g, 34, 34, 0.32, t, lvl);
  drawWave(g, 72, 34, W2 - 80, 18, '#e0283e');
  g.fillStyle = 'rgba(255,255,255,0.05)'; for (let y = 0; y < H2; y += 3) g.fillRect(0, y, W2, 1); // scanlines
}
// Jumbotron cut-in: hard cut to the Warden's face + crimson waveform (no flashing)
function drawWardenJumbo(g, w, h) {
  const t = performance.now() / 1000;
  g.fillStyle = '#0b0910'; g.fillRect(0, 0, w, h);
  drawWarden(g, 130, 130, 1.25, t, wardenLevel());
  drawWave(g, 250, 150, 240, 50, '#e0283e');
  g.textAlign = 'left'; g.textBaseline = 'middle';
  g.font = '900 30px "Russo One", Impact, sans-serif'; g.fillStyle = '#e0283e'; g.fillText('● ON AIR', 256, 44);
  g.font = '900 22px "Russo One", Impact, sans-serif'; g.fillStyle = '#e8e2d2'; g.fillText('WARDEN FEED  看守', 256, 78);
  if (match.sd) { // he holds the detonator through sudden death
    g.fillStyle = '#2a2730'; g.fillRect(420, 196, 56, 46); g.strokeStyle = '#06040a'; g.lineWidth = 3; g.strokeRect(420, 196, 56, 46);
    g.fillStyle = '#e0283e'; g.beginPath(); g.arc(448, 210, 11, 0, 7); g.fill(); g.stroke();
  }
  g.fillStyle = 'rgba(255,255,255,0.05)'; for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
}
// In-match triggers: stall timer, sudden-death countdown, first blood
function updateWardenMatch(dt) {
  if (match.state !== 'playing') return;
  match.quiet = (match.quiet || 0) + dt;
  if (match.quiet > 12) { match.quiet = 0; wardenSay(match.stalled ? 'lw_stall2' : 'lw_stall1'); match.stalled = true; }
  if (match.sd && !match.sd10 && match.clock <= 10) { match.sd10 = true; wardenSay('sd_10', { urgent: true }); }
  if (match.sd && !match.sd3 && match.clock <= 3.2) { match.sd3 = true; wardenSay('sd_3', { urgent: true }); }
  if (player.hp > 0 && player.hp <= pMax() * 0.25) match.wasLow = true;
}
function wardenHit(kind) { // called on landed damage (either side)
  match.quiet = 0;
  if (!match.firstBlood) { match.firstBlood = true; wardenSay('ht_first_blood', { urgent: true }); return; }
  if (kind) wardenSay(kind);
}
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
// NEON TRACERS: a hot white core inside a wider coloured glow tube, fading out fast (no flashing)
const _tz = new THREE.Vector3(0, 1, 0);
function neonTube(a, b, color, r, opacity, life) {
  const d = b.clone().sub(a), len = d.length(); if (len < 0.02) return;
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6, 1, true), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
  m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(_tz, d.divideScalar(len)); m.renderOrder = 3;
  scene.add(m); fx.push({ obj: m, life, max: life });
}
function tracer(a, b, color = 0xff5ac8) {
  neonTube(a, b, color, 0.035, 0.55, 0.14); // glow
  neonTube(a, b, 0xffffff, 0.008, 1, 0.09); // core
}
function neonTrail(a, b, color) { neonTube(a, b, color, 0.03, 0.5, 0.16); }
// Angular cel sparks when a bullet hits the world.
function impact(p, color = 0xffe600) {
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(new THREE.TetrahedronGeometry(0.035 + Math.random() * 0.04), new THREE.MeshBasicMaterial({ color: i % 2 ? color : 0xffffff, transparent: true }));
    m.position.copy(p); m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    scene.add(m); fx.push({ obj: m, life: 0.28, max: 0.28, vel: new THREE.Vector3((Math.random() - 0.5) * 6, Math.random() * 4, (Math.random() - 0.5) * 6) });
  }
}
// Comic-book dust puff: chunky low-poly clouds that swell and fade.
function dustPuff(pos, n = 5, size = 0.22) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(size * (0.7 + Math.random() * 0.6), 0), new THREE.MeshBasicMaterial({ color: 0xf2ead8, transparent: true }));
    const a = (i / n) * Math.PI * 2;
    m.position.set(pos.x + Math.cos(a) * 0.3, 0.15 + Math.random() * 0.15, pos.z + Math.sin(a) * 0.3);
    scene.add(m); fx.push({ obj: m, life: 0.5, max: 0.5, expand: 2.2, drift: new THREE.Vector3(Math.cos(a) * 1.2, 0.4, Math.sin(a) * 1.2) });
  }
}
// Flat boost ring that expands on the floor.
function boostRing(pos, color = 0x20e3b2) {
  const m = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.42, 24), new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(pos.x, 0.03, pos.z);
  scene.add(m); fx.push({ obj: m, life: 0.35, max: 0.35, expand: 6 });
}
// GRENADE BLAST: a hot core and an orange fireball that swell fast and fade once (no flashing), dark smoke rising,
// a floor shockwave, flying chunks and a scorch mark left on the ground until the round resets.
const scorchMat = new THREE.MeshBasicMaterial({ color: 0x15121c, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
function blastFx(pos, size = 1) {
  const c = pos.clone().setY(Math.max(0.5, pos.y + 0.3)), add = (geo, color, life, extra, blend) => {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: blend ? THREE.AdditiveBlending : THREE.NormalBlending }));
    m.position.copy(c); m.rotation.set(Math.random() * 3, Math.random() * 3, 0); scene.add(m); fx.push({ obj: m, life, max: life, ...extra }); return m;
  };
  add(new THREE.IcosahedronGeometry(1, 1), 0xfff1b8, 0.3, { blast: [0.3 * size, 1.7 * size] }, true); // white-hot core
  add(new THREE.IcosahedronGeometry(1, 1), 0xff7a1a, 0.7, { blast: [0.5 * size, 2.9 * size], fade: 0.9 }); // fireball
  for (let i = 0; i < 7; i++) { // smoke
    const a = (i / 7) * Math.PI * 2, m = add(new THREE.IcosahedronGeometry(0.5 * size * (0.7 + Math.random() * 0.6), 0), i % 2 ? 0x2a2533 : 0x3b3542, 1.6 + Math.random() * 0.5, { expand: 0.9, fade: 0.85, drift: new THREE.Vector3(Math.cos(a) * 1.3, 1.4 + Math.random(), Math.sin(a) * 1.3) });
    m.position.x += Math.cos(a) * 0.5; m.position.z += Math.sin(a) * 0.5;
  }
  for (let i = 0; i < 10; i++) { // chunks
    const m = add(new THREE.TetrahedronGeometry(0.05 + Math.random() * 0.06), i % 3 ? 0x2a2630 : 0xffb347, 0.9, { vel: new THREE.Vector3((Math.random() - 0.5) * 12, 3 + Math.random() * 6, (Math.random() - 0.5) * 12) });
    m.material.depthWrite = true;
  }
  boostRing(pos, 0xffb347); const r = fx[fx.length - 1]; r.max = r.life = 0.5; r.expand = 7;
  if (pos.y < groundAt(pos.x, pos.z, pos.y + 0.5, 0.1, 1) + 0.6) { const d = groundSplat(pos.x, pos.z, 1.1 * size); d.material = scorchMat; d.position.y = groundAt(pos.x, pos.z, pos.y + 0.5, 0.1, 1) + 0.014; }
}
// Blood: a spray of droplets, splats left on the ground, and a pool that spreads under a body.
const BLOOD = 0xb0001e, decals = [];
const decalMat = new THREE.MeshBasicMaterial({ color: 0x7a0014, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
function groundSplat(x, z, r) {
  const sh = new THREE.Shape(), pts = 14; // spiky painted splat
  for (let i = 0; i < pts; i++) { const a = (i / pts) * Math.PI * 2, rr = r * (i % 2 ? 0.55 + Math.random() * 0.2 : 0.85 + Math.random() * 0.45); i ? sh.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : sh.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  const d = new THREE.Mesh(new THREE.ShapeGeometry(sh), decalMat);
  d.rotation.x = -Math.PI / 2; d.position.set(x, 0.012 + decals.length * 0.0002, z); d.scale.set(1, 0.6 + Math.random() * 0.8, 1); d.rotation.z = Math.random() * 6;
  scene.add(d); decals.push(d);
  if (decals.length > 120) { const old = decals.shift(); scene.remove(old); old.geometry.dispose(); }
  return d;
}
function bloodSpray(point, dir, amount = 10) {
  for (let i = 0; i < amount; i++) {
    const m = new THREE.Mesh(new THREE.TetrahedronGeometry(0.035 + Math.random() * 0.045), new THREE.MeshBasicMaterial({ color: BLOOD, transparent: true }));
    m.position.copy(point);
    const vel = dir.clone().multiplyScalar(1.5 + Math.random() * 2.5).add(new THREE.Vector3((Math.random() - 0.5) * 2.5, 1 + Math.random() * 2, (Math.random() - 0.5) * 2.5));
    scene.add(m); fx.push({ obj: m, life: 0.7, max: 0.7, vel });
  }
  for (let i = 0; i < 2; i++) groundSplat(point.x + dir.x * (0.4 + Math.random()) + (Math.random() - 0.5) * 0.5, point.z + dir.z * (0.4 + Math.random()) + (Math.random() - 0.5) * 0.5, 0.08 + Math.random() * 0.16);
}
function clearBlood() { for (const d of decals) { scene.remove(d); d.geometry.dispose(); } decals.length = 0; }
// Dead bodies stay where they fell until the round / match resets (waves and gun game respawn the rival, so its body is copied first).
// A frozen copy shares the live body's geometry and materials; capped for phones.
const corpses = [], CORPSE_MAX = IS_TOUCH ? 3 : 8;
function leaveCorpse(mesh) {
  if (!mesh || !mesh.visible) return;
  const kept = []; mesh.traverse((o) => { kept.push([o, o.userData]); o.userData = {}; }); // userData holds the mixer (circular): clone without it
  let c; try { c = SkeletonUtils.clone(mesh); } finally { for (const [o, u] of kept) o.userData = u; }
  c.traverse((o) => { o.frustumCulled = false; });
  c.matrixAutoUpdate = false; c.updateMatrix(); c.updateMatrixWorld(true); scene.add(c); corpses.push(c);
  while (corpses.length > CORPSE_MAX) { const o = corpses.shift(); scene.remove(o); freeTree(o); }
}
function clearCorpses() { for (const c of corpses) scene.remove(c); freeTree(...corpses); corpses.length = 0; }
function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i]; f.life -= dt; f.obj.material.opacity = Math.max(0, f.life / f.max);
    if (f.expand) f.obj.scale.multiplyScalar(1 + dt * f.expand);
    if (f.blast) { const k = 1 - Math.max(0, f.life) / f.max; f.obj.scale.setScalar(f.blast[0] + (f.blast[1] - f.blast[0]) * Math.pow(k, 0.35)); }
    if (f.fade) f.obj.material.opacity *= f.fade;
    if (f.drift) f.obj.position.addScaledVector(f.drift, dt);
    if (f.vel) { f.obj.position.addScaledVector(f.vel, dt); f.vel.y -= 12 * dt; if (f.obj.position.y < 0.03) { f.obj.position.y = 0.03; f.vel.set(0, 0, 0); } }
    if (f.grow) { f.obj.scale.setScalar(Math.min(f.grow, f.obj.scale.x + dt * 0.5)); f.life = f.max; if (f.obj.scale.x >= f.grow || !f.obj.parent) fx.splice(i, 1); continue; } // blood pool: done spreading (it stays on the floor as a decal)
    if (f.life <= 0) { scene.remove(f.obj); f.obj.geometry.dispose(); f.obj.material.dispose(); fx.splice(i, 1); }
  }
}

// ---------- HUD ----------
const $ = (id) => document.getElementById(id);
const hud = { menu: $('menu'), hud: $('hud'), pause: $('pause'), banner: $('banner') };
let hitTimer = 0;
function showHit(head) { $('hitmarker').className = head ? 'head' : ''; $('hitmarker').style.opacity = 1; hitTimer = 0.12; }
// damage direction: a red arc on a ring around the crosshair points at whoever shot you, and keeps pointing there as you turn
const hitDirs = [];
function hitDir(from, big) {
  const el = document.createElement('div'); el.className = 'hitdir' + (big ? ' big' : ''); $('hitDirs').appendChild(el);
  const old = hitDirs.find((h) => h.from.distanceToSquared(from) < 4); if (old) { old.el.remove(); hitDirs.splice(hitDirs.indexOf(old), 1); }
  hitDirs.push({ el, from: from.clone(), t: 1.4 }); updateHitDirs(0);
}
function updateHitDirs(dt) {
  for (let i = hitDirs.length - 1; i >= 0; i--) {
    const h = hitDirs[i]; h.t -= dt;
    if (h.t <= 0 || match.state === 'menu') { h.el.remove(); hitDirs.splice(i, 1); continue; }
    const dx = h.from.x - player.pos.x, dz = h.from.z - player.pos.z, y = player.yaw;
    const fwd = dx * -Math.sin(y) + dz * -Math.cos(y), rt = dx * Math.cos(y) + dz * -Math.sin(y);
    h.el.style.transform = `rotate(${Math.atan2(rt, fwd)}rad)`; h.el.style.opacity = Math.min(1, h.t / 0.5);
  }
}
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
  if (nadesReady) { const N = NADES[nadeId], n = player.nades ?? 0; $('nadeHud').innerHTML = `${'●'.repeat(n)}${'○'.repeat(Math.max(0, NADE_COUNT - n))} <b>${N.name}</b> [${keyName(binds.nade[0])}]<br><span class="stim">${'✚'.repeat(player.stims ?? 0) || '—'}</span> <b>STIM</b> [${keyName(binds.stim[0])}]<br><span class="side">${MODE().gungame ? '' : `${player.slot === 'secondary' ? '▸ ' : ''}${WEAPONS[player.slot === 'secondary' ? (player.primary || wid()) : sidearmId]?.name || ''} [${keyName(binds[player.slot === 'secondary' ? 'primary' : 'secondary'][0])}] · `}${MELEE[meleeId].name} [${keyName(binds.melee[0])}]</span>`; }
  const hpPct = Math.max(0, player.hp) / MAX_HP;
  $('hpFill').style.width = Math.min(1, hpPct) * 100 + '%';
  $('hpFill').style.background = hpPct > 0.5 ? '#20e3b2' : hpPct > 0.25 ? '#ffe600' : '#ff2e93';
  $('hpNum').textContent = '✚ ' + Math.ceil(Math.max(0, player.hp));
  $('health').classList.toggle('low', hpPct <= 0.25 && player.hp > 0);
  $('ammoCount').textContent = player.ammo; updateWeaponHud();
  $('sYou').textContent = match.you; $('sBot').textContent = match.bot;
  $('roundLbl').textContent = `${MODE().gungame ? `GUN GAME · KILLS` : MODE().drones ? `DRONE HUNT · WAVE ${Math.max(1, swarm.wave)}` : MODE().waves ? `WAVE ${match.round}` : MODE().tourney ? `${STAGES[tour.stage]} · R${match.round}` : `ROUND ${match.round}`} · ${fmtClock(match.clock ?? MODE().clock)}`;
  if (TM()) { if (!sqRush() && $('botName').textContent !== 'PINK') { $('youName').textContent = 'MINT'; $('botName').textContent = 'PINK'; $('score').style.setProperty('--you', TEAM_CSS[0]); $('score').style.setProperty('--bot', TEAM_CSS[1]); } $('sYou').textContent = SQ.score[0]; $('sBot').textContent = SQ.score[1]; $('roundLbl').textContent = `${sqCTF() ? 'CTF' : sqRush() ? 'RUSH' : 'TDM'} · ${sqRule().label} · ${fmtClock(SQ.clock)}`; }
  $('reloading').classList.toggle('hidden', !(player.reload > 0));
  if (!$('board').classList.contains('hidden')) renderBoard();
  if (IS_TOUCH) { $('tCrouch').classList.toggle('on', player.crouch); $('tAim').classList.toggle('on', player.ads); }
}

// ---------- Game state ----------
const keys = {};
const player = { pos: new THREE.Vector3(), vy: 0, yaw: 0, pitch: 0, hp: MAX_HP, ammo: MAG, reload: 0, cd: 0, ads: false, crouch: false, eye: EYE_STAND, vel: new THREE.Vector3(), mouseDown: false, recoil: 0 };
const botMesh = makeRival({ rim: 0xffc0e0 }); botMesh.userData.dynamic = true;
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
  botBar.visible = false; // rival health is hidden (Bort)
  if (!botBar.visible) return;
  botBar.position.set(bot.pos.x, 2.65, bot.pos.z);
  botBar.quaternion.copy(camera.quaternion);
  const f = Math.max(0, bot.hp) / MAX_HP, fill = botBar.userData.fill;
  fill.scale.x = Math.max(0.001, f); fill.position.x = -0.65 * (1 - f);
  fill.material.color.set(f > 0.5 ? 0xff2e93 : f > 0.25 ? 0xff7a1a : 0xffe600);
}
let playerMesh = makeRival({ jacket: 0x20e3b2, stripe: 0x7a5cff, hair: 0xffe600, shoe: 0xff2e93, skin: 0xe0a77e, visor: 0xff7a1a, pants: 0x3b2a6e, iris: '#ff2e93', rim: 0xb8fff0 });
playerMesh.visible = false;
scene.add(playerMesh);
let playerGunTip = new THREE.Object3D(); playerGunTip.position.set(0.14, 1.3, 0.85); playerMesh.add(playerGunTip);
let thirdPerson = false;
try { thirdPerson = localStorage.getItem('dustline.view') === '3p'; } catch (e) { /* storage unavailable */ }
// The camera is picked before a match (lobby VIEW or Settings) and locked for everyone in it until the match ends:
// no switching mid-match. Online, both players use the host's pick. viewPref = the saved pick, thirdPerson = the live camera.
let viewPref = thirdPerson;
function viewUi() {
  const sel = document.getElementById('view'); if (sel) { sel.value = (match.state === 'menu' ? viewPref : thirdPerson) ? '3p' : '1p'; sel.disabled = match.state !== 'menu'; }
  document.querySelectorAll('#lbView button').forEach((b) => b.classList.toggle('on', (b.dataset.v === '3p') === viewPref));
}
function setView(tp) {
  if (match.state !== 'menu') { viewUi(); return; } // locked for the match
  thirdPerson = viewPref = !!tp;
  try { localStorage.setItem('dustline.view', tp ? '3p' : '1p'); } catch (e) { /* storage unavailable */ }
  viewUi();
}
function lockView(tp) { thirdPerson = typeof tp === 'boolean' ? tp : viewPref; match.tp = thirdPerson; viewUi(); const sel = document.getElementById('view'); if (sel) { sel.value = thirdPerson ? '3p' : '1p'; sel.disabled = true; } } // match start: the host's / your pick
scene.add(botMesh);
const bot = { pos: botMesh.position, hp: MAX_HP, yaw: 0, target: null, seeTime: 0, cd: 0, burst: 0, strafe: 1, strafeT: 0, stuckT: 0, lastPos: new THREE.Vector3(), lastSeen: null, diff: DIFF.normal, dead: false };
const match = { you: 0, bot: 0, round: 1, state: 'menu', timer: 0 };

// STATIC ARCADE and FURNACE DEPOT: built on the same yard floor, kept apart from the shared street clutter by the walls
const MAPS = {
  yard: { name: 'CELLBLOCK ZERO', jp: '独房ゼロ', tag: 'TOWERS · CELL SHACK · CONTAINERS',
    mood: { bg: 0x07080f, fog: 0x0f1222, hemi: [0x5c6aa8, 0x16131f], sun: 0x9aa8d8, ground: 0xffffff, pools: [[0xb6ff2e, -10, -8], [0x2bf0ff, 9, 9], [0xff2e93, -11, 10], [0xffa21a, 11, -9], [0xffd400, 0, 1], [0xff2e55, 0, -15]] } },
  arcade: { name: 'LAST LIFE ARCADE', jp: '残機アーケード', tag: 'CABINET LANES · PRIZE COUNTER · DJ STAGES',
    mood: { bg: 0x0a0614, fog: 0x1c0b2c, hemi: [0x8a4cc8, 0x1a0f26], sun: 0xc8a0ff, ground: 0xc4b4ea, pools: [[0xff2e93, -9, -6], [0x2bf0ff, 9, 6], [0xb04cff, -12, 12], [0x2bf0ff, 12, -12], [0xff2e93, 0, 0], [0x7a5cff, 0, -16]] } },
  furnace: { name: 'MELTDOWN FOUNDRY', jp: 'メルトダウン鋳造所', tag: 'BOILERS · PIPE RUNS · CATWALKS',
    mood: { bg: 0x0e0606, fog: 0x26100a, hemi: [0xb0603a, 0x1e0c0a], sun: 0xffb070, ground: 0xecc8ae, pools: [[0xffa21a, -9, -9], [0xff5a1f, 9, 9], [0xffd400, -12, 8], [0xff2e2e, 12, -8], [0xffa21a, 0, 0], [0xffd400, 0, -16]] } },
  crossing: { name: 'PRIME TIME JUNCTION', jp: 'ゴールデン交差点', tag: 'TOWER BLOCKS · FOUR-WAY JUNCTION · PARKED CARS', city: true,
    mood: { bg: 0x05060c, fog: 0x0e1426, hemi: [0x4a5a98, 0x100e18], sun: 0x8fa0d8, ground: 0x8c8ca4, pools: [[0xff2e93, 0, -8], [0x2bf0ff, 0, 8], [0xffe03a, -9, 0], [0xb04cff, 9, 0], [0xff2e93, 15, -15], [0x2bf0ff, -15, 15]] } },
  alleys: { name: 'BLACKOUT ALLEY', jp: '停電横丁', tag: 'NARROW LANES · DUMPSTERS · FIRE ESCAPES', city: true,
    mood: { bg: 0x050509, fog: 0x12101c, hemi: [0x5a4a88, 0x0e0c14], sun: 0x9a8ac8, ground: 0x84809a, pools: [[0xff7a1a, -11, -11], [0x2bf0ff, 11, 11], [0xff2e93, 0, 0], [0x3aff7a, 20, -10], [0xff7a1a, -20, 10], [0xb04cff, 0, -16]] } },
  market: { name: 'BARGAIN BIN BOULEVARD', jp: '特売通り', tag: 'STALLS · SIDE STREETS · FOUNTAIN PLAZA', city: true,
    mood: { bg: 0x07050c, fog: 0x1a0f1e, hemi: [0x7a4a88, 0x140c16], sun: 0xc8a0c8, ground: 0x9c90a8, pools: [[0xffe03a, 0, -11], [0xffe03a, 0, 11], [0xff2e93, -14, 0], [0x2bf0ff, 14, 0], [0xff7a1a, 0, 0], [0xb04cff, 0, -20]] } },  // the big map: only for the team modes (TEAM DEATHMATCH, CAPTURE THE FLAG), never in the duel rotation
  district: { name: 'BROADCAST DISTRICT', jp: '放送地区', tag: 'TWO STUDIO LOTS · THREE LANES · BROADCAST MAST', city: true, big: true, half: BIG_HALF,
    mood: { bg: 0x05060c, fog: 0x0e1226, fogNear: 34, fogFar: 120, hemi: [0x7484c4, 0x241c34], sun: 0xa8b2e0, ground: 0xc4c0dc, pools: [[0x20e3b2, 0, -12], [0xff2e93, 0, 12], [0x2bf0ff, -12, 0], [0xb04cff, 12, 0], [0xffe03a, 0, 0], [0x2bf0ff, 6, -6]] } },
  // the speed map: built for FLAG RUSH (wide avenues, boost strips and launch pads that reward slide-jumping)
  expressway: { name: 'OVERTIME EXPRESSWAY', jp: '延長戦ハイウェイ', tag: 'ONE LONG STREET · BOOST STRIPS · LAUNCH PADS', city: true, big: true, rush: true, half: RUSH_HALF,
    mood: { bg: 0x04050b, fog: 0x0c1022, fogNear: 40, fogFar: 150, hemi: [0x6c7cc0, 0x201a30], sun: 0xa0acdc, ground: 0xb8b6d0, pools: [[0xffe03a, 0, 0], [0x2bf0ff, 0, -30], [0xff2e93, 0, 30], [0xb04cff, -30, 0], [0x3aff7a, 30, 0], [0xffe03a, 20, -20]] } },
};
{
  const yardSet = new Set(mapReg.yard.colliders);
  const mark = () => ({ sc: scene.children.length, col: colliders.length, sol: solids.length, st: STRUCTS.length });
  const fits = (x0, x1, z0, z1) => { // keep clear of shared street clutter, the walls and both spawns
    if (BIG_BUILD) return Math.max(Math.abs(x0), Math.abs(x1), Math.abs(z0), Math.abs(z1)) < BIG_FIT; // the big map has its own edges
    if (Math.max(Math.abs(x0), Math.abs(x1)) > ARENA - 2.5 || Math.max(Math.abs(z0), Math.abs(z1)) > ARENA - 2.5) return false;
    if (x1 > -4.5 && x0 < 4.5 && Math.max(Math.abs(z0), Math.abs(z1)) > 21) return false;
    for (const c of colliders) if (!yardSet.has(c) && !c.mapPiece && x0 < c.maxX + 0.9 && x1 > c.minX - 0.9 && z0 < c.maxZ + 0.9 && z1 > c.minZ - 0.9) return false;
    return true;
  };
  const solid = (mesh, x0, x1, z0, z1, h) => { // a custom-shaped piece with a box collider
    mesh.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    scene.add(mesh); solids.push(mesh); colliders.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, h, mapPiece: true });
  };
  const sym = (fn) => { for (const s of [1, -1]) fn(s); }; // point-symmetric (x,z) -> (-x,-z): fair for both spawns
  const glowTex = (cols, seed) => canvasTex(32, 24, (g, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#05040a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 26; i++) { g.fillStyle = cols[(i + seed) % cols.length]; g.fillRect(((i * 7 + seed * 5) % w), ((i * 5 + seed * 3) % h), 2 + (i % 4), 2); } });
  // ===== STATIC ARCADE: rows of dead arcade cabinets make lanes, a low prize counter in the middle, two DJ stages =====
  const mA = mark();
  {
    const cabBody = toon(0x1c1830), cabTrim = toon(0x2a2440), scr = [0, 1, 2, 3].map((k) => new THREE.MeshBasicMaterial({ map: glowTex(['#ff2e93', '#2bf0ff', '#b04cff', '#ffe03a'], k) }));
    const marq = [0xff2e93, 0x2bf0ff, 0xb04cff].map((c) => new THREE.MeshBasicMaterial({ color: c }));
    const cabinet = (k) => { const g = new THREE.Group();
      const b = new THREE.Mesh(new RoundedBoxGeometry(0.95, 2.1, 0.85, 2, 0.05), cabBody); b.position.y = 1.05; outline(b, 0.025); g.add(b);
      const sc = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.55), scr[k % 4]); sc.position.set(0, 1.45, 0.43); sc.rotation.x = -0.12; g.add(sc);
      const mq = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.22, 0.2), marq[k % 3]); mq.position.set(0, 1.98, 0.36); g.add(mq);
      const bk = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.7, 0.02), marq[(k + 1) % 3]); bk.position.set(0, 1.05, -0.435); g.add(bk); // neon seam on the back panel
      for (const sx of [-1, 1]) { const sd = new THREE.Mesh(new THREE.BoxGeometry(0.02, 1.9, 0.06), marq[k % 3]); sd.position.set(sx * 0.48, 1.05, 0.3); g.add(sd); }
      const cp = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.35), cabTrim); cp.position.set(0, 1.02, 0.55); cp.rotation.x = 0.35; g.add(cp);
      return g; };
    const row = (cx, cz, n, axis, face) => { // n cabinets side by side around (cx, cz), one collider for the whole row
      const hx = axis === 'x' ? n / 2 : 0.45, hz = axis === 'x' ? 0.45 : n / 2;
      if (!fits(cx - hx, cx + hx, cz - hz, cz + hz)) return;
      const g = new THREE.Group();
      for (let i = 0; i < n; i++) { const c = cabinet(i + Math.round(Math.abs(cx + cz))), u = -n / 2 + 0.5 + i; if (axis === 'x') c.position.set(u, 0, 0); else c.position.set(0, 0, u); c.rotation.y = face; g.add(c); }
      g.position.set(cx, 0, cz); solid(g, cx - hx, cx + hx, cz - hz, cz + hz, 2.1);
    };
    const tvStack = (x, z) => { if (!fits(x - 0.6, x + 0.6, z - 0.6, z + 0.6)) return; const g = new THREE.Group();
      for (let i = 0; i < 3; i++) { const t = new THREE.Mesh(new RoundedBoxGeometry(1.1 - i * 0.15, 0.7, 1.0 - i * 0.1, 2, 0.06), toon(0x2a2836)); t.position.set(0, 0.35 + i * 0.7, 0); t.rotation.y = (i - 1) * 0.2; outline(t, 0.02); g.add(t);
        const sc = new THREE.Mesh(new THREE.PlaneGeometry(0.75 - i * 0.12, 0.48), scr[(i + Math.abs(Math.round(x))) % 4]); sc.position.set(0, 0.35 + i * 0.7, 0.51 - i * 0.05); sc.rotation.y = (i - 1) * 0.2; g.add(sc); }
      g.position.set(x, 0, z); solid(g, x - 0.6, x + 0.6, z - 0.6, z + 0.6, 2.1); };
    const counter = (x, z, w, d) => { if (!fits(x - w / 2, x + w / 2, z - d / 2, z + d / 2)) return; const g = new THREE.Group();
      const b = new THREE.Mesh(new RoundedBoxGeometry(w, 1.05, d, 2, 0.05), toon(0x3a2a52)); b.position.y = 0.525; outline(b, 0.03); g.add(b);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, 0.06, d + 0.02), new THREE.MeshBasicMaterial({ color: 0x2bf0ff })); strip.position.y = 1.03; g.add(strip);
      g.position.set(x, 0, z); solid(g, x - w / 2, x + w / 2, z - d / 2, z + d / 2, 1.05); };
    const stage = (x, z, w, d) => { if (!fits(x - w / 2, x + w / 2, z - d / 2, z + d / 2)) return; const g = new THREE.Group();
      const b = new THREE.Mesh(new RoundedBoxGeometry(w, 0.5, d, 2, 0.05), toon(0x241c34)); b.position.y = 0.25; outline(b, 0.03); g.add(b);
      const led = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.05, d + 0.04), new THREE.MeshBasicMaterial({ color: 0xff2e93 })); led.position.y = 0.5; g.add(led);
      const deck = new THREE.Mesh(new RoundedBoxGeometry(1.6, 1.0, 0.8, 2, 0.05), toon(0x14101e)); deck.position.set(0, 1.0, -d / 2 + 0.6); g.add(deck);
      g.position.set(x, 0, z); solid(g, x - w / 2, x + w / 2, z - d / 2, z + d / 2, 0.5);
      colliders.push({ minX: x - 0.8, maxX: x + 0.8, minZ: z - d / 2 + 0.2, maxZ: z - d / 2 + 1.0, h: 1.5, mapPiece: true }); };
    sym((s) => {
      row(s * -14.5, s * -10.5, 7, 'x', s > 0 ? Math.PI : 0);
      row(s * 8, s * -12.5, 6, 'x', s > 0 ? Math.PI : 0);
      row(s * 15.5, s * -1, 6, 'z', s > 0 ? -Math.PI / 2 : Math.PI / 2);
      row(s * -8.5, s * 1, 5, 'z', s > 0 ? Math.PI / 2 : -Math.PI / 2);
      row(s * -1, s * -18.5, 4, 'x', s > 0 ? Math.PI : 0);
      tvStack(s * -4, s * -7); tvStack(s * 10, s * -7); tvStack(s * -21, s * -4); tvStack(s * 20, s * -19);
      counter(s * 3.5, s * -2.5, 4, 1); counter(s * 6, s * 0.8, 1, 3.5);
      stage(s * -15, s * -19, 6, 4);
    });
  }
  mapCollect('arcade', mA);
  // ===== FURNACE DEPOT: boiler tanks, waist-high pipe runs, a big furnace in the middle and two climbable catwalks =====
  const mF = mark();
  {
    const rust = toon(0x6a4436), band = toon(0x2a1a16), pipeM = toon(0x7a5a46), glow = new THREE.MeshBasicMaterial({ color: 0xff7a1a }), ember = new THREE.MeshBasicMaterial({ color: 0xffd400 });
    const boiler = (x, z) => { if (!fits(x - 1.35, x + 1.35, z - 1.35, z + 1.35)) return; const g = new THREE.Group();
      const b = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 3.4, 28), rust); b.position.y = 1.7; outline(b, 0.03); g.add(b);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(1.3, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2), rust); cap.position.y = 3.4; cap.scale.y = 0.45; g.add(cap);
      for (const y of [0.5, 1.7, 2.9]) { const r = new THREE.Mesh(new THREE.TorusGeometry(1.32, 0.06, 6, 32).rotateX(Math.PI / 2), band); r.position.y = y; g.add(r); }
      const gauge = new THREE.Mesh(new THREE.CircleGeometry(0.16, 16), ember); gauge.position.set(0, 2.2, 1.33); g.add(gauge);
      g.position.set(x, 0, z); solid(g, x - 1.3, x + 1.3, z - 1.3, z + 1.3, 3.6); };
    const pipe = (x0, x1, z0, z1) => { const lx = x1 - x0, lz = z1 - z0, alongX = Math.abs(lx) > Math.abs(lz), len = Math.max(Math.abs(lx), Math.abs(lz)), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const bx0 = alongX ? Math.min(x0, x1) : cx - 0.45, bx1 = alongX ? Math.max(x0, x1) : cx + 0.45, bz0 = alongX ? cz - 0.45 : Math.min(z0, z1), bz1 = alongX ? cz + 0.45 : Math.max(z0, z1);
      if (!fits(bx0, bx1, bz0, bz1)) return; const g = new THREE.Group();
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, len, 18), pipeM); t.rotation[alongX ? 'z' : 'x'] = Math.PI / 2; t.position.y = 0.72; outline(t, 0.025); g.add(t);
      for (let u = -len / 2 + 0.6; u <= len / 2 - 0.5; u += 2.2) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), band); st.position.set(alongX ? u : 0, 0.25, alongX ? 0 : u); g.add(st);
        const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.1, 18), band); fl.rotation[alongX ? 'z' : 'x'] = Math.PI / 2; fl.position.set(alongX ? u : 0, 0.72, alongX ? 0 : u); g.add(fl); }
      g.position.set(cx, 0, cz); solid(g, bx0, bx1, bz0, bz1, 1.12); };
    // the furnace: one block in the centre (already point-symmetric), glowing mouths on both faces
    if (fits(-2, 2, -1.6, 1.6)) { const g = new THREE.Group(); const b = new THREE.Mesh(new RoundedBoxGeometry(4, 3, 3.2, 2, 0.08), toon(0x3a2a26)); b.position.y = 1.5; outline(b, 0.035); g.add(b);
      for (const s of [1, -1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.9), glow); m.position.set(0, 0.9, s * 1.61); m.rotation.y = s > 0 ? 0 : Math.PI; g.add(m);
        for (let k = -2; k <= 2; k++) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 0.06), band); bar.position.set(k * 0.3, 0.9, s * 1.63); g.add(bar); } }
      const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 3, 16), band); stack.position.set(0, 4.4, 0); g.add(stack);
      solid(g, -2, 2, -1.6, 1.6, 3); }
    sym((s) => {
      boiler(s * -9, s * -10); boiler(s * 13, s * -16); boiler(s * -21, s * -15);
      pipe(s * -17, s * -5, s * -15, s * -15); pipe(s * 4, s * 15, s * -6, s * -6); pipe(s * 20, s * 20, s * -2, s * -11); pipe(s * -14, s * -14, s * -3, s * 6);
      for (const [x, z] of [[-4, -7], [7, -11], [-17, -5], [17, -21], [6, -19]]) if (fits(s * x - 0.7, s * x + 0.7, s * z - 0.7, s * z + 0.7)) addBox(s * x, s * z, 1.4, 1.4, 1.4, 'crate');
      // CATWALK: 2.2 m platform on the flank, stairs down toward the middle (bots climb it via STRUCTS)
      const px = s * 9, pz = s * 2, top = 2.2;
      if (fits(Math.min(px - 1.4, px + 1.4), Math.max(px - 1.4, px + 1.4), Math.min(pz - 4, pz + 4) - 3.5, Math.max(pz - 4, pz + 4))) {
        addBox(px, pz, 2.8, 8, top, 'dock');
        for (const sz of [-1, 1]) addBox(px + s * 1.35, pz + sz * 2, 0.15, 3.5, top + 0.95, 'rail', top);
        const path = stairs(px, pz - s * 4, 0, -s, 1.6, 3, top); path.push(new THREE.Vector3(px, top, pz));
        STRUCTS.push({ minX: px - 1.4, maxX: px + 1.4, minZ: pz - 4, maxZ: pz + 4, top, path });
      }
    });
  }
  mapCollect('furnace', mF);
  // ===== CITY MAPS: tight downtown streets between tall blocks (original procedural facades, no real places or brands) =====
  {
    for (const id of Object.keys(mapReg)) for (const c of mapReg[id].colliders) c.mapPiece = true; // other maps' pieces never block these lots
    let cur = []; // pieces already placed in the city map being built (fits() ignores map pieces)
    const fitsC = (x0, x1, z0, z1, m = 0.7) => { if (!fits(x0, x1, z0, z1) || cur.some((r) => x0 < r[1] + m && x1 > r[0] - m && z0 < r[3] + m && z1 > r[2] - m)) return false; cur.push([x0, x1, z0, z1]); return true; };
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const FACADE = { // wall colour, window frame, lit-window colours
      brick: ['#3a1f22', '#24141a', ['#ffcf7a', '#ffb15a', '#ff8f6a']], concrete: ['#2c2d36', '#1b1c24', ['#cfe6ff', '#ffd98a', '#9fd8ff']],
      glass: ['#141a2c', '#0c1020', ['#7fd8ff', '#b48cff', '#2bf0ff']], tile: ['#2a3330', '#18201e', ['#b6ff9a', '#ffe08a', '#ff9ad0']],
    };
    const facadeTex = {}; // per style: colour map + glow map (lit windows only), 4 windows x 6 floors per tile
    for (const [k, [wall, frame, lit]] of Object.entries(FACADE)) {
      const wins = []; for (let r = 0; r < 6; r++) for (let c = 0; c < 4; c++) wins.push(rnd() < 0.34 ? lit[(rnd() * lit.length) | 0] : null);
      const draw = (glow) => (g, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = glow ? '#000' : wall; g.fillRect(0, 0, w, h);
        if (!glow) { g.fillStyle = 'rgba(0,0,0,.25)'; for (let y = 0; y < h; y += 8) g.fillRect(0, y, w, 1); }
        wins.forEach((col, i) => { const c = i % 4, r = (i / 4) | 0, x = 6 + c * 30, y = 8 + r * 41;
          if (!glow) { g.fillStyle = frame; g.fillRect(x - 2, y - 2, 22, 30); }
          g.fillStyle = col ? col : glow ? '#000' : '#0b0d16'; g.fillRect(x, y, 18, 26);
          if (col && !glow) { g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x, y + 13, 18, 2); } }); };
      facadeTex[k] = { map: canvasTex(128, 256, draw(false)), glow: canvasTex(128, 256, draw(true)) };
    }
    const facadeMat = (style, w, h) => { const T = facadeTex[style], m = T.map.clone(), e = T.glow.clone(); m.needsUpdate = e.needsUpdate = true;
      m.repeat.set(Math.max(1, Math.round(w / 6)), Math.max(1, Math.round(h / 9))); e.repeat.copy(m.repeat);
      const mat = toon(0xffffff, m); mat.emissive = new THREE.Color(0xffffff); mat.emissiveMap = e; mat.emissiveIntensity = 0.85; return mat; };
    const SHOPS = ['RAMEN', 'PAWN', 'ARCADE', '24H', 'KARAOKE', 'TATTOO', 'LAUNDRY', 'NOODLE', 'BAR', 'HOTEL', 'PHONES', 'RECORDS', 'DELI', 'REPAIR', 'CAFE', 'VIDEO'];
    const NEON = ['#ff2e93', '#2bf0ff', '#ffe03a', '#b04cff', '#3aff7a', '#ff7a1a'];
    const signTex = SHOPS.map((word, i) => canvasTex(128, 40, (g, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#0a0812'; g.fillRect(0, 0, w, h);
      const col = NEON[i % NEON.length]; g.strokeStyle = col; g.lineWidth = 3; g.strokeRect(3, 3, w - 6, h - 6);
      g.fillStyle = col; g.font = '700 22px "Russo One", Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(word, w / 2, h / 2 + 1); }));
    const shopTex = canvasTex(64, 32, (g, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#1a1424'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#ffcf8a'; g.fillRect(4, 6, 24, 22); g.fillRect(36, 6, 24, 22); g.fillStyle = 'rgba(20,16,30,.55)'; g.fillRect(4, 18, 56, 3); g.fillStyle = '#2a1f38'; g.fillRect(30, 4, 4, 26); });
    const roofM = toon(0x1d1b26), trimM = toon(0x3a3846), metalM = toon(0x4a4e5a), ironM = toon(0x24222c);
    const glowM = (c) => new THREE.MeshBasicMaterial({ color: c });
    const lots = [];
    const tower = (x0, x1, z0, z1, h, style) => { // one city block building, any lot that does not fit is skipped
      if (!fitsC(x0, x1, z0, z1)) { lots.push(['skip', x0, x1, z0, z1]); return; }
      const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, g = new THREE.Group();
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), facadeMat(style, Math.max(w, d), h)); b.position.y = h / 2; outline(b, 0.05); g.add(b);
      const par = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.5, d + 0.3), trimM); par.position.y = h + 0.1; g.add(par);
      const ac = new THREE.Mesh(new THREE.BoxGeometry(Math.min(2, w * 0.3), 1, Math.min(1.6, d * 0.3)), metalM); ac.position.set(-w * 0.2, h + 0.8, d * 0.15); g.add(ac);
      if (rnd() < 0.6) { const tk = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.6, 14), ironM); tk.position.set(w * 0.22, h + 1.6, -d * 0.18); g.add(tk);
        for (const [lx, lz] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), ironM); leg.position.set(w * 0.22 + lx, h + 0.45, -d * 0.18 + lz); g.add(leg); } }
      // street level: lit shopfront + a neon sign on every face that looks onto a street
      for (const [nx, nz, len] of [[1, 0, d], [-1, 0, d], [0, 1, w], [0, -1, w]]) {
        const fx = nx * (w / 2 + 0.02), fz = nz * (d / 2 + 0.02), rotY = nx ? nx * Math.PI / 2 : nz > 0 ? 0 : Math.PI;
        const st = shopTex.clone(); st.needsUpdate = true; st.repeat.set(Math.max(1, Math.round(len / 4)), 1);
        const shop = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.6, 2.6), new THREE.MeshBasicMaterial({ map: st })); shop.position.set(fx, 1.5, fz); shop.rotation.y = rotY; g.add(shop);
        const aw = new THREE.Mesh(new THREE.BoxGeometry(len - 0.4, 0.12, 0.9), glowM(NEON[(rnd() * NEON.length) | 0])); aw.position.set(fx + nx * 0.45, 3.05, fz + nz * 0.45); aw.rotation.y = nx ? Math.PI / 2 : 0; g.add(aw);
        if (rnd() < 0.8) { const sg = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.8), new THREE.MeshBasicMaterial({ map: signTex[(rnd() * signTex.length) | 0] })); sg.position.set(fx + nx * 0.03, 3.8, fz + nz * 0.03); sg.rotation.y = rotY; g.add(sg); }
        if (rnd() < 0.45 && h > 9) { // vertical blade sign sticking out over the street
          const bl = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.2, 1), glowM(NEON[(rnd() * NEON.length) | 0])); const u = (rnd() - 0.5) * (len - 2);
          bl.position.set(fx + nx * 0.6 + (nz ? u : 0), 6 + rnd() * 3, fz + nz * 0.6 + (nx ? u : 0)); bl.rotation.y = nx ? 0 : Math.PI / 2; g.add(bl); }
        if (rnd() < 0.4 && len > 5) { // fire escape: landings + zig-zag ladders up the face
          const u = (rnd() - 0.5) * (len - 4);
          for (let y = 4.2; y < h - 1; y += 3) { const ln = new THREE.Mesh(new THREE.BoxGeometry(nx ? 1 : 2.4, 0.08, nx ? 2.4 : 1), ironM); ln.position.set(fx + nx * 0.5 + (nz ? u : 0), y, fz + nz * 0.5 + (nx ? u : 0)); g.add(ln);
            const rl = new THREE.Mesh(new THREE.BoxGeometry(nx ? 0.05 : 2.4, 0.9, nx ? 2.4 : 0.05), ironM); rl.position.set(fx + nx * 1 + (nz ? u : 0), y + 0.45, fz + nz * 1 + (nx ? u : 0)); g.add(rl); }
        }
      }
      g.position.set(cx, 0, cz); solid(g, x0, x1, z0, z1, h); lots.push(['ok', x0, x1, z0, z1]);
    };
    const CARS = [0x6a2232, 0x22406a, 0xc8b25a, 0x2a2a30, 0xd8d8dc, 0x2f5a3a];
    const car = (x, z, alongZ) => { const w = alongZ ? 1.9 : 4.3, d = alongZ ? 4.3 : 1.9; if (!fitsC(x - w / 2, x + w / 2, z - d / 2, z + d / 2)) return;
      const g = new THREE.Group(), col = CARS[(rnd() * CARS.length) | 0];
      const body = new THREE.Mesh(new RoundedBoxGeometry(1.9, 0.75, 4.3, 2, 0.18), toon(col)); body.position.y = 0.62; outline(body, 0.03); g.add(body);
      const cab = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.6, 2.2, 2, 0.15), toon(0x14161f)); cab.position.set(0, 1.25, -0.2); outline(cab, 0.025); g.add(cab);
      for (const sx of [-1, 1]) { const hl = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.14, 0.05), glowM(0xfff2c0)); hl.position.set(sx * 0.6, 0.72, 2.16); g.add(hl);
        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.12, 0.05), glowM(0xff2e3a)); tl.position.set(sx * 0.6, 0.75, -2.16); g.add(tl);
        for (const wz of [-1.35, 1.35]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.25, 14).rotateZ(Math.PI / 2), ironM); wh.position.set(sx * 0.9, 0.34, wz); g.add(wh); } }
      g.rotation.y = alongZ ? (rnd() < 0.5 ? 0 : Math.PI) : (rnd() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
      g.position.set(x, 0, z); solid(g, x - w / 2, x + w / 2, z - d / 2, z + d / 2, 1.5); };
    const dumpster = (x, z) => { if (!fitsC(x - 1, x + 1, z - 0.65, z + 0.65)) return; const g = new THREE.Group();
      const b = new THREE.Mesh(new RoundedBoxGeometry(2, 1.25, 1.3, 2, 0.06), toon(0x2f5a3a)); b.position.y = 0.63; outline(b, 0.03); g.add(b);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.08, 1.35), toon(0x1e3a26)); lid.position.y = 1.29; lid.rotation.x = 0.08; g.add(lid);
      g.position.set(x, 0, z); solid(g, x - 1, x + 1, z - 0.65, z + 0.65, 1.3); };
    const kiosk = (x, z) => { if (!fitsC(x - 1, x + 1, z - 1, z + 1)) return; const g = new THREE.Group();
      const b = new THREE.Mesh(new RoundedBoxGeometry(2, 2.3, 2, 2, 0.06), toon(0x3a2f52)); b.position.y = 1.15; outline(b, 0.03); g.add(b);
      const rf = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.15, 2.4), glowM(NEON[(rnd() * NEON.length) | 0])); rf.position.y = 2.38; g.add(rf);
      for (const r of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) { const sg = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.5), new THREE.MeshBasicMaterial({ map: signTex[(rnd() * signTex.length) | 0] })); sg.position.set(Math.sin(r) * 1.01, 1.9, Math.cos(r) * 1.01); sg.rotation.y = r; g.add(sg); }
      g.position.set(x, 0, z); solid(g, x - 1, x + 1, z - 1, z + 1, 2.4); };
    const planter = (x, z, w = 1.6, d = 1.6) => { if (!fitsC(x - w / 2, x + w / 2, z - d / 2, z + d / 2)) return; const g = new THREE.Group();
      const b = new THREE.Mesh(new RoundedBoxGeometry(w, 0.9, d, 2, 0.06), toon(0x6c6876)); b.position.y = 0.45; outline(b, 0.03); g.add(b);
      const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(Math.min(w, d) * 0.45, 1), toon(0x1f4a32)); bush.position.y = 1.15; bush.scale.set(w / Math.min(w, d), 0.7, d / Math.min(w, d)); g.add(bush);
      g.position.set(x, 0, z); solid(g, x - w / 2, x + w / 2, z - d / 2, z + d / 2, 0.95); };
    const stall = (x, z) => { if (!fitsC(x - 1.2, x + 1.2, z - 0.9, z + 0.9)) return; const g = new THREE.Group(); // market stall: counter + striped awning
      const b = new THREE.Mesh(new RoundedBoxGeometry(2.4, 1.1, 1.8, 2, 0.05), toon(0x5a3a2a)); b.position.y = 0.55; outline(b, 0.03); g.add(b);
      const aw = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.1, 2.2), glowM(NEON[(rnd() * NEON.length) | 0])); aw.position.y = 2.4; aw.rotation.x = 0.12; g.add(aw);
      for (const [px, pz] of [[-1.25, -0.95], [1.25, -0.95], [-1.25, 0.95], [1.25, 0.95]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.07, 2.4, 0.07), ironM); p.position.set(px, 1.2, pz); g.add(p); }
      g.position.set(x, 0, z); solid(g, x - 1.2, x + 1.2, z - 0.9, z + 0.9, 1.15); };
    const lampPost = (x, z) => { if (!fitsC(x - 0.2, x + 0.2, z - 0.2, z + 0.2, 0.3)) return; const g = new THREE.Group(); const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 5.5, 8), ironM); p.position.y = 2.75; g.add(p);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 0.08), ironM); arm.position.set(0.55, 5.45, 0); g.add(arm);
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.25), glowM(0xffe2a8)); l.position.set(1.05, 5.38, 0); g.add(l);
      g.position.set(x, 0, z); g.rotation.y = Math.atan2(-x, -z) + Math.PI / 2; scene.add(g); colliders.push({ minX: x - 0.15, maxX: x + 0.15, minZ: z - 0.15, maxZ: z + 0.15, h: 5.5, mapPiece: true }); };
    const roadPaint = new THREE.MeshBasicMaterial({ color: 0xd8d2b8, transparent: true, opacity: 0.55, depthWrite: false });
    const walkM = toon(0x34323e);
    const dashes = (x0, x1, z0, z1) => { const alongZ = Math.abs(z1 - z0) > Math.abs(x1 - x0), len = alongZ ? Math.abs(z1 - z0) : Math.abs(x1 - x0);
      for (let u = 1; u < len - 1; u += 3) { const m = new THREE.Mesh(new THREE.PlaneGeometry(alongZ ? 0.15 : 1.4, alongZ ? 1.4 : 0.15), roadPaint); m.rotation.x = -Math.PI / 2;
        m.position.set(alongZ ? x0 : Math.min(x0, x1) + u, 0.025, alongZ ? Math.min(z0, z1) + u : z0); scene.add(m); } };
    const crosswalk = (x, z, alongX, len) => { for (let u = -len / 2 + 0.4; u <= len / 2 - 0.4; u += 0.9) { const m = new THREE.Mesh(new THREE.PlaneGeometry(alongX ? 0.45 : 2.6, alongX ? 2.6 : 0.45), roadPaint);
      m.rotation.x = -Math.PI / 2; m.position.set(alongX ? x + u : x, 0.026, alongX ? z : z + u); scene.add(m); } };
    const sidewalk = (x0, x1, z0, z1) => { const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 2.4, 0.06, z1 - z0 + 2.4), walkM); m.position.set((x0 + x1) / 2, 0.03, (z0 + z1) / 2); m.receiveShadow = true; scene.add(m); };
    const city = (id, spec) => { const mk = mark(); seed = spec.seed; cur = [];
      sym((s) => { for (const [x0, x1, z0, z1, h, st] of spec.towers) { const a = [s * x0, s * x1].sort((p, q) => p - q), b = [s * z0, s * z1].sort((p, q) => p - q); tower(a[0], a[1], b[0], b[1], h, st); } });
      for (const L of lots) if (L[0] === 'ok') sidewalk(L[1], L[2], L[3], L[4]);
      sym((s) => spec.props(s));
      if (spec.center) spec.center();
      mapCollect(id, mk); mapReg[id].lots = lots.splice(0); };
    // NEON CROSSING: four-way junction, tower blocks on every corner, alleys behind them
    city('crossing', { seed: 11,
      towers: [[5.5, 13, 6.5, 14, 15, 'brick'], [16.5, 27.4, 12.5, 19, 17, 'glass'], [6, 12.5, 18, 27.4, 12, 'concrete'], [16.5, 27.4, 22.5, 27.4, 9, 'tile'],
        [-13, -5.5, 6.5, 13, 13, 'concrete'], [-27.4, -17, 9, 16, 16, 'brick'], [-27.4, -19, 20, 27.4, 10, 'glass'], [-14, -6.5, 17, 23, 9, 'tile']],
      props: (s) => { car(s * 2.9, s * -11, true); car(s * -2.9, s * -17.5, true); car(s * 11, s * 3.1, false); car(s * -17, s * -3.1, false); car(s * 23, s * -3, false);
        dumpster(s * 14.8, s * -9); dumpster(s * -15.2, s * -19.5); kiosk(s * 8, s * -3.2); planter(s * -9, s * 3, 2.4, 1.2); planter(s * 20.5, s * 3.4, 2.4, 1.2);
        for (const [x, z] of [[5.2, -5.2], [-5.2, -5.2], [5.2, -19], [-14.5, 5.3]]) lampPost(s * x, s * z);
        dashes(0, 0, s * -6.5, s * -26); dashes(s * -6.5, s * -27, 0, 0); crosswalk(0, s * -6, true, 10); crosswalk(s * -6, 0, false, 10); },
      center: () => planter(0, 0, 2.2, 2.2) });
    // BACK ALLEYS: packed blocks, 3-4 m lanes that zig-zag, one small courtyard in the middle
    city('alleys', { seed: 23,
      towers: [[4.5, 10, 3.5, 10, 14, 'brick'], [13.5, 18.5, 1.5, 9, 16, 'concrete'], [23, 27.4, 1.5, 12, 11, 'tile'], [4.5, 9.5, 13.5, 20, 12, 'glass'], [13, 19, 12.5, 18, 15, 'brick'],
        [22.5, 27.4, 15.5, 22, 17, 'concrete'], [9, 15, 22, 27.4, 10, 'tile'], [-9.5, -4.5, 3.5, 9, 13, 'concrete'], [-17, -13, 2, 8, 16, 'glass'], [-27.4, -21, 8.5, 14, 12, 'brick'],
        [-10, -4.5, 12.5, 18.5, 15, 'tile'], [-18, -13.5, 12, 19, 11, 'brick'], [-27.4, -21.5, 17.5, 24, 16, 'glass'], [-17.5, -8.5, 22.5, 27.4, 9, 'concrete']],
      props: (s) => { dumpster(s * 11.8, s * -6); dumpster(s * -20.5, s * -3.5); dumpster(s * 3, s * -16); car(s * -11.5, s * -0.5, false); car(s * 21, s * -13.2, false);
        planter(s * 7, s * -12.4, 1.4, 1.4); kiosk(s * -2.5, s * -11);
        for (const [x, z] of [[11.6, -11], [-11.6, -11], [20.5, -9.5]]) lampPost(s * x, s * z);
        for (const [x, z] of [[2.5, -24], [-6, -21], [16, -21]]) if (fitsC(s * x - 0.7, s * x + 0.7, s * z - 0.7, s * z + 0.7)) addBox(s * x, s * z, 1.4, 1.4, 1.3, 'crate'); },
      center: () => { planter(0, 0, 1.6, 1.6); } });
    // MARKET STREET: a covered shopping street down the middle with stalls, side streets and a plaza at the heart
    city('market', { seed: 37,
      towers: [[4.5, 12, 4, 9, 12, 'tile'], [4.5, 12, 13, 20, 16, 'brick'], [5, 11.5, 23.5, 27.4, 9, 'concrete'], [16, 27.4, 13, 19, 14, 'glass'], [16, 27.4, 22.5, 27.4, 11, 'brick'],
        [-12, -4.5, 4, 9, 11, 'concrete'], [-12, -4.5, 13, 20, 15, 'glass'], [-27.4, -16, 13, 20, 17, 'tile'], [-27.4, -19.5, 3.5, 9, 10, 'brick'], [-11.5, -5, 23.5, 27.4, 9, 'tile']],
      props: (s) => { stall(s * 2, s * -6); stall(s * -2, s * -11); stall(s * 2, s * -15.5); stall(s * -2, s * -20); stall(s * 9, s * -11); stall(s * -18, s * -11);
        car(s * 14, s * -1.8, false); car(s * -22, s * -1.8, false); kiosk(s * 14, s * -22); dumpster(s * 14, s * -14.5); planter(s * 20, s * -10.5, 2.4, 1.2);
        for (const [x, z] of [[4, -11], [-4, -24], [14, -6]]) lampPost(s * x, s * z); dashes(s * -13, s * -27, s * -11, s * -11); },
      center: () => { // plaza fountain: round, waist-high
        if (fitsC(-1.6, 1.6, -1.6, 1.6)) { const g = new THREE.Group(); const b = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.7, 0.85, 24), toon(0x6c6876)); b.position.y = 0.42; outline(b, 0.03); g.add(b);
          const w = new THREE.Mesh(new THREE.CircleGeometry(1.45, 24), glowM(0x2bb8ff)); w.rotation.x = -Math.PI / 2; w.position.y = 0.8; g.add(w);
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 1.6, 10), toon(0x8d8a94)); p.position.y = 1.2; g.add(p); solid(g, -1.6, 1.6, -1.6, 1.6, 0.9); } } });
    // ===== BROADCAST DISTRICT: the big map (112 x 112 m) for TEAM DEATHMATCH and CAPTURE THE FLAG =====
    // What the small maps taught us: three lanes (night-market alley / boulevard / freight yard) so no single sightline owns
    // the map; blocks split by 3-4 m alleys for flanks; waist-high cover every ~8 m on long streets; point symmetry so both
    // teams get the same map; walled studio lots as bases with three ways out. Shared materials keep draw calls low on phones.
    {
      const mk = mark(); BIG_BUILD = true; seed = 101; cur = [];
      const H = BIG_HALF, TEAMC = [0x20e3b2, 0xff2e93], FACE = { x: 40.5, z: H - 2.4, o: 40 };
      const fcache = {}, scache = {}, gcache = {};
      const facadeS = (style, w, h) => { const rx = Math.max(1, Math.round(w / 6)), ry = Math.max(1, Math.round(h / 9)), k = style + rx + 'x' + ry;
        if (!fcache[k]) { const T = facadeTex[style], m = T.map.clone(), e = T.glow.clone(); m.needsUpdate = e.needsUpdate = true; m.repeat.set(rx, ry); e.repeat.copy(m.repeat);
          const mat = toon(0xffffff, m); mat.emissive = new THREE.Color(0xffffff); mat.emissiveMap = e; mat.emissiveIntensity = 0.85; fcache[k] = mat; }
        return fcache[k]; };
      const shopS = (len) => { const r = Math.max(1, Math.round(len / 4)); if (!scache[r]) { const st = shopTex.clone(); st.needsUpdate = true; st.repeat.set(r, 1); scache[r] = new THREE.MeshBasicMaterial({ map: st }); } return scache[r]; };
      const glowS = (c) => gcache[c] || (gcache[c] = new THREE.MeshBasicMaterial({ color: c }));
      const signS = signTex.map((t) => new THREE.MeshBasicMaterial({ map: t }));
      const box2 = (s, x0, x1, z0, z1) => { const a = [s * x0, s * x1].sort((p, q) => p - q), b = [s * z0, s * z1].sort((p, q) => p - q); return [a[0], a[1], b[0], b[1]]; };
      // one city building; only faces that look into the play space get shopfronts, signs and fire escapes
      const bTower = (x0, x1, z0, z1, h, style, m = 0.7) => {
        if (!fitsC(x0, x1, z0, z1, m)) return false;
        const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, g = new THREE.Group();
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), facadeS(style, Math.max(w, d), h)); b.position.y = h / 2; outline(b, 0.05); g.add(b);
        const par = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.5, d + 0.3), trimM); par.position.y = h + 0.1; g.add(par);
        if (rnd() < 0.6) { const ac = new THREE.Mesh(new THREE.BoxGeometry(Math.min(2, w * 0.3), 1, Math.min(1.6, d * 0.3)), metalM); ac.position.set(-w * 0.2, h + 0.8, d * 0.15); g.add(ac); }
        for (const [nx, nz, len] of [[1, 0, d], [-1, 0, d], [0, 1, w], [0, -1, w]]) {
          const fx = nx * (w / 2 + 0.02), fz = nz * (d / 2 + 0.02), ox = cx + fx, oz = cz + fz;
          if (Math.abs(ox) > FACE.x || Math.abs(oz) > FACE.z || (nx && Math.sign(nx) === Math.sign(cx) && Math.abs(cx) > FACE.o) ) continue; // faces nobody can see
          const rotY = nx ? nx * Math.PI / 2 : nz > 0 ? 0 : Math.PI;
          const shop = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.6, 2.6), shopS(len)); shop.position.set(fx, 1.5, fz); shop.rotation.y = rotY; g.add(shop);
          const aw = new THREE.Mesh(new THREE.BoxGeometry(len - 0.4, 0.12, 0.9), glowS(NEON[(rnd() * NEON.length) | 0])); aw.position.set(fx + nx * 0.45, 3.05, fz + nz * 0.45); aw.rotation.y = nx ? Math.PI / 2 : 0; g.add(aw);
          if (rnd() < 0.75) { const sg = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.8), signS[(rnd() * signS.length) | 0]); sg.position.set(fx + nx * 0.03, 3.8, fz + nz * 0.03); sg.rotation.y = rotY; g.add(sg); }
          if (rnd() < 0.4 && h > 9) { const bl = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.2, 1), glowS(NEON[(rnd() * NEON.length) | 0])); const u = (rnd() - 0.5) * (len - 2);
            bl.position.set(fx + nx * 0.6 + (nz ? u : 0), 6 + rnd() * 3, fz + nz * 0.6 + (nx ? u : 0)); bl.rotation.y = nx ? 0 : Math.PI / 2; g.add(bl); }
          if (rnd() < 0.3 && len > 5) { const u = (rnd() - 0.5) * (len - 4);
            for (let y = 4.2; y < Math.min(h - 1, 14); y += 3) { const ln = new THREE.Mesh(new THREE.BoxGeometry(nx ? 1 : 2.4, 0.08, nx ? 2.4 : 1), ironM); ln.position.set(fx + nx * 0.5 + (nz ? u : 0), y, fz + nz * 0.5 + (nx ? u : 0)); g.add(ln);
              const rl = new THREE.Mesh(new THREE.BoxGeometry(nx ? 0.05 : 2.4, 0.9, nx ? 2.4 : 0.05), ironM); rl.position.set(fx + nx * 1 + (nz ? u : 0), y + 0.45, fz + nz * 1 + (nx ? u : 0)); g.add(rl); } }
        }
        g.position.set(cx, 0, cz); solid(g, x0, x1, z0, z1, h); lots.push(['ok', x0, x1, z0, z1]); return true;
      };
      const T = (s, x0, x1, z0, z1, h, st, m) => { const [a, b, c, d] = box2(s, x0, x1, z0, z1); return bTower(a, b, c, d, h, st, m); };
      const wallM = toon(0x34323e), wallTop = toon(0x24222c);
      const wall = (s, x0, x1, z0, z1, h, team) => { const [a, b, c, d] = box2(s, x0, x1, z0, z1); if (!fitsC(a, b, c, d, 0)) return; const g = new THREE.Group();
        const m = new THREE.Mesh(new RoundedBoxGeometry(b - a, h, d - c, 2, 0.06), wallM); m.position.y = h / 2; outline(m, 0.03); g.add(m);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(b - a + 0.1, 0.12, d - c + 0.1), wallTop); cap.position.y = h + 0.04; g.add(cap);
        if (team !== undefined) { const st = new THREE.Mesh(new THREE.BoxGeometry(b - a + 0.04, 0.1, d - c + 0.04), glowS(TEAMC[team])); st.position.y = h * 0.62; g.add(st); }
        g.position.set((a + b) / 2, 0, (c + d) / 2); solid(g, a, b, c, d, h); };
      const P = (s, fn, x, z, ...rest) => fn(s * x, s * z, ...rest);
      const cont = (s, x, z, alongZ, col) => { const w = alongZ ? 2.4 : 6, d = alongZ ? 6 : 2.4, X = s * x, Z = s * z; if (!fitsC(X - w / 2, X + w / 2, Z - d / 2, Z + d / 2)) return; addBox(X, Z, w, d, 2.6, 'container'); };
      const crate = (s, x, z, h = 1.4) => { const X = s * x, Z = s * z; if (fitsC(X - 0.7, X + 0.7, Z - 0.7, Z + 0.7, 0.3)) addBox(X, Z, 1.4, 1.4, h, 'crate'); };
      const barrier = (s, x, z, alongX, len = 3) => { const X = s * x, Z = s * z, w = alongX ? len : 0.9, d = alongX ? 0.9 : len; if (fitsC(X - w / 2, X + w / 2, Z - d / 2, Z + d / 2, 0.4)) addBox(X, Z, w, d, 1.1, 'barrier'); };
      const dock = (s, px0, pz0) => { // a climbable 2.2 m loading dock with rails and a stair run (players can take the high ground)
        const px = s * px0, pz = s * pz0, top = 2.2; if (!fitsC(px - 1.4, px + 1.4, Math.min(pz - 4, pz + 4) - (s > 0 ? 3.5 : 0), Math.max(pz - 4, pz + 4) + (s < 0 ? 3.5 : 0))) return;
        addBox(px, pz, 2.8, 8, top, 'dock');
        for (const sz of [-1, 1]) addBox(px + s * 1.35, pz + sz * 2, 0.15, 3.5, top + 0.95, 'rail', top);
        const path = stairs(px, pz - s * 4, 0, -s, 1.6, 3, top); path.push(new THREE.Vector3(px, top, pz));
        STRUCTS.push({ minX: px - 1.4, maxX: px + 1.4, minZ: pz - 4, maxZ: pz + 4, top, path });
      };
      // a waveform screen (the Warden's feed: no text, just the signal) for the bases and the centre mast
      const waveTex = (col) => canvasTex(256, 96, (g, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#06050c'; g.fillRect(0, 0, w, h);
        g.strokeStyle = col + '55'; g.lineWidth = 1; for (let y = 12; y < h; y += 12) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
        g.strokeStyle = col; g.lineWidth = 3; g.beginPath(); for (let x = 0; x <= w; x += 2) { const a = Math.sin(x * 0.09) * Math.sin(x * 0.023 + 1) * 30 + Math.sin(x * 0.31) * 6; x ? g.lineTo(x, h / 2 + a) : g.moveTo(x, h / 2 + a); } g.stroke(); });
      const waveM = ['#20e3b2', '#ff2e93', '#2bf0ff'].map((c) => new THREE.MeshBasicMaterial({ map: waveTex(c) }));

      sym((s) => {
        const team = s > 0 ? 0 : 1; // s = 1 builds the south half (MINT base), s = -1 mirrors it into the north half (PINK base)
        // --- skyline: tall blocks along both long edges and behind the bases keep the fight inside ---
        for (const [x0, x1, z0, z1, h, st] of [[40, 58, -60, -41, 26, 'glass'], [40, 58, -41, -25, 18, 'brick'], [40, 58, -25, -9, 24, 'concrete'], [40, 58, -9, 9, 16, 'tile'],
          [40, 58, 9, 25, 22, 'brick'], [40, 58, 25, 41, 28, 'glass'], [40, 58, 41, 60, 20, 'concrete'], [24, 40, -60, -53.5, 12, 'brick'], [-40, -24, -60, -53.5, 13, 'tile']]) T(s, x0, x1, z0, z1, h, st, 0);
        // --- the base: a walled studio lot, backdrop building with the team's neon, three ways out ---
        if (T(s, -24, 24, -60, -53.5, 15, 'concrete', 0)) {
          const sb = new THREE.Group(); sb.position.set(0, 0, s * -53.45); sb.rotation.y = s > 0 ? 0 : Math.PI;
          const stripe = new THREE.Mesh(new THREE.BoxGeometry(46, 0.35, 0.12), glowS(TEAMC[team])); stripe.position.y = 5.2; sb.add(stripe);
          const scr = new THREE.Mesh(new THREE.PlaneGeometry(14, 5.2), waveM[team]); scr.position.set(0, 9.4, 0.08); sb.add(scr);
          const fr = new THREE.Mesh(new THREE.BoxGeometry(14.6, 5.8, 0.1), toon(0x14121c)); fr.position.set(0, 9.4, 0.02); sb.add(fr);
          scene.add(sb);
        }
        wall(s, 23.5, 24.5, -53.5, -46, 3.2, team); wall(s, -24.5, -23.5, -53.5, -46, 3.2, team); // side walls (open toward the lanes at z -46..-38.5)
        wall(s, -24.5, -6.2, -39, -38, 2.4, team); wall(s, 6.2, 24.5, -39, -38, 2.4, team); // front wall, 10 m gate in the middle
        for (const gx of [-5.6, 5.6]) { const X = s * gx, Z = s * -38.5; if (fitsC(X - 0.6, X + 0.6, Z - 0.6, Z + 0.6, 0)) { const g = new THREE.Group();
          const p = new THREE.Mesh(new RoundedBoxGeometry(1.2, 5.4, 1.2, 2, 0.08), wallM); p.position.y = 2.7; outline(p, 0.03); g.add(p); g.position.set(X, 0, Z); solid(g, X - 0.6, X + 0.6, Z - 0.6, Z + 0.6, 5.4); } }
        { const arch = new THREE.Group(); const beam = new THREE.Mesh(new THREE.BoxGeometry(12.4, 0.8, 1), wallTop); beam.position.y = 5.6; arch.add(beam);
          const neon = new THREE.Mesh(new THREE.BoxGeometry(12.5, 0.14, 1.04), glowS(TEAMC[team])); neon.position.y = 5.3; arch.add(neon); arch.position.set(0, 0, s * -38.5); scene.add(arch); }
        // inside the lot: the flag pad stays clear, cover around it, guard booths in the corners
        barrier(s, -6.5, -43, true); barrier(s, 6.5, -43, true); barrier(s, -12, -49, false); barrier(s, 12, -49, false);
        P(s, kiosk, -18, -50); P(s, kiosk, 18, -44); crate(s, 19.5, -51); crate(s, 21, -51, 1.1); crate(s, -20.5, -42);
        { const pad = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.6, 40), glowS(TEAMC[team])); pad.rotation.x = -Math.PI / 2; pad.position.set(0, 0.03, s * -47); scene.add(pad);
          const disc = new THREE.Mesh(new THREE.CircleGeometry(2.2, 40), new THREE.MeshBasicMaterial({ color: TEAMC[team], transparent: true, opacity: 0.12, depthWrite: false })); disc.rotation.x = -Math.PI / 2; disc.position.set(0, 0.025, s * -47); scene.add(disc); }
        // --- the boulevard (centre lane): parked cars, a kiosk and planters, long but broken sightlines ---
        P(s, car, 2.9, -31, true); P(s, car, -2.9, -21, true); P(s, kiosk, 0, -13.5); P(s, planter, 0, -33.5, 2.4, 1.2); barrier(s, 2.4, -9, true, 2.6); P(s, planter, -1, -26.5, 1.4, 1.4);
        for (const z of [-34, -24, -14]) { P(s, lampPost, 4.6, z); P(s, lampPost, -4.6, z + 5); }
        dashes(0, 0, s * -37, s * -7); crosswalk(0, s * -36.5, true, 10); crosswalk(0, s * -7.5, true, 10);
        // --- city blocks either side of the boulevard, split by alleys ---
        T(s, 6, 12.5, -36, -25, 13, 'glass'); T(s, 16, 22, -36, -29.5, 10, 'brick');                 // block A + courtyard
        crate(s, 18, -26.5); crate(s, 19.5, -26.5, 1.1); P(s, dumpster, 20, -24.8);
        T(s, 6, 22, -20, -15.5, 15, 'concrete'); T(s, 6, 12.5, -12, -7, 11, 'tile'); T(s, 16, 22, -12, -7, 12, 'brick'); // block B: E-W alley + N-S cut
        P(s, dumpster, 14.2, -9.5);
        T(s, -22, -14, -36, -28, 14, 'tile'); T(s, -10.5, -6, -36, -25, 12, 'concrete');             // block C
        P(s, planter, -18, -25.5, 2.4, 1.2); P(s, kiosk, -13.5, -25.5);
        T(s, -22, -16, -20, -7, 17, 'glass'); T(s, -12, -6, -20, -14.5, 10, 'brick');                // block D + parking lot
        P(s, car, -9, -10, false); crate(s, -13.5, -8.2);
        dashes(s * -22, s * 22, s * -22, s * -22);
        // --- east lane (freight yard): containers to weave between, a climbable dock overlooking the middle street ---
        cont(s, 31, -47, true); cont(s, 36.5, -40, false); cont(s, 27.5, -31, true); cont(s, 35, -24, false); cont(s, 30.5, -14, false); cont(s, 37, -9, true);
        crate(s, 27, -42); crate(s, 28.6, -42, 1.1); crate(s, 34, -33); crate(s, 26.5, -20); crate(s, 38, -17); crate(s, 33.5, -6.5);
        dock(s, 37, -30); barrier(s, 25.5, -50, false);
        // --- west lane (night market): shops crowd the lane, stalls and dumpsters for close fights ---
        T(s, -40, -33, -38, -26, 12, 'brick', 0); T(s, -40, -34, -17, -8, 14, 'tile', 0);
        P(s, stall, -27.5, -45); P(s, stall, -30, -22); P(s, stall, -27, -14); P(s, dumpster, -30.5, -31); P(s, dumpster, -36.5, -20.5);
        P(s, car, -28.5, -34.5, true); crate(s, -37.5, -45); crate(s, -37.5, -43.4, 1.1);
        for (const [x, z] of [[-25.5, -40], [-25.5, -26], [-25.5, -12], [-38.6, -4]]) P(s, lampPost, x, z);
        // --- the cross street through the middle (z -6..6): cars and barriers, wide open in the centre ---
        P(s, car, 12, -2.6, false); P(s, car, -21, -3, false); barrier(s, 6.5, -1.5, false, 2.6); barrier(s, -27, -1, false, 2.6);
        P(s, planter, 27, -2, 2.4, 1.2); crate(s, 34, -1.5); crate(s, 35.5, -2.5, 1.1); P(s, lampPost, 17, -5.2); P(s, lampPost, -33, -5.2);
        dashes(s * -40, s * -4, 0, 0);
      });
      // centre: the broadcast mast (waist-high plinth you can fight around, screens up top, no text)
      if (fitsC(-2.4, 2.4, -2.4, 2.4, 0)) { const g = new THREE.Group();
        const pl = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.6, 1.1, 8), toon(0x3a3846)); pl.position.y = 0.55; outline(pl, 0.03); g.add(pl);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.05, 6, 8).rotateX(Math.PI / 2), glowS(0x2bf0ff)); ring.position.y = 1.1; g.add(ring);
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.65, 13, 8), ironM); mast.position.y = 7.6; outline(mast, 0.03); g.add(mast);
        for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2, sc = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.6), waveM[2]); sc.position.set(Math.sin(a) * 1.25, 10.5, Math.cos(a) * 1.25); sc.rotation.y = a; g.add(sc);
          const bk = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.8, 0.12), toon(0x14121c)); bk.position.set(Math.sin(a) * 1.18, 10.5, Math.cos(a) * 1.18); bk.rotation.y = a; g.add(bk); }
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.25, 10, 8), glowS(0xff2e55)); tip.position.y = 14.3; g.add(tip);
        solid(g, -2.4, 2.4, -2.4, 2.4, 1.1); colliders.push({ minX: -0.6, maxX: 0.6, minZ: -0.6, maxZ: 0.6, h: 14, mapPiece: true }); }
      for (const L of lots) if (L[0] === 'ok' && Math.max(Math.abs(L[1]), Math.abs(L[2])) < 41 && Math.max(Math.abs(L[3]), Math.abs(L[4])) < 54) sidewalk(L[1], L[2], L[3], L[4]);
      lots.length = 0;
      for (const [x0, x1, z0, z1] of [[H, H + 3, -H - 3, H + 3], [-H - 3, -H, -H - 3, H + 3], [-H, H, H, H + 3], [-H, H, -H - 3, -H], [40, H, -H, H], [-H, -40, -H, H]]) colliders.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, h: 60, mapPiece: true }); // hard edge
      BIG_BUILD = false; mapCollect('district', mk); mapReg.district.lots = [];
      // ===== OVERTIME EXPRESSWAY: 144 x 144 m speed map for FLAG RUSH =====
      // Three long avenues each way on a grid, all wide open: boost strips down the middle of each one throw you into a fast
      // slide, launch pads at the crossings send you over the low cover. Waist-high cover (jumpable) breaks up the long
      // sightlines without stopping a run; docks give high ground; every block has an alley so nobody gets boxed in.
      {
        const mk2 = mark(); BIG_BUILD = true; BIG_FIT = RUSH_HALF + 4; seed = 404; cur = []; Object.assign(FACE, { x: RUSH_HALF - 2.5, z: RUSH_HALF - 2.5, o: 99 });
        const R = RUSH_HALF, BOOSTC = 0xffe03a, padStart = BOOST_PADS.length;
        const chevTex = canvasTex(64, 128, (g, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); g.strokeStyle = '#fff'; g.lineWidth = 9; g.lineCap = 'round';
          for (const y of [26, 64, 102]) { g.beginPath(); g.moveTo(12, y + 14); g.lineTo(w / 2, y - 10); g.lineTo(w - 12, y + 14); g.stroke(); } });
        const chevM = new THREE.MeshBasicMaterial({ map: chevTex, color: BOOSTC, transparent: true, opacity: 0.85, depthWrite: false });
        const edgeM = new THREE.MeshBasicMaterial({ color: BOOSTC });
        // a boost strip on the ground (both ways: it boosts whichever way you are already going along it)
        const strip = (cx, cz, len, alongZ) => { const w = 2.4, x0 = cx - (alongZ ? w / 2 : len / 2), x1 = cx + (alongZ ? w / 2 : len / 2), z0 = cz - (alongZ ? len / 2 : w / 2), z1 = cz + (alongZ ? len / 2 : w / 2);
          const t = chevTex.clone(); t.needsUpdate = true; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, Math.round(len / 2.6));
          const m = new THREE.Mesh(new THREE.PlaneGeometry(w, len), chevM.clone()); m.material.map = t; m.rotation.x = -Math.PI / 2; if (!alongZ) m.rotation.z = Math.PI / 2; m.position.set(cx, 0.04, cz); scene.add(m);
          for (const sd of [-1, 1]) { const e = new THREE.Mesh(new THREE.BoxGeometry(alongZ ? 0.12 : len, 0.03, alongZ ? len : 0.12), edgeM); e.position.set(cx + (alongZ ? sd * w / 2 : 0), 0.04, cz + (alongZ ? 0 : sd * w / 2)); scene.add(e); }
          BOOST_PADS.push({ x0, x1, z0, z1, kind: 'strip', axis: alongZ ? 'z' : 'x' }); };
        // a launch pad: a glowing ring that throws you up and forward (clears the waist-high cover and cars)
        const launch = (cx, cz) => { if (!fitsC(cx - 1.6, cx + 1.6, cz - 1.6, cz + 1.6, 0.3)) return; const g = new THREE.Group();
          const b = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.65, 0.16, 24), toon(0x2a2834)); b.position.y = 0.08; g.add(b);
          const r = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.35, 24), edgeM); r.rotation.x = -Math.PI / 2; r.position.y = 0.17; g.add(r);
          const c = new THREE.Mesh(new THREE.CircleGeometry(0.6, 20), new THREE.MeshBasicMaterial({ color: 0x2bf0ff })); c.rotation.x = -Math.PI / 2; c.position.y = 0.17; g.add(c);
          g.position.set(cx, 0, cz); scene.add(g); BOOST_PADS.push({ x0: cx - 1.4, x1: cx + 1.4, z0: cz - 1.4, z1: cz + 1.4, kind: 'jump' }); };
        // a long street (32 m wide, 240 m long): a pure movement course, buildings wall it in on both sides.
        // The layout below is drawn for a 66 m half-run and stretched to fit (K along the street, Q across it).
        const W = RUSH_W, K = (R - 6) / 66, Q = W / 11; FACE.x = W + 8;
        sym((s) => {
          const X = (x) => s * x * Q, Z = (z) => s * z * K, x_ = (x) => x * Q, z_ = (z) => z * K;
          // --- walls of the course: building rows on both sides, different heights; the far end is closed ---
          for (const [z0, z1, h, st] of [[-66, -56, 22, 'glass'], [-56, -43, 14, 'brick'], [-43, -30, 19, 'concrete'], [-30, -17, 12, 'tile'], [-17, 0, 24, 'glass']]) T(s, W, W + 19, z0 === -66 ? -R : z_(z0), z_(z1), h, st, 0);
          for (const [z0, z1, h, st] of [[-66, -60, 18, 'concrete'], [-60, -47, 25, 'tile'], [-47, -38, 11, 'brick'], [-38, -21, 20, 'glass'], [-21, 0, 15, 'brick']]) T(s, -W - 19, -W, z0 === -66 ? -R : z_(z0), z_(z1), h, st, 0);
          T(s, -W, W, -R, -R + 6, 16, 'concrete', 0);
          // --- the run, from the back wall to the middle: boost strips, low cover to hop, things to climb ---
          strip(0, Z(-55), 18 * K, true); strip(X(-6), Z(-24), 18 * K, true); strip(X(6), Z(-10), 12 * K, true); strip(X(7), Z(-40), 14 * K, true); strip(X(-7), Z(-46), 10 * K, true);
          for (const [x, z, l] of [[-6, -62, 3], [6, -58, 3], [0, -44, 4], [-7.5, -36, 3], [3, -14, 3], [-3, -52, 3], [8, -26, 3], [-8, -6, 3]]) barrier(s, x_(x), z_(z), true, l);
          P(s, car, x_(6.5), z_(-46), true); cont(s, x_(-6), z_(-48), true); cont(s, x_(7), z_(-31), true); dock(s, x_(7.5), z_(-20)); dock(s, x_(-8), z_(-60)); cont(s, x_(-3), z_(-22), false);
          crate(s, x_(2), z_(-34)); crate(s, x_(2) + 1.4, z_(-34), 1.1); crate(s, x_(-3), z_(-4)); crate(s, x_(9), z_(-50)); P(s, car, x_(-7), z_(-16), true);
          P(s, planter, x_(-2), z_(-27), 1.6, 1.6); P(s, dumpster, -W + 1.5, z_(-12));
          for (const [x, z] of [[0, -38], [-6, -58], [-2, -14], [5, -52], [-5, -30]]) launch(X(x), Z(z));
          for (let z = -62; z < 0; z += 12) { P(s, lampPost, W - 0.8, z_(z)); P(s, lampPost, -W + 0.8, z_(z + 6)); }
          dashes(0, 0, Z(-64), Z(-8));
          const sz0 = Math.min(0, -s * (R - 6)), sz1 = Math.max(0, -s * (R - 6)); sidewalk(Math.min(s * (W - 0.6), s * (W - 0.1)), Math.max(s * (W - 0.6), s * (W - 0.1)), sz0, sz1); sidewalk(Math.min(s * (-W + 0.1), s * (-W + 0.6)), Math.max(s * (-W + 0.1), s * (-W + 0.6)), sz0, sz1);
        });
        // centre: a low round plinth with a launch pad on each side
        P(1, planter, 0, 0, 3.2, 3.2); launch(0, 7.5); launch(0, -7.5); crosswalk(0, -8, true, 2 * W - 2); crosswalk(0, 8, true, 2 * W - 2);
        colliders.push({ minX: W + 18, maxX: R + 3, minZ: -R - 3, maxZ: R + 3, h: 60, mapPiece: true }, { minX: -R - 3, maxX: -W - 18, minZ: -R - 3, maxZ: R + 3, h: 60, mapPiece: true }); // solid behind the rows
        lots.length = 0;
        for (const [x0, x1, z0, z1] of [[R, R + 3, -R - 3, R + 3], [-R - 3, -R, -R - 3, R + 3], [-R, R, R, R + 3], [-R, R, -R - 3, -R]]) colliders.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, h: 60, mapPiece: true }); // hard edge
        BIG_BUILD = false; BIG_FIT = 62; mapCollect('expressway', mk2); mapReg.expressway.lots = []; mapReg.expressway.pads = BOOST_PADS.slice(padStart);
      }
    }
  }
  for (const id of Object.keys(mapReg)) for (const c of mapReg[id].colliders) c.mapPiece = true;
}
let curMap = 'yard';
const _mapCols = new Set(), _mapSols = new Set(), _mapSts = new Set();
for (const r of Object.values(mapReg)) { r.colliders.forEach((c) => _mapCols.add(c)); r.solids.forEach((c) => _mapSols.add(c)); r.structs.forEach((c) => _mapSts.add(c)); }
// The big map is wider than the stadium: while it is up, the stadium shell (outer walls, stands, rigs, shared clutter)
// is hidden and its colliders are taken out. Meshes that hold lights are hidden piece by piece so the light count never changes.
const shell = { ready: false, group: null, meshes: [], cols: [], sols: [], on: true };
function shellSet(on) {
  if (!shell.ready) {
    shell.ready = true; shell.group = new THREE.Group(); shell.group.userData.shell = true;
    const groups = new Set(Object.values(mapReg).map((r) => r.group)), fxSet = new Set(fx.map((f) => f.obj));
    const skip = new Set([camera, ground, botMesh, playerMesh, botBar, ...(typeof MATE !== 'undefined' ? [MATE.mesh] : [])]);
    for (const o of [...scene.children]) {
      if (groups.has(o) || skip.has(o) || fxSet.has(o) || o.isLight || !o.visible || o.userData.dynamic || o.userData.squad) continue;
      let lit = false; o.traverse((c) => { if (c.isLight) lit = true; });
      if (lit) o.traverse((c) => { if (c.isMesh && c.visible) shell.meshes.push(c); }); else shell.group.add(o);
    }
    scene.add(shell.group);
    shell.cols = colliders.filter((c) => !_mapCols.has(c)); shell.sols = solids.filter((s) => !_mapSols.has(s));
  }
  if (shell.on === on) return; shell.on = on;
  shell.group.visible = on; for (const m of shell.meshes) m.visible = on;
  const cs = new Set(shell.cols), ss = new Set(shell.sols);
  const rest = (arr, set, add) => { const keep = arr.filter((x) => !set.has(x)); arr.length = 0; arr.push(...(add ? [...set] : []), ...keep); };
  rest(colliders, cs, on); rest(solids, ss, on);
}
function setMap(id) {
  if (!mapReg[id]) id = 'yard'; curMap = id;
  const big = !!MAPS[id].big; if (big || shell.ready) shellSet(!big); ARENA = MAPS[id].half || ARENA_STD;
  const keep = (arr, set, add) => { const base = arr.filter((x) => !set.has(x)); arr.length = 0; arr.push(...base, ...add); };
  keep(colliders, _mapCols, mapReg[id].colliders); keep(solids, _mapSols, mapReg[id].solids); keep(STRUCTS, _mapSts, mapReg[id].structs);
  for (const [k, r] of Object.entries(mapReg)) r.group.visible = k === id;
  const M = MAPS[id].mood;
  scene.background.set(M.bg); scene.fog.color.set(M.fog); scene.fog.near = M.fogNear || 38; scene.fog.far = M.fogFar || 92;
  if (!big) { sun.position.set(6, 30, 4); sun.target.position.set(0, 0, 0); sun.target.updateMatrixWorld(); }
  const hemi = scene.children.find((o) => o.isHemisphereLight); if (hemi) { hemi.color.set(M.hemi[0]); hemi.groundColor.set(M.hemi[1]); }
  sun.color.set(M.sun); ground.material.color.set(M.ground);
  stadium.spots.forEach((sp, i) => { const [col, x, z] = M.pools[(i * (IS_TOUCH ? 2 : 1)) % M.pools.length]; sp.spot.color.set(col); sp.beam.material.color.set(col); sp.lens.material.color.set(col); sp.fixed?.set(x, 0, z); });
  rebuildWaypoints();
}
function pickMap(mode) { // the map picked in the lobby, or random every match (never the same one twice in a row)
  const team = !!MODES[mode || match.mode || modeId]?.team; // team modes play on any map; the big map is only for them
  const want = (() => { try { return localStorage.getItem('deadair.mapPick'); } catch (e) { return null; } })();
  if (want && MAPS[want] && (team || !MAPS[want].big)) return want;
  if (MODES[mode || match.mode || modeId]?.team === 'rush') return 'expressway'; // FLAG RUSH: the speed map unless you picked another
  let last = null; try { last = localStorage.getItem('deadair.lastMap'); } catch (e) { /* storage unavailable */ }
  const ids = Object.keys(MAPS).filter((k) => k !== last && (team || !MAPS[k].big) && !MAPS[k].rush), id = ids[(Math.random() * ids.length) | 0];
  try { localStorage.setItem('deadair.lastMap', id); } catch (e) { /* storage unavailable */ }
  return id;
}
ground.userData.dynamic = true; // tinted per map
const waypoints = [];
function rebuildWaypoints() {
waypoints.length = 0;
for (let x = -ARENA + 1.5; x <= ARENA - 1.5; x += 2) for (let z = -ARENA + 1.5; z <= ARENA - 1.5; z += 2) {
  const p = new THREE.Vector3(x, 0, z), q = p.clone(); resolveCircle(q, 0.9);
  if (q.distanceToSquared(p) < 1e-6) waypoints.push(p);
}
for (const S of STRUCTS) for (let x = S.minX + 0.6; x <= S.maxX - 0.5; x += 1.2) for (let z = S.minZ + 0.6; z <= S.maxZ - 0.5; z += 1.2) { // high-ground spots
  const p = new THREE.Vector3(x, S.top, z), q = p.clone(); resolveCircle(q, 0.5, 0.05);
  if (q.distanceToSquared(p) < 1e-6 && groundAt(x, z, S.top + 0.01) >= S.top - 0.01) { p.st = S; waypoints.push(p); }
}
}
setMap('yard');

function resetRound() {
  deathTv(false); player.leanA = 0; bot.leanA = 0; bot.leans = 0; player.meleeT = 0; player.meleeSwing = 0; bot.meleeCd = 0;
  if (match.state !== 'menu') restorePrimary();
  let flip = match.round % 2 === 0; // swap sides each round
  if (NET.on && !NET.host && !coop()) flip = !flip; // online: the guest starts where the host's rival stands
  const ps = SPAWNS[flip ? 1 : 0], bs = SPAWNS[flip ? 0 : 1];
  Object.assign(player, { hp: MAX_HP, ammo: magSize(), orbChain: 0, tether: 0, tetherOff: 0, railCharge: 0, slugRun: 0, reload: 0, cd: 0, vy: 0, yaw: ps.yaw, pitch: 0, recoil: 0 });
  if (nadesReady) { player.nades = NADE_COUNT; bot.nades = NADE_COUNT; bot.nadeCd = 4; clearNades(); }
  if (match.round === 1 || !MODE().waves) { player.stims = STIM.count; } player.stimJab = 0; player.stimHeal = 0; bot.stims = STIM.count; bot.stimHeal = 0; bot.stimCd = 0; // STIM PACKS
  player.pos.set(ps.x + (NET.on && coop() ? (NET.host ? -1.5 : 1.5) : 0), 0, ps.z); player.vel.set(0, 0, 0); player.down = false; player.ground = 0; player.camY = null; player.air = false;
  bot.hp = MAX_HP; bot.dead = false; bot.climb = null; bot.airV = null; bot.wallJumps = 0; bot.pos.set(bs.x, 0, bs.z); bot.yaw = bs.yaw === 0 ? Math.PI : 0;
  bot.target = null; bot.seeTime = 0; bot.cd = 0.5; bot.lastSeen = null;
  clearProjs();
  Object.assign(bot, { baseY: 0, blind: 0, tag: 0, glued: 0, stun: 0, kb: new THREE.Vector3(), ammo: botMag(), reload: 0, mode: 'hunt', think: 0, unseenT: 0, brave: Math.random(), burst: 0, vy: 0, hop: 0, slide: 0, slideJ: false, airV: null });
  botMesh.rotation.set(0, bot.yaw, 0); botMesh.visible = true; bot.death = null; player.death = null;
  resetPose(botMesh); resetPose(playerMesh); clearBlood(); clearCorpses();
  for (let i = fx.length - 1; i >= 0; i--) if (fx[i].grow) fx.splice(i, 1);
  match.state = 'countdown'; match.lowYou = match.lowBot = false; match.quiet = 0; match.stalled = match.sd10 = match.sd3 = match.wasLow = match.timeout = false; match.clock = MODE().clock; match.sd = false; player.hp = pMax(); bot.hp = MODE().hp; player.hurtT = 0; document.body.classList.remove('deadair');
  if (MODE().waves && match.nextWave) {
    match.nextWave = false; rollRival(); bot.diff = DIFF[stepDiff(match.baseDiff || 'normal', Math.floor((match.round - 1) / 3))];
    player.hp = match.carry ?? pMax();
  }
  const n = match.round;
  if (n > 1 && MODE().waves) {
    match.timer = 4;
    match.intro = [{ t: 3.9, b: rival.name, say: 'pink', team: 'pink', hype: 0.4 }];
  } else if (n === 1) {
    // fight-night intro: one red-vs-blue name card while the Warden calls both corners, then the bare count
    match.fn = caster.voice ? fnBuild(NET.on ? 8.6 : 99) : null;
    match.timer = NET.on ? 12 : match.fn ? Math.min(18, match.fn.duration + 3.2) : 7;
    match.intro = [{ t: match.timer - 0.05, b: `<span class="fn-red">${escH(F().name)}</span> <i class="fn-vs">VS</i> <span class="fn-blue">${escH(rival.name)}</span>`, fn: true, hype: 0.5 }];
  } else {
    match.timer = 4;
    match.intro = [{ t: 3.9, say: n >= 3 ? 'final' : 'round2', hype: 0.4 }];
  }
  document.body.classList.toggle('dronehunt', !!MODE().drones && match.state !== 'menu');
  if (MODE().drones && match.state !== 'menu') { // DRONE HUNT: no convict rival; a short count-in, then the swarms
    swarmReset(); match.timer = Math.max(5, (clipBuf.mo_drones?.duration || 0) + 2.6);
    match.intro = [{ t: match.timer - 0.1, b: 'DRONE HUNT', hype: 0.5 }];
  }
  if (MODES[match.mode]?.team && match.state !== 'menu') { // TEAM MODES: one long match on the big map, a short count-in
    match.timer = Math.max(6, (clipBuf[MODE_OPENER[match.mode]]?.duration || 0) + 3); match.intro = [{ t: match.timer - 0.1, b: MODE().name, sub: `${sqRush() ? 'FREE FOR ALL' : 'MINT VS PINK'} · ${sqRule().label}`, hype: 0.5, team: 'mint' }, { t: 3.4, b: '' }];
    sqStart();
  }
  if (NET.on) { NET.botHp = bot.hp; NET.tgt = null; }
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
  $('record').textContent = parts.length ? 'Your record vs the cellblock (W–L): ' + parts.join(' · ') : 'No matches played yet';
}
function renderBoard() {
  const acc = (s) => (s.shots ? Math.round((s.hits / s.shots) * 100) : 0) + '%';
  const row = (name, cls, wins, s) => `<tr class="${cls}"><td>${name}</td><td>${wins}</td><td>${s.kills}</td><td>${Math.round(s.dmg)}</td><td>${acc(s)}</td><td>${s.heads}</td></tr>`;
  $('boardBody').innerHTML = row(F().name, 'you', match.you, stats.you) + row(rival.name, 'bot', match.bot, stats.bot);
  $('boardRound').textContent = match.state === 'matchEnd' ? 'FINAL' : `ROUND ${match.round} · ${stats.diff.toUpperCase()}`;
}
function setBoard(on) { if (on) renderBoard(); $('board').classList.toggle('hidden', !on); }


// ---------- Random rival: a new AI convict (look, name, gear) every match ----------
const rival = { name: 'VOLT', tag: 'INMATE #0001 · GRID SABOTAGE', css: ['#ff2e93', '#14101e', '#ffe03a'] };
function rollRival() {
  if (NET.on && !coop()) { netDressRival(); return; } // online duel: the rival is your friend's convict
  if (NET.on && coop() && !NET.host) { if (NET.erival) coopApplyRival(NET.erival); return; } // co-op guest: the host picks the enemies
  let f, name;
  const presets = Object.keys(FIGHTERS).filter((id) => id !== 'custom' && id !== fighterId);
  const mine = roster.filter((e) => !(fighterId === 'custom' && e.id === rosterSlot)); // your own convicts, never the one you're playing
  let w = null; rival.mine = false;
  const r0 = Math.random();
  if (r0 < 0.3 && mine.length) { const e = pick(mine); f = customFighter(JSON.parse(JSON.stringify(e.c))); name = f.name; w = WEAPONS[e.w] ? e.w : null; rival.mine = true; }
  else if (r0 < 0.55 && presets.length) { f = FIGHTERS[pick(presets)]; name = f.name; }
  else { // a fresh convict off the intake belt
    const keep = JSON.stringify(custom); randomizeBuild();
    const c = JSON.parse(JSON.stringify(custom)); Object.keys(custom).forEach((k) => delete custom[k]); Object.assign(custom, JSON.parse(keep));
    c.inmate = String(1000 + Math.floor(Math.random() * 8999)); f = customFighter(c); name = c.name;
  }
  w = w || pick(GEAR_ORDER);
  Object.assign(rival, { name, tag: rival.mine ? `YOUR CONVICT · ${f.tag}` : f.tag, css: f.css, kind: f.kind });
  rival.f = f; if (MODE().gungame) w = GG[Math.min(GG.length - 1, match.bot || 0)];
  dressBot(w);
  $('botName').textContent = rival.name; $('score').style.setProperty('--bot', rival.css[2]);
  coopSendRival();
}
function dressBot(w) { // (re)build the rival's body holding weapon w
  bot.gun = WEAPONS[w] ? w : null; // its magazine and reload follow the gun it carries
  bot.style = pickBotStyle(bot.gun); // careful / balanced / rusher, led by the gun
  const f = rival.f; if (!f) return;
  const rg = RIG.ready ? makeRig(f, { weapon: WEAPONS[w].model, clip: 'Idle' }) : null;
  const r = rg ? null : makeRival({ ...f.look, kind: f.kind, extras: f.extras, weapon: WEAPONS[w].model, rim: 0xffc0e0 });
  const oldBody = [...botMesh.children]; botMesh.clear(); for (const c of oldBody) c.userData?.mixer?.stopAllAction(); if (rg) botMesh.add(rg); else while (r.children.length) botMesh.add(r.children[0]);
  for (const k of Object.keys(botMesh.userData)) delete botMesh.userData[k]; if (rg) botMesh.userData.rigBody = rg; else Object.assign(botMesh.userData, r.userData);
  rival.w = w;
  bot.anim = {};
  freeTree(...oldBody); // after the new body is in, so the parts both share stay uploaded
}
// GUN GAME: the game hands out the weapons; the convict's own loadout is put back after the match
function ggArmPlayer() {
  weaponId = GG[Math.min(GG.length - 1, match.you)]; applyLoadout();
  Object.assign(player, { ammo: magSize(), reload: 0, cd: 0.25, orbChain: 0, tether: 0, tetherOff: 0, railCharge: 0, slugRun: 0 });
  updateGG();
}
function ggRestore() { if (match.ggSaved !== undefined) { weaponId = match.ggSaved; match.ggSaved = undefined; applyLoadout(); } }
function mapToast() {
  const el = $('mapToast'), M = MAPS[match.map || curMap]; if (!el || !M) return;
  el.innerHTML = `<small>TONIGHT'S ARENA</small><b>${M.name}</b><span>${M.tag}</span>`; el.classList.remove('hidden');
  clearTimeout(mapToast.t); mapToast.t = setTimeout(() => el.classList.add('hidden'), 4200);
}
function updateGG() {
  const el = $('ggHud'); if (!el) return;
  if (!MODE().gungame || match.state === 'menu') { el.classList.add('hidden'); return; }
  const row = (who, n) => { const i = Math.min(GG.length - 1, n), left = GG.length - n; return `<span class="${who}"><em>${who === 'you' ? 'YOU' : rival.name}</em><b>${WEAPONS[GG[i]].name}</b><small>${left <= 0 ? 'DONE' : left === 1 ? 'LAST WEAPON' : `${left} LEFT`}</small></span>`; };
  el.innerHTML = row('you', match.you) + row('bot', match.bot); el.classList.remove('hidden');
}
function ggRespawnPlayer() { // you dropped: back in at the spawn farthest from the rival, same weapon
  let best = SPAWNS[0], bd = -1; for (const sp of SPAWNS) { const d = Math.hypot(sp.x - bot.pos.x, sp.z - bot.pos.z); if (d > bd) { bd = d; best = sp; } }
  player.pos.set(best.x, 0, best.z); player.vel.set(0, 0, 0); player.yaw = best.yaw; player.pitch = 0; player.air = false; player.camY = null; player.death = null;
  player.hp = pMax(); player.hurtT = 0; Object.assign(player, { ammo: magSize(), reload: 0, cd: 0.4 });
  resetPose(playerMesh);
}
function waveScale() { // ENDLESS WAVES: every rival a bit tougher than the last (capped so high scores stay reachable)
  const k = MODE().waves ? match.round - 1 : 0;
  bot.waveK = Math.min(1.5, 1 + 0.04 * k); bot.hp = Math.round(MODE().hp * Math.min(1.7, 1 + 0.06 * k));
}
function spawnNextWave() { // ENDLESS WAVES: fresh rival, far from you and out of sight (GUN GAME: same rival respawns)
  if (bot.death) leaveCorpse(botMesh); // the old body stays down
  if (NET.on && !coop()) { // online GUN GAME: your friend respawns on their side; just bring the body back
    Object.assign(bot, { hp: MODE().hp, dead: false, death: null }); NET.botHp = bot.hp; NET.tgt = null; resetPose(botMesh); botMesh.visible = true; botMesh.rotation.set(0, bot.yaw, 0); match.lowBot = false; return;
  }
  if (!MODE().gungame) rollRival(); bot.diff = DIFF[stepDiff(match.baseDiff || 'normal', Math.floor((match.round - 1) / 3))];
  const pAim = playerAimPoint(); let best = null, bs = Infinity;
  for (let i = 0; i < 80; i++) { const w = waypoints[(Math.random() * waypoints.length) | 0], d = w.distanceTo(player.pos); if (d < 12) continue; const sc = -d * 0.3 + (seesFrom(w, pAim) ? 20 : 0); if (sc < bs) { bs = sc; best = w; } }
  bot.pos.set(best ? best.x : -player.pos.x, best ? best.y : 0, best ? best.z : -player.pos.z);
  bot.nades = NADE_COUNT; bot.nadeCd = 5; bot.nadeType = oneOf(NADE_ORDER);
  Object.assign(bot, { baseY: bot.pos.y, vy: 0, hop: 0, hp: MODE().hp, dead: false, death: null, target: null, seeTime: 0, cd: 0.6, lastSeen: player.pos.clone(), blind: 0, tag: 0, glued: 0, stun: 0, corrode: 0, kb: new THREE.Vector3(), ammo: botMag(), reload: 0, mode: 'hunt', think: 0, unseenT: 0, brave: Math.random(), burst: 0, vy: 0, hop: 0, exposedT: 0, slide: 0, slideJ: false, airV: null });
  bot.yaw = Math.atan2(player.pos.x - bot.pos.x, player.pos.z - bot.pos.z); resetPose(botMesh); botMesh.rotation.set(0, bot.yaw, 0); botMesh.visible = true;
  match.lowBot = false;
  if (MODE().gungame) { bot.diff = DIFF[match.baseDiff || 'normal']; bot.waveK = 1; return; }
  waveScale(); coopSendRival(); wavesIntroCall();
  banner(rival.name); hype(0.5, 'pink'); sfx('boom', 0.8);
  setTimeout(() => { if (match.state === 'playing' && MODE().waves) banner(''); }, 1600);
}
function startMatch(diff, mode = 'duel') {
  if (!RIG.done) { RIG.queued = () => startMatch(diff, mode); return; } // never start on the placeholder bodies
  match.announced = !caster.voice; // the Warden's opening line plays once per match, in the first countdown
  match.firstBlood = false; match.post = false; $('postMatch').classList.add('hidden');
  match.mode = MODES[mode] ? mode : 'duel';
  $('bug').textContent = `● LIVE // MODE: ${MODES[match.mode].name}`;
  $('youName').textContent = F().name; $('score').style.setProperty('--you', F().css[0]);
  rollRival(); BL.abort(); // a round left half-way never counts
  lockPointer(); // first, while the tap still counts as a user gesture
  if (MODES[match.mode].tourney) diff = stepDiff(DIFF[diff] ? diff : 'normal', tour.stage);
  bot.diff = DIFF[diff] || DIFF.normal; match.baseDiff = DIFF[diff] ? diff : 'normal'; match.nextWave = false;
  stats.you = blank(); stats.bot = blank(); stats.diff = DIFF[diff] ? diff : 'normal';
  setBoard(false);
  match.you = 0; match.bot = 0; match.round = 1; match.snap = blank(); match.respawnT = 0;
  if (!match.keepMap) { match.map = pickMap(); setMap(match.map); } match.keepMap = false; mapToast(); mlogStart();
  lockView(NET.on ? match.netView : undefined); match.netView = undefined; // camera locked for the whole match
  ggRestore(); if (MODES[match.mode].gungame) { match.ggSaved = weaponId; ggArmPlayer(); dressBot(GG[0]); }
  updateGG();
  hud.menu.classList.add('hidden'); hud.hud.classList.remove('hidden');
  document.body.classList.add('ingame'); if (IS_TOUCH) $('touch').classList.remove('hidden');
  paused = false;
  actx = initAudio(); if (actx) loadVoice(); stopVoice(); warden.on = 0; caster.talk = 0;
  resetRound();
}
// ---------- Background weapon stats, per player preset (saved convict or preset fighter) ----------
const WSTAT_KEY = 'deadair.wstats';
const loadNum = (k) => { try { return +localStorage.getItem(k) || 0; } catch (e) { return 0; } };
const saveNum = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) { /* storage unavailable */ } };
let trackStats = true; try { trackStats = localStorage.getItem('deadair.trackStats') !== 'off'; } catch (e) { /* storage unavailable */ }
const profKey = () => (fighterId === 'custom' ? 'c:' + (rosterSlot || 'unsaved') : 'p:' + fighterId);
function loadWStats() { try { return JSON.parse(localStorage.getItem(WSTAT_KEY) || '{}') || {}; } catch (e) { return {}; } }
function saveWStats(r) { try { localStorage.setItem(WSTAT_KEY, JSON.stringify(r)); } catch (e) { /* storage unavailable */ } }
function wRec(r, key, w) { r[key] = r[key] || {}; return (r[key][w] = r[key][w] || { shots: 0, hits: 0, dmg: 0, heads: 0, kills: 0, deaths: 0, rounds: 0, roundsWon: 0, matches: 0, matchWins: 0 }); }
function commitRound(won) {
  const snap = match.snap || blank(), cur = stats.you; match.snap = { ...cur };
  { const d = {}; for (const k of ['shots', 'hits', 'dmg', 'heads', 'kills']) d[k] = Math.max(0, (cur[k] || 0) - (snap[k] || 0)); mlogWeapon(wid(), d, won); }
  if (!trackStats) return;
  const r = loadWStats(), x = wRec(r, profKey(), wid());
  for (const k of ['shots', 'hits', 'dmg', 'heads', 'kills']) x[k] += Math.max(0, (cur[k] || 0) - (snap[k] || 0));
  x.rounds++; if (won) x.roundsWon++; else x.deaths++;
  saveWStats(r);
}
// ---------- HIGH SCORES: top 10 per game mode, saved on this device ----------
const HS_KEY = 'deadair.hiscores', HS_MAX = 10, DIFF_MUL = { easy: 1, normal: 1.5, hard: 2 };
function loadHS() { try { const r = JSON.parse(localStorage.getItem(HS_KEY) || '{}'); return r && typeof r === 'object' ? r : {}; } catch (e) { return {}; } }
function matchPoints(won) { // damage + 50 per headshot + rounds/waves + a win bonus, times the rival difficulty
  const s = stats.you, m = MODE(); let pts = (s.dmg || 0) + (s.heads || 0) * 50;
  if (m.waves) pts += match.you * 500; else if (m.tourney) pts += match.you * 300 + (won ? 1500 : 0); else pts += match.you * 500 + (won ? 1000 : 0);
  return Math.round(pts * (DIFF_MUL[match.baseDiff] || 1));
}
function recordHS(mode, score, detail) {
  const all = loadHS(), list = Array.isArray(all[mode]) ? all[mode] : [];
  const e = { s: score, n: F().name, k: F().kind, d: detail, diff: (match.baseDiff || 'normal').toUpperCase(), t: Date.now() };
  list.push(e); list.sort((a, b) => b.s - a.s); all[mode] = list.slice(0, HS_MAX);
  try { localStorage.setItem(HS_KEY, JSON.stringify(all)); } catch (x) { /* storage unavailable */ }
  const rank = all[mode].indexOf(e) + 1; match.hs = { score, rank }; return rank;
}
function scoreMatch(won) { // called once when a duel, a waves run or a tournament run is over
  match.hs = null; if (NET.on) return 0; const m = MODE();
  if (m.team) return recordHS(match.mode, Math.round(SQ.youK * 100 + (SQ.youCaps || 0) * 500 + stats.you.dmg + (won ? 1000 : 0)), `${won ? 'WON' : 'LOST'} ${SQ.score[0]}–${SQ.score[1]} · ${SQ.youK} KILLS`);
  if (m.drones) return recordHS('drones', swarm.pts, `WAVE ${swarm.wave} · ${swarm.kills} DRONES · BEST x${swarm.best}`);
  if (m.waves) return recordHS('waves', matchPoints(false), `${match.you} WAVE${match.you === 1 ? '' : 'S'}`);
  if (m.tourney) {
    tour.pts = (tour.pts || 0) + matchPoints(won);
    if (won && tour.stage < 2) { match.hs = { score: tour.pts, rank: 0, running: true }; return 0; }
    const pts = tour.pts; tour.pts = 0;
    return recordHS('tourney', pts, won ? 'CHAMPION' : `OUT IN ${STAGES[tour.stage]}`);
  }
  if (m.gungame) return recordHS('gungame', matchPoints(won), `${won ? 'WON' : 'LOST'} ${match.you}–${match.bot} vs ${rival.name}`);
  return recordHS('duel', matchPoints(won), `${won ? 'WON' : 'LOST'} ${match.you}–${match.bot} vs ${rival.name}`);
}
const hsCur = { mode: null };
function renderHS(mode = hsCur.mode || modeId) {
  hsCur.mode = mode; const list = loadHS()[mode] || [];
  $('hsTabs').innerHTML = Object.entries(MODES).map(([id, m]) => `<button type="button" data-id="${id}" class="${id === mode ? 'on' : ''}" style="--c:${m.color}">${m.name}</button>`).join('');
  $('hsTabs').querySelectorAll('button').forEach((b) => b.onclick = () => { uiSound('click'); renderHS(b.dataset.id); });
  $('hsList').innerHTML = list.length ? `<table><thead><tr><th>#</th><th>SCORE</th><th>CONVICT</th><th>RESULT</th><th>LEVEL</th><th>DATE</th></tr></thead><tbody>` +
    list.map((e, i) => `<tr class="${match.hs && match.hs.rank === i + 1 && hsCur.fresh === mode ? 'new' : ''}"><td>${i + 1}</td><td><b>${e.s.toLocaleString('en-US')}</b></td><td>${e.n}<small>${(e.k || '').toUpperCase()}</small></td><td>${e.d}</td><td>${e.diff}</td><td>${new Date(e.t).toLocaleDateString()}</td></tr>`).join('') + `</tbody></table>`
    : `<p class="hs-none">No scores yet for ${MODES[mode].name}. Finish a ${MODES[mode].waves || MODES[mode].drones ? 'run' : MODES[mode].tourney ? 'tournament run' : 'match'} to get on the board.</p>`;
}
function openHS() { renderHS(modeId); $('hiscores').classList.remove('hidden'); }
function closeHS() { $('hiscores').classList.add('hidden'); }
// ---------- MATCH LOG for balancing: one record per match in localStorage (deadair.matchlog), export as JSONL / CSV ----------
const MLOG_KEY = 'deadair.matchlog', MLOG_MAX = 1000, PICK_KEY = 'deadair.picks';
// ---------- BOT LEARNING: the solo rival's tactics evolve round by round (logic in js/botlearn.js) ----------
const BL_KEY = 'deadair.botlearn';
let BL = createLearner({ start: TRAINED?.g, load: () => JSON.parse(localStorage.getItem(BL_KEY) || 'null'), save: (s) => localStorage.setItem(BL_KEY, JSON.stringify(s)) });
if (TRAINED?.g) BL.seed(TRAINED.g, TRAINED.tag); // existing learning picks up new trained DNA once
const TRAIN = new URLSearchParams(location.search).has('train'); // ?train: no rendering, tools/train-bots.cjs drives the sim through step()
function useLearner(L) { const old = BL; BL = L; return old; }
// squads (TDM / CTF / FLAG RUSH): the enemy team shares one DNA per match, scored when the match ends
const SQL = createLearner({ genes: SQUAD_GENES, pop: 6, trials: 1, controlEvery: 6, load: () => JSON.parse(localStorage.getItem(BL_KEY + '.squad') || 'null'), save: (s) => localStorage.setItem(BL_KEY + '.squad', JSON.stringify(s)) });
const sqlOn = () => BL.enabled && !NET.on;
const sqG = (u, k) => (u.team === 1 && SQ.dna ? SQ.dna[k] : 1); // a squad bot's gene (your own team plays default)
function sqlStart() { SQL.abort(); SQ.dna = null; if (sqlOn()) { SQL.begin({ pHp: 1, bHp: 1, t: performance.now() / 1000, diff: match.baseDiff }); SQ.dna = SQL.genes; } }
function sqlEnd(win) { // win: 0 your team, 1 enemy, -1 draw
  if (!SQL.cur || !sqlOn()) { SQL.abort(); return; }
  const k = SQ.youK || 0, d = SQ.youD || 0, a = SQ.score[0] || 0, b = SQ.score[1] || 0;
  SQL.end({ botWon: win === 1, pHp: 1 - (k + d ? d / (k + d) : 0.5), bHp: a + b ? b / (a + b) : 0.5, t: performance.now() / 1000 }); // score: win + how often they drop you + their share of the points
}
const blOn = () => BL.enabled && !NET.on && !TM() && !MODE().drones;
function blDiff(D) { // called from updateBot: starts the round's DNA on the bot's first live frame, then applies it
  if (!blOn()) return D;
  if (!BL.cur && !bot.dead && bot.hp > 0 && match.state === 'playing') BL.begin({ pHp: player.hp, bHp: bot.hp, t: performance.now() / 1000, diff: match.baseDiff, style: bot.style });
  return BL.apply(D);
}
function blRoundEnd(playerWon) { if (blOn() && BL.cur) BL.end({ botWon: !playerWon, pHp: Math.max(0, player.hp), bHp: Math.max(0, bot.hp), t: performance.now() / 1000 }); else BL.abort(); }
const mlog = { issues: [] };
function mlogLoad() { try { const a = JSON.parse(localStorage.getItem(MLOG_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function mlogIssue(msg) { if (match.state === 'menu' || !match.mlog) return; const m = String(msg).slice(0, 160); if (!match.mlog.issues.includes(m) && match.mlog.issues.length < 10) match.mlog.issues.push(m); }
addEventListener('error', (e) => mlogIssue('error: ' + (e.message || e.error?.message || 'unknown')));
addEventListener('unhandledrejection', (e) => mlogIssue('promise: ' + (e.reason?.message || e.reason || 'unknown')));
function mlogStart() { match.mlog = { t0: performance.now(), date: new Date().toISOString(), w: {}, nades: {}, issues: [], done: false }; }
function mlogWeapon(w, d, won) { // per-weapon deltas, filled from commitRound
  const L = match.mlog; if (!L) return; const x = (L.w[w] = L.w[w] || { kills: 0, shots: 0, hits: 0, dmg: 0, heads: 0, rounds: 0, roundsWon: 0 });
  for (const k of ['kills', 'shots', 'hits', 'dmg', 'heads']) x[k] += d[k] || 0; x.rounds++; if (won) x.roundsWon++;
}
function pickCount(kind, id) { try { const r = JSON.parse(localStorage.getItem(PICK_KEY) || '{}'); r[kind + ':' + id] = (r[kind + ':' + id] || 0) + 1; localStorage.setItem(PICK_KEY, JSON.stringify(r)); } catch (e) { /* storage unavailable */ } }
function mlogFinish(result) { // result: 'win' | 'loss' | 'abandoned'
  const L = match.mlog; if (!L || L.done) return; L.done = true;
  try {
    const len = Math.round((performance.now() - L.t0) / 100) / 10, m = MODE();
    const weapons = {}; for (const [w, x] of Object.entries(L.w)) weapons[w] = { ...x, dmg: Math.round(x.dmg), acc: x.shots ? Math.round(1000 * x.hits / x.shots) / 10 : 0 };
    for (const w of Object.keys(weapons)) { weapons[w].name = WEAPONS[w]?.name || w; const cg = guns.find((x) => x.id === w); if (cg) { weapons[w].custom = true; weapons[w].build = { type: cg.type, ...cg.stats, parts: cg.parts }; } }
    if (!weapons[wid()]) weapons[wid()] = { kills: 0, shots: 0, hits: 0, dmg: 0, heads: 0, rounds: 0, roundsWon: 0, acc: 0, name: W().name, ...(W().custom ? { custom: true } : {}) };
    const issues = [...L.issues];
    if (result === 'abandoned') issues.push('left before the match ended');
    else if (len < 8) issues.push(`very short match (${len} s)`);
    if (!Object.values(weapons).some((x) => x.shots > 0)) issues.push('no shots fired');
    if (nadesReady && !Object.keys(L.nades).length) issues.push(`throwable never used (${NADES[nadeId].name})`);
    if (Object.values(weapons).some((x) => !Number.isFinite(x.dmg) || x.hits > x.shots)) issues.push('odd weapon numbers (NaN or hits > shots)');
    if (result !== 'abandoned' && !m.waves && !m.gungame && !m.drones && match.you === match.bot) issues.push('ended level');
    const rec = { v: 1, date: L.date, mode: match.mode, map: match.map || 'yard', map_name: MAPS[match.map || 'yard']?.name, length_s: len, result, winner: result === 'abandoned' ? 'none' : result === 'win' ? 'you' : 'rival',
      score: `${match.you}-${match.bot}`, diff: match.baseDiff || 'normal',
      you: { name: F().name, kind: F().kind, convict: fighterId === 'custom' ? rosterSlot : fighterId, weapon: m.gungame ? 'gungame' : wid(), weapon_name: m.gungame ? 'GUN GAME' : W().name, throwable: nadeId },
      rival: { name: rival.name, kind: rival.kind, mine: !!rival.mine },
      weapons, throwables: L.nades, stims_used: L.stims || 0, rival_totals: { shots: stats.bot.shots || 0, hits: stats.bot.hits || 0, dmg: Math.round(stats.bot.dmg || 0), kills: stats.bot.kills || 0 },
      picked: m.gungame ? {} : { weapon: wid(), throwable: nadeId }, bot_learning: BL.info(), issues };
    if (m.drones) { // full Drone Hunt breakdown for balancing
      const cw = swarm.cur && !swarm.cur.done ? [{ wave: swarm.cur.wave, time_s: Math.round((swNow() - swarm.cur.t0) * 10) / 10, kills: swarm.cur.kills, dmg_taken: Math.round(swarm.cur.dmgTaken), shots: stats.you.shots - swarm.cur.shots0, hits: stats.you.hits - swarm.cur.hits0, pts: swarm.pts - swarm.cur.pts0, died: result !== 'abandoned' }] : [];
      const types = {}; for (const [k, x] of Object.entries(swarm.byType)) types[k] = { ...x, dmgToYou: Math.round(x.dmgToYou) };
      rec.drones = { score: swarm.pts, wave: swarm.wave, waves_cleared: match.you, kills: swarm.kills, quick_kills: swarm.quick, best_combo: swarm.best, killed_by: result === 'abandoned' ? null : swarm.lastBy, types, waves: [...swarm.waves, ...cw] };
      rec.score = `wave ${swarm.wave}`; rec.winner = 'none';
      if (result !== 'abandoned' && swarm.wave <= 1) issues.push('died in wave 1');
    }
    const all = mlogLoad(); all.push(rec); while (all.length > MLOG_MAX) all.shift();
    localStorage.setItem(MLOG_KEY, JSON.stringify(all));
    if (!m.gungame) { pickCount('w', wid()); } pickCount('n', nadeId);
  } catch (e) { /* logging must never break the game */ }
}
addEventListener('pagehide', () => { if (match.mlog && !match.mlog.done && ['countdown', 'playing', 'roundEnd'].includes(match.state)) mlogFinish('abandoned'); });
function mlogCSV(all) {
  const cols = ['date', 'mode', 'map', 'map_name', 'map_vote', 'length_s', 'result', 'winner', 'score', 'diff', 'you_name', 'you_kind', 'you_weapon', 'you_throwable', 'rival_name', 'rival_kind', 'rival_mine', 'weapon', 'weapon_name', 'custom', 'kills', 'shots', 'hits', 'acc', 'dmg', 'heads', 'throws', 'stims_used', 'drone_score', 'drone_wave', 'drone_kills', 'drone_best_combo', 'issues'];
  const q = (v) => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const rows = [cols.join(',')];
  for (const r of all) for (const [w, x] of Object.entries(r.weapons || { '': {} }))
    rows.push([r.date, r.mode, r.map, MAPS[r.map]?.name || r.map_name || r.map, r.map_vote || '', r.length_s, r.result, r.winner, r.score, r.diff, r.you?.name, r.you?.kind, r.you?.weapon, r.you?.throwable, r.rival?.name, r.rival?.kind, r.rival?.mine, w, x.name || w, x.custom ? 'yes' : '', x.kills, x.shots, x.hits, x.acc, x.dmg, x.heads,
      Object.entries(r.throwables || {}).map(([k, n]) => `${k}:${n}`).join(' '), r.stims_used ?? '', r.drones?.score ?? '', r.drones?.wave ?? '', r.drones?.kills ?? '', r.drones?.best_combo ?? '', (r.issues || []).join(' | ')].map(q).join(','));
  return rows.join('\n');
}
function mlogDownload(kind) {
  const all = mlogLoad(), txt = kind === 'csv' ? mlogCSV(all) : all.map((r) => JSON.stringify(r)).join('\n');
  const name = `deadair-matchlog-${new Date().toISOString().slice(0, 10)}.${kind === 'csv' ? 'csv' : 'jsonl'}`;
  try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: kind === 'csv' ? 'text/csv' : 'application/x-ndjson' })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); } catch (e) { /* blocked */ }
  navigator.clipboard?.writeText(txt).catch(() => {});
  $('stMsg').textContent = `Saved ${name} (${all.length} matches). Also copied to the clipboard.`;
}
function mapVoteTable(all) { // played / wins / thumbs per map, most wanted first
  const V = mapVotesLoad(), P = {}; for (const r of all) { const p = (P[r.map || 'yard'] = P[r.map || 'yard'] || { n: 0, w: 0 }); p.n++; if (r.result === 'win') p.w++; }
  const rows = Object.keys(MAPS).map((k) => { const v = V[k] || {}, up = v.up || 0, dn = v.down || 0; return { k, up, dn, net: up - dn, n: P[k]?.n || 0, w: P[k]?.w || 0 }; }).sort((a, b) => b.net - a.net || b.up - a.up || b.n - a.n);
  return `<h4>MAP VOTES (MOST WANTED FIRST)</h4><table><thead><tr><th>MAP</th><th>👍</th><th>👎</th><th>SCORE</th><th>LIKED</th><th>PLAYED</th><th>WINS</th></tr></thead><tbody>` +
    rows.map((x) => `<tr><td>${MAPS[x.k].name}</td><td>${x.up}</td><td>${x.dn}</td><td><b>${x.net > 0 ? '+' : ''}${x.net}</b></td><td>${x.up + x.dn ? Math.round(100 * x.up / (x.up + x.dn)) + '%' : '—'}</td><td>${x.n}</td><td>${x.w}</td></tr>`).join('') + '</tbody></table>';
}
function blChart(hist) { // score per generation: learned DNA (solid) vs the frozen default (dashed)
  const H = hist.slice(-40); if (H.length < 2) return '<p class="hs-how">The progress chart appears after 2 generations.</p>';
  const W = 560, Ht = 150, l = 34, r = 70, t = 10, b = 22, x = (i) => l + (i * (W - l - r)) / (H.length - 1), y = (v) => t + (1 - v) * (Ht - t - b);
  const line = (k) => { let d = '', pen = 'M'; H.forEach((h, i) => { if (h[k] == null) { pen = 'M'; return; } d += `${pen}${x(i).toFixed(1)},${y(h[k]).toFixed(1)} `; pen = 'L'; }); return d; };
  const grid = [0, 0.25, 0.5, 0.75, 1].map((v) => `<line x1="${l}" x2="${W - r}" y1="${y(v)}" y2="${y(v)}" stroke="#f2ead81a"/><text x="${l - 6}" y="${y(v) + 4}" text-anchor="end">${v * 100}</text>`).join('');
  const last = H[H.length - 1], lab = (k, txt, col) => (last[k] == null ? '' : `<text x="${W - r + 6}" y="${y(last[k]) + 4}" fill="${col}">${txt}</text>`);
  const dots = H.map((h, i) => `<circle cx="${x(i)}" cy="${y(h.fit)}" r="7" fill="transparent"><title>Gen ${h.gen}: learned ${Math.round(h.fit * 100)}${h.defaultFit != null ? ', default ' + Math.round(h.defaultFit * 100) : ''} · rival won ${Math.round(h.botWinRate * 100)}% of ${h.n} rounds</title></circle>`).join('');
  return `<svg viewBox="0 0 ${W} ${Ht}" style="width:100%;max-width:${W}px;font-size:10px;fill:#f2ead8aa" role="img" aria-label="Bot score per generation">${grid}
    <path d="${line('defaultFit')}" fill="none" stroke="#9a93a8" stroke-width="2" stroke-dasharray="5 4"/><path d="${line('fit')}" fill="none" stroke="#2bf0b0" stroke-width="2"/>
    ${lab('fit', 'LEARNED', '#2bf0b0')}${lab('defaultFit', 'DEFAULT', '#9a93a8')}${dots}
    <text x="${l}" y="${Ht - 6}">GEN ${H[0].gen}</text><text x="${W - r}" y="${Ht - 6}" text-anchor="end">GEN ${last.gen}</text></svg>`;
}
function blPanel() {
  const s = BL.summary(), pc = (v) => (v == null ? '—' : Math.round(v * 100) + '%'), sc = (v) => (v == null ? '—' : Math.round(v * 100));
  return `<h4>BOT PROGRESS · SELF-LEARNING RIVALS</h4>
    <p>Generation <b>${s.gen}</b> · ${s.rounds} rounds learned · next generation in ${s.nextGenIn} round${s.nextGenIn === 1 ? '' : 's'}. Solo duel, waves and gun game only; aim never changes, only tactics.</p>
    <div class="st-btns"><button type="button" id="blToggle">LEARNING: ${s.on ? 'ON' : 'OFF'}</button><button type="button" id="blReset">RESET LEARNING</button></div>
    <table><thead><tr><th>LAST ${s.learned.n + s.def.n} ROUNDS</th><th>ROUNDS</th><th>RIVAL WON</th><th>SCORE</th></tr></thead><tbody>
    <tr><td>Learned bots</td><td>${s.learned.n}</td><td><b>${pc(s.learned.winRate)}</b></td><td><b>${sc(s.learned.fit)}</b></td></tr>
    <tr><td>Default bot (1 round in 6)</td><td>${s.def.n}</td><td>${pc(s.def.winRate)}</td><td>${sc(s.def.fit)}</td></tr></tbody></table>
    <p class="hs-how">Score per round: 50 for winning it + 25 for damage dealt + 25 for damage avoided.</p>
    ${TRAINED ? `<p>Bot-vs-bot training (${TRAINED.date.slice(0, 10)}, ${TRAINED.rounds.toLocaleString('en-US')} rounds vs sparring convicts): ${TRAINED.g ? `trained bots won <b>${pc(TRAINED.trained.winRate)}</b> of test rounds (score ${sc(TRAINED.trained.fit)}), default bots ${pc(TRAINED.def.winRate)} (score ${sc(TRAINED.def.fit)}). Learning above starts from the trained DNA.` : 'nothing beat the default bot yet, so learning starts from the default.'}</p>` : ''}
    <p>Best DNA so far${s.champ.fit != null ? ` (gen ${s.champ.gen}, score ${sc(s.champ.fit)})` : ''}: ${s.traits.length ? s.traits.join(', ') : 'still plays like the default bot'}.</p>
    ${blChart(s.hist)}${sqlPanel(pc)}`;
}
function sqlPanel(pc) { // squad learning: one line + the best squad DNA in words
  const q = SQL.summary();
  return `<h4>SQUAD BOTS · TDM, CTF, FLAG RUSH</h4><p>Generation <b>${q.gen}</b> · ${q.rounds} match${q.rounds === 1 ? '' : 'es'} learned · next generation in ${q.nextGenIn} match${q.nextGenIn === 1 ? '' : 'es'}. Enemy squads won ${pc(q.learned.winRate)} of ${q.learned.n} learned matches${q.def.n ? `, default squads ${pc(q.def.winRate)} of ${q.def.n}` : ''}.</p>
    <p>Best squad DNA so far: ${q.traits.length ? q.traits.join(', ') : 'still plays like the default squad'}. Endless Waves rivals use the duel DNA above.</p>`;
}
function blWire() {
  const t = $('blToggle'), r = $('blReset'); if (!t) return;
  t.onclick = () => { uiSound('click'); BL.enabled = !BL.enabled; renderStatsView(); };
  r.onclick = () => { uiSound('click'); if (r.dataset.sure) { BL.reset(); renderStatsView(); } else { r.dataset.sure = '1'; r.textContent = 'SURE? CLICK AGAIN'; } };
}
function renderStatsView() {
  const all = mlogLoad(), W = {}, M = {}, N = {}; let picks = {}; try { picks = JSON.parse(localStorage.getItem(PICK_KEY) || '{}'); } catch (e) { /* none */ }
  for (const r of all) {
    const mm = (M[r.mode] = M[r.mode] || { n: 0, w: 0, ab: 0 }); mm.n++; if (r.result === 'win') mm.w++; if (r.result === 'abandoned') mm.ab++;
    for (const [w, x] of Object.entries(r.weapons || {})) { const t = (W[w] = W[w] || { matches: 0, kills: 0, shots: 0, hits: 0, dmg: 0 }); t.matches++; for (const k of ['kills', 'shots', 'hits', 'dmg']) t[k] += x[k] || 0; }
    for (const [n, c] of Object.entries(r.throwables || {})) N[n] = (N[n] || 0) + c;
  }
  const pct = (a, b) => (b ? Math.round(100 * a / b) + '%' : '—');
  const names = {}; for (const r of all) for (const [w, x] of Object.entries(r.weapons || {})) if (x.name) names[w] = x.name;
  const wname = (w) => (WEAPONS[w]?.name || names[w] || w) + (w.startsWith('g_') ? ' (homemade)' : '');
  const unusedW = GEAR_ORDER.filter((w) => !(W[w]?.shots)), unusedN = NADE_ORDER.filter((n) => !N[n]);
  const recent = all.slice(-30).reverse().filter((r) => (r.issues || []).length).slice(0, 8);
  $('stBody').innerHTML = blPanel() + (!all.length ? '<p class="hs-none">No matches logged yet. Play a match and it shows up here.</p>' + mapVoteTable(all) :
    `<h4>WIN RATE PER MODE</h4><table><thead><tr><th>MODE</th><th>MATCHES</th><th>WINS</th><th>WIN RATE</th><th>LEFT EARLY</th></tr></thead><tbody>` +
    Object.entries(M).map(([k, x]) => `<tr><td>${MODES[k]?.name || k}</td><td>${x.n}</td><td>${x.w}</td><td><b>${pct(x.w, x.n - x.ab)}</b></td><td>${x.ab}</td></tr>`).join('') + `</tbody></table>
    ${mapVoteTable(all)}
    <h4>TOTALS PER WEAPON</h4><table><thead><tr><th>WEAPON</th><th>MATCHES</th><th>PICKED</th><th>KILLS</th><th>SHOTS</th><th>HITS</th><th>ACC</th><th>DAMAGE</th></tr></thead><tbody>` +
    Object.entries(W).sort((a, b) => b[1].kills - a[1].kills).map(([w, x]) => `<tr><td>${wname(w)}</td><td>${x.matches}</td><td>${picks['w:' + w] || 0}</td><td><b>${x.kills}</b></td><td>${x.shots}</td><td>${x.hits}</td><td>${pct(x.hits, x.shots)}</td><td>${Math.round(x.dmg)}</td></tr>`).join('') + `</tbody></table>
    <h4>THROWABLES</h4><p>${NADE_ORDER.map((n) => `${NADES[n].name}: ${N[n] || 0} thrown, picked ${picks['n:' + n] || 0}×`).join(' · ')}</p>
    <h4>NEVER USED</h4><p>${[...unusedW.map(wname), ...unusedN.map((n) => NADES[n].name)].join(', ') || 'Everything has been used at least once.'}</p>
    <h4>LOOKS BROKEN (LAST 30 MATCHES)</h4>${recent.length ? '<ul>' + recent.map((r) => `<li>${r.date.slice(0, 16).replace('T', ' ')} · ${MODES[r.mode]?.name || r.mode}: ${r.issues.join('; ')}</li>`).join('') + '</ul>' : '<p>Nothing odd logged.</p>'}`);
  blWire();
  $('stCount').textContent = `${all.length} MATCHES LOGGED`;
}
function commitMatch(won) { mlogFinish(won ? 'win' : 'loss'); if (!trackStats) return; const r = loadWStats(), x = wRec(r, profKey(), wid()); x.matches++; if (won) x.matchWins++; saveWStats(r); }
// MAP VOTES: thumbs up/down after each match, tallied per map in localStorage (deadair.mapvotes) and written into the match log
const MAPVOTE_KEY = 'deadair.mapvotes';
function mapVotesLoad() { try { const o = JSON.parse(localStorage.getItem(MAPVOTE_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } }
function mapVote(v) { // v: 'up' | 'down'; pressing again or switching moves your one vote for this match
  const id = match.map || curMap, prev = match.mapVote; if (!MAPS[id] || prev === v) return;
  try {
    const all = mapVotesLoad(), t = (all[id] = all[id] || { up: 0, down: 0 });
    if (prev) t[prev] = Math.max(0, (t[prev] || 0) - 1);
    t[v] = (t[v] || 0) + 1; localStorage.setItem(MAPVOTE_KEY, JSON.stringify(all));
    const log = mlogLoad(), last = log[log.length - 1];
    if (last && match.mlog && last.date === match.mlog.date) { last.map_vote = v; localStorage.setItem(MLOG_KEY, JSON.stringify(log)); }
  } catch (e) { /* storage unavailable */ }
  match.mapVote = v; uiSound('click'); renderMapVote();
}
function renderMapVote() {
  const M = MAPS[match.map || curMap]; if (!M) return;
  $('pmMapName').textContent = M.name;
  $('pmUp').classList.toggle('on', match.mapVote === 'up'); $('pmDown').classList.toggle('on', match.mapVote === 'down');
  $('pmVoteMsg').textContent = match.mapVote ? 'VOTE COUNTED' : '';
}
$('pmUp').onclick = () => mapVote('up'); $('pmDown').onclick = () => mapVote('down');
// After the final round: REMATCH, CHANGE WEAPONS or MAIN MENU (the board stays up until you pick)
function showPostMatch() {
  match.post = true; banner(''); setPaused(false); player.mouseDown = false; touch.mx = touch.my = 0;
  $('touch').classList.add('hidden'); document.exitPointerLock?.();
  const won = match.you > match.bot;
  $('pmTitle').textContent = MODE().waves || MODE().drones ? 'RUN OVER' : !won ? (MODE().tourney ? 'ELIMINATED' : 'DEAD AIR') : MODE().tourney && tour.stage < 2 ? 'BOUT WON' : 'PARDON GRANTED'; $('pmTitle').className = won && !MODE().waves && !MODE().drones ? 'won' : 'lost';
  $('pmSub').textContent = MODE().drones ? `${F().name} · REACHED WAVE ${swarm.wave} · ${swarm.kills} DRONES DOWN · BEST COMBO x${swarm.best} · BEST WAVE ${loadNum('deadair.bestDroneWave')}` : MODE().waves ? `${F().name} · ${match.you} WAVE${match.you === 1 ? '' : 'S'} SURVIVED · BEST ${loadNum('deadair.bestWave')}` : `${F().name} ${match.you} – ${match.bot} ${rival.name}`;
  if (match.hs) { const h = match.hs; hsCur.fresh = match.mode; $('pmSub').textContent += h.running ? ` · RUN SCORE ${h.score.toLocaleString('en-US')}` : ` · SCORE ${h.score.toLocaleString('en-US')}${h.rank ? ` · ${h.rank === 1 ? 'NEW HIGH SCORE!' : `#${h.rank} ON THE BOARD`}` : ''}`; }
  if (MODE().team) { const w = SQ.score[0] > SQ.score[1]; $('pmTitle').textContent = SQ.score[0] === SQ.score[1] ? 'DRAW' : w ? 'PARDON GRANTED' : 'DEAD AIR'; $('pmTitle').className = w ? 'won' : 'lost';
    $('pmSub').textContent = `${MODE().name} · MINT ${SQ.score[0]} – ${SQ.score[1]} PINK · ${SQ.youK} KILLS · ${SQ.youD} DEATHS${sqCTF() ? ` · ${SQ.youCaps || 0} CAPTURES` : ''}`; }
  let again = 'REMATCH';
  if (MODE().waves || MODE().drones) again = 'RUN IT BACK';
  if (MODE().tourney) {
    if (won && tour.stage < 2) { tour.beaten.push(rival.name); tour.stage++; again = `NEXT: ${STAGES[tour.stage]}`; $('pmSub').textContent += ` · BRACKET: ${tour.beaten.join(' ✕ ')}`; }
    else { if (won) $('pmTitle').textContent = 'CHAMPION'; tour.stage = 0; tour.beaten = []; tour.pts = 0; again = 'NEW TOURNAMENT'; }
  }
  $('pmRematch').innerHTML = `${again} <span>▶</span>`;
  match.mapVote = null; renderMapVote();
  $('postMatch').classList.remove('hidden');
}
function leaveMatch(then) {
  MATE.mesh.visible = false; player.down = false;
  if (NET.on) { NET.on = false; if (!NET.quiet) netSend({ t: 'lobby' }); NET.quiet = false; }
  deathTv(false); restorePrimary();
  setTimeout(() => { if (match.state === 'menu') setMap('yard'); }, 0); // the lobby corner lives in the yard
  if (match.mlog && !match.mlog.done) { const sn = match.snap || blank(), d = {}; for (const k of ['shots', 'hits', 'dmg', 'heads', 'kills']) d[k] = Math.max(0, (stats.you[k] || 0) - (sn[k] || 0)); mlogWeapon(wid(), d, false); mlogFinish('abandoned'); }
  match.state = 'menu'; clearCorpses(); ggRestore(); updateGG(); swarmClear(); sqClear(); document.body.classList.remove('teammode'); if (SQ.mateMark) SQ.mateMark.visible = false; updateSwarmHud(); document.body.classList.remove('dronehunt'); match.post = false; banner(''); stopVoice(); clearProjs();
  $('postMatch').classList.add('hidden'); hud.hud.classList.add('hidden'); setPaused(false); setBoard(false);
  $('touch').classList.add('hidden'); document.body.classList.remove('ingame', 'deadair'); document.exitPointerLock?.();
  modeId = match.mode || modeId; thirdPerson = viewPref; viewUi(); then();
}
function postRestart(newMap) { // run it back: same map; NEW MAP: a different one (never the one just played)
  if (NET.on) { uiSound('click'); if (NET.conn?.open) netRematch(newMap); return; }
  uiSound('scratch'); $('postMatch').classList.add('hidden');
  const map = newMap ? otherMap(match.mode || modeId) : match.map;
  channelSwitch(() => { if (MAPS[map]) { setMap(map); match.map = map; match.keepMap = true; } startMatch(diffId, match.mode || modeId); }, true);
}
function otherMap(mode) { const team = !!MODES[mode]?.team, cur = match.map || curMap, ids = Object.keys(MAPS).filter((k) => k !== cur && (team || !MAPS[k].big) && (!MAPS[k].rush || MODES[mode]?.team === 'rush')); return ids[(Math.random() * ids.length) | 0] || cur; }
$('pmRematch').onclick = () => postRestart(false);
$('pmNewMap').onclick = () => postRestart(true);
$('pmWeapons').onclick = () => { uiSound('click'); channelSwitch(() => leaveMatch(() => lbOpen('loadout'))); };
$('pmMenu').onclick = () => { uiSound('click'); channelSwitch(() => leaveMatch(() => showLobby())); };
// DEATH TV: when you go down the feed turns grey, darkens and fills with static (soft grain, never flashes)
var deathTvOn = false;
function deathTv(on) {
  if (on === deathTvOn) return; deathTvOn = on; document.body.classList.toggle('ptdead', on);
  if (!on) return;
  const cv = $('deathNoise'), g = cv.getContext('2d'), img = g.createImageData(cv.width, cv.height); let last = 0;
  uiSound('static');
  (function grain(t) {
    if (!deathTvOn) return;
    if (t - last > 50) { last = t; const d = img.data; for (let i = 0; i < d.length; i += 4) { const v = 60 + Math.random() * 150; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; } g.putImageData(img, 0, 0); }
    requestAnimationFrame(grain);
  })(0);
}
function endRound(playerWon) {
  if (TM()) { if (!playerWon) sqPlayerDied(); return; } // TEAM MODES: you respawn; the team score decides the match
  blRoundEnd(playerWon);
  if (NET.on && !playerWon && !coop()) { netFlush(); netSend({ t: 'died' }); }
  if (coop() && !playerWon && !NET.overForce && coopDown()) return; // co-op: down, not out (unless the friend is down too)
  if (coop() && playerWon && NET.host) { netSend({ t: 'wv', n: match.you + 1 }); coopRevive(); }
  if (!playerWon) { deathTv(true); if (MODE().gungame) setTimeout(() => { if (match.state === 'playing') deathTv(false); }, 1100); }
  commitRound(playerWon);
  if (playerWon) match.you++; else match.bot++;
  updateHud();
  if (MODE().gungame) { // GUN GAME: the killer moves up the ladder; no rounds, both sides drop straight back in
    if (match.you >= GG.length || match.bot >= GG.length) {
      const won = match.you > match.bot; commitMatch(won); scoreMatch(won);
      match.state = 'matchEnd'; match.timer = 3; match.post = false; $('postMatch').classList.add('hidden');
      banner(won ? 'PARDON GRANTED' : 'DEAD AIR', `GUN GAME · ${won ? 'YOU' : rival.name} RAN THE LADDER · ${match.you} – ${match.bot}`); setBoard(true); updateGG();
      if (!won) setTimeout(() => channelSwitch(() => {}, true), 900);
      hype(1, won ? 'mint' : 'pink'); wardenSay(won ? 'pg_win' : 'da_lose', { urgent: true });
      return;
    }
    if (playerWon) { ggArmPlayer(); match.respawnT = 1.6; match.round++; banner(`UP: ${WEAPONS[GG[match.you]].name}`, `${GG.length - match.you} TO GO`); }
    else { dressBot(GG[match.bot]); bot.ammo = botMag(); ggRespawnPlayer(); banner('YOU DROPPED', `${rival.name} MOVES UP: ${WEAPONS[GG[match.bot]].name}`); }
    setTimeout(() => { if (match.state === 'playing' && MODE().gungame) banner(''); }, 1400);
    updateGG(); return;
  }
  if (MODE().drones) { // DRONE HUNT: only your death ends it (wave clears are handled by the swarm)
    const best = Math.max(swarm.wave, loadNum('deadair.bestDroneWave')); saveNum('deadair.bestDroneWave', best); commitMatch(false); scoreMatch(false);
    match.state = 'matchEnd'; match.timer = 3; match.post = false; $('postMatch').classList.add('hidden');
    banner('SHOT DOWN', `WAVE ${swarm.wave} · ${swarm.kills} DRONES · ${swarm.pts.toLocaleString('en-US')} PTS`); setBoard(true);
    setTimeout(() => channelSwitch(() => {}, true), 900); wardenSay(swarm.wave >= 6 ? 'lw_comeback' : 'da_lose', { urgent: true });
    return;
  }
  if (MODE().waves) { // ENDLESS WAVES: a kill brings the next rival; a death ends the run
    if (playerWon) { // no break: the next convict drops in while you keep playing
      dropHeal(bot.pos); match.respawnT = 5; wavesKillCall(); match.round++; player.nades = Math.min(NADE_COUNT + 1, (player.nades || 0) + 1); player.stims = Math.min(STIM.max, (player.stims || 0) + 1);
      banner(`WAVE ${match.you} CLEARED`, `MED KIT DROPPED · NEXT CONVICT INCOMING`); hype(0.8);
      setTimeout(() => { if (match.state === 'playing' && MODE().waves) banner(''); }, 1400);
    } else {
      const best = Math.max(match.you, loadNum('deadair.bestWave')); saveNum('deadair.bestWave', best); commitMatch(false); scoreMatch(false);
      match.state = 'matchEnd'; match.timer = 3; match.post = false; $('postMatch').classList.add('hidden');
      banner('DEAD AIR', `SURVIVED ${match.you} WAVE${match.you === 1 ? '' : 'S'} · BEST ${best}`); setBoard(true);
      setTimeout(() => channelSwitch(() => {}, true), 900); wardenSay(match.you >= 5 ? 'lw_comeback' : 'da_lose', { urgent: true });
    }
    return;
  }
  if (match.you >= WINS_NEEDED || match.bot >= WINS_NEEDED) {
    commitMatch(match.you > match.bot); scoreMatch(match.you > match.bot);
    match.state = 'matchEnd'; match.timer = 3; match.post = false; $('postMatch').classList.add('hidden');
    const won = match.you > match.bot;
    banner(won ? 'PARDON GRANTED' : 'DEAD AIR', won ? `COLLAR OFF · DOORS OPEN · ${match.you} – ${match.bot}` : `SIGNAL LOST · ${match.you} – ${match.bot}`);
    if (!won) setTimeout(() => channelSwitch(() => {}, true), 900); // loser's feed cuts to static
    if (MODE().tourney) {
      if (!won) banner('ELIMINATED', `OUT IN THE ${STAGES[tour.stage]} · ${match.you} – ${match.bot}`);
      else if (tour.stage < 2) banner('BOUT WON', `${STAGES[tour.stage]} CLEARED · NEXT: ${STAGES[tour.stage + 1]}`);
      else { banner('PARDON GRANTED', 'TOURNAMENT CHAMPION · COLLAR OFF'); saveNum('deadair.titles', loadNum('deadair.titles') + 1); }
    }
    if (match.mode === 'duel' && !NET.on) saveResult(match.you > match.bot); setBoard(true);
    hype(1); hype(1, match.you > match.bot ? 'mint' : 'pink');
    wardenSay(!won ? (match.timeout ? 'da_timeout' : 'da_lose') : player.hp >= pMax() ? 'pg_win_flawless' : match.wasLow ? 'lw_comeback' : match.timeout ? 'da_timeout' : oneOf(['pg_win', 'pg_beat_volt']), { urgent: true });
  } else {
    match.state = 'roundEnd'; match.timer = 3;
    banner(playerWon ? 'ROUND WON' : 'ROUND LOST', `${match.you} – ${match.bot}`);
    hype(0.7); hype(1, playerWon ? 'mint' : 'pink');
    if (playerWon && match.wasLow) wardenSay('lw_comeback', { urgent: true });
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
{ const setLbH = () => { const b = document.getElementById('lbBar'); if (b) document.documentElement.style.setProperty('--lbH', Math.ceil(b.getBoundingClientRect().bottom) + 'px'); }; addEventListener('resize', setLbH); setInterval(setLbH, 1000); setLbH(); } // settings panel sits below the lobby bar
function setPaused(on) {
  if (on && (match.state === 'menu' || match.post)) on = false; // only a live match can pause
  paused = on; hud.pause.classList.toggle('hidden', !on);
  $('pzRestart').textContent = NET.on ? 'LEAVE TO LOBBY' : 'RESTART MATCH';
  if (on) { if (document.pointerLockElement) document.exitPointerLock?.(); /* free the cursor so the pause menu (volume sliders) can be clicked */ player.mouseDown = false; touch.mx = touch.my = 0; $('pzSub').textContent = `${MODES[match.mode]?.name || ''}${MODE().drones ? ` · WAVE ${Math.max(1, swarm.wave)}` : ''}`; $('pzHint').textContent = IS_TOUCH ? 'TAP RESUME TO CARRY ON' : 'ESC TO RESUME'; }
}
// PAUSE MENU: Esc in a match opens it, Esc / RESUME closes it
function resumeGame() {
  setPaused(false);
  if (IS_TOUCH) { goFullscreenLandscape(); return; }
  try { const r = renderer.domElement.requestPointerLock?.(); r?.catch?.(() => { setPaused(true); $('pzHint').textContent = 'CLICK RESUME TO CARRY ON'; }); } catch (e) { setPaused(true); }
}
$('pzResume').onclick = () => { uiSound('click'); resumeGame(); };
$('pzRestart').onclick = () => { if (NET.on) { uiSound('click'); setPaused(false); channelSwitch(() => leaveMatch(() => { showLobby(); netLobbyUI(); })); return; } uiSound('scratch'); const mode = match.mode || modeId, map = match.map, diff = match.baseDiff || diffId; setPaused(false); leaveMatch(() => channelSwitch(() => { if (map) { setMap(map); match.map = map; match.keepMap = true; } startMatch(diff, mode); }, true)); }; // same mode, map and rival level
$('pzMenu').onclick = () => { uiSound('click'); setPaused(false); channelSwitch(() => leaveMatch(() => showLobby())); };
addEventListener('keydown', (e) => {
  if (e.code !== 'Escape' || match.state === 'menu' || match.post) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (paused) resumeGame(); else { setPaused(true); document.exitPointerLock?.(); }
}, true);
$('view').onchange = () => setView($('view').value === '3p');
document.querySelectorAll('#lbView button').forEach((b) => b.onclick = () => { uiSound('click'); setView(b.dataset.v === '3p'); });
viewUi();
const statsBtn = $('trackStats');
const showTrack = () => { statsBtn.textContent = 'WEAPON STATS: ' + (trackStats ? 'TRACKING ON' : 'OFF'); };
statsBtn.onclick = () => { trackStats = !trackStats; saveNum('deadair.trackStats', trackStats ? 'on' : 'off'); try { localStorage.setItem('deadair.trackStats', trackStats ? 'on' : 'off'); } catch (e) { /* storage unavailable */ } showTrack(); };
const voiceBtn = $('voice');
const showVoice = () => { voiceBtn.textContent = 'ANNOUNCER VOICE: ' + (caster.voice ? 'ON' : 'OFF'); };
showVoice(); showTrack();
voiceBtn.onclick = () => { caster.voice = !caster.voice; try { localStorage.setItem('dustline.voice', caster.voice ? 'on' : 'off'); } catch (e) { /* storage unavailable */ } if (!caster.voice) stopVoice(); showVoice(); };
$('rotate').onclick = () => goFullscreenLandscape();
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (!locked && match.state !== 'menu' && !match.post && !IS_TOUCH) setPaused(true);
});
// SIGHTS: one optic per weapon, picked in the loadout (zoom, aim steadiness, move speed while aiming)
var SIGHTS = {
  iron: { name: 'IRON SIGHTS', desc: 'Clear view, fastest to move with', fov: 50, steady: 1, move: 1.08 },
  dot: { name: 'RED DOT', desc: 'Sharp red dot, light zoom', fov: 45, steady: 0.85, move: 1 },
  holo: { name: 'HOLO RING', desc: 'Ring reticle for close fights', fov: 50, steady: 0.75, move: 1.04 },
  scope: { name: '2.5X SCOPE', desc: 'Big zoom, steadiest aim, slow to move', fov: 30, steady: 0.55, move: 0.75 },
};
var SIGHT_ORDER = ['iron', 'dot', 'holo', 'scope'], sightPicks = {};
try { sightPicks = JSON.parse(localStorage.getItem('deadair.sights') || '{}') || {}; } catch (e) { /* storage unavailable */ }
function sightOf(w) { if (!SIGHTS) return 'iron'; const id = (sightPicks || {})[w]; return SIGHTS[id] ? id : w === 'rail' ? 'scope' : 'iron'; }
function setSight(w, id) { sightPicks[w] = id; try { localStorage.setItem('deadair.sights', JSON.stringify(sightPicks)); } catch (e) { /* storage unavailable */ } }
function SG() { return SIGHTS[sightOf(wid())]; }
const STIM = { count: 2, max: 3, jab: 0.5, heal: 50, over: 2.5 }; // STIM PACKS: per round, max carried, jab time, HP healed, heal-over-time s
const MOVE = { walk: 5.6, sprint: 8.4, crouch: 2.8, ads: 3.8, jump: 6.8, grav: 18, slide: 11.5, slideT: 0.75, slideCd: 0.6, coyote: 0.12, buffer: 0.15,
  slideJump: 1.12, landSlide: 1.08, slideBuf: 0.35, wallJumpUp: 6.6, wallJumpOut: 6.5, wallJumps: 2, climbUp: 1.9, climbT: 0.32 }; // parkour tuning
function jump() { player.jumpBuf = MOVE.buffer; }
function tryJump() {
  if (!(player.jumpBuf > 0) || match.state === 'menu' || player.hp <= 0 || player.climb) return;
  if (!(player.coyote > 0)) { // WALL JUMP: in the air next to a wall, kick off it (twice before you land)
    const w = (player.wallJumps || 0) < MOVE.wallJumps && wallNear(player.pos);
    if (!w || player.wallCd > 0) return;
    player.jumpBuf = 0; player.wallJumps = (player.wallJumps || 0) + 1; player.wallCd = 0.25;
    const run = Math.hypot(player.vel.x, player.vel.z), into = player.vel.x * w.nx + player.vel.z * w.nz;
    player.vel.x -= Math.min(0, into) * w.nx; player.vel.z -= Math.min(0, into) * w.nz; // cancel the push into the wall, keep the run along it
    player.vel.x += w.nx * MOVE.wallJumpOut; player.vel.z += w.nz * MOVE.wallJumpOut;
    const sp = Math.hypot(player.vel.x, player.vel.z), cap = Math.max(run, MOVE.sprint) * 1.15; if (sp > cap) { player.vel.x *= cap / sp; player.vel.z *= cap / sp; }
    player.vy = MOVE.wallJumpUp; player.runJump = true; boostRing(player.pos, 0xffe03a); dustPuff(new THREE.Vector3(player.pos.x - w.nx * PLAYER_R, player.pos.y + 1, player.pos.z - w.nz * PLAYER_R), 4, 0.14); jumpSound(1.1); addShake(0.03);
    return;
  }
  player.jumpBuf = 0; player.coyote = 0;
  player.vy = MOVE.jump * (player.slide > 0 ? 0.92 : 1); boostRing(player.pos); jumpSound();
  const run = Math.hypot(player.vel.x, player.vel.z); if (run > MOVE.walk + 0.5) { player.vel.x *= 1.12; player.vel.z *= 1.12; player.runJump = true; } // running jump: carry the speed further
  if (player.slide > 0) { player.slide = 0; player.crouch = false; player.vel.multiplyScalar(MOVE.slideJump); player.runJump = true; beatPop('SLIDE JUMP'); } // slide-jump: keeps the slide speed plus a kick
}
// OVERTIME EXPRESSWAY pads: a boost strip throws you into a fast slide along it (slide-jump out of it to keep the speed),
// a launch pad sends you up and forward over the cover
const padAt = (x, z) => { const L = mapReg[curMap]?.pads; if (L) for (const p of L) if (x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1) return p; return null; };
function padBoost() {
  const pd = padAt(player.pos.x, player.pos.z); if (!pd) return;
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw), sp = Math.hypot(player.vel.x, player.vel.z);
  if (pd.kind === 'strip') {
    const v = pd.axis === 'x' ? player.vel.x : player.vel.z, f = pd.axis === 'x' ? fx : fz, sg = Math.abs(v) > 1 ? Math.sign(v) : Math.abs(f) > 0.3 ? Math.sign(f) : 0; if (!sg) return;
    player.slideDir = new THREE.Vector3(pd.axis === 'x' ? sg : 0, 0, pd.axis === 'z' ? sg : 0);
    player.vel.copy(player.slideDir).multiplyScalar(Math.max(sp, 17)); player.slide = MOVE.slideT * 1.3; player.slideCd = player.slide + MOVE.slideCd; player.padT = 0.35;
    beatPop('BOOST'); sfx('hop', 0.7);
  } else {
    const dir = sp > 2 ? new THREE.Vector3(player.vel.x / sp, 0, player.vel.z / sp) : new THREE.Vector3(fx, 0, fz);
    player.vel.copy(dir).multiplyScalar(Math.max(sp, 11)); player.vy = 11.5; player.slide = 0; player.runJump = true; player.coyote = 0; player.padT = 0.6;
    boostRing(player.pos, 0x2bf0ff); jumpSound(1.2); beatPop('LAUNCH'); addShake(0.03);
  }
}
// slide: crouch while running = drop into a fast slide; otherwise it's a normal crouch toggle
function slideOrCrouch() {
  const flat = Math.hypot(player.vel.x, player.vel.z);
  if (player.air && match.state !== 'menu' && player.hp > 0) { player.slideBuf = MOVE.slideBuf + (player.vy > 0 ? 0.4 : 0); return; } // JUMP-SLIDE: press slide in the air, you hit the ground sliding
  if (flat > MOVE.walk * 0.8 && !player.air && !(player.slideCd > 0) && !(player.slide > 0) && match.state !== 'menu' && player.hp > 0) {
    player.slide = MOVE.slideT; player.slideCd = MOVE.slideT + MOVE.slideCd;
    player.slideDir = new THREE.Vector3(player.vel.x, 0, player.vel.z).normalize();
    player.vel.copy(player.slideDir).multiplyScalar(Math.max(flat, MOVE.slide));
    player.crouch = false; player.ads = false; dustPuff(player.pos, 6, 0.2);
  } else player.crouch = !player.crouch;
}
// ---------- KEY BINDS (Settings > CONTROLS) ----------
// Every action holds up to 2 inputs: KeyboardEvent.code values, or 'Mouse0'..'Mouse4' for mouse buttons. Saved in localStorage 'deadair.binds'.
// Esc is reserved for pause/back and cannot be bound.
const BIND_DEFS = [
  ['fwd', 'MOVE FORWARD', ['KeyW', 'ArrowUp']], ['back', 'MOVE BACK', ['KeyS', 'ArrowDown']],
  ['left', 'MOVE LEFT', ['KeyA', 'ArrowLeft']], ['right', 'MOVE RIGHT', ['KeyD', 'ArrowRight']],
  ['fire', 'SHOOT', ['Mouse0']], ['ads', 'AIM DOWN SIGHTS', ['Mouse2']],
  ['sprint', 'SPRINT', ['ShiftLeft']], ['jump', 'JUMP', ['Space']], ['crouch', 'CROUCH / SLIDE', ['KeyC', 'ControlLeft']],
  ['reload', 'RELOAD', ['KeyR']], ['nade', 'THROW GRENADE', ['KeyG']], ['stim', 'USE STIM', ['KeyH']], ['melee', 'MELEE', ['KeyF']],
  ['leanL', 'LEAN LEFT', ['KeyQ']], ['leanR', 'LEAN RIGHT', ['KeyE']],
  ['primary', 'PRIMARY GUN', ['Digit1']], ['secondary', 'SIDEARM', ['Digit2']], ['swap', 'SWAP GUN', ['KeyX']],
['board', 'SCOREBOARD (HOLD)', ['Tab']], ['mute', 'MUTE SOUND', ['KeyM']],
];
const BIND_DEFAULT = Object.fromEntries(BIND_DEFS.map(([a, , d]) => [a, d.slice()]));
const binds = (() => {
  const out = Object.fromEntries(BIND_DEFS.map(([a, , d]) => [a, d.slice()]));
  try { const s = JSON.parse(localStorage.getItem('deadair.binds') || 'null'); if (s) for (const a in out) if (Array.isArray(s[a])) out[a] = s[a].filter((c) => typeof c === 'string' && c !== 'Escape').slice(0, 2); } catch (e) {}
  return out;
})();
window.__deadairBinds = binds; // js/audio.js reads 'mute' from here
const saveBinds = () => { try { localStorage.setItem('deadair.binds', JSON.stringify(binds)); } catch (e) {} };
const isB = (a, code) => !!binds[a]?.includes(code);
const held = (a) => !!binds[a]?.some((c) => keys[c]);
function keyName(c) {
  if (!c) return '—';
  const m = { Mouse0: 'LEFT CLICK', Mouse1: 'MIDDLE CLICK', Mouse2: 'RIGHT CLICK', Mouse3: 'MOUSE 4', Mouse4: 'MOUSE 5', Space: 'SPACE', ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL', AltLeft: 'L-ALT', AltRight: 'R-ALT', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', CapsLock: 'CAPS', Enter: 'ENTER', Backspace: 'BKSP' };
  if (m[c]) return m[c];
  return c.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'NUM ').toUpperCase();
}
const bindLabel = (a) => (binds[a] || []).map(keyName).join(' / ') || '—';
function inputDown(code, repeat) { // shared by keyboard and mouse
  keys[code] = true;
  if (isB('fire', code)) player.mouseDown = true;
  if (isB('ads', code)) player.ads = true;
  if (isB('reload', code)) startReload();
  if (repeat) return;
  if (isB('nade', code)) throwNade();
  if (isB('melee', code)) meleeAttack();
  if (isB('primary', code)) swapWeapon('primary'); else if (isB('secondary', code)) swapWeapon('secondary'); else if (isB('swap', code)) swapWeapon(null);
  if (isB('stim', code)) useStim();
  if (isB('board', code) && match.state !== 'menu') setBoard(true);
  if (isB('crouch', code)) slideOrCrouch();
  if (isB('jump', code)) jump();
}
function inputUp(code) {
  keys[code] = false;
  if (isB('fire', code) && !held('fire')) player.mouseDown = false;
  if (isB('ads', code) && !held('ads')) player.ads = false;
  if (isB('board', code) && match.state !== 'matchEnd') setBoard(false);
}
const kb = { wait: null, eat: false }; // { a: action, i: slot } while waiting for a key
const typing = () => { const a = document.activeElement; return a && (a.tagName === 'INPUT' && a.type !== 'range' || a.tagName === 'TEXTAREA' || a.isContentEditable); };
addEventListener('keydown', (e) => {
  if (kb.wait || typing()) return;
  const gameKey = BIND_DEFS.some(([a]) => isB(a, e.code));
  if (e.code === 'Tab' || (gameKey && match.state !== 'menu')) e.preventDefault();
  inputDown(e.code, e.repeat);
});
addEventListener('keyup', (e) => inputUp(e.code));
addEventListener('blur', () => { for (const k in keys) if (keys[k]) inputUp(k); });
addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== renderer.domElement) return;
  const s = player.ads ? 0.0012 : 0.0022;
  const zs = player.ads ? Math.max(0.45, camera.fov / 60) : 1; player.yaw -= e.movementX * s * zs; player.pitch -= e.movementY * s * zs;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
});
addEventListener('mousedown', (e) => {
  if (document.pointerLockElement !== renderer.domElement || kb.wait) return;
  if (e.button === 1 || e.button > 2) e.preventDefault();
  inputDown('Mouse' + e.button, false);
});
addEventListener('mouseup', (e) => { if (IS_TOUCH) return; if (keys['Mouse' + e.button]) inputUp('Mouse' + e.button); });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// Reload timeline (0..1): tilt the gun in, drop the old mag, bring a new one up, slap it home, rack, tilt back.
function reloadCurve() {
  if (!(player.reload > 0)) return { tilt: 0, drop: 0, jolt: 0, r: -1 };
  const r = 1 - player.reload / reloadTime(), ss = (x) => x * x * (3 - 2 * x);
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
const BPM = 112;
const canShoot = () => player.hp > 0 && !paused && (match.state === 'playing' || match.state === 'roundEnd' || (match.state === 'matchEnd' && !match.post)); // keep firing after the rival drops
function startReload() { if (player.reload <= 0 && player.ammo < magSize() && canShoot()) { player.reload = reloadTime(); player.reloadStep = 0; } }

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
  btn('tCrouch', () => { slideOrCrouch(); $('tCrouch').classList.toggle('on', player.crouch); });
  btn('tSlide', () => { if (Math.hypot(player.vel.x, player.vel.z) > MOVE.walk * 0.8) slideOrCrouch(); else { player.vel.add(new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw)).multiplyScalar(MOVE.walk)); slideOrCrouch(); } });
  btn('tReload', () => startReload());
  btn('tNade', () => throwNade());
  btn('tMelee', () => meleeAttack()); btn('tSwap', () => swapWeapon());
  for (const [id, sd] of [['tLeanL', -1], ['tLeanR', 1]]) { // hold to lean
    btn(id, () => { touch.lean = sd; $(id).classList.add('on'); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $(id).addEventListener(ev, () => { if (touch.lean === sd) touch.lean = 0; $(id).classList.remove('on'); });
  }
  btn('tStim', () => useStim());
  $('tBoard').addEventListener('pointerdown', (e) => { e.stopPropagation(); if (match.state !== 'matchEnd') setBoard($('board').classList.contains('hidden')); });
  $('tPause').addEventListener('pointerdown', (e) => { e.stopPropagation(); setPaused(true); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && match.state !== 'menu') setPaused(true); });
}

// ---------- Player ----------
const tmpV = new THREE.Vector3();
function playerShoot() {
  player.ammo--; player.cd = FIRE_GAP; stats.you.shots++; botHeard(player.pos);
  sfx('shot');
  flash.intensity = 4; flashMesh.visible = true; flashMesh.rotation.z = Math.random() * 3; flashMesh.scale.setScalar(0.8 + Math.random() * 0.5); setTimeout(() => { flash.intensity = 0; flashMesh.visible = false; }, 40);
  const moving = player.vel.length() > 0.5;
  const spread = (player.ads ? 0.002 * SG().steady : 0.012) + (moving ? 0.015 : 0) + (player.air ? 0.04 : 0) + player.recoil * 0.02;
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
      bot.hp -= head ? DMG_HEAD : DMG_BODY; if (head) NET.head = true;
      showHit(head); sfx(head ? 'head' : 'hit');
      hype(head ? 0.5 : 0.12, 'mint'); if (head) hype(0.15);
      if (head && bot.hp > 0 && caster.talk <= 0) say(oneOf(['head1', 'head2', 'head3']));
      if (bot.hp > 0 && bot.hp <= MAX_HP * 0.3 && !match.lowBot) { match.lowBot = true; if (caster.talk <= 0) say('voltlow'); }
      bloodSpray(h.point, dir.clone().setY(0).normalize(), head ? 18 : 9);
      bot.lastSeen = player.pos.clone(); botHurt(); // getting shot alerts the bot
      if (bot.hp <= 0) killBot();
    } else impact(h.point, 0xffe600);
  }
  // recoil
  player.pitch += 0.012 + Math.random() * 0.006; player.yaw += (Math.random() - 0.5) * 0.008;
  player.recoil = Math.min(1, player.recoil + 0.15);
  if (player.ammo <= 0) startReload();
}
function killBot() {
  if (NET.on && !NET.forceKill && !(coop() && NET.host)) { netFlush(); NET.botHp = bot.hp = 1; return; } // online: the friend's game says when they die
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
  if (!mesh.userData.rigBody) {
  mesh.children[4].rotation.set(-0.35 - 2.5 * e, 0, -0.5 * e);
  mesh.children[5].rotation.set(-0.35 - 2.0 * e, 0, 0.6 * e);
  mesh.children[0].rotation.x = 0.45 * e; mesh.children[1].rotation.x = -0.2 * e; }
  if (k >= 1 && !d.pooled) {
    d.pooled = true;
    dustPuff(new THREE.Vector3(d.x - Math.sin(d.yaw) * 1.4, 0, d.z - Math.cos(d.yaw) * 1.4), 7, 0.3);
    const along = 0.8 + 0.9; // under the torso once fallen
    const pool = groundSplat(d.x - Math.sin(d.yaw) * along, d.z - Math.cos(d.yaw) * along, 1.3);
    pool.scale.set(0.05, 0.05, 1); fx.push({ obj: pool, life: 1, max: 1, grow: 1.1, keep: true });
  }
}
// Rigged convicts: pick an attitude clip from movement + state, then layer the aim hold, aim pitch, recoil, flinch and air tuck on the bones.
// AIM_POSE: two-handed hold with the gun up at the shoulder, laid over the Aim / RunAim clips (their baked arms held it low at the chest).
const AIM_POSE = {
  Spine2: [0.04, -0.2, 0], Neck: [0.02, 0.14, 0], Head: [0.04, 0.08, 0],
  RightShoulder: [0, 0, 0.12], RightArm: [-0.75, 0.2, 0.45], RightForeArm: [-1.5, 0, 0], RightHand: [0.6, 0, 0], // elbow tucked, stock at the shoulder
  LeftShoulder: [0, 0, -0.08], LeftArm: [-1.3, -0.9, 0.1], LeftForeArm: [-0.75, 0, 0], LeftHand: [0.1, 0, 0.3], // support hand under the barrel
};
const _aq = new THREE.Quaternion(), _ae = new THREE.Euler();
function rigAnimate(mesh, st, vel, dt, opt = {}) {
  const r = mesh.userData.rigBody, U = r.userData, B = U.bones, yaw = mesh.rotation.y;
  const sp = Math.hypot(vel.x, vel.z), fwd = vel.x * Math.sin(yaw) + vel.z * Math.cos(yaw);
  const isBot = mesh === botMesh, ended = ['roundEnd', 'matchEnd'].includes(match.state);
  const won = ended && (isBot ? player.hp <= 0 && !bot.dead : bot.dead && player.hp > 0);
  const run = sp > 1.2 && !opt.air && !opt.slide;
  // keep the gun up for a moment after each shot, so tapping a semi-auto doesn't bob the arms up and down every shot
  st.aimT = opt.aim ? 0.9 : Math.max(0, (st.aimT || 0) - dt); const aiming = st.aimT > 0 && !opt.heal;
  st.ck = (st.ck || 0) + ((opt.crouch && !opt.slide && !opt.air && !won ? 1 : 0) - (st.ck || 0)) * Math.min(1, dt * 12); // crouch blend
  const crouched = st.ck > 0.5;
  const clip = won ? 'Victory' : run && !crouched ? (aiming ? 'RunAim' : 'Run') : aiming ? 'Aim' : 'Idle';
  U.play(clip);
  if (U.cur) U.cur.timeScale = run && !crouched ? Math.sign(fwd || 1) * Math.max(0.7, sp / 7.5) : 1;
  // the extra bends below are added on top of the clip; bones a clip doesn't key (Aim has no Spine/Spine1) would keep them and
  // pile up every frame (the "folding" rival), so start each frame from the bind pose and let the mixer key what it keys
  if (U.rest) for (const n of RIG_PROC) if (B[n] && U.rest[n]) B[n].quaternion.copy(U.rest[n]);
  U.mixer.update(dt);
  const A = U.actions, aw = Math.min(1, [A.Aim, A.RunAim].reduce((s, a) => s + (a && a.isRunning() ? a.getEffectiveWeight() : 0), 0));
  if (aw > 0.01) for (const n in AIM_POSE) { const b = B[n]; if (b) b.quaternion.slerp(_aq.setFromEuler(_ae.set(...AIM_POSE[n])), aw); }
  // aim pitch: the chest follows where the gun points (split over the spine so it bends, not snaps)
  const pitch = Math.max(-0.8, Math.min(0.8, opt.pitch || 0)) * aw;
  if (pitch) for (const n of ['Spine1', 'Spine2']) if (B[n]) B[n].rotateX(-pitch * 0.5);
  // recoil: one short kick per shot. Both arms and the chest move together, so the hands stay on the gun
  if ((opt.recoil || 0) > (st.lastRec || 0) + 0.005) st.kick = 1; st.lastRec = opt.recoil || 0;
  st.flinch = Math.max(0, (st.flinch || 0) - dt * 4); st.kick = Math.max(0, (st.kick || 0) - dt * 10);
  const kk = st.kick * st.kick * (aw > 0.3 ? 1 : 0.5);
  if (B.Spine2) B.Spine2.rotation.x -= kk * 0.07 + st.flinch * 0.22;
  if (B.RightArm) B.RightArm.rotation.x -= kk * 0.06; if (B.LeftArm) B.LeftArm.rotation.x -= kk * 0.06;
  if (B.Head) B.Head.rotation.x -= st.flinch * 0.35;
  if (opt.air) for (const S of ['Left', 'Right']) { if (B[S + 'UpLeg']) B[S + 'UpLeg'].rotation.x -= 0.55; if (B[S + 'Leg']) B[S + 'Leg'].rotation.x += 0.9; }
  if (opt.slide && B.Spine) { B.Spine.rotation.x -= 0.35; for (const S of ['Left', 'Right']) if (B[S + 'UpLeg']) B[S + 'UpLeg'].rotation.x -= S === 'Left' ? 1.1 : 0.3; }
  if (opt.twitch && B.Spine) B.Spine.rotation.z += opt.twitch;
  if (opt.heal) rigHeal(B, opt.heal);
  return st.ck > 0.01 ? rigCrouch(B, st, sp, fwd, dt) : 0;
}
const RIG_PROC = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftShoulder', 'RightShoulder', 'LeftArm', 'RightArm', 'LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot'];
// Crouch: hips drop ~0.4 m, knees deep, feet flat under the body, chest tipped forward over the knees.
// Crouch-walking is a short, low heel-to-toe step (not the run clip in slow motion). Returns the body's height offset.
function rigCrouch(B, st, sp, fwd, dt) {
  const w = st.ck, mv = Math.min(1, sp / 2.2), dir = sp > 0.05 && fwd < -0.3 * sp ? -1 : 1;
  st.cph = (st.cph || 0) + sp * dt / 0.75 * Math.PI * dir; // one step ≈ 0.75 m
  const set = (n, x, y = 0, z = 0) => { const b = B[n]; if (b) b.quaternion.slerp(_aq.setFromEuler(_ae.set(x, y, z)), w); };
  for (const [S, o, spl] of [['Left', 0, 1], ['Right', Math.PI, -1]]) {
    const s = Math.sin(st.cph + o) * mv, lift = Math.max(0, Math.cos(st.cph + o)) * mv; // swing fore/aft, lift on the way forward
    const a = 1.15 + 0.32 * s + 0.12 * lift, k = 2.15 + 0.1 * s + 0.35 * lift; // thigh forward, knee bend
    set(S + 'UpLeg', -a, 0, 0.1 * spl); set(S + 'Leg', k); set(S + 'Foot', a - k + 0.1 * lift); // foot stays flat on the floor
  }
  set('Spine', 0.3, 0, 0); // tip forward over the knees (aim pitch still bends Spine1/Spine2 on top)
  if (B.Spine1) B.Spine1.rotateX(0.08 * w);
  if (B.Head) B.Head.rotateX(-0.25 * w); // keep the eyes level
  return -0.42 * w + 0.025 * Math.abs(Math.sin(st.cph)) * mv * w;
}
// STIM jab on the rigged body (0..1): syringe comes up in the left hand, then drives down into the thigh; chest hunches, head looks down.
const STIM_GEO = { body: new THREE.CylinderGeometry(0.018, 0.018, 0.11, 10), fluid: new THREE.CylinderGeometry(0.013, 0.013, 0.085, 10), cap: new THREE.CylinderGeometry(0.022, 0.022, 0.016, 10), needle: new THREE.CylinderGeometry(0.0025, 0.0025, 0.05, 4) };
function stimProp(scale = 1) { // a glowing green auto-injector, needle along -y
  const g = new THREE.Group(), add = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; g.add(m); return m; };
  add(STIM_GEO.body, new THREE.MeshBasicMaterial({ color: 0xd8f5e0, transparent: true, opacity: 0.45, depthWrite: false }), 0);
  const fl = add(STIM_GEO.fluid, new THREE.MeshBasicMaterial({ color: 0x3aff7a }), -0.004); g.userData.fluid = fl;
  add(STIM_GEO.cap, celMat(0x24202c, { skinned: false }), 0.062); add(STIM_GEO.cap, celMat(0x3aff7a, { skinned: false }), -0.058);
  add(STIM_GEO.needle, new THREE.MeshBasicMaterial({ color: 0xc8ccd4 }), -0.09);
  g.scale.setScalar(scale); return g;
}
function rigHeal(B, k) {
  const hand = B.LeftHand; if (!hand) return;
  let sy = hand.userData.stim; if (!sy) { sy = hand.userData.stim = stimProp(1.7 / RIG.scale); sy.position.set(0, -0.1, 0.02); hand.add(sy); /* hand +y runs back up the wrist: the needle points out past the fingers */ }
  sy.visible = k > 0 && k < 0.98; sy.userData.fluid.scale.y = Math.max(0.05, 1 - Math.max(0, (k - 0.45) / 0.35));
  const ss = (a, b) => { const x = Math.min(1, Math.max(0, (k - a) / (b - a))); return x * x * (3 - 2 * x); };
  const up = ss(0, 0.3) * (1 - ss(0.32, 0.45)), stab = ss(0.32, 0.45) * (1 - ss(0.8, 1)), w = Math.sin(Math.min(1, k) * Math.PI) ** 0.5; // envelope
  const set = (n, e) => { const b = B[n]; if (b) b.quaternion.slerp(_aq.setFromEuler(_ae.set(...e)), w); };
  set('LeftArm', [-0.95 * up - 0.45 * stab, -0.25 * up, -0.2 * up + 0.2 * stab]);
  set('LeftForeArm', [-1.35 * up - 0.55 * stab, 0, 0]); set('LeftHand', [0.2 * up + 0.6 * stab, 0, 0]); // stab: fist on the front of the thigh, needle in
  if (B.Spine2) B.Spine2.rotateX(0.18 * stab * w); if (B.Spine1) B.Spine1.rotateX(0.12 * stab * w);
  if (B.Head) B.Head.rotateX(0.35 * stab * w);
}
const healK = (t) => (t > 0 ? Math.min(1, 1 - t / STIM.jab) : 0);
// Procedural body motion (shared by the player's body and the rival): distance-driven gait with weight shift,
// lean into acceleration, strafe steps, a gun held at the shoulder, breathing at rest, and a flinch on every hit.
const _zero3 = new THREE.Vector3();
function animateBody(mesh, st, vel, dt, opt = {}) {
  if (mesh.userData.rigBody) return rigAnimate(mesh, st, vel, dt, opt);
  st.phase = st.phase || 0; st.flinch = Math.max(0, (st.flinch || 0) - dt * 4); st.lean = st.lean || new THREE.Vector2();
  const yaw = mesh.rotation.y, fx_ = Math.sin(yaw), fz = Math.cos(yaw);
  const fwd = vel.x * fx_ + vel.z * fz, side = vel.x * fz - vel.z * fx_, sp = Math.hypot(vel.x, vel.z);
  const k = Math.min(1, sp / 8.4), air = !!opt.air, slide = !!opt.slide;
  st.phase += (air || slide ? 0 : sp * dt / 1.35) * Math.PI; // one stride ≈ 2.5 m at a run
  const ph = st.phase, t = performance.now() / 1000;
  // lean follows speed with some lag, so starts and stops have weight
  st.lean.x += ((fwd / 6.6) * 0.16 - st.lean.x) * Math.min(1, dt * 6);
  st.lean.y += ((-side / 6.6) * 0.12 - st.lean.y) * Math.min(1, dt * 6);
  const sway = Math.sin(ph) * 0.045 * k; // hips shift over the planted foot
  mesh.rotation.order = 'YXZ';
  mesh.rotation.x = st.lean.x - st.flinch * 0.28 + (sp < 0.3 ? Math.sin(t * 1.7) * 0.008 : 0);
  st.slideK = (st.slideK || 0) + ((slide ? 1 : 0) - (st.slideK || 0)) * Math.min(1, dt * 14);
  mesh.rotation.x = mesh.rotation.x * (1 - st.slideK) - 0.55 * st.slideK; // lean back into a feet-first slide
  mesh.rotation.z = st.lean.y + sway + (opt.twitch || 0);
  // legs: forward/back swing with a strafe component; airborne tucks
  const dirF = sp > 0.05 ? fwd / sp : 1, dirS = sp > 0.05 ? side / sp : 0;
  const amp = (0.25 + 0.5 * k) * Math.min(1, sp / 1.2);
  const L = mesh.children[0], R = mesh.children[1];
  const LK = L.userData.lower, RK = R.userData.lower; let kl = 0, kr = 0;
  if (slide) { L.rotation.set(-1.25, 0, 0.1); R.rotation.set(-0.35, 0, -0.1); kl = 0.15; kr = 1.1; }
  else if (air) { L.rotation.set(-0.7, 0, 0); R.rotation.set(0.2, 0, 0); kl = 1.0; kr = 0.45; }
  else {
    L.rotation.x = Math.sin(ph) * amp * dirF; R.rotation.x = -Math.sin(ph) * amp * dirF;
    L.rotation.z = Math.max(0, Math.sin(ph)) * amp * 0.5 * dirS; R.rotation.z = Math.max(0, -Math.sin(ph)) * amp * 0.5 * dirS;
    const st_ = 1 - Math.min(1, sp / 1.2); // contrapposto at rest: weight on the left leg, right knee eased forward
    L.rotation.z -= 0.05 * st_; R.rotation.z += 0.07 * st_; R.rotation.x -= 0.08 * st_;
    kl = 0.03 * st_ + Math.max(0, Math.sin(ph + 0.9)) * amp * 1.5 * (sp > 0.3 ? 1 : 0) + 0.12 * k; // knee folds as the leg swings through
    kr = 0.16 * st_ + Math.max(0, -Math.sin(ph + 0.9)) * amp * 1.5 * (sp > 0.3 ? 1 : 0) + 0.12 * k;
  }
  if (LK) { LK.rotation.x += (kl - LK.rotation.x) * Math.min(1, dt * 18); RK.rotation.x += (kr - RK.rotation.x) * Math.min(1, dt * 18); }
  // arms: gun up at the shoulder; carried lower and swinging a little on a run when not aiming; recoil kicks the arms
  if (!opt.keepArms) {
    const aim = opt.aim ? 1 : 0, carry = (1 - aim) * k;
    const bob = Math.sin(ph * 2) * 0.05 * k, kick = (opt.recoil || 0) * 0.25;
    mesh.children[4].rotation.set(-0.35 + carry * 0.3 + bob - kick - st.flinch * 0.3, 0, -0.08);
    mesh.children[5].rotation.set(-0.35 + carry * 0.3 - bob - kick - st.flinch * 0.2, 0, 0.08);
    const EL = mesh.children[4].userData.lower, ER = mesh.children[5].userData.lower; // elbows fold so the hands meet the weapon
    if (EL) { EL.rotation.set(-1.05 - carry * 0.25 + kick * 0.5, 0, 0.12); ER.rotation.set(-1.05 - carry * 0.25 + kick * 0.5, 0, -0.12); }
  }
  // vertical: two dips per stride, breathing at rest
  if (st.slideK > 0.05) return -0.42 * st.slideK;
  return air ? 0 : sp > 0.3 ? -Math.abs(Math.cos(ph)) * 0.05 * (0.4 + k) + 0.03 * (0.4 + k) : Math.sin(t * 1.7) * 0.006;
}
function resetPose(mesh) {
  mesh.scale.set(1, 1, 1);
  if (mesh.userData.rigBody) { mesh.rotation.order = 'YXZ'; mesh.rotation.x = 0; mesh.rotation.z = 0; return; }
  mesh.children[4].rotation.set(-0.35, 0, -0.08); mesh.children[5].rotation.set(-0.35, 0, 0.08);
  mesh.children[0].rotation.set(0, 0, 0); mesh.children[1].rotation.set(0, 0, 0);
  for (const i of [0, 1]) mesh.children[i].userData.lower?.rotation.set(0, 0, 0);
  for (const i of [4, 5]) mesh.children[i].userData.lower?.rotation.set(-1.05, 0, i === 4 ? 0.12 : -0.12);
  mesh.rotation.order = 'YXZ'; mesh.rotation.x = 0; mesh.rotation.z = 0;
}
function updatePlayer(dt) {
  const canMove = match.state === 'playing' || match.state === 'roundEnd' || (match.state === 'matchEnd' && !match.post);
  const fwd = (held('fwd') ? 1 : 0) - (held('back') ? 1 : 0) + touch.my; // rebindable (Settings > CONTROLS)
  const side = (held('right') ? 1 : 0) - (held('left') ? 1 : 0) + touch.mx;
  const touchSprint = Math.hypot(touch.mx, touch.my) > 0.95 && touch.my > 0.7;
  const sprint = (held('sprint') || touchSprint || player.runJump) && fwd > 0 && !player.ads && !player.crouch && !(Math.abs(player.leanA || 0) > 0.3);
  if (sprint) player.crouch = false;
  const busy = player.cd > 0 || player.railCharge > 0, H = HANDLING[wid()];
  const onPuddle = wid() === 'splatter' && zones.some((z) => z.dps && (player.pos.x - z.x) ** 2 + (player.pos.z - z.z) ** 2 < z.r * z.r); // HAZMAT
  player.shockT = Math.max(0, (player.shockT || 0) - dt);
  const speed = (player.shockT > 0 ? 0.45 : 1) * (player.stimJab > 0 ? 0.7 : 1) * (1 - 0.35 * Math.abs(player.leanA || 0)) * (player.crouch ? MOVE.crouch : player.ads ? MOVE.ads * SG().move : sprint && !busy ? MOVE.sprint : MOVE.walk) * (F().crimeId === 'chassis' ? 1.06 : 1) * (busy ? H.move : 1) * (onPuddle ? 1.1 : 1); // OVERCLOCKED STRIDE, handling
  const wish = new THREE.Vector3(
    -Math.sin(player.yaw) * fwd + Math.cos(player.yaw) * side, 0,
    -Math.cos(player.yaw) * fwd - Math.sin(player.yaw) * side);
  if (wish.lengthSq() > 1) wish.normalize();
  wish.multiplyScalar(speed);
  if (!canMove || player.hp <= 0) wish.set(0, 0, 0);
  const grounded = player.pos.y <= (player.ground || 0) + 0.001;
  player.slideCd = Math.max(0, (player.slideCd || 0) - dt); player.jumpBuf = Math.max(0, (player.jumpBuf || 0) - dt); player.wallCd = Math.max(0, (player.wallCd || 0) - dt); player.slideBuf = Math.max(0, (player.slideBuf || 0) - dt);
  if (grounded) player.wallJumps = 0;
  if (player.climb) { // CLIMB: pull up onto the ledge, then step onto it
    const k = player.climb; k.t += dt; const u = Math.min(1, k.t / MOVE.climbT);
    player.pos.y = k.y0 + (k.top - k.y0) * Math.min(1, u * 1.25); if (u > 0.6) { const s = (u - 0.6) / 0.4; player.pos.x = k.x0 + (k.x - k.x0) * s; player.pos.z = k.z0 + (k.z - k.z0) * s; }
    player.vel.set(0, 0, 0); player.vy = 0;
    if (u >= 1) { player.climb = null; player.ground = k.top; const f = new THREE.Vector3(k.x - k.x0, 0, k.z - k.z0).normalize(); player.vel.copy(f).multiplyScalar(MOVE.walk * 0.8); }
    player.camY = player.camY == null ? player.pos.y : player.camY + (player.pos.y - player.camY) * Math.min(1, dt * 16);
    camera.position.set(player.pos.x, player.camY + player.eye, player.pos.z); camera.rotation.set(player.pitch, player.yaw, 0); slideLoop(false); return;
  }
  player.coyote = grounded ? MOVE.coyote : Math.max(0, (player.coyote || 0) - dt);
  if (player.slide > 0) { // slide: momentum bleeds off, a little steering
    player.slide -= dt;
    const sp = Math.hypot(player.vel.x, player.vel.z) * (1 - dt * 1.6);
    if (wish.lengthSq() > 0.01) player.slideDir.lerp(wish.clone().normalize(), Math.min(1, dt * 1.5)).normalize();
    player.vel.set(player.slideDir.x * sp, 0, player.slideDir.z * sp);
    if (!canMove || player.hp <= 0 || player.slide <= 0 || sp < 3) { player.slide = 0; if (player.slide <= 0 && sp >= 3 && held('crouch')) player.crouch = true; }
  } else if (grounded) player.vel.lerp(wish, Math.min(1, dt * 14)); // snappy on foot
  else { // in the air: steer, but never lose your run-up speed while you still push forward
    const sp0 = Math.hypot(player.vel.x, player.vel.z); player.vel.lerp(wish, Math.min(1, dt * 3.5));
    if (wish.lengthSq() > 0.1) { const sp1 = Math.hypot(player.vel.x, player.vel.z), keep = Math.max(sp1, sp0 * (1 - dt * 0.15)); if (sp1 > 0.01) { player.vel.x *= keep / sp1; player.vel.z *= keep / sp1; } }
  }
  if (grounded) player.runJump = false;
  player.padT = Math.max(0, (player.padT || 0) - dt); if (grounded && canMove && player.hp > 0 && !(player.padT > 0)) padBoost();
  tryJump();
  if (player.air && fwd > 0 && canMove && player.hp > 0 && !(player.slide > 0) && player.vy < 4) { // auto ledge grab: push forward into a wall in the air
    const dx = -Math.sin(player.yaw), dz = -Math.cos(player.yaw), L = ledgeAhead(player.pos, dx, dz, MOVE.climbUp);
    if (L && wallNear(player.pos, 0.25)) { player.climb = { t: 0, y0: player.pos.y, top: L.top, x0: player.pos.x, z0: player.pos.z, x: L.x, z: L.z }; player.slide = 0; sfx('hop', 0.6); dustPuff(new THREE.Vector3(L.x, L.top, L.z), 3, 0.12); }
  }
  player.pos.addScaledVector(player.vel, dt);
  const reach = grounded ? STEP_UP : MANTLE; // on foot: walk up steps; in the air: grab and mantle ledges
  resolveCircle(player.pos, PLAYER_R, reach);
  player.vy -= MOVE.grav * dt; player.pos.y += player.vy * dt;
  const ceil = ceilingAt(player.pos.x, player.pos.z, player.ground || 0);
  if (player.pos.y + BODY_H > ceil && player.vy > 0) { player.vy = 0; player.pos.y = ceil - BODY_H; }
  const gnd = groundAt(player.pos.x, player.pos.z, player.pos.y, PLAYER_R, reach);
  if (player.pos.y <= gnd) {
    if (player.vy < -2.5) { player.land = 0.16; dustPuff(player.pos, 4, 0.16); landSound(-player.vy); }
    if (player.slideBuf > 0 && player.air) { // landed with a slide queued: go straight into it, carrying the jump speed
      const flat = Math.hypot(player.vel.x, player.vel.z); player.slideBuf = 0;
      if (flat > MOVE.walk * 0.6) { player.slide = MOVE.slideT; player.slideCd = MOVE.slideT + MOVE.slideCd; player.slideDir = new THREE.Vector3(player.vel.x, 0, player.vel.z).normalize(); player.vel.copy(player.slideDir).multiplyScalar(Math.max(flat * MOVE.landSlide, MOVE.slide)); player.crouch = false; player.ads = false; dustPuff(player.pos, 6, 0.2); beatPop('JUMP SLIDE'); }
    }
    if (gnd - player.pos.y > 0.35 && !grounded) sfx('hop', 0.5); // mantled up onto a ledge
    player.pos.y = gnd; player.vy = 0;
  }
  player.ground = gnd; player.air = player.pos.y > gnd + 0.02;
  { const flat = Math.hypot(player.vel.x, player.vel.z); // movement audio: footsteps while on foot, scrape loop while sliding
    slideLoop(player.slide > 0 && !player.air && player.hp > 0, flat);
    footsteps(dt, flat, !player.air && !(player.slide > 0) && player.hp > 0 && canMove); }
  player.land = Math.max(0, (player.land || 0) - dt);
  player.camY = player.camY == null || Math.abs(player.camY - player.pos.y) > 3 ? player.pos.y : player.camY + (player.pos.y - player.camY) * Math.min(1, dt * (player.pos.y > player.camY ? 14 : 30));

  player.eye += ((player.slide > 0 ? EYE_CROUCH - 0.15 : player.crouch ? EYE_CROUCH : EYE_STAND) - player.eye) * Math.min(1, dt * (player.slide > 0 ? 18 : 12));
  player.recoil = Math.max(0, player.recoil - dt * 2.5);
  updateLean(dt);
  camera.position.set(player.pos.x, player.camY + player.eye - Math.abs(player.leanA || 0) * 0.06, player.pos.z).add(leanOff());
  camera.rotation.set(player.pitch, player.yaw, -(player.leanA || 0) * LEAN.roll);
  viewGun.visible = !thirdPerson && player.hp > 0 && !viewGun.userData.scoped && !RACE();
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
    playerMesh.rotation.set(0, player.yaw + Math.PI, (player.leanA || 0) * LEAN.botRoll * 0.9);
    // squash & stretch: stretch while airborne, squash on landing, and bob to the beat when idle
    const air = player.air ? Math.min(0.16, Math.abs(player.vy) * 0.035) : 0, squash = player.land > 0 ? -0.18 * Math.sin((player.land / 0.16) * Math.PI) : 0;
    const st = 1 + air + squash;
    playerMesh.scale.set(1 / Math.sqrt(st), (player.slide > 0 ? 1 : player.eye / EYE_STAND) * st, 1 / Math.sqrt(st));
    if (player.hp > 0) playerMesh.position.y += animateBody(playerMesh, player.anim || (player.anim = {}), player.vel, dt, { air: player.air, slide: player.slide > 0, crouch: player.crouch, aim: player.ads || player.cd > 0 || player.mouseDown, recoil: player.recoil, pitch: player.pitch, heal: healK(player.stimJab), keepArms: player.reload > 0 });
    if (player.hp > 0 && !playerMesh.userData.rigBody) { // reload in third person: support hand drops to the belt for a fresh mag, then slaps it in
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
  const bob = player.vel.length() > 0.5 && !player.air ? Math.sin(performance.now() / (sprint ? 90 : 130)) * 0.012 : 0;
  const target = (player.ads ? ADS : HIP).clone(); target.y += bob; target.z += player.cd > 0.05 ? 0.03 : 0;
  viewGun.position.lerp(target, Math.min(1, dt * 14));
  updateMelee(dt);
  applyReloadPose();
  updateViewStim();
  applySwapPose(dt);
  const sl = $('speed'); const fast = (sprint || player.slide > 0) && player.vel.length() > 6.5;
  sl.style.opacity = fast ? 0.55 : 0; if (fast) sl.style.transform = `rotate(${(Math.random() * 6) | 0}deg) scale(1.2)`;
  camera.fov += ((player.ads ? SG().fov + (thirdPerson ? (SG().fov < 40 ? 12 : 8) : 0) : player.slide > 0 ? 78 : sprint ? 74 : 70) - camera.fov) * Math.min(1, dt * 14); camera.updateProjectionMatrix();
  $('crosshair').style.opacity = player.ads && !thirdPerson ? 0 : 1;
  { const sg = sightOf(wid()), show = player.ads && !thirdPerson && sg !== 'iron' && player.hp > 0; const r = $('sightRet'); r.className = show ? 'on ' + sg : ''; viewGun.userData.scoped = show && sg === 'scope'; }

  updateHitDirs(dt);
  player.cd -= dt; updateRailCharge(dt); player.bloom = Math.max(0, (player.bloom || 0) - dt * (player.mouseDown ? 0.02 : 0.12));
  if ((player.tetherOff -= dt) <= 0) player.tether = 0;
  if (player.reload > 0) { player.reload -= dt; if (player.reload <= 0) { player.ammo = magSize(); player.reload = 0; } }
  if (!player.mouseDown) player.semiLock = false;
  if (canShoot() && player.mouseDown && player.cd <= 0 && player.reload <= 0 && player.ammo > 0 && !(player.stimJab > 0) && !(player.meleeSwing > 0) && !(AUTO_GUNS[wid()]?.semi && player.semiLock)) { fireWeapon(); if (AUTO_GUNS[wid()]?.semi) player.semiLock = true; }
}

// ---------- Bot AI ----------
// VOLT plays like a person: keeps a fighting range, ADAD-strafes, dodges when hit, falls back to cover to
// reload or when losing, peeks out again, pushes when you're reloading or hurt, hunts your last
// position, flanks, and hears your shots. Aim settles the longer VOLT tracks you.
// LEAN / PEEK: Q / E (or the touch ◀ ▶ buttons) tilt you out around cover; the bot leans out of its cover too
const LEAN = { dist: 0.5, roll: 0.13, botRoll: 0.33, botDist: 0.55 };
function leanOff() { const a = player.leanA || 0; return a ? new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw)).multiplyScalar(a * (player.leanMax ?? LEAN.dist)) : new THREE.Vector3(); }
function botLeanOff(h = 1) { const a = bot.leanA || 0; return a ? new THREE.Vector3(Math.cos(bot.yaw), 0, -Math.sin(bot.yaw)).multiplyScalar(a * LEAN.botDist * h) : new THREE.Vector3(); }
// Third-person matches: everyone, bots too, gets the over-the-shoulder view (same offsets as the player's camera), so a bot
// can spot you around a corner it couldn't see past with its own eyes. It only learns where you are: it still needs a
// clear line from its own eyes and gun to shoot. First-person matches: bots only see from their eyes.
function shoulderCam(eye, yaw) {
  const f = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), cam = eye.clone().addScaledVector(f, -3).add(new THREE.Vector3(-f.z * 0.75, 0.35, f.x * 0.75));
  return blocked(eye, cam) ? null : cam; // a wall right behind it: no extra view
}
function botEye() { return new THREE.Vector3(bot.pos.x, (bot.baseY || 0) + 1.65, bot.pos.z).add(botLeanOff()); }
function playerAimPoint() { return new THREE.Vector3(player.pos.x, player.pos.y + player.eye - 0.25, player.pos.z).add(leanOff()); }
function updateLean(dt) {
  const want = player.hp > 0 && match.state !== 'menu' && player.slide <= 0 && !player.climb ? ((held('leanR') ? 1 : 0) - (held('leanL') ? 1 : 0) || touch.lean || 0) : 0;
  player.leanA = (player.leanA || 0) + (want - (player.leanA || 0)) * Math.min(1, dt * 10);
  if (Math.abs(player.leanA) < 0.01) { player.leanA = 0; player.leanMax = LEAN.dist; return; }
  const side = Math.sign(player.leanA), head = new THREE.Vector3(player.pos.x, player.camY + player.eye, player.pos.z), dir = new THREE.Vector3(Math.cos(player.yaw) * side, 0, -Math.sin(player.yaw) * side);
  ray.set(head, dir); ray.far = LEAN.dist + 0.25; const hit = ray.intersectObjects(solids, false)[0];
  player.leanMax = hit ? Math.max(0, hit.distance - 0.25) : LEAN.dist; // never lean your head into a wall
}
const _we = new THREE.Vector3();
function seesFrom(w, pAim) { _we.set(w.x, w.y + 1.65, w.z); return !blocked(_we, pAim); }
function reachable(w) {
  const t = w.st && (bot.baseY || 0) < w.st.top - 0.5 ? w.st.path[0] : w; // high ground: can it get to the foot of the stairs?
  const y = (bot.baseY || 0) + 0.5; return !blocked(new THREE.Vector3(bot.pos.x, y, bot.pos.z), new THREE.Vector3(t.x, Math.max(y, t.y + 0.5), t.z));
}
const wclone = (w) => { if (!w) return null; const c = w.clone(); c.st = w.st; return c; };
function onStruct() { return STRUCTS.find((S) => bot.baseY > S.top - 0.4 && bot.pos.x > S.minX - 0.3 && bot.pos.x < S.maxX + 0.3 && bot.pos.z > S.minZ - 0.3 && bot.pos.z < S.maxZ + 0.3); }
function sampleSpot(maxD, score) { // best of a random sample of waypoints near the bot
  let best = null, bs = Infinity;
  for (let i = 0; i < 40; i++) {
    const w = waypoints[(Math.random() * waypoints.length) | 0], d = w.distanceTo(bot.pos);
    if (d > maxD || d < 0.8) continue;
    const s = score(w, d) - (w.y > 1 ? bot.diff.flank * 2.5 : 0); if (s < bs && reachable(w)) { bs = s; best = w; } // likes high ground
  }
  return wclone(best);
}
function findCover() { // close spot the player can't see, preferably not toward them
  const pAim = playerAimPoint();
  return sampleSpot(11, (w, d) => seesFrom(w, pAim) ? Infinity : d - Math.min(10, w.distanceTo(player.pos)) * 0.4);
}
function findPeek() { // short step out of cover that has a line on the player
  const pAim = playerAimPoint();
  return sampleSpot(6, (w, d) => seesFrom(w, pAim) ? d + Math.abs(w.distanceTo(player.pos) - bot.diff.range) * 0.2 : Infinity);
}
function findFlank() { // a spot off to the side of where the player was last seen
  const ref = bot.lastSeen || player.pos, cur = bot.pos.clone().sub(ref).setY(0).normalize();
  return sampleSpot(20, (w) => {
    const v = w.clone().sub(ref).setY(0), r = v.length(); if (r < 6 || r > 15) return Infinity;
    return v.normalize().dot(cur) * 6 + Math.random() * 3; // wants a wide angle from the current line
  });
}
function pickWaypoint(nearPlayer) {
  let best = null, bestScore = Infinity;
  for (let i = 0; i < 25; i++) {
    const w = waypoints[(Math.random() * waypoints.length) | 0];
    const ref = nearPlayer ? (bot.lastSeen || player.pos) : bot.pos;
    const score = w.distanceTo(ref) + Math.random() * 6 + (nearPlayer ? 0 : -w.distanceTo(bot.pos) * 0.3);
    if (score < bestScore && reachable(w)) { best = w; bestScore = score; }
  }
  return wclone(best);
}
function botHeard(pos) { // the player fired: VOLT knows roughly where you are
  if (bot.dead || match.state !== 'playing') return;
  if (pos.distanceTo(bot.pos) < 30) { bot.lastSeen = pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, 0, (Math.random() - 0.5) * 3)); bot.unseenT = Math.min(bot.unseenT, 1); }
}
function botTryLean() { // from cover: is there a side where a sideways lean sees you while the body stays covered?
  if ((bot.target && bot.pos.distanceTo(bot.target) > 0.9) || player.hp <= 0) return false; // at its cover spot (or holding where it is)
  const aim = playerAimPoint(), base = new THREE.Vector3(bot.pos.x, (bot.baseY || 0) + 1.65, bot.pos.z);
  const yaw = Math.atan2(aim.x - bot.pos.x, aim.z - bot.pos.z), side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  for (const s of Math.random() < 0.5 ? [1, -1] : [-1, 1]) {
    const e = base.clone().addScaledVector(side, s * LEAN.botDist);
    ray.set(base, side.clone().multiplyScalar(s)); ray.far = LEAN.botDist + 0.2; if (ray.intersectObjects(solids, false)[0]) continue; // wall on that side
    if (!blocked(e, aim)) { bot.mode = 'lean'; bot.yaw = yaw; bot.leanSide = s; bot.leanT = 0.8 + Math.random() * 0.8; bot.leans = (bot.leans || 0) + 1; return true; }
  }
  return false;
}
function botHurt() { // getting shot: react, and dodge the other way
  if (bot.mode === 'lean' && Math.random() < 0.6) bot.leanT = Math.min(bot.leanT, 0.12); // tagged while peeking: duck back in
  bot.seeTime = Math.max(bot.seeTime, bot.diff.react * 0.6);
  if (Math.random() < bot.diff.dodge) { bot.strafe *= -1; bot.strafeT = bot.diff.strafeMin + Math.random() * 0.5; }
  if (Math.random() < bot.diff.dodge * 0.25 && !(bot.hop > 0)) bot.vy = 6.2;
}
function botMoveTo(target, speed) {
  if (!target) return new THREE.Vector3();
  if (!target.st && target.y > 0.9) target.st = STRUCTS.find((S) => target.y > S.top - 0.6 && target.x > S.minX - 0.4 && target.x < S.maxX + 0.4 && target.z > S.minZ - 0.4 && target.z < S.maxZ + 0.4);
  let goal = target; const by = bot.baseY || 0, on = onStruct();
  const near = (p) => Math.hypot(p.x - bot.pos.x, p.z - bot.pos.z) < 0.6;
  if (on && target.st !== on && by > 1) { // coming down: back to the top of the stairs, then down them (progress only moves forward)
    const P = on.path; if (bot.downS !== on) { bot.downS = on; bot.downI = P.length - 1; }
    let i = bot.downI; while (i > 0 && (near(P[i]) || by <= P[i - 1].y + 0.05)) i--; bot.downI = i; goal = P[i];
  } else if (target.st && !on && by < target.st.top - 0.5) { // going up: foot of the stairs, then each step
    const P = target.st.path; if (bot.upS !== target.st || by < P[bot.upI].y - 1.2) { bot.upS = target.st; bot.upI = 0; }
    let i = bot.upI; while (i < P.length - 1 && (near(P[i]) || by >= P[i + 1].y - 0.05)) i++; bot.upI = i; goal = P[i];
  } else { bot.upS = bot.downS = null; }
  const d = goal.clone().sub(bot.pos).setY(0);
  return d.lengthSq() < 0.04 ? new THREE.Vector3() : d.normalize().multiplyScalar(speed);
}
// ---- Tactics ----
// Range it wants against the weapon you carry: stay out of reach of close-range guns, crowd long guns.
const PLAYER_REACH = { flash: 'close', smg: 'close', jump: 'close', splatter: 'mid', slinger: 'mid', plasma: 'mid', rifle: 'long', rail: 'long', capsule: 'long' };
function wantRange(D) {
  if (Math.random() > D.read) return D.range;
  const r = PLAYER_REACH[wid()] || 'mid';
  return r === 'close' ? 17 : r === 'long' ? 6.5 : D.range;
}
function playerVulnerable() { // reloading, venting, charging the rail or badly hurt
  return player.reload > 0 || player.railCharge > 0 || player.hp < MAX_HP * 0.35 || (wid() === 'capsule' && player.cd > 0.5);
}
function incomingShot() { // a projectile heading at the bot in the next ~0.35 s: returns its velocity
  for (const p of projs) {
    const rel = bot.pos.clone().sub(p.mesh.position).setY(0), v = p.vel.clone().setY(0), sp = v.length(); if (sp < 1) continue;
    const t = rel.dot(v) / (sp * sp); if (t < 0 || t > 0.35) continue;
    const miss = rel.clone().addScaledVector(v, -t).length(); if (miss < 1.2) return v;
  }
  return null;
}
function inHazard(pos) { return zones.some((z) => z.dps && (pos.x - z.x) ** 2 + (pos.z - z.z) ** 2 < (z.r + 0.4) ** 2); }
function findPeekFresh() { // re-peek from a different angle than last time, and not into the spot your crosshair is already on
  const pAim = playerAimPoint(), last = bot.lastPeek;
  return sampleSpot(8, (w, d) => (seesFrom(w, pAim) && !inHazard(w) ? d * 0.6 + Math.abs(w.distanceTo(player.pos) - bot.wantR) * 0.25 - (last ? Math.min(4, w.distanceTo(last)) : 0) + (preAimed(w) ? 6 : 0) : Infinity));
}
function preAimed(w) { // is the player's crosshair (roughly) already on that spot?
  const dx = w.x - player.pos.x, dz = w.z - player.pos.z, l = Math.hypot(dx, dz) || 1;
  return (-Math.sin(player.yaw) * dx - Math.cos(player.yaw) * dz) / l > 0.97; // within ~14°
}
function findAdvance() { // bound forward: a covered spot clearly closer to the player, so the next peek starts nearer
  const pAim = playerAimPoint(), cur = bot.pos.distanceTo(player.pos);
  return sampleSpot(14, (w, d) => { const pd = w.distanceTo(player.pos); return seesFrom(w, pAim) || inHazard(w) || pd > cur - 3 || pd < 5 ? Infinity : d * 0.5 + Math.abs(pd - bot.wantR) * 0.6; });
}
function updateBot(dt) {
  if (bot.dead) {
    if (bot.death) updateDeath(botMesh, bot.death, dt);
    if (match.respawnT > 0 && match.state === 'playing' && (match.respawnT -= dt) <= 0) spawnNextWave();
    return;
  }
  if (NET.on && coop() && !NET.inAI) { // co-op: the host runs the enemy (sometimes against the friend); the guest shows it
    if (!NET.host) { netAnimEnemy(dt); return; }
    if (coopPickMate()) { NET.inAI = true; try { withMate(() => updateBot(dt)); } finally { NET.inAI = false; } return; }
  } else if (NET.on && !coop()) { netAnimRemote(dt); return; } // online duel: the friend drives this body
  if (match.state !== 'playing') { if (botMesh.userData.rigBody) rigAnimate(botMesh, bot.anim || (bot.anim = {}), _zero3, dt, {}); return; } // victory pose / idle between rounds
  const D = blDiff(styledDiff(bot.diff, bot.style)), S = D.style;
  bot.blind = Math.max(0, bot.blind - dt); bot.tag = Math.max(0, bot.tag - dt); bot.glued = Math.max(0, bot.glued - dt); bot.corrode = Math.max(0, (bot.corrode || 0) - dt);
  bot.slam = Math.max(0, (bot.slam || 0) - dt);
  if (bot.kb && bot.kb.lengthSq() > 0.01) {
    bot.pos.addScaledVector(bot.kb, dt); const bx = bot.pos.x, bz = bot.pos.z; bot.kb.multiplyScalar(Math.max(0, 1 - dt * 6)); resolveCircle(bot.pos, PLAYER_R);
    if (bot.slam > 0 && bot.kb.length() > 3 && Math.hypot(bot.pos.x - bx, bot.pos.z - bz) > 0.004) { bot.kb.set(0, 0, 0); wallSlam(); }
  }
  if (bot.stun > 0) { bot.stun -= dt; animateBody(botMesh, bot.anim || (bot.anim = {}), bot.kb && bot.kb.lengthSq() > 0.1 ? bot.kb : _zero3, dt, { twitch: Math.sin(performance.now() / 40) * 0.06 }); return; } // shocked/staggered: twitching in place
  if (bot.climb) { // RUSHER CLIMB: pulling up onto a ledge (same timing as the player's climb)
    const k = bot.climb; k.t += dt; const u = Math.min(1, k.t / (MOVE.climbT * 1.15));
    bot.baseY = k.y0 + (k.top - k.y0) * Math.min(1, u * 1.25); if (u > 0.6) { const q = (u - 0.6) / 0.4; bot.pos.x = k.x0 + (k.x - k.x0) * q; bot.pos.z = k.z0 + (k.z - k.z0) * q; }
    bot.vy = 0; bot.airV = null; bot.yaw = Math.atan2(k.x - k.x0, k.z - k.z0); botMesh.rotation.y = bot.yaw;
    if (u >= 1) { bot.climb = null; bot.baseY = k.top; bot.wallJumps = 0; }
    bot.pos.y = bot.baseY; animateBody(botMesh, bot.anim || (bot.anim = {}), _zero3, dt, { air: true }); return;
  }
  const eye = botEye(), aim = playerAimPoint();
  const toPlayer = aim.clone().sub(eye), flat = toPlayer.clone().setY(0);
  const dist = toPlayer.length();
  const facing = new THREE.Vector3(Math.sin(bot.yaw), 0, Math.cos(bot.yaw));
  const inView = facing.dot(flat.clone().normalize()) > -0.2 || dist < 6;
  const sees = player.hp > 0 && inView && !(bot.blind > 0) && !blocked(eye, aim);

  // reload
  if (bot.reload > 0) { bot.reload -= dt; if (bot.reload <= 0) bot.ammo = botMag(); }
  else if (bot.ammo <= 0 || (!sees && bot.ammo < Math.min(12, botMag() * 0.4) && bot.unseenT > 1)) bot.reload = botReload();

  if (sees) { bot.seeTime += dt; bot.unseenT = 0; bot.lastSeen = player.pos.clone(); }
  else { bot.seeTime = Math.max(0, bot.seeTime - dt * 2); bot.unseenT += dt;
    if (match.tp && player.hp > 0 && inView && !(bot.blind > 0) && (bot.tpT = (bot.tpT || 0) - dt) <= 0) { bot.tpT = 0.12; const c = shoulderCam(eye, bot.yaw); if (c && !blocked(c, aim)) bot.lastSeen = player.pos.clone(); } } // 3rd person match: peeks over its shoulder

  // decide what to do a few times a second
  bot.think -= dt;
  if (bot.think <= 0) {
    bot.think = 0.25 + Math.random() * 0.2;
    bot.wantR = styleRange(S, wantRange(D));
    const losing = bot.hp < MAX_HP * 0.4 && player.hp > bot.hp;
    const sniped = sees && player.ads && dist > 18 && bot.hp < MAX_HP * 0.8; // you're scoped in on it from range: don't stand in the open
    const exposed = sees && bot.mode === 'fight' && (bot.exposedT || 0) > D.expose * (sniped ? 0.45 : 0.8 + Math.random() * 0.4);
    const needCover = ((bot.reload > 0 || bot.ammo < 4 || losing) && bot.brave < D.cover) || (exposed && Math.random() < D.cover && !playerVulnerable());
    const chance = (playerVulnerable() && Math.random() < D.read) || player.hp < bot.hp * 0.6 || (S.rush && bot.ammo > 6 && Math.random() < 0.55); // rushers don't wait for an opening
    if (bot.mode === 'cover') bot.holdT = (bot.holdT || 0) - 0.3;
    if (needCover && bot.mode !== 'cover' && sees) { bot.mode = 'cover'; bot.target = findCover(); bot.exposedT = 0; bot.holdT = (0.5 + Math.random() * 0.6) * S.hold; }
    else if (bot.mode === 'cover' && chance && bot.reload <= 0 && bot.ammo > 6) { bot.mode = 'push'; bot.target = player.pos.clone(); } // you reloaded: punish it
    else if (bot.mode === 'cover' && bot.holdT <= 0 && bot.reload <= 0 && bot.ammo > 0 && (bot.leans || 0) < S.leans && Math.random() < S.lean && botTryLean()) { /* lean out from cover and shoot */ }
    else if (bot.mode === 'lean') { /* busy leaning */ }
    else if (bot.mode === 'cover' && !sees && bot.holdT <= 0 && bot.reload <= 0 && bot.ammo > botMag() * 0.5 && bot.hp > MAX_HP * 0.5 && dist > bot.wantR + 5 && (bot.bounds || 0) < 3 && Math.random() < 0.35 + 0.25 * D.push && (bot.adv = findAdvance())) {
      bot.target = bot.adv; bot.bounds = (bot.bounds || 0) + 1; bot.holdT = bot.pos.distanceTo(bot.target) / Math.max(1, D.speed) + 0.3; // advance: move up to the next cover, then peek from there
    }
    else if (bot.mode === 'cover' && !(needCover && !exposed) && bot.holdT <= 0 && bot.reload <= 0) { bot.leans = 0; bot.mode = 'peek'; bot.target = findPeekFresh() || findPeek(); if (bot.target) bot.lastPeek = bot.target.clone(); }
    else if (bot.mode === 'cover' && !bot.target && sees) bot.target = findCover();
    else if (sees && chance && Math.random() < D.push && bot.mode !== 'cover') { bot.mode = 'push'; bot.target = player.pos.clone(); }
    else if (!sees && bot.unseenT > 2.5 && bot.lastSeen && bot.mode === 'hunt' && Math.random() < D.flank) { bot.mode = 'flank'; bot.target = findFlank(); } // you're camping: go around
    else if (sees && bot.mode !== 'cover') bot.mode = 'fight';
    else if (!sees && bot.mode !== 'cover') {
      if (bot.mode !== 'hunt' && bot.mode !== 'flank') {
        bot.mode = bot.lastSeen && Math.random() < D.flank ? 'flank' : 'hunt';
        bot.target = bot.mode === 'flank' ? findFlank() : null;
      }
      if (bot.mode === 'flank' && (!bot.target || bot.pos.distanceTo(bot.target) < 0.8)) { bot.mode = 'hunt'; bot.target = null; }
      if (bot.mode === 'hunt' && (!bot.target || bot.pos.distanceTo(bot.target) < 0.8)) {
        bot.target = bot.lastSeen && bot.pos.distanceTo(bot.lastSeen) > 1.5 ? bot.lastSeen.clone() : pickWaypoint(true);
        if (bot.lastSeen && bot.target && bot.target.distanceTo(bot.lastSeen) < 0.1) bot.lastSeen = null; // checked it
      }
    }
  }

  let desiredYaw = bot.yaw;
  let move = new THREE.Vector3();
  if (sees || bot.mode === 'fight') {
    // strafe: quick, unpredictable direction changes
    bot.strafeT -= dt;
    if (bot.strafeT <= 0) { bot.strafe = Math.random() < 0.5 ? -1 : 1; bot.strafeT = D.strafeMin + Math.random() * 0.7; }
  }
  const right = new THREE.Vector3(flat.z, 0, -flat.x).normalize();
  if (sees && bot.mode === 'fight') bot.exposedT = (bot.exposedT || 0) + dt; else if (!sees) bot.exposedT = 0;
  const wantR = bot.wantR || D.range;
  if (bot.mode === 'fight' && bot.peekT > 0) { // peeked: take the shots, then duck back behind cover unless it's clearly winning
    bot.peekT -= dt;
    if (bot.peekT <= 0 && !(player.hp < bot.hp * 0.6 || playerVulnerable()) && (bot.target = findCover())) { bot.mode = 'cover'; bot.holdT = (0.5 + Math.random() * 0.6) * S.hold; bot.exposedT = 0; }
  }
  if (bot.mode !== 'cover') bot.bounds = 0;
  if (bot.mode === 'fight' && sees) {
    move.copy(right).multiplyScalar(bot.strafe * D.speed * (bot.peekT > 0 ? 0.3 : 0.75)); // short shuffle while holding a peek
    const fwd = flat.clone().normalize();
    if (dist > wantR + 4) move.addScaledVector(fwd, D.speed * 0.6);
    else if (dist < wantR - 3) move.addScaledVector(fwd, -D.speed * 0.6);
  } else if (bot.mode === 'lean') { // hold the cover spot, tilted out; back in when time's up, when hurt, or when out of ammo
    move = new THREE.Vector3(); bot.leanT -= dt;
    if (bot.leanT <= 0 || bot.reload > 0 || bot.ammo <= 0) { bot.mode = 'cover'; bot.holdT = (0.5 + Math.random() * 0.8) * S.hold; }
  } else if (bot.mode === 'cover' || bot.mode === 'peek' || bot.mode === 'push') {
    move = botMoveTo(bot.target, D.speed * (bot.mode === 'peek' ? S.peekSpeed : 1)); // careful bots creep up to a corner
    if (bot.mode === 'push' && sees) move.addScaledVector(right, bot.strafe * D.speed * (S.rush ? 0.25 : 0.4));
    if (bot.mode === 'push' && S.rush && bot.lastSeen) bot.target = bot.lastSeen; // rushers keep homing in
    if (bot.mode === 'peek' && (!bot.target || bot.pos.distanceTo(bot.target) < 0.5 || sees)) { bot.mode = sees ? 'fight' : 'hunt'; if (sees) bot.peekT = (0.9 + Math.random() * 0.8) * (S.rush ? 2.5 : S.hold > 1 ? 0.8 : 1); }
  } else {
    move = botMoveTo(bot.target, D.speed);
  }
  // read the fight: sidestep incoming projectiles, break line when the rail starts charging, get out of acid
  const shot = Math.random() < D.read * dt * 30 ? incomingShot() : null;
  if (shot) { const side = new THREE.Vector3(shot.z, 0, -shot.x).normalize(); bot.strafe = Math.sign(side.dot(right)) || 1; move.addScaledVector(side, bot.strafe * D.speed * 1.2); if (Math.random() < D.dodge * 0.15 && !(bot.hop > 0)) bot.vy = 6.2; }
  if (sees && player.railCharge > 0 && Math.random() < D.read * dt * 10) { bot.strafe *= -1; bot.strafeT = 0.4; }
  if (inHazard(bot.pos)) { const z = zones.find((q) => q.dps && (bot.pos.x - q.x) ** 2 + (bot.pos.z - q.z) ** 2 < (q.r + 0.4) ** 2); if (z) move.add(new THREE.Vector3(bot.pos.x - z.x, 0, bot.pos.z - z.z).setLength(D.speed)); }
  if (move.lengthSq() > D.speed * D.speed) move.setLength(D.speed);
  if (bot.slide > 0) bot.slideV.y = 0;
  if (bot.blind > 0) { const t = performance.now(); move.set(Math.sin(t / 210) * 1.6, 0, Math.cos(t / 270) * 1.6); } // stumbling, blinded
  if (match.sd && outside(bot.pos, zone.r - 1.5)) move.set(-bot.pos.x, 0, -bot.pos.z).setLength(D.speed); // get inside the closing zone
  // slide: into cover, on a push, or out of an incoming shot (harder rivals slide more)
  bot.slideCd = Math.max(0, (bot.slideCd || 0) - dt);
  const slideWant = !(bot.slide > 0) && bot.slideCd <= 0 && !(bot.hop > 0) && !(bot.blind > 0) && move.lengthSq() > (D.speed * 0.8) ** 2 &&
    ((shot && Math.random() < D.dodge * 0.5) || ((bot.mode === 'cover' || bot.mode === 'push') && bot.target && bot.pos.distanceTo(bot.target) > 3 && bot.pos.distanceTo(bot.target) < 8 && Math.random() < D.dodge * S.slide * dt * 4) || (bot.mode === 'fight' && sees && Math.random() < D.dodge * S.slide * dt * 0.25) ||
     (S.rush && (sees || bot.mode === 'push' || bot.mode === 'hunt') && dist > 4.5 && dist < 22 && Math.random() < dt * 2.2)); // rusher: slide in to close the gap
  if (slideWant) { bot.slide = 0.65; bot.slideCd = S.rush ? 0.9 : 2.2 - D.dodge; bot.slideV = move.clone().setLength(D.speed * 2); bot.slideJ = S.rush && Math.random() < 0.8; dustPuff(bot.pos, 5, 0.2); sfx('slide', 0.6); }
  if (bot.slide > 0) {
    bot.slide -= dt; bot.slideV.multiplyScalar(1 - dt * 1.6); move.copy(bot.slideV);
    if (bot.slide <= 0 && bot.slideJ) { bot.slideJ = false; bot.vy = 6.2; bot.airV = bot.slideV.clone().setLength(D.speed * MOVE.slideJump * 1.35); } // slide-jump: keep the speed into a leap
  } else if (bot.airV) { if (bot.hop > 0 || bot.vy > 0) move.copy(bot.airV); else bot.airV = null; }
  else if (!bot.airV && sees && !(bot.hop > 0) && ((shot && Math.random() < D.dodge * 0.12) || Math.random() < D.dodge * dt * 0.2)) bot.vy = 6.2; // jump-dodge / strafe hop
  move.multiplyScalar(botStatusMult());
  // look: at the player when visible, else where you were last seen (in cover) or where it's going
  if (sees) desiredYaw = Math.atan2(flat.x, flat.z);
  else if (bot.mode === 'cover' && bot.lastSeen) desiredYaw = Math.atan2(bot.lastSeen.x - bot.pos.x, bot.lastSeen.z - bot.pos.z);
  else if (move.lengthSq() > 0.01) desiredYaw = Math.atan2(move.x, move.z);

  // melee: up close the rival swings instead of shooting
  bot.meleeCd = Math.max(0, (bot.meleeCd || 0) - dt);
  if (sees && dist < 2.1 && bot.meleeCd <= 0 && !bot.dead && player.hp > 0 && Math.random() < dt * 3) {
    bot.meleeCd = 1.1 + Math.random() * 0.6; sfx('slide', 0.6); (bot.anim || (bot.anim = {})).flinch = -0.8;
    if (!blocked(eye, aim)) { hurtPlayer(Math.round(30 * (bot.waveK || 1)), bot.pos.clone(), true); sfx('clang', 0.8); }
  }
  // shoot
  bot.cd -= dt;
  if (sees && bot.seeTime > D.react && bot.cd <= 0 && bot.reload <= 0 && bot.ammo > 0) {
    const gk = Math.max(1, (botGun()?.gap || 0) / D.gap); bot.cd = D.gap * gk; bot.burst++; bot.ammo--; bot.gk = gk;
    if (bot.burst > (dist > 15 ? 3 : 6)) { bot.burst = 0; bot.cd = dist > 15 ? 0.35 : 0.25; } // shorter bursts at range
    botShoot(dist, aim, move.length());
  }

  botMaybeThrow(dt, sees, dist);
  // turn smoothly (faster on harder levels)
  let dy = desiredYaw - bot.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  bot.yaw += dy * Math.min(1, dt * D.turn);
  botMesh.rotation.y = bot.yaw;
  bot.leanA = (bot.leanA || 0) + ((bot.mode === 'lean' && !bot.dead ? bot.leanSide : 0) - (bot.leanA || 0)) * Math.min(1, dt * 9);
  if (!bot.dead) botMesh.rotation.z = -(bot.leanA || 0) * LEAN.botRoll;
  if (S.rush) botParkour(dt, move, sees, dist, D, flat); // rushers close in with hops, wall kicks and climbs
  // move + collide (+ dodge hop)
  bot.pos.addScaledVector(move, dt);
  bot.pos.y = bot.baseY;
  { // vault low cover in the way: jump and mantle it
    const ml = move.length();
    if (ml > 0.5 && !(bot.hop > 0) && !(bot.slide > 0)) {
      const px = bot.pos.x + move.x / ml * 0.7, pz = bot.pos.z + move.z / ml * 0.7;
      for (const c of colliders) if (px > c.minX && px < c.maxX && pz > c.minZ && pz < c.maxZ && !c.noTop && c.h - bot.baseY > STEP_UP && c.h - bot.baseY < 1.9 && (c.y0 || 0) <= bot.baseY + 0.1) { bot.vy = 6.4; break; }
    }
  }
  const breach = bot.hop > 0 ? MANTLE : STEP_UP;
  resolveCircle(bot.pos, PLAYER_R, breach);
  bot.vy = (bot.vy || 0) - 18 * dt; bot.baseY += bot.vy * dt;
  const bg = groundAt(bot.pos.x, bot.pos.z, bot.baseY, PLAYER_R, breach);
  if (bot.baseY <= bg) { bot.baseY = bg; bot.vy = 0; }
  bot.hop = bot.baseY - bg > 0.02 ? bot.baseY - bg : 0;
  // unstick
  bot.stuckT += dt; bot.vestCd = Math.max(0, (bot.vestCd || 0) - dt);
  if (bot.stuckT > 1) { if (bot.pos.distanceTo(bot.lastPos) < 0.3 && !sees) { bot.target = pickWaypoint(false); bot.mode = 'hunt'; bot.vestCd = 6; } bot.lastPos.copy(bot.pos); bot.stuckT = 0; } // stuck: also forget the vest for a while, or it walks into the same wall again
  // simple walk animation
  const bob = animateBody(botMesh, bot.anim || (bot.anim = {}), move, dt, { air: bot.hop > 0, slide: bot.slide > 0, aim: sees || bot.cd < 0.3, pitch: Math.atan2(player.pos.y - bot.pos.y, Math.hypot(player.pos.x - bot.pos.x, player.pos.z - bot.pos.z) + 0.01), heal: healK(bot.stimJab = Math.max(0, (bot.stimJab || 0) - dt)) });
  bot.pos.y = bot.baseY + (bot.hop > 0 ? 0 : Math.max(0, bob));
}
// RUSHER PARKOUR (Bort 2026-12-17): when an aggressive bot comes for you it bunny-hops in, kicks off walls and climbs
// straight up ledges/walls (jump + grab, same reach as the player) instead of walking the long way round.
const _bpF = new THREE.Vector3();
function botParkour(dt, move, sees, dist, D, flat) {
  const closing = (sees || bot.mode === 'push' || bot.mode === 'hunt' || bot.mode === 'flank') && dist < 28 && player.hp > 0;
  const air = bot.hop > 0 || bot.vy > 0, feet = _bpF.set(bot.pos.x, bot.baseY, bot.pos.z);
  if (!air) bot.wallJumps = 0;
  bot.pkCd = Math.max(0, (bot.pkCd || 0) - dt);
  if (!closing || bot.slide > 0 || bot.blind > 0 || bot.stun > 0) return;
  const ml = Math.hypot(move.x, move.z); if (ml < 0.5) return;
  const dx = move.x / ml, dz = move.z / ml, wall = wallNear(feet, 0.3), into = wall && dx * -wall.nx + dz * -wall.nz > 0.45;
  if (air) {
    // grab a ledge in front and pull up
    const L = ledgeAhead(feet, dx, dz, MOVE.climbUp);
    if (L && into && bot.vy < 4) { bot.climb = { t: 0, y0: bot.baseY, top: L.top, x0: bot.pos.x, z0: bot.pos.z, x: L.x, z: L.z }; bot.slide = 0; sfx('hop', 0.5); dustPuff(new THREE.Vector3(L.x, L.top, L.z), 3, 0.12); return; }
    // wall kick: bounce off the wall back toward you (twice per jump at most)
    if (wall && into && !L && bot.vy < 3 && (bot.wallJumps || 0) < 2 && bot.pkCd <= 0) {
      const f = flat.lengthSq() > 0.01 ? flat.clone().setY(0).normalize() : new THREE.Vector3(wall.nx, 0, wall.nz);
      bot.vy = MOVE.wallJumpUp; bot.wallJumps = (bot.wallJumps || 0) + 1; bot.pkCd = 0.25;
      bot.airV = new THREE.Vector3(wall.nx * MOVE.wallJumpOut * 0.8 + f.x * D.speed * 0.7, 0, wall.nz * MOVE.wallJumpOut * 0.8 + f.z * D.speed * 0.7);
      dustPuff(new THREE.Vector3(bot.pos.x - wall.nx * PLAYER_R, bot.baseY + 1, bot.pos.z - wall.nz * PLAYER_R), 4, 0.14); sfx('hop', 0.45);
    }
    return;
  }
  if (bot.pkCd > 0) return;
  // on foot, running into a wall it can get on top of (too tall to vault): jump for the ledge, then the grab above takes over
  if (into) {
    const L = ledgeAhead(feet, dx, dz, MOVE.climbUp + 1.25);
    if (L && L.top - bot.baseY > 1.85) { bot.vy = MOVE.jump; bot.airV = move.clone().setLength(Math.max(ml, D.speed * 0.6)); bot.pkCd = 0.4; return; }
    if (!L && sees && wall.c && Math.random() < dt * 4) { bot.vy = MOVE.jump * 0.95; bot.airV = move.clone().setLength(D.speed * 0.5); bot.pkCd = 0.3; return; } // too tall to climb: jump into it and wall-kick off
  }
  // bunny-hop in: unpredictable hops while closing the gap under fire
  if (sees && dist > 3.5 && dist < 18 && Math.random() < dt * 1.3) { bot.vy = MOVE.jump * 0.92; bot.airV = move.clone().setLength(Math.max(ml, D.speed) * 1.1); bot.pkCd = 0.35; }
}
function botShoot(dist, aim, selfSpeed = 0) {
  const D = bot.diff;
  let muzzle = new THREE.Vector3(0.12, 1.3, 0.9).applyAxisAngle(new THREE.Vector3(0, 1, 0), bot.yaw).add(bot.pos).add(botLeanOff());
  if (blocked(botEye(), muzzle) || blocked(muzzle, aim)) muzzle = botEye(); // gun poked through a wall or corner: the shot comes from where the rival can see you
  (bot.anim || (bot.anim = {})).kick = 1; // punchy recoil on the rigged body
  // aim settles in the longer VOLT tracks you; moving targets and running-and-gunning cost accuracy
  const settle = Math.min(1, 0.45 + 0.55 * (bot.seeTime - D.react) / D.settle);
  let chance = D.hit * settle * Math.max(0.3, 1 - dist / 50) * (dark.level < 0.5 ? 0.6 : 1); // blackout: VOLT can barely see you
  const miss = 1 - D.track;
  if (player.vel.length() > 3) chance *= 1 - 0.7 * miss;
  if (player.crouch) chance *= 0.9;
  if (player.air) chance *= 1 - 0.8 * miss;
  if (player.pos.y > bot.baseY + 1.5) chance *= 0.85; // high ground
  if (selfSpeed > 2.5) chance *= 0.85;
  const hit = Math.random() < chance && !blocked(muzzle, aim); // no hits through walls
  stats.bot.shots++;
  const vol = Math.max(0.15, 1 - dist / 50);
  sfx('shot', vol);
  const end = aim.clone();
  if (!hit) end.add(new THREE.Vector3((Math.random() - 0.5) * 1.5, (Math.random() - 0.3) * 1.2, (Math.random() - 0.5) * 1.5));
  tracer(muzzle, end, 0x20e3b2); if (NET.on && NET.host && coop()) netSend({ t: 'etr', a: [r2(muzzle.x), r2(muzzle.y), r2(muzzle.z)], b: [r2(end.x), r2(end.y), r2(end.z)] });
  if (hit) {
    const head = Math.random() < D.head, dmg = BOT_DMG * (bot.gk || 1) * (bot.waveK || 1) * (head ? 2.5 : 1) * sdMult() * (F().kind === 'Robot' ? 0.85 : 1);
    if (NET.proxy) { stats.bot.hits++; player.hp -= dmg; if (head) NET.proxyHead = true; const ch = playerAimPoint(); bloodSpray(ch, ch.clone().sub(bot.pos).setY(0).normalize(), head ? 14 : 7); return; } // co-op: this shot hit the friend
    stats.bot.hits++; stats.bot.dmg += Math.min(player.hp + (player.shield || 0), dmg); if (head) stats.bot.heads++;
    player.hp -= vestSoak(player, dmg, null); player.hurtT = 0; wardenHit(null); hitDir(bot.pos, head); // ARMOR VEST soaks first (headshots too)
    hurtFlash(head); (player.anim || (player.anim = {})).flinch = head ? 1.4 : 1; sfx('hurt'); sfx('clang', 0.7); addShake(head ? 0.22 : 0.12);
    const chest = playerAimPoint(); bloodSpray(chest, chest.clone().sub(bot.pos).setY(0).normalize(), head ? 14 : 7);
    hype(head ? 0.5 : 0.12, 'pink');
    if (player.hp > 0 && player.hp <= MAX_HP * 0.3 && !match.lowYou) { match.lowYou = true; if (caster.talk <= 0) say('youlow'); }
    if (player.hp <= 0) { player.hp = 0; stats.bot.kills++; endRound(false); }
    updateHud();
  }
}

// ---------- DEAD AIR broadcast: round clock, sudden death, closing arena ----------
const ROUND_TIME = 90, SD_TIME = 20, SD_MIN = 6;
const zone = { r: ARENA, walls: [] };
{
  const tex = canvasTex(512, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    for (let x = -h; x < w + h; x += 48) { g.fillStyle = (x / 48) % 2 ? 'rgba(255,46,147,0.75)' : 'rgba(255,224,58,0.75)'; g.beginPath(); g.moveTo(x, h); g.lineTo(x + 24, h); g.lineTo(x + 24 + h, 0); g.lineTo(x + h, 0); g.fill(); }
    g.fillStyle = '#14101e'; g.fillRect(0, h * 0.34, w, h * 0.34);
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 64px "Russo One", Impact, sans-serif'; g.fillText('DEAD AIR · デッド・エアー', w / 2, h / 2, w - 20);
  });
  tex.repeat.set(4, 1);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
  for (let k = 0; k < 4; k++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 5), mat); m.visible = false; m.position.y = 2.5; m.rotation.y = k * Math.PI / 2; scene.add(m); zone.walls.push(m); }
}
const outside = (pos, r) => Math.abs(pos.x) > r || Math.abs(pos.z) > r;
function updateBroadcast(dt) {
  if (match.state !== 'playing') return;
  player.hurtT = (player.hurtT || 0) + dt;
  if (F().kind === 'Humanoid' && player.hurtT > 3 && player.hp > 0 && MODE().hp > 1) player.hp = Math.min(pMax(), player.hp + 3 * dt); // BIO-MOD
  if (!isFinite(match.clock)) return; // BOT TRIALS: no clock
  match.clock = Math.max(0, match.clock - dt);
  if (!match.sd && match.clock <= MODE().sd) {
    match.sd = true; banner('DEAD AIR', 'SUDDEN DEATH · ARENA CLOSING · PERKS OVERLOAD'); hype(1); wardenSay('sd_start', { urgent: true });
    document.body.classList.add('deadair'); setTimeout(() => { if (match.state === 'playing') banner(''); }, 2200);
  }
  zone.r = match.sd ? SD_MIN + (ARENA - SD_MIN) * (match.clock / MODE().sd) : ARENA;
  zone.walls.forEach((m, k) => {
    m.visible = match.sd; if (!m.visible) return;
    const r = zone.r; m.scale.x = r; // plane is 2 wide
    m.position.set(k === 1 ? r : k === 3 ? -r : 0, 2.5, k === 0 ? r : k === 2 ? -r : 0);
    m.material.map.offset.x = (performance.now() / 4000) % 1;
  });
  if (match.sd) { // outside the closing broadcast zone: the collar shocks you
    if (player.hp > 0 && outside(player.pos, zone.r)) {
      player.hp -= vestSoak(player, 14 * dt * (F().kind === 'Robot' ? 0.85 : 1) * (F().crimeId === 'pirate' ? 0.75 : 1), null); /* RIOT PLATING, SIGNAL JAMMER */ player.hurtT = 0; if (Math.random() < dt * 3) { hurtFlash(false); sfx('hurt'); }
      if (player.hp <= 0) { player.hp = 0; stats.bot.kills++; endRound(false); return; }
    }
    if (!NET.on && !bot.dead && outside(bot.pos, zone.r)) { bot.hp -= 14 * dt; if (bot.hp <= 0) { killBot(); return; } }
  }
  if (match.clock <= 0) { // time: the ratings decide (more health left wins)
    if (NET.on) { // online: the host calls it (a tie goes to the host)
      if (!NET.host || match.timeout) return; match.timeout = true; banner('TIME!', 'DECISION BY RATINGS');
      if (player.hp >= bot.hp) netSend({ t: 'tko' }); else { player.hp = 0; stats.bot.kills++; endRound(false); }
      return;
    }
    banner('TIME!', 'DECISION BY RATINGS'); match.timeout = true;
    if (player.hp >= bot.hp) { bot.dead = true; bot.death = startDeath(botMesh, bot.yaw); stats.you.kills++; endRound(true); }
    else { player.hp = 0; stats.bot.kills++; endRound(false); }
  }
}
const sdMult = () => (match.sd ? 1.25 : 1); // PERKS OVERLOAD: everything hits harder on dead air
function fmtClock(t) { if (!isFinite(t)) return '∞'; const s = Math.ceil(t); return `${(s / 60) | 0}:${String(s % 60).padStart(2, '0')}`; }

// ---------- Death-row broadcast dressing: stencils, sponsor banners, barcodes, blast walls, camera drones ----------
{
  const plane = (w, h, draw, x, y, z, ry, rx = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: canvasTex(Math.round(w * 64), Math.round(h * 64), draw), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
    m.position.set(x, y, z); m.rotation.set(rx, ry, 0, 'YXZ'); scene.add(m); return m;
  };
  const stencilTxt = (big, small, color) => (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${h * 0.5}px "Russo One", Impact, sans-serif`; g.fillText(big, w / 2, h * 0.38, w - 10);
    g.font = `900 ${h * 0.24}px "Russo One", "Noto Sans JP", sans-serif`; g.fillText(small, w / 2, h * 0.8, w - 10);
  };
  for (const sgn of [1, -1]) {
    plane(6, 2, stencilTxt('CONVICT ZONE', '受刑者区域', 'rgba(255,224,58,0.8)'), 4.6 * sgn, 0.014, sgn * -19.5, sgn > 0 ? Math.PI : 0, -Math.PI / 2);
    plane(9, 1.6, stencilTxt('NO PARDON BEYOND THIS LINE', '恩赦なし', 'rgba(255,255,255,0.7)'), sgn * 11, 0.014, 0, sgn > 0 ? Math.PI / 2 : -Math.PI / 2, -Math.PI / 2);
  }
  // the pardon line itself: a hazard stripe across the middle of the arena
  plane(ARENA * 2, 0.45, (g, w, h) => { for (let x = 0; x < w; x += 32) { g.fillStyle = (x / 32) % 2 ? '#14101e' : '#ffe03a'; g.beginPath(); g.moveTo(x, h); g.lineTo(x + 16, h); g.lineTo(x + 32, 0); g.lineTo(x + 16, 0); g.fill(); } }, 0, 0.013, 0, 0, -Math.PI / 2);
  // wall signage, facing into the arena
  const SPONSORS = [['NEKOCOLA', 'ネコーラ', '#ff8ac4'], ['KABOOM NOODLE', 'カブーム麺', '#ff7a1a'], ['DENPA MOBILE', '電波モバイル', '#2bf0ff'], ['OMNIPARDON', 'オムニパードン', '#ffd75a']];
  for (let side = 0; side < 4; side++) {
    const ang = side * Math.PI / 2, nx = Math.sin(ang), nz = Math.cos(ang), tx = Math.cos(ang), tz = -Math.sin(ang), d = ARENA - 0.25;
    const at = (off, y) => [-nx * d + tx * off, y, -nz * d + tz * off];
    const live = side % 2 === 0;
    plane(5.2, 1.1, (g, w, h) => { // LIVE BROADCAST / DEAD AIR logo banners
      g.fillStyle = '#14101e'; g.fillRect(0, 0, w, h); g.fillStyle = live ? '#ff2e55' : '#ffe03a'; g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = live ? '#ff2e55' : '#ffffff';
      g.font = `900 ${h * 0.5}px "Russo One", Impact, sans-serif`; g.fillText(live ? '● LIVE BROADCAST' : 'DEAD AIR', w / 2, h * 0.42, w - 20);
      g.fillStyle = '#ffe03a'; g.font = `900 ${h * 0.2}px "Russo One", "Noto Sans JP", sans-serif`; g.fillText(live ? '生放送 · 死刑囚チャンネル' : 'デッド・エアー · 恩赦をかけて', w / 2, h * 0.8, w - 20);
    }, ...at(0, 4.0), ang);
    const [name, jp, col] = SPONSORS[side];
    plane(2.6, 1.1, (g, w, h) => { // katakana sponsor sticker
      g.fillStyle = col; g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 18); g.fill(); g.strokeStyle = '#14101e'; g.lineWidth = 8; g.stroke();
      g.fillStyle = '#14101e'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `900 ${h * 0.34}px "Russo One", Impact, sans-serif`; g.fillText(name, w / 2, h * 0.38, w - 24);
      g.font = `900 ${h * 0.24}px "Russo One", "Noto Sans JP", sans-serif`; g.fillText(jp, w / 2, h * 0.72, w - 24);
    }, ...at(-4.6, 4.0), ang).rotation.z = 0.06;
    plane(2.4, 0.6, (g, w, h) => { // prisoner tracking barcode
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.fillStyle = '#14101e';
      for (let x = 8; x < w - 8;) { const bw = 2 + ((x * 7919) % 5); g.fillRect(x, 6, bw, h - 22); x += bw + 2 + ((x * 104729) % 4); }
      g.font = `700 ${h * 0.22}px monospace`; g.textAlign = 'center'; g.fillText(`INMATE TRACK ${4040 + side * 1111}`, w / 2, h - 6);
    }, ...at(4.6, 4.1), ang);
    // hazard-yellow blast wall cladding at the base of each wall corner
    for (const off of [-17.5, 17.5]) plane(4, 1.5, (g, w, h) => {
      g.fillStyle = '#ffe03a'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#14101e'; for (let x = -h; x < w; x += 44) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 20, h); g.lineTo(x + 20 + h, 0); g.lineTo(x + h, 0); g.fill(); }
      g.fillStyle = '#14101e'; g.fillRect(0, h * 0.36, w, h * 0.3); g.fillStyle = '#ffe03a'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `900 ${h * 0.22}px "Russo One", Impact, sans-serif`; g.fillText('BLAST WALL · 爆風壁', w / 2, h * 0.52, w - 10);
    }, ...at(off, 0.78), ang);
  }
}
// Floating camera drones: chunky toy quadcopters with a blinking REC light, always watching the fighters.
const drones = [];
{
  const body = toon(0xf4f2ff), dark = toon(0x14101e), lens = new THREE.MeshBasicMaterial({ color: 0x2bf0ff });
  for (let i = 0; i < 3; i++) {
    const d = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), body); shell.scale.set(1.2, 0.75, 1); outline(shell, 0.03); d.add(shell);
    const cam = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.2, 10).rotateX(Math.PI / 2), dark); cam.position.set(0, -0.08, 0.3); outline(cam, 0.02); d.add(cam);
    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.08, 10), lens); glass.position.set(0, -0.08, 0.41); d.add(glass);
    const rec = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), new THREE.MeshBasicMaterial({ color: 0xff2e55 })); rec.position.set(0.18, 0.18, 0.12); d.add(rec);
    const rotors = [];
    for (const [x, z] of [[-0.45, -0.35], [0.45, -0.35], [-0.45, 0.35], [0.45, 0.35]]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.06), dark); arm.position.set(x / 2, 0.05, z / 2); arm.rotation.y = Math.atan2(-z, x); d.add(arm);
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.02, 0.06), new THREE.MeshBasicMaterial({ color: 0xff2e93 })); r.position.set(x, 0.1, z); d.add(r); rotors.push(r);
    }
    d.userData = { rec, rotors, phase: i * 2.1, h: 6.5 + i * 1.2, rad: 9 + i * 3 };
    scene.add(d); drones.push(d);
  }
}
function updateDrones(dt) {
  const t = performance.now() / 1000;
  const focus = match.state === 'menu' ? new THREE.Vector3() : player.pos.clone().lerp(bot.pos, 0.5);
  for (const d of drones) {
    const u = d.userData, a = t * 0.18 + u.phase;
    d.position.set(focus.x * 0.5 + Math.cos(a) * u.rad, u.h + Math.sin(t * 1.3 + u.phase) * 0.3, focus.z * 0.5 + Math.sin(a) * u.rad);
    d.lookAt(focus.x, 1.4, focus.z);
    u.rotors.forEach((r, k) => { r.rotation.y = t * 40 + k; });
    u.rec.visible = Math.sin(t * 6) > 0;
  }
}

// ---------- Fighters & signature weapons (from the asset & character doc) ----------
// Four original fighters, each with a paired street-tech weapon. Built in the house toon style; VOLT keeps his blaster.
const WEAPONS = {
  slinger: { name: '45 SLINGER', mag: 6, reload: 1.8, gap: 0.55, hint: 'ENERGY ORB: slow orbs bank off walls twice and pop in a shockwave. Bank hits +20%; 3 hits in a row split the next orb.' },
  splatter: { name: 'SPLATTERJET', mag: 10, reload: 2.3, gap: 0.45, hint: 'CORROSIVE GLOB: lob slag over cover. Puddles burn 30/s for 3 s and corroded rivals take +15% damage.' },
  flash: { name: 'FLASHBULB', mag: 5, reload: 2.4, gap: 0.8, hint: 'FLAK BURST: 9 red-hot shards in a tight cone. Full damage inside 4 m, nothing past 14 m. 5+ shards blind.' },
  capsule: { name: 'CAPSULE CANNON', mag: 4, reload: 2.2, gap: 1.1, hint: 'HEAVY SLUG: hand-cranked rebar slug, 82 body / 123 head, staggers on hit. Two hits kill.' },
};
const CAPS = { glue: { name: 'GLUE', color: 0xff3d8b }, smoke: { name: 'SMOKE', color: 0xb8b0d8 }, bomb: { name: 'BOMB', color: 0xff8a1f }, heal: { name: 'HEAL', color: 0x7dffc4 } };
const FIGHTERS = {
  mochi: {
    name: 'MOCHI DROP', kind: 'Human', inmate: '0451', crime: 'CONTRABAND MUSIC RUNNING', sentence: 'DEATH BY RATINGS', tag: 'INMATE #0451 · CONTRABAND MUSIC RUNNING', weapon: 'slinger', css: ['#F4E9D0', '#1FA6A0', '#FF3D8B'],
    look: { face: 'youth', jacket: 0xf4e9d0, pants: 0x1fa6a0, shoe: 0xff3d8b, stripe: 0xff3d8b, hair: 0x2a1a3a, skin: 0xe0a77e, visor: 0x1fa6a0, glove: 0x1fa6a0, iris: '#1FA6A0', rim: 0xffd0e4 },
    extras({ part, M, box, g, hideSpikes }) {
      hideSpikes();
      part(new THREE.CylinderGeometry(0.2, 0.23, 0.1, 18), M(0x1fa6a0), 0, 2.1, -0.02, 'head', g, 0.012);           // visor cap
      part(box(0.3, 0.03, 0.16), M(0xff3d8b), 0, 2.2, 0.17, 'head', g, 0.008).rotation.x = -1.0;                  // brim flipped up
      part(box(0.5, 0.5, 0.4), M(0xf4e9d0), 0, 1.45, -0.42, 'body', g, 0.03);                                       // delivery box
      part(box(0.52, 0.08, 0.42), M(0xff3d8b), 0, 1.6, -0.42, 'body', g, 0.01);                                      // box stripe
      part(new THREE.CylinderGeometry(0.012, 0.012, 0.7, 18), M(0x14101e), 0.2, 2.0, -0.55, 'body', g, 0.006);       // whip antenna
      part(box(0.16, 0.1, 0.02), M(0xff3d8b), 0.28, 2.3, -0.55, 'body', g, 0.006);                                   // flag
    },
    gun(mk) {
      mk(new THREE.BoxGeometry(0.17, 0.05, 0.34), 0x1fa6a0, 0, -0.03, -0.17);                        // deck base
      mk(new THREE.CylinderGeometry(0.15, 0.15, 0.025, 18), 0x14101e, 0, 0.01, -0.2);                // platter + record
      mk(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 18), 0xff3d8b, 0, 0.02, -0.2);                 // label
      mk(new THREE.BoxGeometry(0.016, 0.016, 0.2), 0xe8e8f0, 0.1, 0.05, -0.17).rotation.y = 0.35;    // tone arm (sight)
      mk(new THREE.BoxGeometry(0.19, 0.035, 0.07), 0xf4e9d0, 0, -0.06, 0.03);                         // forearm strap
      const mag = mk(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 18).rotateZ(Math.PI / 2), 0x14101e, -0.13, -0.05, -0.08); // record stack
      return { mag, tip: new THREE.Vector3(0, 0.02, -0.42) };
    },
  },
  gasket: {
    name: 'GASKET', kind: 'Human', inmate: '2210', crime: 'SABOTAGING THE CORP VENDING GRID', sentence: 'SCRAP-FURNACE ON LOSS', tag: 'INMATE #2210 · SABOTAGING THE CORP VENDING GRID', weapon: 'splatter', css: ['#D9622B', '#22305E', '#FFD21F'],
    look: { face: 'square', jacket: 0xd9622b, pants: 0x22305e, shoe: 0x22305e, stripe: 0xffd21f, hair: 0x3a2618, skin: 0x8a5a3c, visor: 0xffd21f, glove: 0xffd21f, iris: '#FFD21F', rim: 0xffe9a0 },
    extras({ part, M, box, ball, g, hideSpikes }) {
      hideSpikes();
      for (const sx of [-1, 1]) {
        part(ball(0.1), M(0xd9622b), sx * 0.32, 1.6, 0, 'body', g, 0.016);                                        // fitted shoulder seams
        part(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 18).rotateX(Math.PI / 2), M(0xffd21f), sx * 0.08, 2.04, 0.16, 'head', g, 0.008); // goggles up
        part(box(0.16, 0.14, 0.08), M(0xffd21f), 0, -0.5, 0.12, 'body', g.children[sx < 0 ? 0 : 1], 0.01);        // knee pads
      }
      part(new THREE.TorusGeometry(0.18, 0.04, 10, 24).rotateX(Math.PI / 2), M(0xd9622b), 0, 1.06, 0, 'body', g, 0.01); // coverall sleeves tied at the waist
      part(box(0.36, 0.07, 0.28), M(0x22305e), 0, 0.96, 0, 'body', g, 0.01);                                       // tool belt
      const wr = part(box(0.08, 0.75, 0.06), M(0x9aa0b4), 0.05, 1.45, -0.28, 'body', g, 0.01); wr.rotation.z = 0.6; // pipe wrench on the back
      part(box(0.22, 0.12, 0.08), M(0x9aa0b4), 0.27, 1.75, -0.28, 'body', g, 0.01).rotation.z = 0.6;
    },
    gun(mk) {
      mk(new THREE.CylinderGeometry(0.032, 0.05, 0.42, 18).rotateX(Math.PI / 2), 0xd9a23b, 0, 0, -0.35); // brass nozzle
      mk(new THREE.TorusGeometry(0.045, 0.014, 10, 24), 0xffd21f, 0, 0, -0.56);                             // nozzle ring
      mk(new THREE.BoxGeometry(0.07, 0.11, 0.09), 0x22305e, 0, -0.06, -0.14);                              // valve grip
      mk(new THREE.TorusGeometry(0.08, 0.02, 10, 24).rotateY(Math.PI / 2), 0x14101e, 0, -0.08, 0.02);       // hose coil
      const mag = mk(new THREE.CapsuleGeometry(0.065, 0.16, 4, 14).rotateX(Math.PI / 2), 0xd9622b, 0, -0.15, 0.08); // pressure tank
      return { mag, tip: new THREE.Vector3(0, 0, -0.6) };
    },
  },
  shutter: {
    name: 'SHUTTER', kind: 'Human', inmate: '0909', crime: 'PHOTOGRAPHING CLASSIFIED SITES', sentence: 'DEATH ROW · NO APPEAL', tag: 'INMATE #0909 · PHOTOGRAPHING CLASSIFIED SITES', weapon: 'flash', css: ['#1A1A22', '#B79CFF', '#B6FF3A'],
    look: { face: 'sharp', jacket: 0x2a2a36, pants: 0xb79cff, shoe: 0xb6ff3a, stripe: 0xb6ff3a, hair: 0xb79cff, skin: 0xc98e6a, visor: 0xb6ff3a, glove: 0x2a2a36, iris: '#B6FF3A', rim: 0xe0d4ff },
    extras({ part, M, box, g, hideSpikes }) {
      hideSpikes();
      part(new THREE.CylinderGeometry(0.19, 0.25, 0.17, 18), M(0x2a2a36), 0, 2.1, -0.02, 'head', g, 0.012);       // bucket hat
      part(new THREE.CylinderGeometry(0.36, 0.36, 0.03, 18), M(0xb6ff3a), 0, 2.0, -0.02, 'head', g, 0.008);      // floppy brim
      for (const sx of [-1, 1]) {
        part(box(0.07, 0.24, 0.08), M(0xb79cff), sx * 0.18, 1.84, 0.1, 'head', g, 0.008);                         // long side bangs
        part(new THREE.CylinderGeometry(0.12, 0.21, 0.36, 18), M(0xb79cff), 0, -0.62, 0.01, 'body', g.children[sx < 0 ? 0 : 1], 0.014); // flares
      }
      part(new THREE.TorusGeometry(0.035, 0.008, 10, 24), M(0xb6ff3a), 0.27, 1.78, 0, 'head', g, 0.004);          // hoop earring
    },
    gun(mk) {
      mk(new THREE.BoxGeometry(0.3, 0.17, 0.12), 0x2a2a36, 0, 0, -0.26);                                  // camera body
      mk(new THREE.BoxGeometry(0.31, 0.05, 0.125), 0xb79cff, 0, -0.04, -0.26);                            // grip band
      mk(new THREE.CylinderGeometry(0.055, 0.065, 0.07, 18).rotateX(Math.PI / 2), 0xb6ff3a, 0.05, 0, -0.35); // lens
      mk(new THREE.BoxGeometry(0.24, 0.06, 0.05), 0xf4f4f4, 0, 0.115, -0.3);                              // flash bar
      for (let i = 0; i < 4; i++) mk(new THREE.SphereGeometry(0.022, 18, 14), 0xfff7b0, -0.084 + i * 0.056, 0.12, -0.33);
      const mag = mk(new THREE.CylinderGeometry(0.04, 0.04, 0.03, 18), 0xb79cff, -0.1, 0.1, -0.2);      // wind wheel
      return { mag, tip: new THREE.Vector3(0.05, 0, -0.4) };
    },
  },
  pixie: {
    name: 'PIXIE TAPE', kind: 'Human', inmate: '7777', crime: 'RIGGING THE STATE LOTTERY', sentence: 'DEATH ROW · THREE STRIKES', tag: 'INMATE #7777 · RIGGING THE STATE LOTTERY', weapon: 'capsule', css: ['#6EC8FF', '#F8F8FF', '#FF8A1F'],
    look: { face: 'soft', jacket: 0x6ec8ff, pants: 0x2a2a44, shoe: 0xf8f8ff, stripe: 0xff8a1f, hair: 0xff8a1f, skin: 0xf0c09a, visor: 0xff8a1f, glove: 0xf8f8ff, iris: '#FF8A1F', rim: 0xd8f0ff },
    extras({ part, M, box, ball, g, hideSpikes }) {
      hideSpikes();
      for (const sx of [-1, 1]) {
        part(ball(0.13), M(0xff8a1f), sx * 0.17, 2.13, -0.05, 'head', g, 0.012);                                  // hair buns
        part(new THREE.ConeGeometry(0.06, 0.12, 16), M(0xf8f8ff), sx * 0.1, 2.18, 0.05, 'head', g, 0.006);       // clip-on cat ears
        const boot = part(ball(0.2), M(0xf8f8ff), 0, -0.82, 0.08, 'body', g.children[sx < 0 ? 0 : 1], 0.02);      // puffy moon boots
        boot.scale.set(1.05, 0.8, 1.35);
      }
      part(box(0.42, 0.08, 0.05), M(0xff8a1f), 0, 1.9, 0.19, 'head', g, 0.008);                                  // shield shades
      part(new THREE.CylinderGeometry(0.24, 0.3, 0.46, 18), M(0x6ec8ff), 0, 1.02, 0, 'body', g, 0.02);           // long hoodie
    },
    gun(mk) {
      mk(new THREE.CylinderGeometry(0.075, 0.09, 0.48, 18).rotateX(Math.PI / 2), 0x6ec8ff, 0, 0, -0.3); // cannon barrel
      mk(new THREE.TorusGeometry(0.085, 0.02, 10, 24), 0xff8a1f, 0, 0, -0.55);                             // muzzle ring
      mk(new THREE.SphereGeometry(0.1, 18, 14), 0xffffff, 0, 0.13, -0.2, { glass: true });                // clear dome hopper
      const mag = mk(new THREE.SphereGeometry(0.05, 18, 14), 0xff8a1f, 0, 0.12, -0.2);                     // next capsule
      mk(new THREE.BoxGeometry(0.03, 0.12, 0.03), 0xf8f8ff, 0.1, 0.02, -0.2);                             // crank
      mk(new THREE.SphereGeometry(0.025, 18, 14), 0xff8a1f, 0.1, 0.09, -0.2);
      return { mag, tip: new THREE.Vector3(0, 0, -0.6), capsule: mag };
    },
  },
  shellback: {
    name: 'SHELLBACK', kind: 'Humanoid', inmate: '3131', crime: 'ILLEGAL BIO-MODIFICATION', sentence: 'DECLARED DEFECTIVE', tag: 'INMATE #3131 · ILLEGAL BIO-MODIFICATION', weapon: 'splatter', css: ['#4FA34A', '#E8D3A0', '#FF2FB0'],
    look: { face: 'veteran', jacket: 0xe8d3a0, pants: 0x4fa34a, shoe: 0xff2fb0, stripe: 0xff2fb0, hair: 0x2f6a2c, skin: 0x4fa34a, visor: 0xff2fb0, glove: 0x4fa34a, iris: '#FF2FB0', rim: 0xd8ffd0 },
    extras({ part, M, ball, box, g, hideSpikes }) {
      hideSpikes();
      const shell = part(new THREE.DodecahedronGeometry(0.42, 0), M(0x3b7d38), 0, 1.38, -0.33, 'body', g, 0.03); shell.scale.set(1.15, 1.05, 0.62); // hex-plated shell
      part(new THREE.TorusGeometry(0.4, 0.04, 10, 24).rotateX(Math.PI / 2), M(0xe8d3a0), 0, 1.38, -0.33, 'body', g, 0.01).rotation.x = 1.25;
      part(new THREE.ConeGeometry(0.09, 0.22, 16).rotateX(Math.PI / 2), M(0xe8d3a0), 0, 1.8, 0.24, 'head', g, 0.01); // beak respirator
      for (const sx of [-1, 1]) {
        for (let k = 0; k < 3; k++) part(box(0.02, 0.02, 0.09), M(0xff2fb0), sx * 0.13, 1.68 + k * 0.035, 0.04, 'head', g, 0.004); // glowing gill slits
        const arm = g.children[sx < 0 ? 4 : 5];
        part(ball(0.11), M(0x4fa34a), 0, -0.58, 0.02, 'body', arm, 0.014);                        // webbed claw
        for (let k = -1; k <= 1; k++) part(new THREE.ConeGeometry(0.035, 0.14, 16), M(0xe8d3a0), k * 0.06, -0.7, 0.04, 'body', arm, 0.006).rotation.x = Math.PI;
      }
    },
  },
  unit404: {
    name: 'UNIT 404', kind: 'Robot', inmate: '0404', crime: 'ROGUE AI · REFUSED SHUTDOWN', sentence: 'SCRAP-FURNACE ON LOSS', tag: 'INMATE #0404 · REFUSED SHUTDOWN', weapon: 'jump', css: ['#F2F2F5', '#3B4E78', '#FFE03A'],
    look: { jacket: 0xf2f2f5, pants: 0x3b4e78, shoe: 0x3b4e78, stripe: 0xffe03a, hair: 0xf2f2f5, skin: 0xf2f2f5, visor: 0xffe03a, glove: 0x3b4e78, iris: '#FFE03A', rim: 0xd0e0ff },
    extras({ part, M, ball, box, g, hideSpikes }) {
      hideSpikes();
      const egg = part(ball(0.27), M(0xf2f2f5), 0, 1.42, 0, 'body', g, 0.02); egg.scale.set(1, 1.1, 0.72);   // slim curved alloy chest shell (scout unit)
      part(new THREE.CylinderGeometry(0.06, 0.09, 0.22, 18), M(0x3b4e78), 0, 1.12, 0, 'body', g, 0.01);      // narrow waist joint
      part(box(0.2, 0.12, 0.03), M(0xffe03a), 0.14, 1.12, 0.38, 'body', g, 0.008).rotation.z = 0.25;          // dangling OUT OF ORDER sign
      const dome = part(ball(0.19), M(0xf2f2f5), 0, 1.88, 0.02, 'head', g, 0.016); dome.scale.set(0.95, 1.05, 1); // sleek dome head
      part(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 18).rotateX(Math.PI / 2), M(0x14101e), 0, 1.88, 0.19, 'head', g, 0.008); // single optical sensor
      part(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 18).rotateX(Math.PI / 2), M(0xffe03a), 0, 1.88, 0.21, 'head', g, 0.005);
      part(new THREE.ConeGeometry(0.1, 0.24, 16), M(0xff7a1a), 0, 2.16, 0, 'head', g, 0.01);                  // traffic cone hat
      part(new THREE.CylinderGeometry(0.07, 0.09, 0.04, 18), M(0xf2f2f5), 0, 2.06, 0, 'head', g, 0.005);
      for (const sx of [-1, 1]) {
        const hip = g.children[sx < 0 ? 0 : 1];
        part(box(0.2, 0.14, 0.42), M(0x3b4e78), 0, -0.9, 0.06, 'body', hip, 0.016);                          // light scout feet
        for (const z of [-0.1, 0.22]) part(new THREE.CylinderGeometry(0.04, 0.04, 0.22, 18).rotateZ(Math.PI / 2), M(0xffe03a), 0, -0.9, z, 'body', hip, 0.004); // ankle actuators
        const arm = g.children[sx < 0 ? 4 : 5];
        for (const k of [-1, 1]) part(new THREE.ConeGeometry(0.05, 0.2, 16), M(0x3b4e78), k * 0.05, -0.62, 0.03, 'body', arm, 0.008).rotation.set(Math.PI, 0, k * 0.3); // pincers
      }
    },
  },
};
// ---------- Convict Creator: data + model builder for the player's custom convict ----------
const PALETTES = [ // dark, weathered base + one piercing accent
  { name: 'SOOT // ACID', c: ['#3A3A40', '#1C1C21', '#B6FF2E'] },
  { name: 'DRIED RUST // HAZARD', c: ['#6E3D28', '#2A1D19', '#FFD400'] },
  { name: 'PRISON DRAB // FLARE', c: ['#6E6A50', '#2E2C25', '#FF2E4A'] },
  { name: 'BRUISED SLATE // CYAN', c: ['#3F4B68', '#1E2231', '#2BF0FF'] },
  { name: 'CONCRETE // UV', c: ['#7A7C82', '#36383F', '#FF3AD8'] },
  { name: 'BLOCK ORANGE // CYAN', c: ['#A6582C', '#2E2A28', '#2BF0FF'] },
  { name: 'OIL BLACK // HAZARD', c: ['#26262B', '#44444C', '#FFD400'] },
  { name: 'ASH // CRIMSON', c: ['#85857F', '#3A3434', '#FF2E4A'] },
];
const SKINS = { // skin tones, bio-mod tints, chassis finishes
  Human: [['#9A6A4A', 'BROWN'], ['#E0B48A', 'TAN'], ['#6B4330', 'DEEP'], ['#F2D2B8', 'PALE']],
  Humanoid: [['#8E86B8', 'BRUISE'], ['#6FA898', 'LAB GREEN'], ['#7F90A8', 'STEEL'], ['#B89A52', 'JAUNDICE']],
  Robot: [['#9AA0AC', 'BRUSHED STEEL'], ['#C8C2B4', 'CHIPPED ENAMEL'], ['#3E3C48', 'GUNMETAL'], ['#8A4A2A', 'RUST']],
};
const CRIMES = {
  pirate: { name: 'PIRATE BROADCASTING', jp: '海賊放送', perk: 'SIGNAL JAMMER', text: 'The DEAD AIR zone shocks you 25% less.' },
  heist: { name: 'MEGACORP DATA HEIST', jp: 'データ強盗', perk: 'SKIMMED MAGS', text: '+2 rounds in every magazine.' },
  chassis: { name: 'ILLEGAL CHASSIS MODS', jp: '違法改造', perk: 'OVERCLOCKED STRIDE', text: 'Move 6% faster.' },
  vandal: { name: 'VANDALIZING OMNIPARDON PROPERTY', jp: '器物損壊', perk: 'THICK HIDE', text: '+10 max HP (not in one-hit mode).' },
};
const KINDS = ['Human', 'Humanoid', 'Robot'];
const KIND_BLURB = {
  Human: 'Wiry street convict. Scars, tape and stolen gear.',
  Humanoid: 'Jury-rigged bio-mods. Welds, coolant, glowing optics.',
  Robot: 'Scrap-built chassis. Dented plates, wiring, lenses.',
};
const H = ['Human'], HU = ['Humanoid'], R = ['Robot'], HH = ['Human', 'Humanoid'], HR = ['Humanoid', 'Robot'];
const MODS = {
  build: { label: 'BODY BUILD', jp: '体格', opts: [
    ['runner', 'WIRE-THIN RUNNER', H], ['lifter', 'HEAVY LIFTER', H], ['brawler', 'STREET BRAWLER', H], ['veteran', 'SCARRED VETERAN', H],
    ['hound', 'HOUND-SPLICED TRACKER', HU], ['overclock', 'OVER-CLOCKED CYBORG', HU], ['labrat', 'LAB-RAT MUTANT', HU], ['brute', 'RIOT-BRUTE HYBRID', HU],
    ['enforcer', 'DECOMMISSIONED RIOT ENFORCER', R], ['stalker', 'SCRAP-YARD STALKER', R], ['camerabot', 'BROADCAST CAMERABOT', R], ['furnace', 'FURNACE LOADER', R]] },
  head: { label: 'HEAD MOD (CYBER / MASKS)', jp: '頭部', opts: [
    ['none', 'NONE (WARDROBE ONLY)', HH],
    ['jagged', 'JAGGED STREET SPIKES', HH], ['shaved', 'SHAVED + BARCODE TATTOO', H], ['visor', 'CRACKED TACTICAL VISOR', HH], ['ironmask', 'WELDED IRON MASK', HH],
    ['respirator', 'RESPIRATOR HALF-MASK', HH], ['monocle', 'GLOWING CYBER-MONOCLE', HH], ['bandage', 'BANDAGED HEAD', H], ['phones', 'DJ HEADPHONES', HH], ['mohawk', 'NEON FIN MOHAWK', H],
    ['jaw', 'EXPOSED MECH JAW', HU], ['optics', 'MULTI-OPTIC CLUSTER', HU], ['horns', 'CAPPED HORNS + FANGS', HU], ['skull', 'GLASS SKULL PLATE', HU], ['muzzle', 'MUZZLE MASK', HU],
    ['faceplate', 'SCULPTED ALLOY FACEPLATE', R], ['crt', 'GLITCHING CRT', R], ['cyclops', 'CYCLOPS SPOTLIGHT', R], ['camcage', 'CAGED SECURITY CAM', R], ['bucket', 'BUCKET-HELM SLIT', R], ['megaphone', 'MEGAPHONE FACE', R],
    ['dish', 'SAT-DISH DOME', R], ['lens', 'CAMERA-LENS HEAD', R], ['helmet', 'WELDED RIOT HELMET', KINDS]] },
  torso: { label: 'TORSO MOD (UNIFORM / ARMOR)', jp: '胴体', opts: [
    ['none', 'NONE (WARDROBE ONLY)', KINDS],
    ['jumptied', 'JUMPSUIT TIED AT WAIST', HH], ['jumpsleeve', 'SLEEVELESS JUMPSUIT', HH], ['jumphalf', 'HALF-ZIPPED JUMPSUIT', KINDS], ['riothoodie', 'RIOT PLATE OVER HOODIE', HH],
    ['windbreaker', 'STOLEN CORP WINDBREAKER', HH], ['chainvest', 'CHAIN-LINK VEST', KINDS], ['ribs', 'RIBCAGE HYDRAULICS', HR], ['core', 'CAGED POWER CORE', HR],
    ['crop', 'CROPPED JACKET', HH], ['hoodie', 'OVERSIZED HOODIE', H], ['rig', 'HAZARD CHEST RIG', KINDS], ['plate', 'SCRAP STEEL PLATING', HR], ['boombox', 'BOOMBOX TORSO', R]] },
  arms: { label: 'ARM MOD', jp: '腕', opts: [
    ['none', 'NONE (WARDROBE ONLY)', KINDS],
    ['tape', 'TAPED-UP KNUCKLES', HH], ['brass', 'STEEL KNUCKLE WRAPS', HH], ['prosthetic', 'MISMATCHED PROSTHETIC', KINDS], ['clamp', 'INDUSTRIAL CLAMP HANDS', HR],
    ['gloves', 'OVERSIZED STREET GLOVES', HH], ['robo', 'HYDRAULIC ROBO-ARMS', HR], ['claw', 'INDUSTRIAL CLAWS', R]] },
  legs: { label: 'LEG MOD', jp: '脚', opts: [
    ['none', 'NONE (WARDROBE ONLY)', KINDS],
    ['boots', 'SCUFFED STEEL-TOE BOOTS', HH], ['signguards', 'STREET-SIGN SHIN GUARDS', KINDS], ['brace', 'RUSTED LEG BRACES', KINDS], ['springs', 'HYDRAULIC SPRING-LEGS', HR],
    ['platform', 'CHUNKY PLATFORM BOOTS', HH], ['cyberleg', 'MISMATCHED CYBER LEG', HH], ['treads', 'TANK TREADS', R]] },
  scar: { label: 'RESTRAINT COLLAR & ESCAPE SCARS', jp: '脱走の傷', opts: [
    ['bomb', 'SPARKING HACKED BOMB COLLAR', KINDS], ['shackles', 'SEVERED WRIST SHACKLES', KINDS], ['bolts', 'GLOWING TRACKING BOLTS', KINDS],
    ['repair', 'FRESH WELDED REPAIR PLATES', KINDS], ['scorch', 'BULLET & SCORCH MARKS', KINDS], ['tally', 'PRISONER TALLY SCARS', KINDS]] },
  flair: { label: 'STENCILS, TATTOOS & TAGS', jp: 'ステンシル', opts: [
    ['n044', 'BACK STENCIL #NUMBER', KINDS], ['dead09', 'DEAD-09 STENCIL', KINDS], ['anticorp', 'ANTI-CORP SPRAY', KINDS], ['kiken', '危険 TAG', KINDS], ['dasso', '脱走 TAG', KINDS],
    ['barcode', 'BARCODE NECK TATTOO', KINDS], ['star', '★ STICKER', KINDS], ['nosig', 'NO SIGNAL STICKER', KINDS], ['smile', 'SMILE STICKER', KINDS], ['e404', '404 STICKER', KINDS], ['pardon', 'PARDON ME STICKER', KINDS], ['none', 'NONE', KINDS]] },
  pose: { label: 'BROADCAST IDLE POSE', jp: 'ポーズ', opts: [['crack', 'NECK-CRACK', KINDS], ['glare', 'CAMERA GLARE', KINDS], ['rest', 'WEAPON REST', KINDS], ['twitch', 'STATIC TWITCH', KINDS]] },
  grime: { label: 'GRIME & BATTLE DAMAGE', jp: '汚れ', opts: [['fresh', 'FRESH INTAKE', KINDS], ['survivor', 'BLOCK SURVIVOR', KINDS], ['scraped', 'ESCAPED & SCRAPED', KINDS]] },
};
const GRIME_LVL = { fresh: 0, survivor: 1, scraped: 2 };
const DECALS = [['none', 'NONE'], ['star', '★'], ['nosig', 'NO SIGNAL'], ['kana', 'デッド'], ['smile', 'SMILE'], ['e404', '404'], ['pardon', 'PARDON ME']];
const CALL_A = ['STATIC', 'KILO', 'CHROME', 'DEAD', 'NEON', 'GLITCH', 'RUST', 'HEX', 'FUZZ', 'SCRAP', 'TAPE', 'LO-FI', 'NULL', 'WIRE', 'DIAL', 'BLOCK', 'VINYL', 'SODA', 'ACID', 'AMP', 'ASH', 'BLACKOUT', 'BURN', 'CHALK', 'CINDER', 'CROOK', 'DUST', 'FERAL', 'FUSE', 'GRIT', 'HAZARD', 'IRON', 'JINX', 'LOCKDOWN', 'MERCY', 'MURK', 'NOISE', 'OZONE', 'PIRATE', 'PULSE', 'RIOT', 'SALT', 'SHIV', 'SIREN', 'SMOG', 'SNARL', 'SOOT', 'SPOOK', 'STRAY', 'SULFUR', 'TOXIC', 'VOLT', 'WRECK', 'ZERO'];
const CALL_B = ['RAT', 'BEAT', 'BYTE', 'HOUND', 'GHOST', 'KID', 'QUEEN', 'SAINT', 'SPARK', 'JAW', 'FANG', 'MOTH', 'DRIFT', 'CRASH', 'BOLT', 'HISS', 'ANTENNA', 'BANDIT', 'BONES', 'BRUISER', 'CROW', 'DOG', 'FLY', 'GOBLIN', 'GRIN', 'HORNET', 'JACKAL', 'KNUCKLE', 'LIZARD', 'MAGPIE', 'MONGREL', 'PHANTOM', 'PUNK', 'RASCAL', 'ROACH', 'SHADE', 'SKULL', 'SNAKE', 'SPIDER', 'STITCH', 'TOOTH', 'VANDAL', 'VIPER', 'WASP', 'WEASEL', 'WIDOW', 'WOLF', 'ZOMBIE'];

function randomCallsign() {
  const r = Math.random();
  return r < 0.35 ? `${pick(CALL_A)}-${1 + Math.floor(Math.random() * 99)}` : r < 0.7 ? `${pick(CALL_A)}-${pick(CALL_B)}` : `${pick(CALL_A)} ${pick(CALL_B)}`;
}
const modOk = (slot, id, kind) => MODS[slot].opts.some((o) => o[0] === id && o[2].includes(kind));
const modName = (slot, id) => (MODS[slot].opts.find((o) => o[0] === id) || [, '—'])[1];
let custom = { name: '', kind: 'Human', crime: 'heist', build: 'runner', head: 'jagged', torso: 'jumptied', arms: 'tape', legs: 'boots', scar: 'bomb', flair: 'n044', pose: 'crack', grime: 'survivor', pal: 0, skin: 0, inmate: String(1000 + Math.floor(Math.random() * 8999)) };
try { Object.assign(custom, JSON.parse(localStorage.getItem('deadair.custom') || '{}')); } catch (e) { /* storage unavailable */ }
if (custom.v !== 2) { custom.v = 2; Object.assign(custom, { head: custom.kind === 'Robot' ? custom.head : 'none', torso: 'none', arms: 'none', legs: 'none' }); } // wardrobe era: mods layer over clothes
if (!custom.name) custom.name = randomCallsign();
function fixCustom(c = custom) { // keep every slot legal for the chosen species
  for (const slot of Object.keys(MODS)) if (!modOk(slot, c[slot], c.kind)) c[slot] = MODS[slot].opts.find((o) => o[2].includes(c.kind))[0];
  if (!KINDS.includes(c.kind)) c.kind = 'Human';
  if (!CRIMES[c.crime]) c.crime = 'heist';
  if (!PALETTES[c.pal]) c.pal = 0; if (!SKINS[c.kind][c.skin]) c.skin = 0;
  for (const [k, L] of [['hairCol', HAIRCOLS], ['hatCol', WASHES], ['shirtCol', WASHES], ['pantsCol', WASHES], ['shoesCol', WASHES], ['led', LEDS], ['rglow', RGLOW], ['rcol2', WASHES]]) if (c[k] !== undefined && !L[c[k]] && !(typeof c[k] === 'string' && /^#[0-9a-f]{6}$/i.test(c[k]))) c[k] = 0; // index or picked hex
  c.name = String(c.name || '').toUpperCase().replace(/[^A-Z0-9 \-_.!]/g, '').slice(0, 14); c.inmate = String(c.inmate || '').replace(/\D/g, '').slice(0, 4) || String(1000 + Math.floor(Math.random() * 8999));
  for (const [k, v] of Object.entries(WARD_DEF)) if (c[k] === undefined) c[k] = Array.isArray(v) ? [...v] : v;
  for (const [slot, w] of Object.entries(WARD)) { if (w.multi) c[slot] = (c[slot] || []).filter((id) => w.opts.some((o) => o[0] === id)); else if (!w.opts.some((o) => o[0] === c[slot])) c[slot] = w.opts.some((o) => o[0] === WARD_DEF[slot]) ? WARD_DEF[slot] : w.opts[0][0]; } // removed in editor mode: swap to the default
}
// switching body type swaps the obviously gendered defaults (2026-12-18, Bort: female should change face, haircut, clothes); anything can still be picked after
const FEM_HAIR = ['long', 'pony', 'bob', 'buns', 'twintails', 'curtains', 'braids', 'bun'], MASC_HAIR = ['buzz', 'fade', 'crop', 'undercut', 'scarpart', 'spikes', 'mohawk', 'mullet'];
function bodyDefaults(c) {
  if (c.body === 'f') { c.beard = 'clean'; if (!FEM_HAIR.includes(c.hair)) c.hair = 'long'; if (['tee', 'teetuck', 'button', 'jersey', 'bomber'].includes(c.shirt)) c.shirt = 'babytee'; if (['carpenter', 'cargo', 'prison', 'coverall'].includes(c.pants)) c.pants = 'skirt'; }
  else { if (['long', 'bob', 'buns', 'twintails'].includes(c.hair)) c.hair = 'crop'; if (c.shirt === 'babytee') c.shirt = 'tee'; if (c.pants === 'skirt') c.pants = 'carpenter'; }
}
function randomFit() { // RANDOMIZE FIT: a believable outfit, colors and carry-ons (keeps species, crime and mods)
  for (const [slot, w] of Object.entries(WARD)) {
    if (w.multi) custom[slot] = w.opts.filter(() => Math.random() < (slot === 'props' ? 0.22 : 0.18)).map((o) => o[0]);
    else custom[slot] = pick(w.opts)[0];
  }
  if (Math.random() < 0.45) custom.hat = 'none'; if (Math.random() < 0.6) custom.eyes = 'none';
  for (const k of ['hatCol', 'pantsCol', 'shoesCol']) custom[k] = (Math.random() * WASHES.length) | 0;
  custom.shirtCol = Math.random() < 0.5 ? SHIRT_WASH[custom.shirt] : (Math.random() * WASHES.length) | 0;
  custom.hairCol = Math.random() < 0.75 ? (Math.random() * 6) | 0 : (Math.random() * HAIRCOLS.length) | 0;
  custom.led = (Math.random() * LEDS.length) | 0;
  if (custom.body === 'f') { if (Math.random() < 0.8) custom.hair = pick(FEM_HAIR); if (Math.random() < 0.35) custom.shirt = 'babytee'; if (Math.random() < 0.35) custom.pants = 'skirt'; }
  else { if (FEM_HAIR.slice(0, 5).includes(custom.hair) && Math.random() < 0.8) custom.hair = pick(MASC_HAIR); if (custom.shirt === 'babytee') custom.shirt = 'tee'; if (custom.pants === 'skirt') custom.pants = 'cargo'; }
  custom.rglow = (Math.random() * RGLOW.length) | 0; custom.rcol2 = (Math.random() * WASHES.length) | 0; if (Math.random() < 0.35) custom.rchassis = 'bare'; if (Math.random() < 0.4) custom.rlimbs = 'std';
}
const hexN = (h) => parseInt(h.slice(1), 16);
const decalCache = {};
function decalTex(id) {
  if (decalCache[id]) return decalCache[id];
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  const label = DECALS.find((d) => d[0] === id)[1];
  const bg = { star: '#FFE03A', nosig: '#2BF0FF', kana: '#FF2E93', smile: '#FFE03A', e404: '#FFFFFF', pardon: '#FF7A1A' }[id];
  g.lineJoin = 'round';
  g.translate(128, 128); g.rotate(-0.12);
  g.fillStyle = '#fff'; g.strokeStyle = '#14101e'; g.lineWidth = 14;
  const rr = (w, h, r) => { g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, r); };
  if (id === 'star' || id === 'smile') { g.beginPath(); g.arc(0, 0, 108, 0, Math.PI * 2); } else rr(232, 150, 26);
  g.fill(); g.lineWidth = 10; g.stroke(); // white die-cut border
  g.fillStyle = bg;
  if (id === 'star' || id === 'smile') { g.beginPath(); g.arc(0, 0, 92, 0, Math.PI * 2); } else rr(210, 128, 18);
  g.fill(); g.lineWidth = 8; g.stroke();
  g.fillStyle = '#14101e'; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (id === 'star') { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 30 : 72; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fillStyle = '#FF2E93'; g.fill(); g.lineWidth = 8; g.stroke(); }
  else if (id === 'smile') { g.lineWidth = 12; g.beginPath(); g.arc(0, 10, 46, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke(); g.fillRect(-36, -38, 18, 34); g.fillRect(18, -38, 18, 34); }
  else { g.font = `bold ${id === 'pardon' ? 40 : id === 'nosig' ? 44 : 64}px 'Russo One', 'Noto Sans JP', Impact, sans-serif`; g.fillText(label, 0, 6); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; decalCache[id] = t; return t;
}
let crtTexCache = null;
function crtTex() { // cracked CRT face: pixel eyes on a glowing screen
  if (crtTexCache) return crtTexCache;
  const c = document.createElement('canvas'); c.width = 128; c.height = 96; const g = c.getContext('2d');
  g.fillStyle = '#1d6b5a'; g.fillRect(0, 0, 128, 96);
  for (let y = 0; y < 96; y += 4) { g.fillStyle = '#ffffff10'; g.fillRect(0, y, 128, 2); }
  g.fillStyle = '#7dffc4'; g.fillRect(28, 30, 18, 22); g.fillRect(82, 30, 18, 22); g.fillRect(44, 66, 40, 8); g.fillRect(36, 60, 8, 8); g.fillRect(84, 60, 8, 8);
  g.strokeStyle = '#ffffffcc'; g.lineWidth = 2; g.beginPath(); g.moveTo(104, 4); g.lineTo(92, 26); g.lineTo(110, 40); g.lineTo(96, 58); g.moveTo(92, 26); g.lineTo(78, 20); g.stroke();
  crtTexCache = new THREE.CanvasTexture(c); crtTexCache.colorSpace = THREE.SRGBColorSpace; return crtTexCache;
}
function numberTex(text) {
  const key = 'num' + text; if (decalCache[key]) return decalCache[key];
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(8, 8, 240, 112); g.lineWidth = 8; g.strokeStyle = '#14101e'; g.strokeRect(8, 8, 240, 112);
  g.fillStyle = '#14101e'; g.font = "54px 'Share Tech Mono', monospace"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 128, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; decalCache[key] = t; return t;
}
const BUILDS = { // proportions: shoulder spread, arm scale, torso scale, leg thickness, hunch (head forward/down)
  runner: { sh: 0.9, arm: [0.8, 1.08, 0.8], torso: [0.82, 1, 0.85], leg: 0.82, hunch: 0.07 },
  lifter: { sh: 1.06, arm: [1.12, 1, 1.12], torso: [1.1, 1, 1.06], leg: 1.06, hunch: 0 },
  brawler: { sh: 1.04, arm: [1.08, 0.98, 1.08], torso: [1.06, 0.98, 1.04], leg: 1.04, hunch: 0.03, hands: 1.12 },
  veteran: { sh: 0.95, arm: [0.9, 1.06, 0.9], torso: [0.9, 1.04, 0.9], leg: 0.9, hunch: 0.04, tilt: 0.12 },
  hound: { sh: 0.95, arm: [0.92, 1.05, 0.92], torso: [0.95, 1, 0.95], leg: 0.95, hunch: 0.08 },
  overclock: { sh: 1, arm: [0.85, 1, 0.85], torso: [0.86, 1, 0.88], leg: 0.86, hunch: 0, bigArm: 1.2 },
  labrat: { sh: 0.92, arm: [0.88, 1.02, 0.88], torso: [0.9, 0.95, 0.95], leg: 0.88, hunch: 0.15 },
  brute: { sh: 1.08, arm: [1.12, 1, 1.12], torso: [1.12, 1.04, 1.08], leg: 1.08, hunch: 0.02 },
  enforcer: { sh: 1.06, arm: [1.08, 1, 1.08], torso: [1.08, 1, 1.06], leg: 1.06, hunch: 0 },
  stalker: { sh: 0.95, arm: [0.62, 1.12, 0.62], torso: [0.78, 0.9, 0.85], leg: 0.6, hunch: 0.13 },
  camerabot: { sh: 1.0, arm: [0.8, 1, 0.8], torso: [0.95, 1.06, 0.95], leg: 0.72, hunch: 0 },
  furnace: { sh: 1.08, arm: [1.1, 1.02, 1.1], torso: [1.08, 1, 1.06], leg: 1.06, hunch: 0.03, pauldrons: true },
};
const DECAL_AT = { crop: [0.1, 1.48, 0.2], hoodie: [0.1, 1.46, 0.215], jumptied: [0.1, 1.46, 0.2], jumpsleeve: [0.1, 1.48, 0.2], jumphalf: [0.12, 1.48, 0.2], riothoodie: [0.12, 1.47, 0.255],
  windbreaker: [0.1, 1.48, 0.205], chainvest: [0.12, 1.47, 0.215], ribs: [0.1, 1.5, 0.22], core: [0.15, 1.56, 0.21], rig: [0.12, 1.46, 0.178], plate: [0.12, 1.48, 0.25], boombox: [0, 1.56, 0.206] };
const texCache2 = {};
function texOnce(key, w, h, draw) { if (texCache2[key]) return texCache2[key]; const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return (texCache2[key] = t); }
function stencilTex(text, col, spray = false) {
  return texOnce('st' + text + col + spray, 256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${text.length > 5 ? 52 : 74}px 'Russo One', 'Noto Sans JP', Impact, sans-serif`;
    if (spray) { g.shadowColor = col; g.shadowBlur = 8; }
    g.fillText(text, w / 2, h / 2 + 4, w - 16);
    g.globalCompositeOperation = 'destination-out'; g.shadowBlur = 0;
    if (!spray) for (let x = 20; x < w; x += 34) g.fillRect(x, 0, 4, h); // stencil bridges
    for (let i = 0; i < 70; i++) { g.globalAlpha = Math.random() * 0.8; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 10, 2 + Math.random() * 4); }
    if (spray) { g.globalCompositeOperation = 'source-over'; g.globalAlpha = 0.9; g.fillStyle = col; for (let i = 0; i < 6; i++) g.fillRect(30 + Math.random() * 190, 84, 3, 14 + Math.random() * 26); }
  });
}
const anticorpTex = () => texOnce('anticorp', 256, 256, (g) => { // an eye (the network's logo idea) crossed out, sprayed
  g.clearRect(0, 0, 256, 256); g.strokeStyle = '#ff2e4a'; g.lineWidth = 16; g.lineCap = 'round'; g.shadowColor = '#ff2e4a'; g.shadowBlur = 8;
  g.beginPath(); g.ellipse(128, 128, 90, 50, 0, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.arc(128, 128, 22, 0, 7); g.stroke();
  g.beginPath(); g.moveTo(40, 220); g.lineTo(216, 36); g.stroke(); g.lineWidth = 4; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(60 + i * 34, 180); g.lineTo(60 + i * 34, 210 + Math.random() * 30); g.stroke(); }
});
const barcodeTex = () => texOnce('barcode', 256, 128, (g) => { g.clearRect(0, 0, 256, 128); g.fillStyle = 'rgba(20,16,30,.85)'; let x = 16; while (x < 240) { const w = 2 + ((Math.random() * 4) | 0); g.fillRect(x, 16, w, 70); x += w + 2 + ((Math.random() * 4) | 0); } g.font = "20px 'Share Tech Mono', monospace"; g.fillText('DA-' + custom.inmate, 70, 112); });
const tallyTex = () => texOnce('tally', 128, 64, (g) => { g.clearRect(0, 0, 128, 64); g.strokeStyle = 'rgba(150,40,40,.9)'; g.lineWidth = 4; g.lineCap = 'round'; for (let grp = 0; grp < 2; grp++) { const x0 = 10 + grp * 56; for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(x0 + k * 10, 10); g.lineTo(x0 + k * 10 + 2, 54); g.stroke(); } g.beginPath(); g.moveTo(x0 - 4, 46); g.lineTo(x0 + 36, 16); g.stroke(); } });
const scorchTex = () => texOnce('scorchC', 128, 128, (g) => { g.clearRect(0, 0, 128, 128); const r = g.createRadialGradient(64, 64, 2, 64, 64, 60); r.addColorStop(0, 'rgba(10,8,12,.95)'); r.addColorStop(0.35, 'rgba(30,20,20,.7)'); r.addColorStop(1, 'rgba(30,20,20,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); g.fillStyle = '#ff7a1a'; g.beginPath(); g.arc(64, 64, 6, 0, 7); g.fill(); g.fillStyle = '#0a080c'; g.beginPath(); g.arc(64, 64, 4, 0, 7); g.fill(); });
const chainTex = () => texOnce('chain', 128, 128, (g) => { g.clearRect(0, 0, 128, 128); g.strokeStyle = '#9a9ea8'; g.lineWidth = 5; for (let y = 8; y < 128; y += 20) for (let x = (y / 20) % 2 ? 0 : 10; x < 128; x += 20) { g.beginPath(); g.ellipse(x, y, 9, 6, 0.6, 0, 7); g.stroke(); } });
const signTex = () => texOnce('sign', 64, 128, (g) => { g.fillStyle = '#1e6a3a'; g.fillRect(0, 0, 64, 128); g.strokeStyle = '#f2efe6'; g.lineWidth = 5; g.strokeRect(5, 5, 54, 118); g.fillStyle = '#f2efe6'; g.font = 'bold 22px sans-serif'; g.save(); g.translate(40, 64); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText('EXIT 9', 0, 0); g.restore(); g.fillStyle = 'rgba(120,60,30,.5)'; for (let i = 0; i < 8; i++) g.fillRect(Math.random() * 64, Math.random() * 128, 6, 3); });
const glitchTex = () => texOnce('glitch', 128, 96, (g) => { g.fillStyle = '#0d2a26'; g.fillRect(0, 0, 128, 96); g.fillStyle = '#7dffc4'; g.fillRect(24, 26, 20, 8); g.fillRect(84, 26, 20, 8); g.strokeStyle = '#7dffc4'; g.lineWidth = 3; g.beginPath(); for (let x = 8; x < 120; x += 4) g.lineTo(x, 64 + Math.sin(x * 0.4) * (x % 12 ? 6 : 14)); g.stroke(); g.fillStyle = '#ff2e4a'; g.fillRect(0, 44, 128, 3); g.fillRect(60, 70, 40, 2); g.strokeStyle = '#ffffffcc'; g.lineWidth = 2; g.beginPath(); g.moveTo(104, 4); g.lineTo(92, 26); g.lineTo(110, 40); g.stroke(); });
function buildMods({ part, M, MA, box, ball, cap, g, hideSpikes }, c) {
  const [P, S, A] = PALETTES[c.pal].c.map(hexN);
  const metal = M(c.kind === 'Robot' ? hexN(SKINS.Robot[c.skin][0]) : 0x9a9ea8), dark = M(0x26242e), acc = MA(A), pri = M(P), sec = M(S), rust = M(0x7a4026), skinM = skinMat(hexN(SKINS[c.kind][c.skin][0]));
  const glow = (col) => new THREE.MeshBasicMaterial({ color: col });
  const near = (a, b) => Math.abs(a - b) < 0.003;
  const hideIf = (parent, pred) => parent.children.forEach((ch) => { if (ch.isMesh && pred(ch.position, ch)) ch.visible = false; });
  const headParts = (pred) => hideIf(g, (p, ch) => ch.userData.part === 'head' && pred(p));
  const phones = (p) => (near(p.y, 1.88) && Math.abs(p.x) > 0.2) || (near(p.y, 1.92) && near(p.z, -0.01));
  const face = (p) => near(p.z, 0.188), visorUp = (p) => near(p.y, 2.03), crown = (p) => near(p.y, 1.99);
  const arms = [g.children[4], g.children[5]], hips = [g.children[0], g.children[1]];
  const hideHands = () => arms.forEach((a) => hideIf(a, (p) => Math.abs(p.y + 0.6) < 0.05));
  const hideBoots = () => hips.forEach((h) => hideIf(h, (p) => p.y < -0.68));
  const cyl = (r1, r2, h, n = 18) => new THREE.CylinderGeometry(r1, r2, h, n);
  const plane = (tex, w, h, x, y, z, ry = 0, parent = g, opts = {}) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.3, polygonOffset: true, polygonOffsetFactor: -2, ...opts })); m.position.set(x, y, z); m.rotation.y = ry; parent.add(m); return m; };
  const tube = (pts, r, mat, parent = g) => { const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 16, r, 8), mat); parent.add(m); return m; };
  const robot = c.kind === 'Robot', B = BUILDS[c.build] || BUILDS.runner;
  if (robot) { // salvaged chassis: no human head, piston spine
    headParts(() => true); g.children[3].visible = false;
    part(cyl(0.07, 0.07, 0.3), dark, 0, 1.12, 0, 'body', g, 0.01);
    part(cyl(0.06, 0.06, 0.14), metal, 0, 1.7, 0, 'head', g, 0.01);
    for (const sx of [-1, 1]) { // exposed hydraulic struts from ribcage to pelvis: a narrow, scout-unit waist
      const st = part(cyl(0.016, 0.016, 0.36), metal, sx * 0.1, 1.15, -0.1, 'body', g, 0.004); st.rotation.z = sx * 0.12;
      const sl = part(cyl(0.03, 0.03, 0.14), dark, sx * 0.115, 1.27, -0.1, 'body', g, 0.005); sl.rotation.z = sx * 0.12;
    }
  }
  if (c.kind === 'Humanoid') for (const a of [g.children[4], g.children[5]]) { // tendon-like cables along the forearms
    for (const dx of [-0.03, 0.03]) part(cyl(0.008, 0.008, 0.26), dark, dx, -0.42, 0.05, 'body', a, 0.002);
  }
  if (c.kind === 'Humanoid' && !['helmet', 'ironmask', 'optics'].includes(c.head)) { // glowing visor eyes
    const ep = new THREE.Mesh(new RoundedBoxGeometry(0.085, 0.038, 0.012, 2, 0.005), new THREE.MeshBasicMaterial({ color: A, transparent: true, opacity: 0.42 })); // slim translucent eyepiece
    ep.position.set(-0.054, 1.878, 0.205); ep.userData.part = 'head'; g.add(ep);
    part(box(0.006, 0.006, 0.17), metal, -0.11, 1.885, 0.12, 'head', g, 0.001).rotation.y = 0.35;          // fine arm back to the ear implant
    part(cyl(0.018, 0.018, 0.012).rotateZ(Math.PI / 2), metal, -0.185, 1.872, 0.0, 'head', g, 0.002);
  }
  const hideFeats = () => g.children.forEach((ch) => { if (ch.userData.feat && ch.userData.feat !== 'ear') ch.visible = false; });
  if (['ironmask', 'respirator', 'muzzle', 'skull', 'jaw', 'helmet', 'bandage'].includes(c.head)) hideFeats();
  // ---- head, face & optics ----
  switch (c.head) {
    case 'jagged':
      headParts(phones);
      for (const sx of [-1, 1]) for (let k = 0; k < 2; k++) { const s = part(new THREE.ConeGeometry(0.06, 0.3, 16), M(A), sx * (0.16 + k * 0.03), 2.02 - k * 0.08, -0.06, 'head', g, 0.01); s.rotation.z = -sx * (1.1 + k * 0.3); s.rotation.x = -0.5; }
      break;
    case 'shaved':
      hideSpikes(); headParts((p) => phones(p) || visorUp(p) || crown(p));
      plane(barcodeTex(), 0.2, 0.1, 0, 1.86, -0.19, Math.PI);
      part(new THREE.SphereGeometry(0.192, 24, 16, 0, Math.PI * 2, 0, 1.2), M(0x2a2420), 0, 1.92, -0.01, 'head', g, 0.006); // stubble
      break;
    case 'visor': {
      headParts((p) => phones(p) || visorUp(p));
      const v = new THREE.Mesh(new THREE.CylinderGeometry(0.215, 0.215, 0.1, 24, 1, true, -1.1, 2.2), new THREE.MeshBasicMaterial({ color: A, transparent: true, opacity: 0.75, side: THREE.DoubleSide })); v.position.set(0, 1.9, 0.01); v.userData.part = 'head'; g.add(v);
      part(box(0.44, 0.03, 0.05), dark, 0, 1.955, 0.17, 'head', g, 0.005);
      const crack = part(box(0.008, 0.09, 0.01), M(0xffffff), 0.08, 1.9, 0.215, 'head', g, 0.002); crack.rotation.z = 0.5;
      break;
    }
    case 'ironmask':
      headParts((p) => face(p) || visorUp(p));
      { const m = part(new THREE.SphereGeometry(0.2, 24, 16, -1.3, 2.6, 0.4, 1.6), M(0x4a4c54), 0, 1.89, 0.02, 'head', g, 0.012); m.material.side = THREE.DoubleSide; }
      for (const sx of [-1, 1]) part(box(0.08, 0.02, 0.02), glow(A), sx * 0.07, 1.91, 0.2, 'head', g, 0.004);
      for (let k = 0; k < 4; k++) part(ball(0.014), metal, -0.12 + k * 0.08, 1.8, 0.17, 'head', g, 0.003);
      part(box(0.02, 0.2, 0.02), rust, 0, 1.86, 0.2, 'head', g, 0.003); // weld seam
      break;
    case 'respirator':
      part(box(0.22, 0.12, 0.12), dark, 0, 1.8, 0.13, 'head', g, 0.01);
      for (const sx of [-1, 1]) { const f = part(cyl(0.045, 0.045, 0.06), metal, sx * 0.11, 1.79, 0.18, 'head', g, 0.006); f.rotation.x = Math.PI / 2; f.rotation.z = sx * 0.5; part(new THREE.TorusGeometry(0.045, 0.01, 8, 18), acc, sx * 0.125, 1.79, 0.21, 'head', g, 0.002).rotation.y = sx * 0.5; }
      part(box(0.42, 0.025, 0.02), dark, 0, 1.84, 0, 'head', g, 0.003);
      break;
    case 'monocle':
      part(new THREE.TorusGeometry(0.045, 0.012, 8, 24), metal, 0.065, 1.89, 0.195, 'head', g, 0.004);
      part(cyl(0.035, 0.035, 0.01).rotateX(Math.PI / 2), glow(A), 0.065, 1.89, 0.2, 'head', g, 0.002);
      tube([[0.11, 1.89, 0.17], [0.19, 1.88, 0.08], [0.2, 1.84, -0.02]], 0.008, glow(A));
      break;
    case 'bandage':
      hideSpikes(); headParts((p) => phones(p) || visorUp(p) || crown(p));
      [[0, 0.2, 2.0], [0.4, -0.1, 1.96], [-0.3, 0.6, 1.93]].forEach(([rx, rz, y]) => { const b = part(new THREE.TorusGeometry(0.19, 0.03, 8, 24), M(0xd8d0b8), 0, y, 0, 'head', g, 0.004); b.rotation.set(Math.PI / 2 + rx, 0, rz); });
      part(ball(0.03), M(0x8a2020), 0.12, 2.02, 0.12, 'head', g, 0.002);
      break;
    case 'mohawk':
      hideSpikes(); headParts((p) => phones(p) || visorUp(p));
      for (let i = 0; i < 5; i++) { const f = part(new THREE.ConeGeometry(0.06, 0.38 - Math.abs(i - 1.5) * 0.05, 16), acc, 0, 2.14, 0.1 - i * 0.075, 'head', g, 0.01); f.rotation.x = -0.25 - i * 0.16; f.scale.x = 0.45; }
      break;
    case 'helmet': {
      if (!robot) headParts((p) => !(near(p.y, 1.68) || near(p.y, 1.84)));
      const y = robot ? 1.9 : 1.93;
      const dome = part(ball(robot ? 0.28 : 0.25), pri, 0, y, 0, 'head', g, 0.026); dome.scale.set(1, 0.95, 1.05);
      part(new THREE.TorusGeometry(0.255, 0.022, 10, 24).rotateY(Math.PI / 2), sec, 0, y, 0, 'head', g, 0.008);
      part(box(0.34, 0.07, 0.07), glow(A), 0, y - 0.01, 0.22, 'head', g, 0.012);
      part(box(0.26, 0.11, 0.07), dark, 0, y - 0.13, 0.19, 'head', g, 0.01);
      for (const sx of [-1, 1]) part(ball(0.035), metal, sx * 0.25, y, 0.02, 'head', g, 0.006);
      break;
    }
    case 'jaw':
      headParts((p) => near(p.y, 1.84));
      part(box(0.24, 0.13, 0.22), metal, 0, 1.79, 0.04, 'head', g, 0.016);
      for (let i = 0; i < 4; i++) part(box(0.035, 0.05, 0.02), M(0xf4f4f4), -0.06 + i * 0.04, 1.79, 0.16, 'head', g, 0.004);
      for (const sx of [-1, 1]) part(cyl(0.02, 0.02, 0.16), acc, sx * 0.13, 1.83, 0.05, 'head', g, 0.004).rotation.x = 0.5;
      break;
    case 'optics':
      part(box(0.16, 0.14, 0.05), dark, 0.07, 1.9, 0.17, 'head', g, 0.008);
      [[0.04, 1.93, 0.035], [0.1, 1.92, 0.025], [0.05, 1.87, 0.022], [0.11, 1.87, 0.03], [0.0, 1.89, 0.018]].forEach(([x, y, r]) => part(ball(r), glow(A), x, y, 0.2, 'head', g, 0.004));
      break;
    case 'horns':
      hideSpikes();
      for (const sx of [-1, 1]) {
        const h = part(new THREE.ConeGeometry(0.075, 0.42, 16), M(0xd8ccb0), sx * 0.16, 2.17, 0.02, 'head', g, 0.014); h.rotation.z = -sx * 0.45; h.rotation.x = -0.25;
        part(new THREE.CylinderGeometry(0.03, 0.05, 0.1, 16), metal, sx * 0.24, 2.33, -0.02, 'head', g, 0.006).rotation.z = -sx * 0.45; // bolted steel caps
        part(new THREE.ConeGeometry(0.018, 0.07, 10), M(0xf4f4f4), sx * 0.04, 1.76, 0.15, 'head', g, 0.002).rotation.x = Math.PI; // fangs
      }
      break;
    case 'skull':
      hideSpikes(); headParts((p) => crown(p) || visorUp(p) || phones(p));
      { const sk = new THREE.Mesh(new THREE.SphereGeometry(0.205, 24, 16, 0, Math.PI * 2, 0, 1.3), new THREE.MeshBasicMaterial({ color: A, transparent: true, opacity: 0.28, depthWrite: false })); sk.position.set(0, 1.92, -0.01); g.add(sk); }
      for (let k = 0; k < 6; k++) { const ln = part(box(0.012, 0.012, 0.16), glow(A), -0.1 + k * 0.04, 2.06, -0.02, 'head', g, 0.001); ln.rotation.y = (k - 2.5) * 0.25; }
      part(new THREE.TorusGeometry(0.2, 0.014, 8, 32).rotateX(Math.PI / 2), metal, 0, 1.98, -0.01, 'head', g, 0.003);
      break;
    case 'muzzle':
      for (let k = 0; k < 4; k++) part(box(0.015, 0.13, 0.015), metal, -0.06 + k * 0.04, 1.79, 0.2, 'head', g, 0.002);
      part(new THREE.TorusGeometry(0.09, 0.014, 8, 20, Math.PI), metal, 0, 1.79, 0.15, 'head', g, 0.003).rotation.set(Math.PI / 2, 0, 0);
      part(box(0.44, 0.03, 0.02), M(0x4a3a2e), 0, 1.82, 0, 'head', g, 0.003);
      for (const sx of [-1, 1]) { const e = part(new THREE.ConeGeometry(0.06, 0.2, 16), M(hexN(SKINS[c.kind][c.skin][0])), sx * 0.15, 2.12, -0.05, 'head', g, 0.008); e.rotation.z = -sx * 0.5; }
      break;
    case 'faceplate': { // sculpted alloy faceplate: articulated optics with aperture shutters, separate jaw, micro-servos
      const alloy = metal, plate = M(new THREE.Color(hexN(SKINS.Robot[c.skin][0])).multiplyScalar(1.15).getHex());
      const sk = part(ball(0.17), dark, 0, 1.9, -0.01, 'head', g, 0.012); sk.scale.set(0.9, 1.05, 1.02);                   // skull frame
      const fp = part(new THREE.SphereGeometry(0.178, 28, 18, -1.15 + Math.PI / 2, 2.3, 0.35, 1.45), plate, 0, 1.9, 0, 'head', g, 0.012); fp.material.side = THREE.DoubleSide; fp.scale.set(0.92, 1.05, 1.08); // faceplate
      part(cap(0.018, 0.16, 8), alloy, 0, 1.935, 0.168, 'head', g, 0.004).rotation.z = Math.PI / 2;                       // brow plate
      part(box(0.012, 0.07, 0.03), alloy, 0, 1.86, 0.19, 'head', g, 0.003);                                                // nasal ridge
      for (const sx of [-1, 1]) {
        part(cyl(0.032, 0.036, 0.04).rotateX(Math.PI / 2), dark, sx * 0.058, 1.9, 0.172, 'head', g, 0.004);                 // optic housing
        const ir = new THREE.Mesh(new THREE.CircleGeometry(0.016, 18), glow(A)); ir.position.set(sx * 0.058, 1.9, 0.193); ir.userData.part = 'head'; g.add(ir);
        const up = part(box(0.07, 0.022, 0.008), alloy, sx * 0.058, 1.917, 0.196, 'head', g, 0.002); up.rotation.z = sx * 0.22;  // upper aperture shutter, half-closed and angled = focus
        part(box(0.066, 0.014, 0.008), alloy, sx * 0.058, 1.884, 0.195, 'head', g, 0.002);                                   // lower shutter
        part(cyl(0.022, 0.022, 0.03).rotateZ(Math.PI / 2), alloy, sx * 0.13, 1.8, 0.02, 'head', g, 0.003);                  // jaw-hinge micro-servo
        const np = part(cyl(0.01, 0.01, 0.14), alloy, sx * 0.045, 1.72, -0.03, 'head', g, 0.002); np.rotation.x = 0.15;     // neck actuators
      }
      const jw = part(box(0.15, 0.06, 0.12), plate, 0, 1.775, 0.08, 'head', g, 0.006); jw.rotation.x = 0.12;                // articulated jaw plate
      for (let k = 0; k < 4; k++) part(box(0.008, 0.02, 0.01), dark, -0.03 + k * 0.02, 1.79, 0.142, 'head', g, 0.001);   // vent slits
      break;
    }
    case 'crt': {
      part(box(0.5, 0.4, 0.42), sec, 0, 1.92, 0, 'head', g, 0.026);
      part(box(0.42, 0.32, 0.03), dark, 0, 1.92, 0.205, 'head', g, 0.006);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.26), new THREE.MeshBasicMaterial({ map: glitchTex() })); scr.position.set(0, 1.92, 0.224); scr.userData.part = 'head'; g.add(scr);
      for (const sx of [-1, 1]) { const ant = part(cyl(0.012, 0.012, 0.32), dark, sx * 0.1, 2.24, -0.04, 'head', g, 0.004); ant.rotation.z = -sx * 0.45; part(ball(0.035), acc, sx * 0.17, 2.38, -0.04, 'head', g, 0.006); }
      break;
    }
    case 'cyclops':
      part(ball(0.23), metal, 0, 1.92, 0, 'head', g, 0.022);
      part(cyl(0.15, 0.13, 0.14).rotateX(Math.PI / 2), dark, 0, 1.92, 0.18, 'head', g, 0.01);
      part(cyl(0.11, 0.11, 0.02).rotateX(Math.PI / 2), glow(A), 0, 1.92, 0.255, 'head', g, 0.003);
      part(new THREE.CylinderGeometry(0.17, 0.17, 0.1, 24, 1, true, -1.2, 2.4), dark, 0, 2.03, 0.12, 'head', g, 0.004).rotation.x = -0.4; // hood
      break;
    case 'camcage':
      part(box(0.26, 0.2, 0.4), sec, 0, 1.9, 0.02, 'head', g, 0.016);
      part(cyl(0.07, 0.08, 0.08).rotateX(Math.PI / 2), dark, 0, 1.9, 0.25, 'head', g, 0.006);
      part(cyl(0.05, 0.05, 0.01).rotateX(Math.PI / 2), glow(A), 0, 1.9, 0.29, 'head', g, 0.002);
      for (const [x, y] of [[-0.17, 1.9], [0.17, 1.9], [0, 2.03]]) part(box(x ? 0.02 : 0.36, x ? 0.28 : 0.02, 0.5), metal, x, y, 0.03, 'head', g, 0.002);
      part(ball(0.025), glow(0xff2e4a), 0.1, 1.98, 0.2, 'head', g, 0.002);
      break;
    case 'bucket':
      part(cyl(0.2, 0.24, 0.42), M(0x5a5c62), 0, 1.94, 0, 'head', g, 0.02);
      part(box(0.3, 0.035, 0.05), glow(A), 0, 1.95, 0.22, 'head', g, 0.004);
      for (let k = 0; k < 6; k++) part(ball(0.016), rust, Math.cos(k) * 0.22, 1.78, Math.sin(k) * 0.22, 'head', g, 0.002);
      part(new THREE.TorusGeometry(0.2, 0.015, 8, 24).rotateX(Math.PI / 2), rust, 0, 2.15, 0, 'head', g, 0.003);
      break;
    case 'megaphone':
      part(box(0.24, 0.24, 0.24), sec, 0, 1.9, -0.04, 'head', g, 0.016);
      { const horn = part(new THREE.CylinderGeometry(0.22, 0.08, 0.32, 24, 1, true), M(0xd8d2c0), 0, 1.9, 0.22, 'head', g, 0.01); horn.rotation.x = Math.PI / 2; horn.material.side = THREE.DoubleSide; }
      part(cyl(0.07, 0.07, 0.02).rotateX(Math.PI / 2), glow(A), 0, 1.9, 0.08, 'head', g, 0.002);
      part(new THREE.TorusGeometry(0.22, 0.014, 8, 24), acc, 0, 1.9, 0.38, 'head', g, 0.002);
      break;
    case 'dish':
      part(ball(0.22), metal, 0, 1.92, 0, 'head', g, 0.022);
      for (const sx of [-1, 1]) part(cyl(0.055, 0.055, 0.05).rotateX(Math.PI / 2), glow(A), sx * 0.08, 1.93, 0.2, 'head', g, 0.008);
      { const d = part(new THREE.ConeGeometry(0.24, 0.09, 16, 1, true), pri, 0.04, 2.2, -0.04, 'head', g, 0.012); d.rotation.set(Math.PI + 0.35, 0, 0.3); }
      break;
    case 'lens':
      part(cyl(0.21, 0.21, 0.36).rotateX(Math.PI / 2), sec, 0, 1.92, 0, 'head', g, 0.022);
      part(cyl(0.16, 0.18, 0.08).rotateX(Math.PI / 2), dark, 0, 1.92, 0.2, 'head', g, 0.01);
      part(cyl(0.1, 0.1, 0.02).rotateX(Math.PI / 2), glow(A), 0, 1.92, 0.245, 'head', g, 0.006);
      break;
    default: break; // phones: base headphones
  }
  // ---- torso, uniform & armor ----
  switch (c.torso) {
    case 'jumptied':
      part(new THREE.TorusGeometry(0.19, 0.06, 10, 24).rotateX(Math.PI / 2), pri, 0, 1.06, 0, 'body', g, 0.008);
      for (const sx of [-1, 1]) { const sl = part(cap(0.06, 0.3), pri, sx * 0.12, 0.9, 0.12, 'body', g, 0.008); sl.rotation.z = sx * 0.3; }
      break;
    case 'jumpsleeve':
      arms.forEach((a) => { hideIf(a, (p) => near(p.y, 0) || near(p.y, -0.15) || near(p.y, -0.27)); part(cap(0.07, 0.2), skinM, 0, -0.16, 0, 'body', a, 0.012); });
      part(box(0.2, 0.08, 0.02), M(0xf2efe6), 0, 1.5, -0.215, 'body', g, 0.002);
      break;
    case 'jumphalf':
      part(box(0.12, 0.34, 0.02), M(0xc8c2b0), 0, 1.45, 0.205, 'body', g, 0.003);
      part(box(0.03, 0.06, 0.02), acc, 0, 1.3, 0.21, 'body', g, 0.002);
      break;
    case 'riothoodie': {
      const hood = part(ball(0.25), sec, 0, 1.76, -0.17, 'body', g, 0.02); hood.scale.set(1, 0.75, 0.75);
      const pl = part(new THREE.CylinderGeometry(0.34, 0.26, 0.36, 24, 1, true, -1.1, 2.2), M(0x4a4e58), 0, 1.44, 0, 'body', g, 0.012); pl.material.side = THREE.DoubleSide; pl.scale.z = 0.8;
      for (const sx of [-1, 1]) part(box(0.04, 0.5, 0.04), M(0x2a2420), sx * 0.18, 1.45, 0.05, 'body', g, 0.003).rotation.x = 0.2;
      part(box(0.14, 0.05, 0.02), acc, 0, 1.52, 0.275, 'body', g, 0.002);
      break;
    }
    case 'windbreaker':
      part(new THREE.TorusGeometry(0.17, 0.045, 10, 24, Math.PI * 1.4).rotateX(Math.PI / 2), pri, 0, 1.66, 0, 'body', g, 0.006);
      part(new THREE.CylinderGeometry(0.29, 0.25, 0.05, 24), acc, 0, 1.38, 0, 'body', g, 0.003).scale.z = 0.75; // reflective band
      plane(stencilTex('OMNI-07', '#e8e4d8'), 0.36, 0.18, 0, 1.5, -0.215, Math.PI);
      break;
    case 'chainvest': {
      const v = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.22, 0.4, 24, 1, true), new THREE.MeshToonMaterial({ map: chainTex(), gradientMap: steps, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide })); v.position.set(0, 1.42, 0); v.scale.z = 0.76; g.add(v);
      chainTex().wrapS = chainTex().wrapT = THREE.RepeatWrapping; chainTex().repeat.set(3, 2);
      break;
    }
    case 'ribs':
      for (let k = 0; k < 4; k++) { const r = part(new THREE.TorusGeometry(0.25 - k * 0.015, 0.02, 8, 24, Math.PI), metal, 0, 1.58 - k * 0.1, 0.02, 'body', g, 0.003); r.rotation.set(Math.PI / 2, 0, Math.PI); r.scale.y = 0.8; }
      for (const sx of [-1, 1]) part(cyl(0.02, 0.02, 0.36), glow(A), sx * 0.08, 1.42, 0.2, 'body', g, 0.002);
      break;
    case 'core':
      part(ball(0.09), glow(A), 0.0, 1.46, 0.2, 'body', g, 0.004);
      for (let k = 0; k < 3; k++) part(new THREE.TorusGeometry(0.11, 0.012, 8, 24), dark, 0, 1.46, 0.2, 'body', g, 0.002).rotation.y = k * 1.05;
      part(cyl(0.13, 0.13, 0.04).rotateX(Math.PI / 2), metal, 0, 1.46, 0.15, 'body', g, 0.006);
      break;
    case 'hoodie': {
      const hood = part(ball(0.25), pri, 0, 1.76, -0.17, 'body', g, 0.02); hood.scale.set(1, 0.75, 0.75);
      part(box(0.3, 0.12, 0.06), sec, 0, 1.3, 0.18, 'body', g, 0.01);
      break;
    }
    case 'rig':
      part(box(0.5, 0.34, 0.33), sec, 0, 1.42, 0, 'body', g, 0.02);
      for (const x of [-0.14, 0.02, 0.18]) part(box(0.06, 0.3, 0.335), acc, x, 1.42, 0, 'body', g, 0.002).rotation.z = 0.6;
      break;
    case 'plate':
      for (const z of [0.2, -0.2]) part(box(0.52, 0.38, 0.06), metal, 0, 1.44, z, 'body', g, 0.016).rotation.x = z > 0 ? -0.08 : 0.08;
      for (const [x, y] of [[-0.2, 1.6], [0.2, 1.6], [-0.2, 1.28], [0.2, 1.28]]) part(ball(0.025), rust, x, y, 0.235, 'body', g, 0.004);
      break;
    case 'boombox':
      part(box(0.66, 0.48, 0.4), pri, 0, 1.38, 0, 'body', g, 0.03);
      for (const sx of [-1, 1]) { part(cyl(0.13, 0.13, 0.04).rotateX(Math.PI / 2), dark, sx * 0.17, 1.34, 0.2, 'body', g, 0.008); part(cyl(0.065, 0.075, 0.03).rotateX(Math.PI / 2), acc, sx * 0.17, 1.34, 0.22, 'body', g, 0.004); }
      part(box(0.48, 0.04, 0.05), sec, 0, 1.74, 0, 'body', g, 0.008);
      break;
    default: break; // crop: base jacket
  }
  // ---- arms & hands ----
  switch (c.arms) {
    case 'brass': arms.forEach((a) => { part(box(0.19, 0.05, 0.05), M(0xa8884a), 0, -0.64, 0.08, 'body', a, 0.004); for (let k = 0; k < 4; k++) part(ball(0.022), M(0xa8884a), -0.06 + k * 0.04, -0.64, 0.11, 'body', a, 0.002); }); break;
    case 'prosthetic': {
      const a = arms[0]; hideIf(a, (p) => near(p.y, -0.42) || Math.abs(p.y + 0.6) < 0.05);
      part(cap(0.065, 0.22), metal, 0, -0.42, 0, 'body', a, 0.01); part(box(0.15, 0.17, 0.12), M(0x5a5c62), 0, -0.62, 0.02, 'body', a, 0.012);
      tube([[0.05, -0.3, 0.05], [0.09, -0.42, 0.07], [0.05, -0.54, 0.05]], 0.01, glow(A), a); tube([[-0.05, -0.3, 0.05], [-0.08, -0.44, 0.06], [-0.04, -0.55, 0.04]], 0.009, dark, a);
      break;
    }
    case 'clamp': hideHands(); arms.forEach((a) => { part(cyl(0.08, 0.07, 0.1), metal, 0, -0.55, 0, 'body', a, 0.006); for (const sx of [-1, 1]) { const j = part(box(0.05, 0.22, 0.1), M(0x5a5c62), sx * 0.08, -0.69, 0.02, 'body', a, 0.008); j.rotation.z = sx * 0.2; part(box(0.06, 0.04, 0.11), acc, sx * 0.1, -0.8, 0.02, 'body', a, 0.002); } }); break;
    case 'gloves': arms.forEach((a) => { part(box(0.23, 0.25, 0.18), sec, 0, -0.62, 0.02, 'body', a, 0.024); part(box(0.24, 0.06, 0.19), acc, 0, -0.5, 0.02, 'body', a, 0.008); }); break;
    case 'robo':
      hideHands();
      arms.forEach((a) => { part(box(0.2, 0.3, 0.2), metal, 0, -0.42, 0, 'body', a, 0.02); for (const sx of [-1, 1]) part(cyl(0.022, 0.022, 0.28), acc, sx * 0.08, -0.42, 0.11, 'body', a, 0.004); part(box(0.25, 0.22, 0.21), dark, 0, -0.66, 0.02, 'body', a, 0.022); });
      break;
    case 'claw':
      hideHands();
      arms.forEach((a) => { part(cyl(0.09, 0.07, 0.1), metal, 0, -0.56, 0, 'body', a, 0.008); for (let k = 0; k < 3; k++) { const ang = k * Math.PI * 2 / 3; const f = part(new THREE.ConeGeometry(0.035, 0.22, 16), k ? metal : acc, Math.cos(ang) * 0.06, -0.7, Math.sin(ang) * 0.06, 'body', a, 0.006); f.rotation.set(Math.PI - Math.sin(ang) * 0.4, 0, Math.cos(ang) * 0.4); } });
      break;
    default: break; // tape: the base taped knuckles
  }
  // ---- legs & feet ----
  switch (c.legs) {
    case 'boots': hips.forEach((h) => { part(box(0.3, 0.14, 0.16), metal, 0, -0.84, 0.24, 'body', h, 0.008); part(box(0.31, 0.05, 0.3), M(0x2a2420), 0, -0.72, 0.06, 'body', h, 0.003); }); break;
    case 'signguards': hips.forEach((h) => { plane(signTex(), 0.16, 0.32, 0, -0.56, 0.135, 0, h, { alphaTest: 0 }); for (const y of [-0.44, -0.68]) part(box(0.27, 0.03, 0.27), M(0x2a2420), 0, y, 0, 'body', h, 0.002); }); break;
    case 'brace': hips.forEach((h) => { for (const sx of [-1, 1]) part(box(0.025, 0.6, 0.025), rust, sx * 0.13, -0.45, 0.02, 'body', h, 0.003); for (const y of [-0.2, -0.45, -0.66]) part(new THREE.TorusGeometry(0.135, 0.018, 8, 20).rotateX(Math.PI / 2), rust, 0, y, 0, 'body', h, 0.003); part(ball(0.04), metal, 0.14, -0.45, 0.02, 'body', h, 0.003); }); break;
    case 'springs': hideBoots(); hips.forEach((h) => { for (let k = 0; k < 4; k++) part(new THREE.TorusGeometry(0.09, 0.024, 10, 24).rotateX(Math.PI / 2), acc, 0, -0.7 - k * 0.06, 0.02, 'body', h, 0.004); part(box(0.3, 0.07, 0.42), dark, 0, -0.96, 0.06, 'body', h, 0.012); }); break;
    case 'platform': hips.forEach((h) => { part(box(0.3, 0.32, 0.36), sec, 0, -0.6, 0.04, 'body', h, 0.024); for (const y of [-0.53, -0.67]) part(box(0.31, 0.04, 0.37), acc, 0, y, 0.04, 'body', h, 0.004); }); break;
    case 'cyberleg': part(cap(0.105, 0.28), metal, 0, -0.6, 0.01, 'body', hips[1], 0.014); part(ball(0.09), dark, 0, -0.42, 0.06, 'body', hips[1], 0.01); part(cyl(0.025, 0.025, 0.34), acc, 0, -0.6, -0.11, 'body', hips[1], 0.004); break;
    case 'treads': hideBoots(); hips.forEach((h) => { part(box(0.28, 0.22, 0.58), sec, 0, -0.86, 0.06, 'body', h, 0.02); for (const z of [-0.18, 0.06, 0.3]) part(cyl(0.08, 0.08, 0.3).rotateZ(Math.PI / 2), metal, 0, -0.88, z, 'body', h, 0.006); }); break;
    default: break;
  }
  // ---- restraint collar & escape scars ----
  switch (c.scar) {
    case 'bomb':
      part(box(0.14, 0.09, 0.07), dark, 0, 1.69, 0.18, 'body', g, 0.006); part(ball(0.022), glow(0xff2e4a), 0.04, 1.71, 0.22, 'body', g, 0.002);
      for (const [x, y] of [[-0.05, 1.74], [0.07, 1.65], [-0.02, 1.63]]) { const sp = part(new THREE.OctahedronGeometry(0.025), glow(0xffe03a), x, y, 0.23, 'body', g, 0.001); sp.scale.set(0.5, 1.6, 0.5); sp.rotation.z = x * 10; }
      break;
    case 'shackles': arms.forEach((a, i) => { part(new THREE.TorusGeometry(0.085, 0.03, 10, 24).rotateX(Math.PI / 2), M(0x4a4c54), 0, -0.5, 0, 'body', a, 0.006); for (let k = 0; k < 3; k++) { const l = part(new THREE.TorusGeometry(0.028, 0.009, 6, 14), M(0x6a6e78), 0.06, -0.54 - k * 0.05, 0.05, 'body', a, 0.002); l.rotation.y = k % 2 ? Math.PI / 2 : 0; } }); break;
    case 'bolts': arms.forEach((a) => { for (const z of [-0.05, 0.05]) { part(cyl(0.025, 0.025, 0.05), metal, 0, 0.1, z, 'body', a, 0.003); part(cyl(0.015, 0.015, 0.02), glow(A), 0, 0.13, z, 'body', a, 0.001); } }); break;
    case 'repair': { const p1 = part(box(0.16, 0.12, 0.03), M(0x8a8e98), 0.15, 1.3, 0.18, 'body', g, 0.004); p1.rotation.z = 0.2; for (let k = 0; k < 5; k++) part(ball(0.012), M(0xffb050), 0.08 + k * 0.035, 1.24 + k * 0.012, 0.2, 'body', g, 0.001); part(box(0.1, 0.14, 0.03), M(0x8a8e98), 0, -0.3, 0.13, 'body', hips[0], 0.003); break; }
    case 'scorch': for (const [x, y, s] of [[-0.12, 1.5, 0.12], [0.1, 1.3, 0.09], [0.05, 1.58, 0.07]]) plane(scorchTex(), s, s, x, y, 0.215); plane(scorchTex(), 0.1, 0.1, 0, -0.3, 0.14, 0, hips[1]); break;
    case 'tally': plane(tallyTex(), 0.14, 0.07, 0, -0.42, 0.07, 0, arms[1], { alphaTest: 0.2 }); if (!robot) plane(tallyTex(), 0.12, 0.06, -0.08, 1.84, 0.15, -0.4); break;
    default: break;
  }
  // ---- body build: proportions + silhouette pieces ----
  const [tx, ty, tz] = B.torso;
  g.children.forEach((ch) => { if (!ch.isMesh || ch.userData.part !== 'body' || ch.position.y < 0.95 || ch.position.y > 1.8) return; ch.position.x *= tx; ch.position.z *= tz; ch.scale.x *= tx; ch.scale.z *= tz; ch.scale.y *= ty; });
  arms.forEach((a, i) => { a.position.x *= B.sh; a.scale.set(...B.arm); if (B.hands) a.children.forEach((m) => { if (Math.abs(m.position.y + 0.6) < 0.05) m.scale.multiplyScalar(B.hands); }); });
  hips.forEach((h) => { h.scale.x = h.scale.z = B.leg; h.position.x *= Math.max(0.9, B.leg); });
  if (B.bigArm) { arms[1].scale.set(B.bigArm, 1.05, B.bigArm); part(box(0.2, 0.26, 0.2), metal, 0, -0.4, 0, 'body', arms[1], 0.012); part(ball(0.13), dark, 0, 0, 0, 'body', arms[1], 0.01); tube([[0.1, 1.6, -0.1], [0.3, 1.66, -0.12], [0.42, 1.5, 0]], 0.015, glow(A)); }
  if (B.tilt) arms[0].position.y -= 0.06;
  if (B.pauldrons) arms.forEach((a) => { const pd = part(ball(0.15), metal, 0, 0.04, 0, 'body', a, 0.012); pd.scale.set(1.1, 0.75, 1.1); part(box(0.05, 0.05, 0.3), rust, 0, 0.16, 0, 'body', a, 0.003); });
  if (c.build === 'furnace') { part(ball(0.08), glow(0xff7a1a), 0, 1.42, 0.25 * tz, 'body', g, 0.002); for (let k = 0; k < 4; k++) part(box(0.015, 0.2, 0.015), dark, -0.06 + k * 0.04, 1.42, 0.3 * tz, 'body', g, 0.001); }
  if (c.build === 'enforcer') { const sh = part(new THREE.CylinderGeometry(0.42, 0.36, 0.6, 24, 1, true, -0.9, 1.8), M(0x3a3e48), 0, 1.38, 0.0, 'body', g, 0.014); sh.material.side = THREE.DoubleSide; sh.scale.z = 0.8; part(box(0.4, 0.05, 0.02), acc, 0, 1.55, 0.33, 'body', g, 0.002); }
  if (c.build === 'camerabot') { part(new THREE.TorusGeometry(0.42, 0.03, 10, 32), metal, 0, 1.45, 0, 'body', g, 0.004).rotation.x = 0.3; part(ball(0.06), glow(A), 0.42, 1.48, 0, 'body', g, 0.002); }
  if (c.build === 'stalker') for (const sx of [-1, 1]) { tube([[sx * 0.15, 1.4, -0.18], [sx * 0.55, 1.3, -0.25], [sx * 0.62, 0.02, -0.2]], 0.025, dark); part(ball(0.04), acc, sx * 0.62, 0.04, -0.2, 'body', g, 0.003); }
  if (c.build === 'hound') { hips.forEach((h) => { part(cap(0.07, 0.22), sec, 0, -0.66, -0.1, 'body', h, 0.008).rotation.x = -0.6; }); if (!robot && !['muzzle'].includes(c.head)) { const sn = part(new THREE.ConeGeometry(0.09, 0.18, 16), M(hexN(SKINS[c.kind][c.skin][0])), 0, 1.8, 0.2, 'head', g, 0.008); sn.rotation.x = Math.PI / 2; } for (const sx of [-1, 1]) { const e = part(new THREE.ConeGeometry(0.05, 0.22, 16), M(hexN(SKINS[c.kind][c.skin][0])), sx * 0.13, 2.14, -0.05, 'head', g, 0.006); e.rotation.z = -sx * 0.35; } }
  if (c.build === 'labrat') { [[-0.12, 2.06], [0.1, 2.1], [0.16, 1.98]].forEach(([x, y]) => part(ball(0.03), glow(A), x, y, 0.08, 'head', g, 0.002)); arms.forEach((a) => tube([[0, -0.3, 0.07], [0.02, -0.4, 0.075], [-0.01, -0.52, 0.065]], 0.008, glow(A), a)); }
  if (c.build === 'brute') { for (const [x, y] of [[-0.18, 1.55], [0.18, 1.55], [0, 1.35]]) { part(box(0.16, 0.12, 0.04), metal, x * tx, y, 0.22 * tz, 'body', g, 0.004); part(ball(0.015), rust, x * tx + 0.05, y + 0.04, 0.245 * tz, 'body', g, 0.001); } }
  if (B.hunch) g.children.forEach((ch) => { if (ch.userData.part === 'head') { ch.position.z += B.hunch; ch.position.y -= B.hunch * 0.6; } });
  // ---- stencils, tattoos & stickers ----
  const [dx, dy, dz] = DECAL_AT[c.torso] || DECAL_AT.crop;
  const backZ = -Math.abs(dz) * tz - 0.005, frontZ = dz * tz + 0.003;
  switch (c.flair) {
    case 'none': break;
    case 'n044': plane(stencilTex('#' + c.inmate.slice(-3), '#e8e4d8'), 0.4, 0.2, 0, 1.46, backZ, Math.PI); break;
    case 'dead09': plane(stencilTex('DEAD-09', '#e8e4d8'), 0.36, 0.18, 0, 1.46, backZ, Math.PI); plane(stencilTex('D-09', '#e8e4d8'), 0.14, 0.07, dx * tx, dy, frontZ, 0.25); break;
    case 'anticorp': plane(anticorpTex(), 0.3, 0.3, 0, 1.46, backZ, Math.PI); break;
    case 'kiken': plane(stencilTex('危険', '#ffd400', true), 0.22, 0.11, dx * tx, dy, frontZ, 0.25); plane(stencilTex('危険', '#ffd400', true), 0.34, 0.17, 0, 1.46, backZ, Math.PI); break;
    case 'dasso': plane(stencilTex('脱走', '#ff2e4a', true), 0.22, 0.11, dx * tx, dy, frontZ, 0.25); plane(stencilTex('脱走', '#ff2e4a', true), 0.34, 0.17, 0, 1.46, backZ, Math.PI); break;
    case 'barcode': plane(barcodeTex(), 0.16, 0.08, 0, robot ? 1.62 : 1.66, robot ? -0.08 : -0.08, Math.PI); break;
    default: { // stickers
      const mat = new THREE.MeshBasicMaterial({ map: decalTex(c.flair), transparent: true, alphaTest: 0.4, polygonOffset: true, polygonOffsetFactor: -2 });
      const d = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.18), mat); d.position.set(dx * tx, dy, frontZ); d.rotation.set(-0.12, 0.25, 0.12); g.add(d);
      const t = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.12), mat); t.position.set(0, -0.2, 0.145); t.rotation.z = -0.2; hips[0].add(t);
    }
  }
}
// ---------- WARDROBE: grounded mix-and-match clothing, hair, headwear, footwear, carry-ons and face details ----------
// Every piece is generic and brand-free. Colors come from cloth washes; patterns are small grey pixel textures the wash tints.
const WASHES = [['#2b2b30', 'WASHED BLACK'], ['#4f6a8c', 'FADED DENIM'], ['#5a6040', 'OLIVE DRAB'], ['#c4642a', 'PRISON ORANGE'], ['#8a8a88', 'ASH GREY'], ['#6a2a32', 'BURGUNDY'], ['#2a3550', 'NAVY'], ['#a08a62', 'KHAKI'], ['#d8d2c2', 'BONE WHITE'],
  ['#ff2e93', 'HOT PINK'], ['#2bf0ff', 'ELECTRIC CYAN'], ['#ffe03a', 'SIGNAL YELLOW'], ['#20e3b2', 'MINT'], ['#7a5cff', 'ULTRAVIOLET'], ['#ff5a1f', 'BLAZE ORANGE'], ['#2f6bff', 'COBALT'], ['#c6ff2e', 'ACID LIME'], ['#e8283c', 'CHERRY RED'], ['#f4f1ea', 'CLEAN WHITE']]; // saturated street colors (JSRF pass)
const HAIRCOLS = [['#141216', 'JET BLACK'], ['#3a2618', 'DARK BROWN'], ['#6a3a22', 'CHESTNUT'], ['#a08850', 'DIRTY BLONDE'], ['#8a8a8e', 'ASH GREY'], ['#d8c890', 'BLEACHED ROOTS'], ['#7a2a2e', 'WASHED CRIMSON'], ['#2a5a5a', 'DARK TEAL'], ['#5a4470', 'MUTED VIOLET'], ['#ff2e93', 'HOT PINK'], ['#2bf0ff', 'CYAN DYE'], ['#ffe03a', 'BLEACH YELLOW'], ['#7a5cff', 'VIOLET DYE'], ['#20e3b2', 'MINT DYE'], ['#ff5a1f', 'ORANGE DYE'], ['#f4f1ea', 'PLATINUM']];
const colHex = (v, table = WASHES) => (typeof v === 'string' && v[0] === '#' ? v : (table[v] || table[0])[0]); // wash index or a picked '#rrggbb'
const LEDS = [['#ff2e4a', 'RED'], ['#ffb02e', 'AMBER'], ['#3aff7a', 'GREEN'], ['#2bf0ff', 'CYAN'], ['#b06aff', 'VIOLET']];
const WARD = {
  body: { label: 'BODY TYPE', jp: '体型', opts: [['m', 'MALE'], ['f', 'FEMALE']] },
  hair: { label: 'HAIRSTYLE', jp: '髪型', opts: [['buzz', 'CLOSE BUZZCUT'], ['fade', 'SKIN FADE'], ['crop', 'MESSY TEXTURED CROP'], ['mullet', 'GROWN-OUT MULLET'], ['undercut', 'SLICK-BACK UNDERCUT'], ['cornrows', 'TIGHT CORNROWS'], ['braids', 'BOX BRAIDS'], ['bun', 'MESSY BUN'], ['pony', 'LOW PONYTAIL'], ['curtains', 'WAVY CURTAINS'], ['afro', 'CURLY AFRO FADE'], ['scarpart', 'SHAVED SIDES + SCARRED PART'], ['spikes', 'GELLED SPIKES'], ['mohawk', 'TALL MOHAWK'], ['twintails', 'TWIN TAILS'], ['dreads', 'SHOULDER DREADS'], ['long', 'LONG + LOOSE'], ['bob', 'BLUNT BOB'], ['buns', 'TWIN BUNS']] },
  brows: { label: 'EYEBROWS', jp: '眉', opts: [['drawn', 'PAINTED (CLASSIC)'], ['thick', 'THICK 3D BROWS'], ['arched', 'ARCHED 3D BROWS']] },
  hat: { label: 'HATS & HEADWEAR', jp: '帽子', opts: [['none', 'BAREHEADED'], ['beanie', 'KNIT BEANIE (FOLDED)'], ['beanielow', 'SLOUCHY BEANIE (PULLED LOW)'], ['snapback', 'BACKWARDS SNAPBACK'], ['dadcap', 'FRAYED DAD CAP'], ['bucket', 'BUCKET HAT'], ['bandana', 'BANDANA HEADBAND']] },
  eyes: { label: 'EYEWEAR', jp: '眼鏡', opts: [['none', 'NONE'], ['y2k', 'RECTANGULAR Y2K SHADES'], ['aviator', 'SCRATCHED AVIATORS'], ['wire', 'THIN METAL FRAMES']] },
  neck: { label: 'NECK & EARS', jp: '首', opts: [['none', 'NONE'], ['phonesneck', 'HEADPHONES AROUND NECK'], ['phonesears', 'HEADPHONES OVER EARS'], ['gaiter', 'PULLED-DOWN NECK GAITER']] },
  shirt: { label: 'SHIRTS, TOPS & LAYERS', jp: '上着', opts: [['tee', 'HEAVY COTTON TEE (UNTUCKED)'], ['teetuck', 'HEAVY COTTON TEE (TUCKED)'], ['tank', 'RIBBED TANK TOP'], ['thermal', 'WAFFLE-KNIT THERMAL'], ['flannel', 'OPEN FLANNEL OVER TEE'], ['hoodie', 'PULLOVER HOODIE (HOOD DOWN)'], ['hoodup', 'PULLOVER HOODIE (HOOD UP)'], ['track', 'ZIP-UP TRACK JACKET'], ['denim', 'WORN DENIM JACKET'], ['canvas', 'CROPPED CANVAS WORK JACKET'], ['bomber', 'BEAT-UP LEATHER BOMBER'], ['vest', 'PRISON UTILITY VEST'], ['button', 'ISSUE BUTTON-UP SHIRT'], ['jersey', 'TORN ATHLETIC JERSEY'], ['babytee', 'FITTED RINGER BABY TEE']] },
  pants: { label: 'PANTS & BOTTOMS', jp: 'ズボン', opts: [['carpenter', 'BAGGY CARPENTER JEANS'], ['raw', 'RAW DENIM, CUFFED'], ['cargo', 'TACTICAL CARGO PANTS'], ['sweats', 'FADED SWEATPANTS'], ['chino', 'CHINO WORK PANTS'], ['trackp', 'NYLON TRACK PANTS'], ['prison', 'ISSUE PRISON TROUSERS'], ['cutoffs', 'CUT-OFFS OVER THERMALS'], ['moto', 'WORN LEATHER MOTO PANTS'], ['coverall', 'COVERALLS TIED AT WAIST'], ['shorts', 'BAGGY SHORTS'], ['skirt', 'PLEATED SKIRT + LEGGINGS']] },
  shoes: { label: 'SHOES & FOOTWEAR', jp: '靴', opts: [['hitop', 'SCUFFED CANVAS HIGH-TOPS'], ['skate', 'CHUNKY 90s SKATE SHOES'], ['court', 'LOW LEATHER COURT SHOES'], ['work', 'LACE-UP WORK BOOTS'], ['combat', '8-EYELET COMBAT BOOTS'], ['slipon', 'CHECKED SLIP-ONS'], ['runner', 'RETRO RUNNING TRAINERS'], ['steel', 'STEEL-TOE INDUSTRIAL BOOTS'], ['tactical', 'TACTICAL MID-BOOTS'], ['bball', 'STRAPPED HIGH-TOP BALLERS'], ['skates', 'INLINE SKATES (LOOK ONLY)']] },
  props: { label: 'CARRY-ONS (PICK ANY)', jp: '持ち物', multi: true, opts: [['walkman', 'CASSETTE PLAYER + WIRE'], ['keys', 'RING OF PRISON KEYS'], ['map', 'ROLLED ESCAPE MAP'], ['cigs', 'PACK ROLLED IN SLEEVE'], ['spray', 'SPRAY CAN IN POCKET'], ['tape', 'DUCT TAPE ON CARABINER'], ['fingerless', 'FINGERLESS LEATHER GLOVES'], ['watch', 'CRACKED WRIST-WATCH'], ['chain', 'CHAIN WALLET'], ['scanner', 'POLICE SCANNER RADIO']] },
  face: { label: 'FACE STRUCTURE', jp: '顔', opts: Object.entries(FACES).map(([k, v]) => [k, v.label]) },
  print: { label: 'TOP PRINT', jp: '柄', opts: [['none', 'PLAIN'], ['tags', 'SCRAWLED TAGS'], ['stars', 'STAR STICKERS'], ['drips', 'PAINT DRIPS'], ['stickers', 'STICKER-BOMBED'], ['check', 'CHECKER BAND'], ['stripes', 'RACING STRIPES']] },
  pprint: { label: 'PANTS PRINT', jp: '柄', opts: [['none', 'PLAIN'], ['tags', 'SCRAWLED TAGS'], ['stars', 'STAR STICKERS'], ['drips', 'PAINT DRIPS'], ['stickers', 'STICKER-BOMBED'], ['check', 'CHECKER BAND'], ['stripes', 'RACING STRIPES']] },
  gear: { label: 'STREET GEAR (PICK ANY · USES HAT COLOR)', jp: '装備', multi: true, opts: [['goggles', 'GOGGLES ON FOREHEAD'], ['backpack', 'BACKPACK'], ['kneepads', 'KNEE PADS'], ['wristbands', 'WRISTBANDS'], ['chainneck', 'CHUNKY GOLD CHAIN']] },
  beard: { label: 'FACIAL HAIR', jp: '髭', opts: [['clean', 'CLEAN-SHAVEN'], ['stubble', 'LIGHT STUBBLE'], ['beard', 'FULL BEARD'], ['goatee', 'MUSTACHE + GOATEE']] },
  rhead: { label: 'HEAD UNIT', jp: '頭部ユニット', robot: true, opts: [['dome', 'SMOOTH DOME'], ['skull', 'ARMORED SKULL + JAW PLATES'], ['crt', 'BOXY CRT SET'], ['bucket', 'RIOT BUCKET HELM'], ['cam', 'SECURITY CAM BODY'], ['mono', 'CYCLOPS LENS ORB'], ['tank', 'GLASS DOME + CORE']] },
  rface: { label: 'SCREEN FACE', jp: '画面の顔', robot: true, opts: [['visor', 'LED VISOR BAND'], ['eyes', 'ROUND LAMP EYES'], ['mono', 'SINGLE BIG EYE'], ['grid', 'DOT-MATRIX GRIN'], ['angry', 'ANGRY SLANTS'], ['x', 'X_X KNOCKED OUT'], ['scan', 'SCANNER BAR'], ['glitch', 'BROKEN SIGNAL']] },
  rant: { label: 'ANTENNA', jp: 'アンテナ', robot: true, opts: [['none', 'NONE'], ['whip', 'WHIP ANTENNA'], ['twin', 'TWIN STUBS'], ['rabbit', 'TV RABBIT EARS'], ['fin', 'BLADE FIN'], ['beacon', 'DOME BEACON (STEADY)'], ['dish', 'SIDE SAT-DISH']] },
  rears: { label: 'EAR UNITS', jp: '耳', robot: true, opts: [['none', 'NONE'], ['vents', 'COOLING VENTS'], ['bolts', 'HEX NECK BOLTS'], ['fins', 'SWEPT FINS'], ['mic', 'HEADSET + MIC BOOM']] },
  rchassis: { label: 'CHEST & BACK HARDWARE', jp: '胴体', robot: true, opts: [['bare', 'BARE FRAME'], ['plate', 'BOLTED CHEST + BACK PLATES'], ['heavy', 'PLATES + HEAVY PAULDRONS'], ['cage', 'EXPOSED RIB CAGE'], ['core', 'GLOWING POWER CORE'], ['reactor', 'BACK REACTOR PACK']] },
  rlimbs: { label: 'LIMB TYPE', jp: '手足', robot: true, opts: [['std', 'STANDARD SERVOS'], ['piston', 'HYDRAULIC PISTONS'], ['plated', 'ARMORED GUARDS'], ['cable', 'EXPOSED CABLE RUNS'], ['clamp', 'INDUSTRIAL CLAMP HANDS']] },
  rpaint: { label: 'PAINT SCHEME', jp: '塗装', robot: true, opts: [['solid', 'FLAT COAT'], ['panels', 'PANEL LINES + RIVETS'], ['twotone', 'TWO-TONE'], ['hazard', 'HAZARD STRIPES'], ['racing', 'RACING STRIPES'], ['camo', 'SCRAP CAMO'], ['checker', 'CHECKER BAND']] },
  rdecal: { label: 'DECAL', jp: 'デカール', robot: true, opts: [['none', 'NONE'], ['unit', 'UNIT STENCIL'], ['hazard', 'WARNING SIGN'], ['barcode', 'BARCODE TAG'], ['star', '★ STICKER'], ['kana', 'デッド STICKER'], ['nosig', 'NO SIGNAL'], ['smile', 'SMILE'], ['e404', '404'], ['pardon', 'PARDON ME']] },
  rwear: { label: 'WEAR & DAMAGE', jp: '損傷', robot: true, opts: [['mint', 'FACTORY MINT'], ['scuffed', 'SCUFFED'], ['rusty', 'RUST PATCHES'], ['battle', 'SCORCHED + CRACKED']] },
  marks: { label: 'MARKINGS (PICK ANY)', jp: '傷跡', multi: true, opts: [['brow', 'EYEBROW SLIT'], ['nose', 'NOSE-BRIDGE BANDAGE'], ['tired', 'TIRED UNDER-EYES'], ['bruise', 'HEALED BRUISE'], ['cheektape', 'CHEEK BANDAGE'], ['tatneck', 'FADED NECK TATTOO'], ['tatarm', 'FADED FOREARM TATTOO']] },
};
const WARD_COL = { hair: 'hairCol', hat: 'hatCol', shirt: 'shirtCol', pants: 'pantsCol', shoes: 'shoesCol' };
const WARD_DEF = { rhead: 'dome', rface: 'visor', rant: 'whip', rears: 'vents', rchassis: 'bare', rlimbs: 'std', rpaint: 'panels', rdecal: 'none', rwear: 'scuffed', rglow: 0, rcol2: 3, print: 'none', pprint: 'none', gear: [], body: 'm', hair: 'crop', hairCol: 0, hat: 'none', hatCol: 0, eyes: 'none', neck: 'phonesneck', shirt: 'hoodie', shirtCol: 4, pants: 'cargo', pantsCol: 2, shoes: 'work', shoesCol: 0, props: ['walkman'], beard: 'stubble', brows: 'drawn', marks: [], led: 0 };
const SHIRT_WASH = { tee: 8, teetuck: 8, tank: 8, thermal: 4, flannel: 5, hoodie: 4, hoodup: 0, track: 6, denim: 1, canvas: 7, bomber: 0, vest: 2, button: 3, jersey: 5, babytee: 9 };
function wardTex(kind) { // grey value patterns (the wash color tints them) with light wear
  return stickerC['w' + kind] || (stickerC['w' + kind] = pixelTex(32, 32, (g, w, h) => {
    g.fillStyle = '#e8e8e8'; g.fillRect(0, 0, w, h);
    if (kind === 'twill') { g.fillStyle = '#c4c4c4'; for (let i = -32; i < 32; i += 3) for (let y = 0; y < h; y++) g.fillRect(i + y, y, 1, 1); g.fillStyle = '#ffffff'; for (let i = 0; i < 18; i++) g.fillRect(Math.random() * w, Math.random() * h, 3, 1); }
    if (kind === 'plaid') { g.fillStyle = 'rgba(30,30,30,.35)'; for (const x of [4, 5, 20, 21]) { g.fillRect(x, 0, 1, h); g.fillRect(0, x, w, 1); } g.fillStyle = 'rgba(30,30,30,.22)'; g.fillRect(10, 0, 6, h); g.fillRect(0, 10, w, 6); g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(27, 0, 1, h); g.fillRect(0, 27, w, 1); }
    if (kind === 'waffle') { g.fillStyle = '#bdbdbd'; for (let x = 0; x < w; x += 4) g.fillRect(x, 0, 1, h); for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1); }
    if (kind === 'rib') { g.fillStyle = '#c8c8c8'; for (let x = 0; x < w; x += 2) g.fillRect(x, 0, 1, h); }
    if (kind === 'mesh') { g.fillStyle = '#a8a8a8'; for (let y = 1; y < h; y += 3) for (let x = (y % 2) + 1; x < w; x += 3) g.fillRect(x, y, 1, 1); }
    if (kind === 'check') { g.fillStyle = '#2a2a2a'; for (let y = 0; y < h; y += 8) for (let x = (y / 8 % 2) * 8; x < w; x += 16) g.fillRect(x, y, 8, 8); }
    if (kind === 'leather') { g.fillStyle = '#ffffff'; for (let i = 0; i < 10; i++) g.fillRect(Math.random() * w, Math.random() * h, 4 + Math.random() * 6, 1); }
    g.fillStyle = 'rgba(40,30,30,.25)'; for (let i = 0; i < 20; i++) g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1); // wear
  }));
}
function buildWardrobe({ part, M, box, ball, cap, g, hideSpikes }, c) {
  const human = c.kind !== 'Robot', near = (a, b) => Math.abs(a - b) < 0.004;
  const mute = (hex) => { const k = new THREE.Color(hexN(hex)), hh = {}; k.getHSL(hh); return k.setHSL(hh.h, hh.s * 0.7, hh.l * 0.85); };
  const cloth = (hex, pat) => (pat ? charMat(mute(hex), 0xffffff, wardTex(pat)) : M(hexN(hex)));
  const W2 = (slot) => colHex(c[WARD_COL[slot]] ?? 0), hairHex = colHex(c.hairCol ?? 0, HAIRCOLS);
  const skinHex = SKINS[c.kind][c.skin][0], skinM = skinMat(hexN(skinHex)), dark = M(0x1c1a20), metal = M(0xa8acb4), white = M(0xd8d2c2), basic = (col) => new THREE.MeshBasicMaterial({ color: col });
  const arms = [g.children[4], g.children[5]], hips = [g.children[0], g.children[1]], torso = g.children[2], waist = g.children[3];
  const each = (parent, pred, fn) => parent.children.forEach((ch) => { if (ch.isMesh && pred(ch.position, ch)) fn(ch); });
  const hide = (parent, pred) => each(parent, pred, (ch) => { ch.visible = false; });
  const cyl = (r1, r2, h, n = 18) => new THREE.CylinderGeometry(r1, r2, h, n);
  const shell = (r, th, x, y, z, mat, sx = 1, sy = 1, sz = 1) => { const m = part(new THREE.SphereGeometry(r, 24, 14, 0, Math.PI * 2, 0, th), mat, x, y, z, 'head', g, 0.008); m.scale.set(sx, sy, sz); return m; };
  const tube = (pts, r, mat, parent = g) => { const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 16, r, 6), mat); parent.add(m); return m; };
  const flat = (tex, w, h, x, y, z, ry = 0, parent = g, tint = 0xffffff) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.2, color: tint, polygonOffset: true, polygonOffsetFactor: -2 })); m.position.set(x, y, z); m.rotation.y = ry; parent.add(m); return m; };
  // strip the base street kit: strap, buckle, pouch, spray can, wrist gadget, arm warmers, shoulder pad, back print
  hide(g, (p) => (near(p.y, 1.36) && near(p.z, 0.2)) || (near(p.y, 1.38) && near(p.z, 0.23)) || (near(p.y, 1.05) && near(p.x, -0.2)) || (near(p.y, 0.95) && near(p.x, 0.2)) || (near(p.y, 1.45) && near(p.z, -0.19)));
  arms.forEach((a, i) => hide(a, (p, ch) => near(p.y, -0.44) || ch.geometry?.parameters?.radiusTop === 0.066 || (i === 0 && near(p.y, 0.03))));
  hide(g, (p, ch) => ch.userData.part === 'head' && near(p.y, 2.03)); // pushed-up visor shades
  each(g, (p) => near(p.y, 1.01) && p.x === 0, (ch) => { ch.material = M(0x2a2018); }); // plain leather belt
  arms.forEach((a) => each(a, (p) => near(p.y, -0.6) || near(p.y, -0.62), (ch) => { ch.material = skinM; ch.scale.set(0.72, 0.78, 0.8); })); // bare hands (big gloves only as a carry-on)
  arms.forEach((a) => hide(a, (p, ch) => (near(p.y, -0.56) || near(p.y, -0.64)) && ch.geometry.type !== 'CapsuleGeometry')); // knuckle tape
  // ---- hair ----
  if (human) {
    hideSpikes(); hide(g, (p, ch) => ch.userData.part === 'head' && near(p.y, 1.99));
    const hm = cloth(hairHex), hc = hexN(hairHex);
    const top = (th = 1.1, r = 0.198) => shell(r, th, 0, 1.9, -0.005, hm, 1, 1, 1.02);
    switch (c.hair) {
      case 'buzz': top(1.25, 0.194); break;
      case 'fade': top(0.95, 0.196); shell(0.193, 1.45, 0, 1.9, -0.005, new THREE.MeshBasicMaterial({ color: hc, transparent: true, opacity: 0.3 })); break;
      case 'crop': top(1.15); for (let k = 0; k < 7; k++) { const t = part(new THREE.ConeGeometry(0.05, 0.1, 8), hm, -0.12 + k * 0.04, 2.07 - Math.abs(k - 3) * 0.008, 0.06 + (k % 2) * 0.04, 'head', g, 0.006); t.rotation.set(0.5 + (k % 3) * 0.3, 0, (k - 3) * 0.15); } break;
      case 'mullet': top(1.2, 0.202); part(box(0.3, 0.24, 0.1), hm, 0, 1.76, -0.15, 'head', g, 0.01); for (let k = 0; k < 4; k++) part(new THREE.ConeGeometry(0.04, 0.12, 8), hm, -0.1 + k * 0.066, 1.62, -0.16, 'head', g, 0.004).rotation.x = Math.PI; break;
      case 'undercut': top(0.85, 0.2); shell(0.193, 1.45, 0, 1.9, 0, new THREE.MeshBasicMaterial({ color: hc, transparent: true, opacity: 0.25 })); { const s = part(cap(0.1, 0.22, 10), hm, 0, 2.06, -0.03, 'head', g, 0.008); s.rotation.x = Math.PI / 2 + 0.25; s.scale.set(1.3, 1, 0.7); } break;
      case 'cornrows': top(1.25, 0.194); for (let k = 0; k < 6; k++) { const r = part(new THREE.TorusGeometry(0.196, 0.011, 4, 20, Math.PI * 0.9), hm, 0, 1.9, -0.005, 'head', g, 0.003); r.rotation.set(0, Math.PI / 2, -0.1 + 0.15); r.position.x = -0.1 + k * 0.04; r.scale.set(1, 1, 1); } break;
      case 'braids': top(1.25, 0.198); for (let k = 0; k < 12; k++) { const a = Math.PI * 0.15 + (k / 11) * Math.PI * 0.7, x = Math.cos(a) * 0.18, z = -Math.sin(a) * 0.16; const b = part(cap(0.022, 0.32, 6), hm, x, 1.72, z, 'head', g, 0.004); b.rotation.z = x * 0.6; } break;
      case 'bun': top(1.2, 0.198); part(ball(0.08), hm, 0, 2.08, -0.13, 'head', g, 0.008); break;
      case 'pony': top(1.2, 0.198); { const p = part(cap(0.045, 0.22, 8), hm, 0, 1.72, -0.21, 'head', g, 0.006); p.rotation.x = 0.2; part(new THREE.TorusGeometry(0.04, 0.012, 4, 10).rotateX(Math.PI / 2), dark, 0, 1.84, -0.2, 'head', g, 0.002); } break;
      case 'curtains': top(1.3, 0.205); for (const sx of [-1, 1]) { const d = part(ball(0.1), hm, sx * 0.11, 1.97, 0.13, 'head', g, 0.008); d.scale.set(0.9, 0.6, 0.5); d.rotation.z = sx * 0.5; } part(box(0.34, 0.16, 0.1), hm, 0, 1.8, -0.15, 'head', g, 0.008); break;
      case 'afro': { const a = part(new THREE.IcosahedronGeometry(0.27, 2), hm, 0, 2.02, -0.04, 'head', g, 0.012); a.scale.set(1, 0.85, 1); shell(0.193, 1.5, 0, 1.9, -0.005, new THREE.MeshBasicMaterial({ color: hc, transparent: true, opacity: 0.3 })); break; }
      case 'scarpart': { const s = part(box(0.16, 0.06, 0.34), hm, 0, 2.07, -0.01, 'head', g, 0.008); s.rotation.x = 0.1; shell(0.193, 1.4, 0, 1.9, 0, new THREE.MeshBasicMaterial({ color: hc, transparent: true, opacity: 0.22 })); part(box(0.008, 0.012, 0.16), M(0xb07a6a), 0.08, 2.05, 0, 'head', g, 0.002); break; }
    }
  }
  // ---- hats / eyewear / neck ----
  const hatM = cloth(W2('hat'), c.hat === 'beanie' || c.hat === 'beanielow' ? 'rib' : null);
  if (human) switch (c.hat) {
    case 'beanie': shell(0.212, 1.2, 0, 1.92, -0.005, hatM); part(cyl(0.205, 0.205, 0.07, 24), hatM, 0, 1.995, -0.005, 'head', g, 0.008); break;
    case 'beanielow': shell(0.215, 1.5, 0, 1.9, -0.005, hatM); part(ball(0.12), hatM, 0, 2.1, -0.09, 'head', g, 0.008); break;
    case 'snapback': shell(0.21, 1.3, 0, 1.93, -0.005, hatM); part(box(0.2, 0.02, 0.15), hatM, 0, 1.99, -0.25, 'head', g, 0.006).rotation.x = -0.12; part(ball(0.02), hatM, 0, 2.14, 0, 'head', g, 0.004); break;
    case 'dadcap': shell(0.208, 1.2, 0, 1.92, -0.005, hatM); { const b = part(new THREE.CylinderGeometry(0.16, 0.16, 0.015, 18, 1, false, -Math.PI / 2, Math.PI), hatM, 0, 2.0, 0.12, 'head', g, 0.006); b.scale.set(1, 1, 0.9); b.rotation.x = 0.12; } break;
    case 'bucket': part(cyl(0.2, 0.225, 0.14, 24), hatM, 0, 2.05, -0.01, 'head', g, 0.01); part(cyl(0.24, 0.32, 0.05, 24), hatM, 0, 1.97, -0.01, 'head', g, 0.01); shell(0.2, 0.6, 0, 2.08, -0.01, hatM, 1, 0.5, 1); break;
    case 'bandana': { const t = part(new THREE.TorusGeometry(0.196, 0.03, 8, 28).rotateX(Math.PI / 2), hatM, 0, 1.98, -0.01, 'head', g, 0.006); t.rotation.x = 0.12; for (const sx of [-1, 1]) part(box(0.04, 0.12, 0.02), hatM, sx * 0.03, 1.9, -0.21, 'head', g, 0.004).rotation.z = sx * 0.4; break; }
  }
  const lens = (col, op) => new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op });
  if (human) switch (c.eyes) {
    case 'y2k': { const l = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.06, 0.02, 2, 0.008), lens(0x18141e, 0.92)); l.position.set(0, 1.893, 0.205); l.userData.part = 'head'; g.add(l); part(box(0.3, 0.012, 0.012), metal, 0, 1.925, 0.205, 'head', g, 0.002); for (const sx of [-1, 1]) part(box(0.01, 0.01, 0.2), dark, sx * 0.165, 1.9, 0.1, 'head', g, 0.002); break; }
    case 'aviator': for (const sx of [-1, 1]) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.05, 16), lens(0x3a3a2a, 0.85)); l.scale.set(1, 0.85, 1); l.position.set(sx * 0.065, 1.885, 0.207); l.userData.part = 'head'; g.add(l); part(new THREE.TorusGeometry(0.05, 0.006, 4, 18), metal, sx * 0.065, 1.885, 0.207, 'head', g, 0.001).scale.set(1, 0.85, 1); part(box(0.008, 0.008, 0.2), metal, sx * 0.17, 1.9, 0.1, 'head', g, 0.001); } part(box(0.05, 0.006, 0.006), metal, 0, 1.915, 0.207, 'head', g, 0.001); break;
    case 'wire': for (const sx of [-1, 1]) { part(new THREE.TorusGeometry(0.042, 0.005, 4, 16), metal, sx * 0.062, 1.89, 0.205, 'head', g, 0.001); part(box(0.006, 0.006, 0.2), metal, sx * 0.165, 1.9, 0.1, 'head', g, 0.001); } part(box(0.04, 0.005, 0.005), metal, 0, 1.895, 0.205, 'head', g, 0.001); break;
  }
  const phonesBase = (p) => (near(p.y, 1.88) && Math.abs(p.x) > 0.2) || (near(p.y, 1.92) && near(p.z, -0.01));
  if (c.neck !== 'phonesears' || !human) hide(g, (p, ch) => ch.userData.part === 'head' && phonesBase(p));
  if (c.neck === 'phonesneck') { const r = part(new THREE.TorusGeometry(0.16, 0.02, 8, 24, Math.PI * 1.2), dark, 0, 1.6, -0.02, 'body', g, 0.004); r.rotation.set(Math.PI / 2 - 0.3, 0, Math.PI * 0.9); for (const sx of [-1, 1]) part(cyl(0.065, 0.065, 0.05).rotateX(Math.PI / 2), dark, sx * 0.13, 1.58, 0.11, 'body', g, 0.006); }
  if (c.neck === 'gaiter') part(cyl(0.15, 0.17, 0.1, 20), cloth(W2('hat'), 'rib'), 0, 1.6, 0, 'body', g, 0.008);
  // ---- shirt ----
  const S = c.shirt, sw = W2('shirt'), pat = { thermal: 'waffle', flannel: 'plaid', denim: 'twill', tank: 'rib', jersey: 'mesh', bomber: 'leather' }[S];
  const shM = cloth(sw, pat), teeM = cloth(S === 'vest' || S === 'flannel' ? '#d8d2c2' : sw), long = ['thermal', 'flannel', 'hoodie', 'hoodup', 'track', 'denim', 'canvas', 'bomber'].includes(S);
  const bare = ['tank', 'jersey'].includes(S), short = !long && !bare;
  torso.material = S === 'vest' ? cloth('#d8d2c2') : shM; waist.material = ['tee', 'hoodie', 'hoodup', 'jersey', 'flannel', 'thermal', 'button'].includes(S) ? shM : teeM;
  if (S === 'vest') { part(new THREE.CylinderGeometry(0.31, 0.24, 0.4, 18), shM, 0, 1.42, 0, 'body', g, 0.014).scale.set(1, 1, 0.76); for (const sx of [-1, 1]) for (const y of [1.33, 1.47]) part(box(0.1, 0.08, 0.04), shM, sx * 0.12, y, 0.21, 'body', g, 0.006); }
  arms.forEach((a, i) => {
    each(a, (p) => near(p.y, 0) || near(p.y, -0.15), (ch) => { ch.material = bare ? skinM : S === 'vest' ? teeM : shM; });
    each(a, (p) => near(p.y, -0.27), (ch) => { if (bare) ch.visible = false; else ch.material = long ? cloth(sw, pat) : S === 'vest' ? teeM : shM; });
    each(a, (p, ch) => near(p.y, -0.42) && ch.geometry.type === 'CapsuleGeometry', (ch) => { if (long) ch.material = shM; });
    if (long) part(cyl(0.07, 0.075, 0.06, 14), S === 'bomber' || S === 'track' ? cloth(sw, 'rib') : shM, 0, -0.52, 0, 'body', a, 0.006); // cuff
    if (S === 'track') for (const y of [-0.15, -0.42]) part(box(0.02, y < -0.3 ? 0.2 : 0.16, 0.02), white, (i ? 1 : -1) * 0.085, y, 0, 'body', a, 0.002);
  });
  const front = (geo, mat, x, y, z) => part(geo, mat, x, y, z, 'body', g, 0.005);
  if (['tee', 'hoodie', 'hoodup', 'jersey', 'flannel', 'thermal'].includes(S)) { front(new THREE.TorusGeometry(0.175, 0.025, 6, 20).rotateX(Math.PI / 2), S === 'hoodie' || S === 'hoodup' ? cloth(sw, 'rib') : waist.material, 0, 1.03, 0); hide(g, (p) => near(p.y, 1.01) && p.x === 0); }
  if (S === 'tank') for (const sx of [-1, 1]) front(box(0.05, 0.14, 0.04), shM, sx * 0.12, 1.6, 0.12);
  if (S === 'flannel') { front(box(0.13, 0.42, 0.03), teeM, 0, 1.42, 0.2); for (const sx of [-1, 1]) front(box(0.07, 0.1, 0.04), shM, sx * 0.08, 1.6, 0.16).rotation.z = sx * 0.5; }
  if (S === 'hoodie' || S === 'hoodup') { front(box(0.26, 0.13, 0.05), shM, 0, 1.28, 0.17); for (const sx of [-1, 1]) front(cyl(0.006, 0.006, 0.14, 4), white, sx * 0.04, 1.54, 0.2); }
  if (S === 'hoodie') front(new THREE.TorusGeometry(0.13, 0.06, 8, 18), shM, 0, 1.64, -0.1).rotation.x = 1.2;
  if (S === 'hoodup') { const h = part(new THREE.SphereGeometry(0.245, 24, 16, Math.PI * 0.85, Math.PI * 1.3, 0, Math.PI * 0.62), shM, 0, 1.9, -0.02, 'head', g, 0.01); h.material = shM.clone(); h.material.side = THREE.DoubleSide; }
  if (['track', 'bomber'].includes(S)) front(box(0.012, 0.4, 0.02), metal, 0, 1.42, 0.205);
  if (['track', 'bomber', 'button', 'denim', 'canvas'].includes(S)) front(new THREE.TorusGeometry(0.15, 0.035, 6, 20).rotateX(Math.PI / 2), S === 'canvas' ? M(0x5a3a22) : S === 'bomber' || S === 'track' ? cloth(sw, 'rib') : shM, 0, 1.63, 0);
  if (['denim', 'canvas', 'button'].includes(S)) for (const sx of [-1, 1]) front(box(0.08, 0.06, 0.03), shM, sx * 0.11, S === 'canvas' ? 1.3 : 1.52, 0.205);
  if (['denim', 'button'].includes(S)) for (let k = 0; k < 4; k++) front(ball(0.01), metal, 0, 1.58 - k * 0.09, 0.212);
  if (S === 'bomber' || S === 'denim') front(new THREE.TorusGeometry(0.205, 0.03, 6, 20).rotateX(Math.PI / 2), cloth(sw, S === 'bomber' ? 'rib' : 'twill'), 0, 1.23, 0).scale.set(1, 0.76, 1);
  if (S === 'button') flat(numberTex(c.inmate), 0.08, 0.04, -0.11, 1.53, 0.226);
  if (S === 'jersey') { const n = numberTex(String(c.inmate).slice(-2)); flat(n, 0.2, 0.1, 0, 1.43, 0.21); flat(n, 0.22, 0.11, 0, 1.45, -0.21, Math.PI); for (let k = 0; k < 4; k++) front(new THREE.ConeGeometry(0.03, 0.06, 4), shM, -0.12 + k * 0.08, 0.98, 0.14).rotation.x = Math.PI; }
  // ---- pants ----
  const PA = c.pants, pw = W2('pants'), ppat = { carpenter: 'twill', raw: 'twill', cutoffs: 'twill', moto: 'leather' }[PA];
  const pM = cloth(pw, ppat), thermM = cloth('#2b2b30', 'waffle');
  g.userData.flare = { carpenter: 1.35, raw: 0.6, cargo: 0.9, sweats: 0, chino: 0.75, trackp: 0.8, prison: 1, cutoffs: 0, moto: 0.5, coverall: 1.1 }[PA] ?? 1;
  g.userData.flareMat = PA === 'cutoffs' ? thermM : pM;
  hips.forEach((h, i) => {
    const sx = i ? 1 : -1;
    each(h, (p, ch) => ch.geometry.type === 'CapsuleGeometry', (ch) => { ch.material = PA === 'cutoffs' && ch.position.y < -0.4 ? thermM : pM; });
    each(h, (p) => near(p.y, -0.3) && Math.abs(p.x) > 0.1, (ch) => { if (!['cargo', 'carpenter', 'coverall'].includes(PA)) ch.visible = false; else ch.material = pM; });
    if (PA === 'raw') part(new THREE.TorusGeometry(0.125, 0.03, 6, 18).rotateX(Math.PI / 2), cloth('#8aa0b8', 'twill'), 0, -0.66, 0.01, 'body', h, 0.006);
    if (PA === 'sweats') part(cyl(0.1, 0.1, 0.06, 14), pM, 0, -0.68, 0.01, 'body', h, 0.006);
    if (PA === 'cutoffs') part(new THREE.TorusGeometry(0.14, 0.025, 6, 18).rotateX(Math.PI / 2), cloth('#b8c4d0', 'twill'), 0, -0.42, 0, 'body', h, 0.004);
    if (PA === 'trackp') for (const y of [-0.25, -0.58]) part(box(0.02, 0.3, 0.02), white, sx * 0.13, y, 0, 'body', h, 0.002);
    if (PA === 'chino') part(box(0.008, 0.5, 0.01), cloth(pw), 0, -0.42, 0.13, 'body', h, 0.001);
    if (PA === 'moto') part(box(0.12, 0.12, 0.04), cloth(pw, 'leather'), 0, -0.48, 0.12, 'body', h, 0.004);
    if (PA === 'carpenter' && i) part(box(0.02, 0.1, 0.05), pM, 0.13, -0.15, -0.04, 'body', h, 0.003);
    if (PA === 'cargo') part(box(0.11, 0.03, 0.21), pM, sx * 0.135, -0.22, 0.02, 'body', h, 0.003);
    if (PA === 'prison' && i) flat(numberTex(c.inmate), 0.1, 0.05, 0.02, -0.2, 0.14, 0, h);
  });
  if (PA === 'coverall') { part(new THREE.TorusGeometry(0.19, 0.04, 8, 22).rotateX(Math.PI / 2), pM, 0, 1.03, 0, 'body', g, 0.006); part(ball(0.06), pM, 0, 1.0, 0.18, 'body', g, 0.006); for (const sx of [-1, 1]) part(cap(0.04, 0.2, 8), pM, sx * 0.05, 0.86, 0.19, 'body', g, 0.005).rotation.z = sx * 0.2; }
  // ---- shoes ----
  const SH = c.shoes, swh = W2('shoes');
  hips.forEach((h) => hide(h, (p) => p.y < -0.68));
  const upM = cloth(swh, SH === 'slipon' ? 'check' : ['work', 'combat', 'steel', 'tactical', 'court'].includes(SH) ? 'leather' : null);
  const solM = M(['work', 'combat', 'steel', 'tactical'].includes(SH) ? 0x241e1a : SH === 'runner' ? 0x9a6a3a : 0xe8e2d4);
  const tall = { hitop: 0.3, skate: 0.22, court: 0.16, work: 0.3, combat: 0.4, slipon: 0.14, runner: 0.16, steel: 0.3, tactical: 0.26, bball: 0.32 }[SH] ?? 0.2;
  const wide = SH === 'skate' ? 0.3 : SH === 'bball' ? 0.28 : 0.25;
  hips.forEach((h) => {
    part(box(wide, 0.08, 0.44), solM, 0, -0.955, 0.07, 'body', h, 0.012);
    part(box(wide - 0.02, tall, 0.4), upM, 0, -0.92 + tall / 2, 0.07, 'body', h, 0.016);
    part(box(wide - 0.03, 0.1, 0.12), SH === 'steel' ? metal : ['hitop', 'bball', 'court', 'skate'].includes(SH) ? white : upM, 0, -0.87, 0.23, 'body', h, 0.006); // toe cap
    if (['hitop', 'work', 'combat', 'tactical', 'bball', 'skate', 'runner'].includes(SH)) for (let k = 0; k < (SH === 'combat' ? 6 : 3); k++) part(box(0.1, 0.012, 0.02), SH === 'combat' ? metal : white, 0, -0.83 + k * 0.05, 0.27 - k * 0.02, 'body', h, 0.001);
    if (SH === 'bball') part(box(wide, 0.05, 0.42), M(0x1c1a20), 0, -0.66, 0.06, 'body', h, 0.004);
    if (SH === 'runner') part(box(0.012, 0.06, 0.26), white, (h === hips[0] ? -1 : 1) * (wide / 2 - 0.005), -0.86, 0.06, 'body', h, 0.001).rotation.x = 0.4;
    if (SH === 'skate') part(cyl(0.11, 0.11, 0.06, 12), upM, 0, -0.76, 0.02, 'body', h, 0.006);
  });
  // ---- carry-ons ----
  const P = new Set(c.props || []);
  if (P.has('walkman')) { part(box(0.11, 0.14, 0.04), M(0x3a4a5a), -0.17, 1.0, 0.16, 'body', g, 0.006); part(box(0.06, 0.04, 0.01), basic(0x8a2a2a), -0.17, 1.02, 0.185, 'body', g, 0.001); tube([[-0.15, 1.07, 0.17], [-0.12, 1.3, 0.2], [-0.08, 1.5, 0.19], [-0.05, 1.62, 0.13]], 0.006, dark); }
  if (P.has('keys')) { part(new THREE.TorusGeometry(0.045, 0.008, 4, 14), metal, 0.18, 0.93, 0.12, 'body', g, 0.002); for (let k = 0; k < 4; k++) part(box(0.012, 0.07, 0.004), M(0xc0a050), 0.15 + k * 0.02, 0.87, 0.13, 'body', g, 0.001).rotation.z = (k - 1.5) * 0.3; }
  if (P.has('map')) { const m = part(cyl(0.035, 0.035, 0.32, 10), M(0x6a8ab0), 0.1, 1.02, -0.15, 'body', g, 0.004); m.rotation.x = -0.3; m.rotation.z = 0.2; }
  if (P.has('cigs')) part(box(0.03, 0.08, 0.06), white, 0.085, -0.13, 0, 'body', arms[1], 0.003);
  if (P.has('spray')) part(cyl(0.03, 0.03, 0.14, 10), M(0xa8322e), 0.12, 1.06, 0.15, 'body', g, 0.004);
  if (P.has('tape')) { part(new THREE.TorusGeometry(0.045, 0.022, 6, 14), M(0x8a8e94), -0.22, 0.9, 0.02, 'body', g, 0.004).rotation.y = Math.PI / 2; part(new THREE.TorusGeometry(0.025, 0.006, 4, 10), metal, -0.21, 0.97, 0.02, 'body', g, 0.001); }
  if (P.has('fingerless')) arms.forEach((a) => { each(a, (p) => near(p.y, -0.6), (ch) => { ch.material = cloth('#3a2618', 'leather'); }); for (let k = 0; k < 4; k++) part(cap(0.017, 0.03, 6), skinM, -0.06 + k * 0.04, -0.74, 0.05, 'body', a, 0.002); });
  if (P.has('watch')) { part(cyl(0.062, 0.062, 0.03, 14), dark, 0, -0.5, 0, 'body', arms[0], 0.003); part(cyl(0.03, 0.03, 0.012, 12).rotateZ(Math.PI / 2), M(0xc8d0d8), -0.065, -0.5, 0, 'body', arms[0], 0.002); }
  if (P.has('chain')) tube([[0.16, 1.0, 0.12], [0.24, 0.88, 0.02], [0.2, 0.92, -0.1], [0.12, 0.96, -0.15]], 0.008, metal);
  if (P.has('scanner')) { part(box(0.06, 0.12, 0.04), M(0x1c1a20), -0.15, 1.5, 0.19, 'body', g, 0.004); part(cyl(0.006, 0.006, 0.12, 4), dark, -0.13, 1.62, 0.19, 'body', g, 0.001); part(box(0.03, 0.02, 0.005), basic(0x3aff7a), -0.15, 1.53, 0.212, 'body', g, 0.001); }
  // ---- face ----
  if (human) {
    if (c.beard === 'stubble') { const s = new THREE.Mesh(new THREE.SphereGeometry(0.182, 20, 10, Math.PI * 0.15, Math.PI * 0.7, Math.PI * 0.5, Math.PI * 0.42), new THREE.MeshBasicMaterial({ color: hexN(hairHex), transparent: true, opacity: 0.35, depthWrite: false })); s.position.set(0, 1.86, 0.01); s.userData.part = 'head'; g.add(s); }
    if (c.beard === 'beard') { const b = part(new THREE.SphereGeometry(0.18, 20, 10, Math.PI * 0.1, Math.PI * 0.8, Math.PI * 0.5, Math.PI * 0.45), cloth(hairHex), 0, 1.86, 0.015, 'head', g, 0.008); b.material.side = THREE.DoubleSide; }
    if (c.beard === 'goatee') { part(box(0.1, 0.02, 0.03), cloth(hairHex), 0, 1.81, 0.165, 'head', g, 0.003); part(box(0.05, 0.07, 0.04), cloth(hairHex), 0, 1.73, 0.1, 'head', g, 0.004); }
    const MK = new Set(c.marks || []);
    if (MK.has('brow')) part(box(0.012, 0.04, 0.01), skinM, 0.07, 1.915, 0.194, 'head', g, 0.0005).rotation.z = 0.3;
    if (MK.has('nose')) { part(box(0.075, 0.022, 0.02), M(0xe0d6c0), 0, 1.86, 0.205, 'head', g, 0.002); }
    if (MK.has('tatneck')) for (const sx of [-1, 1]) flat(tallyTex(), 0.08, 0.05, sx * 0.08, 1.76, 0.02, sx * Math.PI / 2, g, 0x5a5a6a);
  }
  if ((c.marks || []).includes('tatarm')) flat(barcodeTex(), 0.09, 0.05, 0, -0.42, 0.058, 0, arms[1], 0x6a6a7a);
  each(g, (p) => near(p.y, 1.69) && near(p.z, 0.15), (ch) => { ch.material = basic(hexN(LEDS[c.led ?? 0][0])); }); // collar status LED
}
function customFighter(src = custom) {
  fixCustom(src);
  const c = { ...src }, pal = PALETTES[c.pal].c, [P, S, A] = pal.map(hexN), cr = CRIMES[c.crime];
  const jump = ['jumptied', 'jumpsleeve', 'jumphalf'].includes(c.torso);
  const wash = (k) => hexN(colHex(c[k] ?? 0));
  const look = { jacket: c.torso === 'jumptied' ? 0xb8b2a2 : c.torso === 'none' ? wash('shirtCol') : P, pants: jump ? P : wash('pantsCol'), shoe: wash('shoesCol'), stripe: A, hair: hexN(colHex(c.hairCol ?? 0, HAIRCOLS)), visor: A, glove: S, iris: pal[2], rim: 0xffffff, face: c.face, faceMarks: c.marks, inmate: c.inmate, fem: c.body === 'f', skin: hexN(SKINS[c.kind][c.skin][0]), grime: GRIME_LVL[c.grime] ?? 1 };
  return {
    name: c.name || 'NO-NAME', kind: c.kind, inmate: c.inmate, crime: cr.name, crimeId: c.crime, sentence: 'LIVE FOR THE RATINGS', custom: true,
    tag: `INMATE #${c.inmate} · ${cr.name}`, weapon: 'slinger', css: pal, src: c, look, extras: (k) => { buildWardrobe(k, c); buildMods(k, c); },
  };
}
FIGHTERS.custom = customFighter();

function randomizeBuild() { // one click: a whole new convict
  custom.kind = pick(KINDS); custom.name = randomCallsign(); custom.crime = pick(Object.keys(CRIMES));
  for (const [slot, m] of Object.entries(MODS)) custom[slot] = pick(m.opts.filter((o) => o[2].includes(custom.kind)))[0];
  custom.pal = (Math.random() * PALETTES.length) | 0; custom.skin = (Math.random() * 4) | 0;
  for (const k of ['head', 'torso', 'arms', 'legs']) if (Math.random() < 0.7 && modOk(k, 'none', custom.kind)) custom[k] = 'none'; // mostly street clothes, sometimes a mod
  randomFit();
}
let fighterId = 'mochi';
try { if (FIGHTERS[localStorage.getItem('dustline.fighter')]) fighterId = localStorage.getItem('dustline.fighter'); } catch (e) { /* storage unavailable */ }
const F = () => FIGHTERS[fighterId];
// The two weapons the design doc pairs with the core roster, beyond the four signature ones.
WEAPONS.rail = { name: 'THIRD RAIL', mag: 5, reload: 2.0, gap: 0.9, hint: 'PRECISION RAIL: hold-steady hitscan to 50 m after a 0.2 s charge. 80 body, headshots kill. Pierces one thin surface.' };
WEAPONS.rifle = { name: 'YARD RIFLE', mag: 32, reload: 1.9, gap: 0.1, hint: 'FULL-AUTO RIFLE: steady 600 rpm hitscan. 16 body / 26 head. Tap or short bursts keep it tight at range.' };
WEAPONS.smg = { name: 'CELL BUZZER', mag: 40, reload: 1.6, gap: 0.066, hint: 'FULL-AUTO SMG: 900 rpm hitscan hose. Melts inside 12 m, falls off fast. You run at full speed while firing.' };
WEAPONS.plasma = { name: 'ION SPITTER', mag: 36, reload: 2.2, gap: 0.085, hint: 'FULL-AUTO PLASMA: glowing bolts at 85 m/s, 13 body / 18 head. Barely any spread; lead fast movers.' };
WEAPONS.jump = { name: 'JUMPSTART', mag: 30, reload: 1.5, gap: 0.1, hint: 'ARC TETHER: hold fire to latch a live wire within 14 m. 1.5 s unbroken stuns. 3 s of heat, then it vents.' };
WEAPONS.slinger.model = FIGHTERS.mochi.gun; WEAPONS.splatter.model = FIGHTERS.gasket.gun;
WEAPONS.flash.model = FIGHTERS.shutter.gun; WEAPONS.capsule.model = FIGHTERS.pixie.gun;
WEAPONS.rail.model = (mk) => { // subway third-rail coil gun: steel barrel in a cage of copper windings, capacitor bank, cracked scope
  mk(new THREE.BoxGeometry(0.1, 0.12, 0.3), 0x3a3f4b, 0, -0.02, -0.05);                                    // capacitor casing
  for (const x of [-0.035, 0.035]) mk(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 10).rotateX(Math.PI / 2), 0xc9c2b0, x, 0.06, -0.05); // cap cells
  mk(new THREE.CylinderGeometry(0.022, 0.026, 0.95, 12).rotateX(Math.PI / 2), 0x9aa3ad, 0, 0.01, -0.62);  // machined barrel
  for (let i = 0; i < 7; i++) mk(new THREE.TorusGeometry(0.05, 0.012, 6, 14), 0xb8682e, 0, 0.01, -0.3 - i * 0.085); // copper windings
  for (const sx of [-1, 1]) mk(new THREE.BoxGeometry(0.012, 0.012, 0.62), 0x2a2730, sx * 0.055, 0.01, -0.55); // cage rails
  mk(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 10).rotateX(Math.PI / 2), 0x14101e, 0, 0.11, -0.15);    // scope
  mk(new THREE.CylinderGeometry(0.026, 0.026, 0.01, 10).rotateX(Math.PI / 2), 0x2bf0ff, 0, 0.11, -0.252);                                     // scope glass (cyan accent)
  const mag = mk(new THREE.BoxGeometry(0.06, 0.1, 0.08), 0x2bf0ff, 0, -0.12, -0.08);                     // battery pack
  mk(new THREE.BoxGeometry(0.05, 0.13, 0.06), 0x26262b, 0, -0.1, 0.08).rotation.x = 0.25;                // taped grip
  return { mag, tip: new THREE.Vector3(0, 0.01, -1.1) };
};
WEAPONS.rifle.model = (mk) => { // scrap assault rifle: pipe receiver, taped stock, curved mag, salvaged rail
  mk(new THREE.BoxGeometry(0.075, 0.1, 0.46), 0x3a3f4b, 0, 0, -0.18);                                   // receiver
  mk(new THREE.CylinderGeometry(0.022, 0.022, 0.42, 10).rotateX(Math.PI / 2), 0x9aa3ad, 0, 0.015, -0.6); // barrel
  mk(new THREE.BoxGeometry(0.09, 0.075, 0.22), 0x6a5a3a, 0, -0.005, -0.5);                               // wooden handguard
  mk(new THREE.BoxGeometry(0.03, 0.04, 0.3), 0x14101e, 0, 0.07, -0.2);                                   // top rail
  mk(new THREE.BoxGeometry(0.05, 0.06, 0.08), 0x14101e, 0, 0.11, -0.12);                                 // optic
  mk(new THREE.CylinderGeometry(0.018, 0.018, 0.01, 10).rotateX(Math.PI / 2), 0xffd27a, 0, 0.11, -0.165);// optic glass accent
  const mag = mk(new THREE.BoxGeometry(0.05, 0.17, 0.07), 0x26262b, 0, -0.12, -0.24); mag.rotation.x = 0.25; // curved mag
  mk(new THREE.BoxGeometry(0.05, 0.12, 0.06), 0x26262b, 0, -0.1, -0.02).rotation.x = 0.3;               // grip
  mk(new THREE.BoxGeometry(0.06, 0.09, 0.22), 0xe8e2d0, 0, -0.02, 0.15);                                 // taped stock
  return { mag, tip: new THREE.Vector3(0, 0.015, -0.82) };
};
WEAPONS.smg.model = (mk) => { // stubby SMG built from a fire-extinguisher valve and sheet steel
  mk(new THREE.BoxGeometry(0.07, 0.09, 0.3), 0x5a4a40, 0, 0, -0.12);
  mk(new THREE.CylinderGeometry(0.03, 0.03, 0.18, 10).rotateX(Math.PI / 2), 0x14101e, 0, 0.01, -0.36);  // shroud
  for (let i = 0; i < 3; i++) mk(new THREE.TorusGeometry(0.032, 0.006, 4, 10), 0xffb35a, 0, 0.01, -0.3 - i * 0.05); // cooling rings
  const mag = mk(new THREE.BoxGeometry(0.04, 0.2, 0.05), 0x26262b, 0, -0.14, -0.1);                      // stick mag
  mk(new THREE.BoxGeometry(0.045, 0.11, 0.05), 0x26262b, 0, -0.09, 0.03).rotation.x = 0.3;
  mk(new THREE.BoxGeometry(0.02, 0.06, 0.16), 0x9aa3ad, 0, -0.02, 0.12);                                  // wire stock
  return { mag, tip: new THREE.Vector3(0, 0.01, -0.46) };
};
WEAPONS.plasma.model = (mk) => { // sleek energy rifle: smooth shell, exposed mint cell, split emitter prongs
  mk(new THREE.CapsuleGeometry(0.06, 0.34, 6, 12).rotateX(Math.PI / 2), 0xd8d2c2, 0, 0, -0.22);       // shell
  mk(new THREE.CapsuleGeometry(0.035, 0.18, 4, 10).rotateX(Math.PI / 2), 0x7dffc4, 0, 0.055, -0.2, { glow: true }); // energy cell
  for (const sx of [-1, 1]) mk(new THREE.BoxGeometry(0.025, 0.04, 0.22), 0x3a3f4b, sx * 0.04, 0, -0.52); // emitter prongs
  const mag = mk(new THREE.BoxGeometry(0.06, 0.08, 0.1), 0x3a3f4b, 0, -0.08, -0.08);
  mk(new THREE.BoxGeometry(0.045, 0.12, 0.05), 0x26262b, 0, -0.1, 0.04).rotation.x = 0.3;
  return { mag, tip: new THREE.Vector3(0, 0, -0.64) };
};
WEAPONS.jump.model = (mk) => {
  const mag = mk(new THREE.BoxGeometry(0.17, 0.12, 0.13), 0x3b4e78, 0, -0.07, 0.0);                       // car battery
  mk(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 8), 0xffe03a, -0.05, 0.0, 0.0); mk(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 8), 0xff2e55, 0.05, 0.0, 0.0);
  for (const sx of [-1, 1]) {
    mk(new THREE.BoxGeometry(0.05, 0.035, 0.2), 0xffe03a, sx * 0.07, 0.02, -0.33);                         // clamp handles
    mk(new THREE.BoxGeometry(0.06, 0.02, 0.07), 0xf2f2f5, sx * 0.07, 0.045, -0.45).rotation.x = -0.25;     // jaws
    mk(new THREE.BoxGeometry(0.06, 0.02, 0.07), 0xf2f2f5, sx * 0.07, -0.005, -0.45).rotation.x = 0.25;
    mk(new THREE.TorusGeometry(0.07, 0.012, 4, 10, Math.PI).rotateY(Math.PI / 2), 0x14101e, sx * 0.07, -0.02, -0.15); // cable loop
  }
  return { mag, tip: new THREE.Vector3(0, 0.02, -0.5) };
};
let weaponId = null;
try { const sw = localStorage.getItem('dustline.weapon'); if (WEAPONS[sw]) weaponId = sw; else if (sw === 'boom') weaponId = 'rail'; } catch (e) { /* storage unavailable */ }
const W = () => WEAPONS[weaponId || F().weapon];
const magSize = () => W().mag + (F().crimeId === 'heist' ? 2 : 0); // SKIMMED MAGS
const pMax = () => (MODE().hp > 1 && F().crimeId === 'vandal' ? MODE().hp + 10 : MODE().hp); // THICK HIDE
const wid = () => (WEAPONS[weaponId] ? weaponId : F().weapon);
const signature = () => !F().custom && F().weapon === wid();
const PASSIVE = {
  Human: ['STREET SMART', 'Reload 20% faster.'],
  Humanoid: ['BIO-MOD', 'Regenerate 3 HP/s after 3 s without getting hit.'],
  Robot: ['RIOT PLATING', 'Take 15% less damage.'],
};
const reloadTime = () => W().reload * (F().kind === 'Human' ? 0.8 : 1);
const classSyn = () => GEAR[wid()]?.syn.some((x) => x[1] === F().kind);
let viewTip = new THREE.Vector3(0, 0.02, -0.95), viewCapsule = null;
function setFighter(id) {
  fighterId = FIGHTERS[id] ? id : 'mochi';
  try { localStorage.setItem('dustline.fighter', fighterId); } catch (e) { /* storage unavailable */ }
  applyLoadout();
}
function setWeapon(id) {
  weaponId = WEAPONS[id] ? id : null;
  try { localStorage.setItem('dustline.weapon', weaponId || ''); } catch (e) { /* storage unavailable */ }
  applyLoadout();
}
function applyLoadout() {
  const f = F(), model = W().model;
  // third-person body
  scene.remove(playerMesh);
  const prig = RIG.ready ? makeRig(f, { weapon: model, clip: 'Idle' }) : null; // JSRF rigged body when the base model is loaded
  if (prig) { playerMesh = new THREE.Group(); playerMesh.add(prig); playerMesh.userData.rigBody = prig; } else playerMesh = makeRival({ ...f.look, kind: f.kind, extras: f.extras, weapon: model });
  playerMesh.userData.dynamic = true;
  playerMesh.visible = false; scene.add(playerMesh);
  playerGunTip = new THREE.Object3D(); playerGunTip.position.set(0.14, 1.3, 0.85); playerMesh.add(playerGunTip);
  buildViewGun();
  document.querySelectorAll('#fighters button').forEach((b) => b.classList.toggle('on', b.dataset.id === fighterId));
  player.ammo = magSize(); player.reload = 0;
}
function buildViewGun() { // first-person weapon model
  const model = W().model;
  for (const ch of [...viewGun.children]) if (ch !== flash && ch !== flashMesh) viewGun.remove(ch);
  const mkView = (geo, col, x, y, z, o = {}) => {
    const m = new THREE.Mesh(geo, o.glass ? new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthWrite: false }) : o.glow ? new THREE.MeshBasicMaterial({ color: col }) : toon(col));
    m.position.set(x, y, z); if (!o.glass) outline(m, 0.006); viewGun.add(m); return m;
  };
  const built = model(mkView); salvage(mkView, built);
  if (W().custom) { for (const ch of viewGun.children) if (ch !== flash && ch !== flashMesh) { ch.position.multiplyScalar(0.72); ch.scale.multiplyScalar(0.72); } built.tip = built.tip.clone().multiplyScalar(0.72); } // junk bodies are bulky: keep them out of the way in first person
  viewGun.userData.mag = built.mag; built.mag.userData.home = built.mag.position.clone();
  viewTip = built.tip; viewCapsule = built.capsule || null;
  mountSight(mkView);
  flash.position.copy(built.tip); flashMesh.position.copy(built.tip);
}

// optic model on top of the first-person gun, its window centred on the eye line when aiming
function mountSight(mkView) {
  const sg = sightOf(wid()); if (sg === 'iron') return;
  const box = new THREE.Box3(); for (const ch of viewGun.children) if (ch !== flash && ch !== flashMesh) box.expandByObject(ch);
  const top = Math.min(box.max.y, 0.06), z = (box.min.z + box.max.z) / 2 + 0.04, eyeY = -ADS.y, dark = 0x22232b;
  const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  mkView(B(0.03, Math.max(0.01, eyeY - 0.03 - top), 0.05), dark, 0, (top + eyeY - 0.03) / 2, z); // riser
  if (sg === 'dot') {
    mkView(new THREE.CylinderGeometry(0.026, 0.026, 0.06, 18, 1, true).rotateX(Math.PI / 2), dark, 0, eyeY, z);
    mkView(new THREE.CircleGeometry(0.024, 18), 0xff5a6a, 0, eyeY, z - 0.03, { glass: true });
  } else if (sg === 'holo') {
    mkView(B(0.07, 0.008, 0.07), dark, 0, eyeY + 0.03, z); mkView(B(0.008, 0.06, 0.07), dark, -0.035, eyeY, z); mkView(B(0.008, 0.06, 0.07), dark, 0.035, eyeY, z);
    mkView(B(0.062, 0.052, 0.002), 0x7dfcff, 0, eyeY, z - 0.03, { glass: true });
  } else {
    mkView(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 18).rotateX(Math.PI / 2), dark, 0, eyeY, z);
    mkView(new THREE.CylinderGeometry(0.03, 0.022, 0.05, 18).rotateX(Math.PI / 2), dark, 0, eyeY, z - 0.12);
    mkView(new THREE.CylinderGeometry(0.028, 0.022, 0.04, 18).rotateX(Math.PI / 2), dark, 0, eyeY, z + 0.11);
  }
}
// ---- Shared hit logic ----
function damageBot(dmg, head, point, dir) {
  if (head) dmg *= 1.25; // HEADSHOT BONUS: +25% on top of each weapon's own head damage
  if (SW()) { const x = point ? swarmNearest(point, 2.5) : null; if (x) droneDamage(x, dmg, head, point, dir || _UP); return; } // DRONE HUNT: the drone at the hit point takes it
  if (TM()) { const u = point ? squadNearest(point, 2.5) : null; if (u) squadDamage(u, dmg, head, point, dir || _UP); return; } // TEAM MODES: the enemy bot at the hit point
  if (bot.dead || match.state !== 'playing') return;
  bot.lastHead = !!head; // the Warden's kill call knows a headshot finish
  if (bot.corrode > 0) dmg *= 1.15; // CORRODE
  dmg = Math.round(dmg * (signature() ? 1.1 : classSyn() ? 1.05 : 1) * sdMult()); // signature weapon bonus, dead-air overload
  stats.you.dmg += Math.min(Math.max(bot.hp, 0), dmg); if (head) { stats.you.heads++; NET.head = true; } wardenHit(null); dmgNumber(point, dmg, head);
  bot.hp -= vestSoak(bot, dmg, point); // ARMOR VEST soaks first
  showHit(head); sfx(head ? 'head' : 'hit'); (bot.anim || (bot.anim = {})).flinch = head ? 1.4 : 1;
  hype(head ? 0.5 : 0.12, 'mint'); if (head) hype(0.15);
  if (head && bot.hp > 0 && caster.talk <= 0) say(oneOf(['head1', 'head2', 'head3']));
  if (bot.hp > 0 && bot.hp <= MAX_HP * 0.3 && !match.lowBot) { match.lowBot = true; if (caster.talk <= 0) say('voltlow'); }
  bloodSpray(point, dir.clone().setY(0).normalize(), head ? 18 : 9);
  hitSparks(point, dir, head ? 12 : 7); sfx('clang', head ? 1 : 0.6); addShake(head ? 0.1 : 0.05);
  bot.lastSeen = player.pos.clone(); botHurt();
  if (bot.hp <= 0) killBot();
}
// floating damage numbers: every hit shows exactly what landed
function dmgNumber(point, dmg, head) {
  if (!point || dmg <= 0) return;
  const v = point.clone(); v.y += 0.3; v.project(camera); if (v.z > 1) return;
  const el = document.createElement('div'); el.className = 'dmgnum' + (head ? ' head' : '') + (dmg >= 60 ? ' big' : '');
  el.textContent = Math.round(dmg); el.style.left = ((v.x + 1) / 2 * innerWidth + (Math.random() - 0.5) * 30) + 'px'; el.style.top = ((1 - v.y) / 2 * innerHeight) + 'px';
  hud.hud.appendChild(el); setTimeout(() => el.remove(), 700);
}
const botCenter = () => new THREE.Vector3(bot.pos.x, 1.2, bot.pos.z);
function splash(point, radius, maxDmg, dir) { // area damage with falloff; returns true if VOLT was caught
  if (SW()) return swarmSplash(point, radius, maxDmg, dir);
  if (TM()) return squadSplash(point, radius, maxDmg, dir);
  const d = botCenter().distanceTo(point);
  if (bot.dead || d > radius || blocked(point.clone().setY(Math.max(point.y, 0.3)), botCenter())) return false;
  damageBot(maxDmg * (1 - 0.6 * d / radius), false, botCenter(), dir);
  return true;
}

// ---- Aiming ----
function aimDir(spread) {
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  dir.x += (Math.random() - 0.5) * spread; dir.y += (Math.random() - 0.5) * spread; dir.z += (Math.random() - 0.5) * spread;
  return dir.normalize();
}
const _aoRay = new THREE.Raycaster();
function aimOrigin(dir) {
  const origin = camera.position.clone();
  if (thirdPerson) {
    const eye = new THREE.Vector3(player.pos.x, player.pos.y + player.eye, player.pos.z).add(leanOff());
    origin.addScaledVector(dir, Math.max(0, eye.clone().sub(camera.position).dot(dir)));
    // the over-the-shoulder camera can sit past a wall corner: never start a shot on the far side of a wall from the convict
    const off = origin.clone().sub(eye), d = off.length();
    if (d > 0.01) { off.divideScalar(d); _aoRay.set(eye, off); _aoRay.far = d; const h = _aoRay.intersectObjects(solids, true)[0]; if (h) origin.copy(eye).addScaledVector(off, Math.max(0, h.distance - 0.05)); }
  }
  return origin;
}
function aimPoint(dir) { // what the crosshair is on
  const origin = aimOrigin(dir); ray.set(origin, dir); ray.far = 120;
  const h = ray.intersectObjects([...solids, ...(bot.dead ? [] : [botMesh])], true)[0];
  return h ? h.point : origin.addScaledVector(dir, 120);
}
const muzzleWorld = () => (thirdPerson ? playerGunTip : flash).getWorldPosition(new THREE.Vector3());

// ---- Projectiles ----
const projs = [], zones = [], smokes = [];
const _pr = new THREE.Raycaster(); _pr.layers.enableAll(); const _UP = new THREE.Vector3(0, 1, 0);
function spawnProj(p) { p.mesh.position.copy(p.pos); scene.add(p.mesh); projs.push(p); }
function killProj(i) { const p = projs[i]; scene.remove(p.mesh); projs.splice(i, 1); }
function updateProjs(dt) {
  updateArcs(dt);
  for (let i = projs.length - 1; i >= 0; i--) {
    const p = projs[i]; p.life -= dt;
    p.vel.y -= (p.grav || 0) * dt;
    const step = p.vel.clone().multiplyScalar(dt), len = step.length();
    _pr.set(p.mesh.position, step.clone().normalize()); _pr.far = len + 0.08;
    let hit = _pr.intersectObjects(solids, true)[0] || null;
    const next = p.mesh.position.clone().add(step);
    if (len > 0.02) neonTrail(p.mesh.position, next, p.trailCol ?? p.mesh.material?.color?.getHex?.() ?? 0xff5ac8); // neon tracer behind every projectile
    if (SW() || TM()) { const s = (TM() ? squadSweep : swarmSweep)(p.mesh.position, step, p.hitR || 0.5); if (s && !(hit && s.k * len > hit.distance)) hit = { point: s.point, object: { userData: { part: s.head ? 'head' : 'body' } } }; }
    else if (!bot.dead) { // forgiving capsule hitbox around VOLT for projectiles
      const o = p.mesh.position, h2 = step.x * step.x + step.z * step.z; // swept test: closest approach of this step to VOLT's axis
      const k = h2 > 1e-8 ? Math.max(0, Math.min(1, ((bot.pos.x - o.x) * step.x + (bot.pos.z - o.z) * step.z) / h2)) : 1;
      const q = o.clone().addScaledVector(step, k);
      if (!(hit && k * len > hit.distance) && q.y > bot.pos.y && q.y < bot.pos.y + 2.25 && Math.hypot(q.x - bot.pos.x, q.z - bot.pos.z) < (p.hitR || 0.5)) hit = { point: q, object: { userData: { part: q.y - bot.pos.y > 1.72 ? 'head' : 'body' } } };
    }
    if (!hit && next.y < 0.06) hit = { point: new THREE.Vector3(next.x, 0.06, next.z), n: _UP.clone() };
    if (hit) {
      const part = hit.object?.userData.part || null;
      if (!part && p.bounces > 0) {
        const n = hit.n || (hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : _UP.clone());
        p.vel.reflect(n).multiplyScalar(p.damp ?? 0.85); p.bounces--;
        p.mesh.position.copy(hit.point).addScaledVector(n, 0.08); p.onBounce?.(hit.point, p);
        continue;
      }
      p.lastHit = hit; p.onHit(hit.point, part, p); killProj(i); continue;
    }
    p.mesh.position.copy(next);
    if (p.spin) p.mesh.rotation.y += p.spin * dt;
    p.tick?.(dt, p);
    if (p.tumble) { p.mesh.rotation.x += p.tumble * dt; p.mesh.rotation.z += p.tumble * 0.7 * dt; }
    if (p.life <= 0) { p.onExpire?.(p.mesh.position.clone(), p); killProj(i); }
  }
  for (let i = zones.length - 1; i >= 0; i--) {
    const z = zones[i]; z.t -= dt;
    z.mesh.material.opacity = Math.min(z.alpha, z.t * 1.5) * (z.dps ? 0.8 + Math.sin(performance.now() / 120) * 0.2 : 1);
    if (z.dps && !z.byBot && !bot.dead && (z.tick = (z.tick || 0) - dt) <= 0 && (bot.pos.x - z.x) ** 2 + (bot.pos.z - z.z) ** 2 < z.r * z.r) { // acid burn
      z.tick = 0.5; damageBot(z.dps * 0.5, false, botCenter().setY(0.3), _UP); paintBurst(new THREE.Vector3(bot.pos.x, 0.2, bot.pos.z), ACID, 4, 2);
    }
    if (z.dps && !z.byBot && TM()) squadZone(z, dt);
    if (z.byBot && player.hp > 0 && (z.ptick = (z.ptick || 0) - dt) <= 0 && (player.pos.x - z.x) ** 2 + (player.pos.z - z.z) ** 2 < z.r * z.r && player.pos.y < 0.6) { z.ptick = 0.5; hurtPlayer(z.dps * 0.5, new THREE.Vector3(z.x, 0, z.z), false); }
    if (z.t <= 0) { scene.remove(z.mesh); zones.splice(i, 1); }
  }
  for (let i = smokes.length - 1; i >= 0; i--) {
    const s = smokes[i]; s.t -= dt;
    const k = Math.min(1, s.t / 1.2, (s.max - s.t) / 0.4);
    { const h = Math.max(0.01, k) * (s.R ? s.R / 2.7 : 1); s.group.scale.set(h, h * (s.R > 4 ? 0.6 : 1), h); } // big clouds stay squat s.r = (s.R || 2.7) * k;
    s.group.rotation.y += dt * 0.2;
    if (s.t <= 0) { scene.remove(s.group); smokes.splice(i, 1); }
  }
  // heal pickups
  updatePickups(dt); updateVests(dt);
  // status markers on VOLT
  tagMark.visible = bot.tag > 0 && !bot.dead;
  if (tagMark.visible) { tagMark.position.set(bot.pos.x, 2.95 + Math.sin(performance.now() / 150) * 0.06, bot.pos.z); tagMark.rotation.y += dt * 3; }
  blindMark.visible = bot.blind > 0 && !bot.dead;
  if (blindMark.visible) { blindMark.position.set(bot.pos.x, 2.45, bot.pos.z); blindMark.rotation.z += dt * 4; blindMark.quaternion.copy(camera.quaternion); }
}
// ---- Heal pickups (ENDLESS WAVES): every downed rival drops a med kit (+50 HP, 25 s) ----
const pickups = [];
function dropHeal(at) {
  const g = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.3), toon(0xe8e2d0)); outline(box, 0.02); g.add(box);
  for (const [w, h] of [[0.26, 0.08], [0.08, 0.26]]) { const c = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.32), new THREE.MeshBasicMaterial({ color: 0x3aff7a })); g.add(c); }
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 28), new THREE.MeshBasicMaterial({ color: 0x3aff7a, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = -0.5; g.add(ring);
  g.position.set(at.x, 0.6, at.z); scene.add(g); pickups.push({ g, ring, t: 25, hp: 50 });
}
function updatePickups(dt) {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const k = pickups[i]; k.t -= dt;
    k.g.rotation.y += dt * 2; k.g.children[0].position.y = k.g.children[1].position.y = k.g.children[2].position.y = Math.sin(performance.now() / 300) * 0.08;
    k.ring.scale.setScalar(1 + Math.sin(performance.now() / 200) * 0.1); k.g.visible = k.t > 4 || Math.sin(k.t * 12) > 0; // blinks before it expires
    const near = Math.hypot(player.pos.x - k.g.position.x, player.pos.z - k.g.position.z) < 1.3 && Math.abs(player.pos.y - k.g.position.y) < 1.2;
    if (near && player.hp > 0 && player.hp < pMax()) {
      const got = Math.min(k.hp, pMax() - player.hp); player.hp += got; boostRing(player.pos, 0x3aff7a); sfx('pon', 1.4); beatPop(`+${Math.round(got)} HP`); updateHud();
      scene.remove(k.g); pickups.splice(i, 1); continue;
    }
    if (k.t <= 0) { scene.remove(k.g); pickups.splice(i, 1); }
  }
}
function clearProjs() {
  while (pickups.length) scene.remove(pickups.pop().g);
  while (projs.length) killProj(projs.length - 1);
  for (const r of arcs) for (const l of r.lines) scene.remove(l); arcs.length = 0;
  for (const z of zones) scene.remove(z.mesh); zones.length = 0;
  for (const s of smokes) scene.remove(s.group); smokes.length = 0;
  vestReset(); // ARMOR VESTS
}
// TAG: seen through walls (no depth test, always drawn on top)
const tagMark = new THREE.Group();
{
  const m = new THREE.MeshBasicMaterial({ color: 0xffd21f, depthTest: false, transparent: true });
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), m); gem.renderOrder = 999; tagMark.add(gem);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.04, 4, 16).rotateX(Math.PI / 2), m); ring.position.y = -0.5; ring.renderOrder = 999; tagMark.add(ring);
  tagMark.visible = false; scene.add(tagMark);
}
const blindMark = new THREE.Mesh(starShape(8, 0.4, 0.16), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }));
blindMark.visible = false; scene.add(blindMark);
function paintZone(x, z, r, color, t, slow, dps = 0) {
  const sh = new THREE.Shape(), pts = 16;
  for (let i = 0; i < pts; i++) { const a = (i / pts) * Math.PI * 2, rr = r * (i % 2 ? 0.75 + Math.random() * 0.15 : 0.95 + Math.random() * 0.2); i ? sh.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : sh.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(sh), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
  mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, 0.02 + zones.length * 0.0003, z); scene.add(mesh);
  zones.push({ mesh, x, z, r, t, alpha: 0.85, slow, dps });
}
function paintBurst(p, color, n = 10, speed = 4) { // flat two-tone droplets
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05 + Math.random() * 0.06, 0), new THREE.MeshBasicMaterial({ color: i % 3 ? color : 0xffffff, transparent: true }));
    m.position.copy(p); scene.add(m);
    fx.push({ obj: m, life: 0.5, max: 0.5, vel: new THREE.Vector3((Math.random() - 0.5) * speed, Math.random() * speed * 0.8, (Math.random() - 0.5) * speed) });
  }
}
function starBurst(p, color, size = 1) { // flat comic explosion star facing the camera
  const m = new THREE.Mesh(starShape(9, 0.9 * size, 0.4 * size), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
  m.position.copy(p); m.quaternion.copy(camera.quaternion); scene.add(m); fx.push({ obj: m, life: 0.25, max: 0.25, expand: 3 });
  const core = new THREE.Mesh(starShape(7, 0.5 * size, 0.22 * size), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
  core.position.copy(p); core.quaternion.copy(camera.quaternion); scene.add(core); fx.push({ obj: core, life: 0.18, max: 0.18, expand: 3 });
}
function botStatusMult() { // how fast VOLT can move given glue/paint underfoot
  let m = 1;
  for (const z of zones) if ((bot.pos.x - z.x) ** 2 + (bot.pos.z - z.z) ** 2 < z.r * z.r) m = Math.min(m, z.slow);
  if (bot.glued > 0) m = Math.min(m, 0.35);
  return m;
}
function smokeBlocks(a, b) { // segment vs smoke spheres
  for (const s of smokes) {
    const ab = b.clone().sub(a), t = Math.max(0, Math.min(1, s.c.clone().sub(a).dot(ab) / ab.lengthSq()));
    if (a.clone().addScaledVector(ab, t).distanceTo(s.c) < s.r) return true;
  }
  return false;
}
function smokeCloud(p) {
  const group = new THREE.Group(); group.position.set(p.x, 0, p.z);
  for (let i = 0; i < 9; i++) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.9 + Math.random() * 0.7, 0), toon(i % 3 ? 0xb8b0d8 : 0x8a7fb8));
    const a = (i / 9) * Math.PI * 2; m.position.set(Math.cos(a) * 1.3 * Math.random(), 0.7 + Math.random() * 1.6, Math.sin(a) * 1.3 * Math.random());
    group.add(m);
  }
  scene.add(group); smokes.push({ group, c: new THREE.Vector3(p.x, 1.3, p.z), r: 0.1, t: 6, max: 6 });
}
function explode(p, dir) {
  blastFx(p, 0.8); dustPuff(p, 8, 0.32);
  sfx('nadeBlast', Math.max(0.35, 1.2 - camera.position.distanceTo(p) / 45));
  splash(p, 3.6, 70, dir);
}

// ---- Firing ----
// Six weapons on one power budget (design doc arsenal table, damage scaled to 150 HP). No music or beat mechanics:
// every weapon is pure projectile craft, with its own recoil, sound, handling and impact.
const HANDLING = { // kick = view climb, shake = camera punch, move = speed multiplier while the weapon is busy
  slinger: { kick: 0.016, shake: 0.03, move: 0.9 }, splatter: { kick: 0.012, shake: 0.02, move: 0.95 }, flash: { kick: 0.05, shake: 0.09, move: 0.95 },
  capsule: { kick: 0.075, shake: 0.16, move: 0.8 }, rail: { kick: 0.04, shake: 0.08, move: 0.8 }, jump: { kick: 0.002, shake: 0.012, move: 0.85 },
  rifle: { kick: 0.009, shake: 0.025, move: 0.88 }, smg: { kick: 0.006, shake: 0.018, move: 0.97 }, plasma: { kick: 0.005, shake: 0.015, move: 0.9 },
};
let hitStop = 0; // brief freeze-frame on heavy hits
function fireWeapon() {
  if (RACE()) return;
  const w = wid(), H = HANDLING[w];
  if (w === 'rail' && !player.railFiring) { // THIRD RAIL: 0.2 s coil charge before the bolt leaves
    player.railCharge = 0.2; player.cd = 0.2 + W().gap; sfx('railCharge'); return;
  }
  player.ammo--; player.cd = W().gap; stats.you.shots++; botHeard(player.pos);
  if (w !== 'jump') { flashMesh.visible = true; flashMesh.rotation.z = Math.random() * 3; flashMesh.scale.setScalar((w === 'capsule' ? 1.6 : w === 'flash' ? 1.3 : 0.8) + Math.random() * 0.5); setTimeout(() => { flashMesh.visible = false; }, w === 'capsule' ? 80 : 50); }
  const AUTO = AUTO_GUNS[w], moving = player.vel.length() > 0.5;
  const spread = AUTO ? (player.ads ? AUTO.ads * SG().steady : AUTO.hip) + (player.bloom || 0) + (moving ? AUTO.move : 0) : player.ads ? 0.002 * SG().steady : (w === 'rail' ? 0.03 : 0.01) + (moving ? (w === 'rail' ? 0.03 : 0.01) : 0);
  if (AUTO) player.bloom = Math.min(AUTO.bloomMax, (player.bloom || 0) + AUTO.bloom);
  const dir = assistDir(aimDir(spread), w === 'rail' || w === 'capsule' ? 0.03 : 0.045);
  const muzzle = muzzleWorld(); if (NET.on) netSendFire(muzzle, dir);
  if (AUTO) fireAuto(w, muzzle, dir);
  else if (w === 'slinger') fireOrb(muzzle, dir);
  else if (w === 'splatter') fireBlob(muzzle, dir);
  else if (w === 'flash') fireFlak(muzzle, dir);
  else if (w === 'rail') fireRail(muzzle, dir);
  else if (w === 'jump') fireLash(muzzle, dir);
  else fireSlug(muzzle, dir);
  player.pitch += H.kick * (player.ads ? 0.6 : 1) + (w === 'jump' ? (Math.random() - 0.5) * 0.004 : 0);
  player.yaw += (Math.random() - 0.5) * H.kick * 0.35;
  addShake(H.shake); player.recoil = Math.min(1, player.recoil + H.kick * 6);
  if (player.ammo <= 0) { if (w === 'jump') { beatPop('OVERHEAT'); sfx('vent'); } startReload(); }
}
function updateRailCharge(dt) {
  railGlow.visible = player.railCharge > 0 && player.hp > 0;
  if (!(player.railCharge > 0)) return;
  player.railCharge -= dt;
  const k = 1 - Math.max(0, player.railCharge) / 0.2;
  railGlow.position.copy(muzzleWorld()); railGlow.scale.setScalar(0.4 + k * 0.9); railGlow.material.opacity = 0.4 + k * 0.6;
  if (player.railCharge <= 0) {
    player.railCharge = 0;
    if (canShoot() && player.ammo > 0 && player.reload <= 0) { player.railFiring = true; fireWeapon(); player.railFiring = false; }
  }
}
const railGlow = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), new THREE.MeshBasicMaterial({ color: 0x9ff8ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
railGlow.visible = false; railGlow.renderOrder = 5; scene.add(railGlow);
// Light aim assist: if the shot passes within a couple of degrees of the rival, bend it onto them (head or chest, whichever is closer).
function assistDir(dir, maxAng) {
  if (SW()) return swarmAssist(dir, maxAng);
  if (TM()) return squadAssist(dir, maxAng);
  if (bot.dead) return dir;
  const o = aimOrigin(dir); let best = null, ba = maxAng;
  for (const y of [1.25, 1.85]) {
    const c = new THREE.Vector3(bot.pos.x, bot.pos.y + y, bot.pos.z), to = c.sub(o), d = to.length(); if (d > 60) continue;
    const a = dir.angleTo(to.normalize());
    if (a < ba && !blocked(o, o.clone().addScaledVector(to, d - 0.4))) { ba = a; best = to.clone(); }
  }
  return best ? dir.clone().lerp(best, 0.75).normalize() : dir;
}
// ---- Full-auto guns: hitscan bullets (rifle, SMG) and fast plasma bolts ----
const AUTO_GUNS = {
  rifle: { body: 16, head: 26, range: 60, fall: [30, 60, 0.6], hip: 0.012, ads: 0.003, move: 0.012, bloom: 0.004, bloomMax: 0.03, col: 0xffd27a, snd: 'rifle' },
  smg: { body: 10, head: 15, range: 35, fall: [12, 30, 0.45], hip: 0.024, ads: 0.012, move: 0.006, bloom: 0.003, bloomMax: 0.04, col: 0xffb35a, snd: 'smg' },
  plasma: { body: 13, head: 18, range: 55, fall: [40, 55, 0.8], hip: 0.01, ads: 0.004, move: 0.008, bloom: 0.002, bloomMax: 0.02, col: 0x7dffc4, snd: 'plasma', bolt: 85 },
};
function fireAuto(w, muzzle, dir, chained) {
  const A = AUTO_GUNS[w]; sfx(A.snd, A.pellets ? 0.8 : 1);
  if (A.burst && !chained) for (let i = 1; i < A.burst; i++) setTimeout(() => { // 3-ROUND BURST: the rest of the burst follows on its own
    if (match.state !== 'playing' || paused || player.hp <= 0 || wid() !== w || player.ammo <= 0 || player.reload > 0) return;
    player.ammo--; stats.you.shots++; const H = HANDLING[w] || {}; player.pitch += (H.kick || 0.006) * (player.ads ? 0.6 : 1);
    fireAuto(w, muzzleWorld(), assistDir(aimDir((player.ads ? A.ads : A.hip) + (player.bloom || 0)), 0.045), true);
    flashMesh.visible = true; setTimeout(() => { flashMesh.visible = false; }, 40);
    if (player.ammo <= 0) startReload(); updateHud();
  }, i * 70);
  if (A.pellets) { // SCATTER SHELLS: every pellet is its own hitscan ray; one combined hit
    const o = aimOrigin(dir), side = new THREE.Vector3().crossVectors(dir, _UP).normalize(), up = new THREE.Vector3().crossVectors(side, dir).normalize();
    let dmg = 0, last = null, head = false;
    for (let i = 0; i < A.pellets; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * A.cone, d = dir.clone().addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
      ray.set(o, d); ray.far = A.range; const wall = ray.intersectObjects(solids, true)[0], bh = rayBot(o, d, wall ? wall.distance : A.range);
      const end = bh ? bh.point : wall ? wall.point : o.clone().addScaledVector(d, A.range);
      if (i % 2 === 0) tracer(muzzle, end, A.col);
      if (bh) { dmg += (bh.head ? A.head : A.body) * falloff(A, bh.t); last = bh; head = head || bh.head; }
      else if (wall) { const n = hitNormal(wall); decal(wall.point, n, 0x0a0616, 0.03, 4); }
    }
    if (last && dmg > 0) { stats.you.hits++; damageBot(dmg, head, last.point, dir); }
    return;
  }
  if (A.bolt) { // plasma: a fast glowing bolt (projectile) with a short streak
    const mesh = new THREE.Group();
    mesh.add(new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff })));
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.02, 0.7, 8).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: A.col, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending })); glow.position.z = 0.32; mesh.add(glow);
    const target = aimPoint(dir), v = target.sub(muzzle).normalize().multiplyScalar(A.bolt); mesh.lookAt(v);
    spawnProj({ mesh, pos: muzzle, vel: v, bounces: A.bounce || 0, damp: 1, life: A.bounce ? 1.6 : 0.9, hitR: 0.55,
      onBounce: A.bounce ? (pt) => { impact(pt, A.col); sfx('pon', 0.5); } : undefined,
      tick: (dt, p) => p.mesh.lookAt(p.mesh.position.clone().add(p.vel)),
      onHit: (pt, part, p) => {
        shockRing(pt, A.col, 0.35, 0.15); impact(pt, A.col);
        if (part) { const head = part === 'head', d = pt.distanceTo(muzzle); stats.you.hits++; damageBot((head ? A.head : A.body) * falloff(A, d), head, pt, v.clone().normalize()); }
        else { const n = hitNormal(p.lastHit); decal(pt, n, A.col, 0.07, 1.2); decal(pt, n, 0x0a0616, 0.04, 4); }
      } });
    return;
  }
  const o = aimOrigin(dir); ray.set(o, dir); ray.far = A.range;
  const wall = ray.intersectObjects(solids, true)[0], bh = rayBot(o, dir, wall ? wall.distance : A.range);
  const end = bh ? bh.point : wall ? wall.point : o.clone().addScaledVector(dir, A.range);
  if (A.beam) beamFx(muzzle, end, A.col); else tracer(muzzle, end, A.col);
  if (bh) { stats.you.hits++; damageBot((bh.head ? A.head : A.body) * falloff(A, bh.t), bh.head, bh.point, dir); }
  else if (wall) { impact(wall.point, A.col); const n = hitNormal(wall); decal(wall.point, n, 0x0a0616, 0.035, 5); }
}
const falloff = (A, d) => (d <= A.fall[0] ? 1 : Math.max(A.fall[2], 1 - (1 - A.fall[2]) * (d - A.fall[0]) / (A.fall[1] - A.fall[0])));
const arcs = []; // lingering ARC TETHER bolts
function jag(a, b, n, amp) { // jagged lightning points between a and b
  const pts = [];
  for (let i = 0; i <= n; i++) { const q = a.clone().lerp(b, i / n); if (i && i < n) q.add(new THREE.Vector3((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp)); pts.push(q); }
  return pts;
}
function arcBolt(a, b, color, t = 0.2) {
  const mk = (c, o, n = 12) => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(jag(a, b, n, 0.35)), new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false })); scene.add(l); return l; };
  const fork = b.clone().lerp(a, 0.4).add(new THREE.Vector3((Math.random() - 0.5) * 1.2, Math.random() * 0.8, (Math.random() - 0.5) * 1.2));
  arcs.push({ a: a.clone(), b: b.clone(), fork, t, max: t, lines: [mk(color, 1), mk(0xffffff, 0.9), mk(color, 0.7, 5)] });
}
function updateArcs(dt) {
  for (let i = arcs.length - 1; i >= 0; i--) {
    const r = arcs[i]; r.t -= dt; const k = Math.max(0, r.t / r.max);
    r.lines[0].geometry.setFromPoints(jag(r.a, r.b, 12, 0.35)); r.lines[1].geometry.setFromPoints(jag(r.a, r.b, 12, 0.12));
    r.lines[2].geometry.setFromPoints(jag(r.a.clone().lerp(r.b, 0.55), r.fork, 5, 0.25));
    for (const l of r.lines) l.material.opacity = k * (0.6 + Math.random() * 0.4);
    if (r.t <= 0) { for (const l of r.lines) { scene.remove(l); l.geometry.dispose(); l.material.dispose(); } arcs.splice(i, 1); }
  }
}
function shockRing(p, color, size = 1, life = 0.3) { // flat inked shockwave facing the camera
  const ink = new THREE.Mesh(new THREE.RingGeometry(0.3 * size, 0.42 * size, 32), new THREE.MeshBasicMaterial({ color: 0x0a0616, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  const m = new THREE.Mesh(new THREE.RingGeometry(0.32 * size, 0.4 * size, 32), new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
  for (const o of [ink, m]) { o.position.copy(p); o.quaternion.copy(camera.quaternion); scene.add(o); fx.push({ obj: o, life, max: life, expand: 7 }); }
  m.renderOrder = 2;
}
function smokeTrail(p, color = 0x5c5866, s = 0.09, life = 0.5) {
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 0), new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false }));
  m.position.copy(p); m.rotation.set(Math.random() * 3, Math.random() * 3, 0); scene.add(m);
  fx.push({ obj: m, life, max: life, expand: 2.6, drift: new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.5, (Math.random() - 0.5) * 0.3) });
}
function decal(point, normal, color, r, life) { // flat mark stuck to a surface (scorch, crater, pockmark, burn hole)
  const m = new THREE.Mesh(new THREE.CircleGeometry(r, 10), new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, side: THREE.DoubleSide }));
  const n = normal || _UP; m.position.copy(point).addScaledVector(n, 0.015); m.lookAt(m.position.clone().add(n)); m.rotation.z = Math.random() * 6; scene.add(m);
  fx.push({ obj: m, life, max: life });
}
function hitNormal(hit) { return hit?.n || (hit?.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null); }
// ray vs VOLT's capsule (forgiving hitbox for hitscan weapons): returns { t, point, head } or null
function rayBot(o, d, maxT) {
  if (SW()) { const len = d.length() || 1, h = swarmRay(o, d.clone().divideScalar(len), maxT * len); if (h) h.t /= len; return h; }
  if (TM()) return squadRay(o, d, maxT);
  if (bot.dead) return null;
  const dx = d.x, dz = d.z, h2 = dx * dx + dz * dz; if (h2 < 1e-6) return null;
  const lo = botLeanOff(0.75), cx = bot.pos.x + lo.x, cz = bot.pos.z + lo.z; // leaning bot: upper body shifts sideways
  const t = ((cx - o.x) * dx + (cz - o.z) * dz) / h2; if (t < 0 || t > maxT) return null;
  const p = o.clone().addScaledVector(d, t), lh = botLeanOff(Math.max(0, Math.min(1.2, (p.y - bot.pos.y) / 1.65)));
  const ck = NET.on ? bot.crouchK || 0 : 0; // crouching (online friend): body and head sit ~0.5 m lower
  if (Math.hypot(p.x - bot.pos.x - lh.x, p.z - bot.pos.z - lh.z) > 0.5 || p.y < bot.pos.y || p.y > bot.pos.y + 2.25 - 0.55 * ck) return null;
  return { t, point: p, head: p.y - bot.pos.y > 1.72 - 0.55 * ck };
}
// ENERGY ORB (45 SLINGER): dense pulsing orb in ink containment rings, 30 m/s, banks twice, pops in a shockwave ring
function fireOrb(muzzle, dir) {
  sfx('orb');
  const split = player.orbChain >= 3; if (split) { player.orbChain = 0; beatPop('CHAIN SPLIT'); }
  const target = aimPoint(dir), base = target.sub(muzzle).normalize();
  for (const yaw of split ? [-0.07, 0.07] : [0]) spawnOrb(muzzle, base.clone().applyAxisAngle(_UP, yaw).multiplyScalar(55));
}
function spawnOrb(muzzle, v) {
  const col = 0xff3d8b, mesh = new THREE.Group();
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); mesh.add(core);
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55, depthWrite: false })); mesh.add(shell);
  const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.014, 4, 24), new THREE.MeshBasicMaterial({ color: 0x0a0616 })), r2 = r1.clone(); r2.rotation.x = Math.PI / 2; mesh.add(r1, r2);
  let banks = 0, tr = 0, landed = false;
  const pop = (pt) => { // detonation: sharp shockwave ring (15 dmg, 2.5 m) that reaches behind cover edges
    shockRing(pt, col, 0.9); impact(pt, col); sfx('orbPop');
    const caught = splash(pt, 2.5, 15, v.clone().normalize());
    if (caught && !landed) { landed = true; stats.you.hits++; player.orbChain = (player.orbChain || 0) + 1; }
    if (!landed) player.orbChain = 0;
  };
  spawnProj({ mesh, pos: muzzle, vel: v, bounces: 2, damp: 1, life: 1.2, hitR: 0.65,
    tick: (dt, p) => { const s = 1 + Math.sin(performance.now() / 45) * 0.18; shell.scale.setScalar(s); r1.rotation.y += dt * 9; r2.rotation.z += dt * 7; if ((tr -= dt) < 0) { tr = 0.03; smokeTrail(p.mesh.position, col, 0.04, 0.3); } },
    onBounce: (pt) => { banks++; shockRing(pt, col, 0.5, 0.2); sfx('rack', 0.6); },
    onExpire: (pt) => pop(pt),
    onHit: (pt, part) => {
      if (part) {
        const head = part === 'head'; landed = true; stats.you.hits++; player.orbChain = (player.orbChain || 0) + 1;
        if (banks) { beatPop('BANK SHOT'); wardenSay('ht_orb_bank'); }
        damageBot((head ? 82 : 55) * (banks ? 1.2 : 1), head, pt, v.clone().normalize());
        if (bot.dead && banks) hype(1, 'mint');
      }
      pop(pt);
    } });
}
// CORROSIVE GLOB (SPLATTERJET): heavy wobbling slag on a gravity arc; splats into a hissing puddle; corrodes (+15% damage taken)
const ACID = 0xc6ff2e;
function fireBlob(muzzle, dir) {
  sfx('glob');
  const target = aimPoint(dir), v = target.sub(muzzle).normalize().multiplyScalar(28); v.y += 2.0;
  const mesh = new THREE.Group();
  const g = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 1), new THREE.MeshBasicMaterial({ color: ACID })); mesh.add(g);
  const ink = new THREE.Mesh(new THREE.IcosahedronGeometry(0.175, 1), new THREE.MeshBasicMaterial({ color: 0x0a0616, side: THREE.BackSide })); mesh.add(ink);
  let dr = 0;
  spawnProj({ mesh, pos: muzzle, vel: v, grav: 12, bounces: 0, life: 3, tumble: 8, hitR: 0.65,
    tick: (dt, p) => { const s = 1 + Math.sin(performance.now() / 60) * 0.14; mesh.scale.set(s, 2 - s, s); if ((dr -= dt) < 0) { dr = 0.05; const d = new THREE.Mesh(new THREE.IcosahedronGeometry(0.035, 0), new THREE.MeshBasicMaterial({ color: ACID, transparent: true })); d.position.copy(p.mesh.position); scene.add(d); fx.push({ obj: d, life: 0.5, max: 0.5, vel: new THREE.Vector3(0, -0.5, 0) }); } },
    onHit: (pt, part) => {
      paintBurst(pt, ACID, 14, 5); sfx('splat');
      let caught = false;
      if (part) { stats.you.hits++; damageBot(40, false, pt, v.clone().normalize()); caught = true; }
      else { caught = splash(pt, 2, 12, v.clone().normalize()); if (caught) stats.you.hits++; }
      if (caught) bot.corrode = 3;
      paintZone(pt.x, pt.z, 1.8, ACID, 3, 0.6, 30);
    } });
}
// FLAK BURST (FLASHBULB): 9 red-hot shards in a tight 25° cone; each shard is its own hitscan pellet; 5+ shards blind
function fireFlak(muzzle, dir) {
  sfx('flak'); sfx('flash', 0.8);
  $('flashFx').style.transition = 'none'; $('flashFx').style.opacity = 0.22;
  requestAnimationFrame(() => { $('flashFx').style.transition = 'opacity .3s'; $('flashFx').style.opacity = 0; });
  const o = aimOrigin(dir); let landed = 0, dmg = 0, last = null;
  for (let i = 0; i < 9; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 0.218; // 12.5° half-angle
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const d = dir.clone().addScaledVector(right, Math.cos(a) * Math.tan(r)).addScaledVector(up, Math.sin(a) * Math.tan(r)).normalize();
    ray.set(o, d); ray.far = 30; const wall = ray.intersectObjects(solids, true)[0];
    const bh = rayBot(o, d, wall ? wall.distance : 30);
    const end = bh ? bh.point : wall ? wall.point : o.clone().addScaledVector(d, 30);
    const len = Math.max(0.5, muzzle.distanceTo(end));
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.025, Math.min(1.4, len)), new THREE.MeshBasicMaterial({ color: i % 3 ? 0xff5a1f : 0xffe0a0, transparent: true, depthWrite: false }));
    m.position.copy(muzzle).lerp(end, Math.min(1, 0.7 / len) * 0.5 + 0.15); m.lookAt(end); scene.add(m);
    fx.push({ obj: m, life: 0.09, max: 0.09, drift: end.clone().sub(muzzle).multiplyScalar(6) });
    if (bh) { landed++; dmg += 14 * Math.max(0, Math.min(1, 1 - (bh.t - 4) / 10)); last = bh; }
    else if (wall && wall.distance < 30) { const n = hitNormal(wall); decal(wall.point, n, 0xff4a10, 0.05, 1.6); decal(wall.point, n, 0x1a1410, 0.035, 4); }
  }
  if (last && dmg > 0) {
    stats.you.hits++;
    if (landed >= 5 && !bot.dead) { bot.blind = 0.8; bot.seeTime = 0; hype(0.45, 'mint'); wardenSay('ht_blind'); }
    starBurst(last.point, 0xff5a1f, 0.4 + landed * 0.06);
    damageBot(dmg, false, last.point, dir);
  }
}
// HEAVY SLUG (CAPSULE CANNON): crank-chambered rebar slug, 120 m/s, slight drop, thick smoke trail; 2 hits kill; heavy hit stops the frame
function fireSlug(muzzle, dir) {
  sfx('slug'); setTimeout(() => sfx('crank'), 380);
  starBurst(muzzle.clone().addScaledVector(dir, 0.3), 0xff8a1f, 0.6);
  for (let i = 0; i < 6; i++) smokeTrail(muzzle.clone().addScaledVector(dir, 0.3 + i * 0.15), 0x6a6470, 0.14, 0.8);
  const target = aimPoint(dir), v = target.sub(muzzle).normalize().multiplyScalar(120);
  const mesh = new THREE.Group();
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 6).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffb070 })); mesh.add(rod);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff })); tip.position.z = -0.32; mesh.add(tip);
  mesh.lookAt(v);
  const nd = v.clone().normalize(); let tr = 0;
  spawnProj({ mesh, pos: muzzle, vel: v, grav: 1.5, bounces: 0, life: 1, hitR: 0.55,
    tick: (dt, p) => { p.mesh.lookAt(p.mesh.position.clone().add(p.vel)); if ((tr -= dt) < 0) { tr = 0.008; smokeTrail(p.mesh.position, 0x4c4856, 0.11, 0.7); } },
    onHit: (pt, part, p) => {
      hitSparks(pt, nd, 18, 0xffb070); sfx('clang', 1.2); addShake(0.08);
      if (part) {
        const head = part === 'head', d = pt.distanceTo(muzzle), fall = d > 30 ? Math.max(0.6, 1 - (d - 30) / 50) : 1;
        stats.you.hits++; hitStop = 0.07; starBurst(pt, 0xffe0a0, 1.1);
        damageBot((head ? 123 : 82) * fall, head, pt, nd);
        if (!bot.dead) { bot.stun = Math.max(bot.stun || 0, 0.25); bot.kb = nd.clone().setY(0).multiplyScalar(4); } // STAGGER
        if (++player.slugRun >= 2) { player.slugRun = 0; wardenSay('ht_slug'); }
      } else {
        player.slugRun = 0; dustPuff(pt, 6, 0.25);
        const n = hitNormal(p.lastHit) || _UP; decal(pt, n, 0x14101e, 0.28, 5); decal(pt, n, 0xff8a1f, 0.12, 0.8);
      }
    } });
}
// PRECISION RAIL (THIRD RAIL): hitscan bolt to 50 m after a 0.2 s charge; pierces one thin surface; afterimage hangs 0.4 s
function fireRail(muzzle, dir) {
  sfx('rail'); shockRing(muzzle.clone().addScaledVector(dir, 0.2), 0x2bf0ff, 0.35, 0.2);
  const o = aimOrigin(dir), MAX = 50;
  ray.set(o, dir); ray.far = MAX;
  const walls = ray.intersectObjects(solids, true);
  let stop = walls[0] || null, pierced = false;
  const bh0 = rayBot(o, dir, MAX);
  if (bh0 && stop && stop.distance < bh0.t) { // one thin surface in the way? punch through it
    const objs = new Set(walls.filter((w) => w.distance < bh0.t).map((w) => w.object));
    if (objs.size === 1) { const sz = new THREE.Box3().setFromObject([...objs][0]).getSize(new THREE.Vector3()); if (Math.min(sz.x, sz.y, sz.z) < 0.7) { pierced = true; } }
  }
  const bh = bh0 && (!stop || stop.distance > bh0.t || pierced) ? bh0 : null;
  const end = bh ? bh.point : stop ? stop.point : o.clone().addScaledVector(dir, MAX);
  // afterimage: white core inside a cyan sheath, hangs in the air and shows the shot's line
  const len = muzzle.distanceTo(end), mid = muzzle.clone().lerp(end, 0.5);
  for (const [r, c, l] of [[0.012, 0xffffff, 0.25], [0.035, 0x2bf0ff, 0.45]]) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6, 1, true).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.position.copy(mid); m.lookAt(end); scene.add(m); fx.push({ obj: m, life: l, max: l });
  }
  if (pierced) { const w = walls.find((x) => x.distance < bh0.t); starBurst(w.point, 0x9ff8ff, 0.4); decal(w.point, hitNormal(w), 0x2bf0ff, 0.06, 3); beatPop('PIERCED'); }
  if (bh) {
    stats.you.hits++; hitStop = 0.04; bot.tag = Math.max(bot.tag || 0, 2); // MUGSHOT: marked for 2 s
    starBurst(bh.point, 0x9ff8ff, 0.7);
    if (bh.t > 35) { hype(0.8, 'mint'); beatPop('LONG SHOT'); }
    damageBot((bh.head ? 150 : 80) * (pierced ? 0.8 : 1), bh.head, bh.point, dir);
  } else if (stop) { const n = hitNormal(stop); decal(stop.point, n, 0x2bf0ff, 0.07, 3); decal(stop.point, n, 0x0a0616, 0.04, 6); hitSparks(stop.point, dir, 6, 0x9ff8ff); }
}
// ARC TETHER (JUMPSTART): hold fire. A crackling filament locks on within 14 m and stays latched while you hold;
// 1.5 s of unbroken tether stuns for 0.6 s. 3 s of heat, then a 1.5 s vent.
function fireLash(muzzle, dir) {
  sfx('zap');
  const RANGE = 14;
  const eye = new THREE.Vector3(player.pos.x, player.pos.y + player.eye, player.pos.z), look = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  let c = botCenter().setY(bot.pos.y + 1.3), alive = !bot.dead;
  if (SW()) { let bs = -1, b = null; for (const x of swarm.list) { const v = x.pos.clone().sub(eye), k = v.length(); if (k > RANGE) continue; const dt = look.dot(v.divideScalar(k)); if (dt > bs) { bs = dt; b = x; } } alive = !!b; if (b) c = b.pos.clone(); }
  if (TM()) { let bs = -1, b = null; for (const u of SQ.units) { if (u.dead || u.team === 0) continue; const v = sqEye(u.pos, 1.3).sub(eye), k = v.length(); if (k > RANGE) continue; const dt = look.dot(v.divideScalar(k)); if (dt > bs) { bs = dt; b = u; } } alive = !!b; if (b) c = sqEye(b.pos, 1.3); }
  const to = c.clone().sub(eye), d = to.length();
  const cone = player.tether > 0 ? 0.7 : 0.42; // once latched, the tether is sticky
  if (alive && d < RANGE && look.dot(to.normalize()) > Math.cos(cone) && !blocked(eye, c)) {
    if (!(player.tether > 0)) { stats.you.hits++; sfx('clang', 0.5); }
    player.tether = (player.tether || 0) + W().gap; player.tetherOff = 0.25;
    arcBolt(muzzle, c, 0xffe03a, 0.12); impact(c, 0xffe03a);
    if (Math.random() < 0.35) hitSparks(c, to, 3, 0xffe03a);
    damageBot(10, false, c, to);
    if (player.tether >= 1.5 && !bot.dead && !SW()) {
      player.tether = 0; bot.stun = 0.6; bot.seeTime = 0;
      beatPop('CIRCUIT!'); starBurst(c, 0xffe03a, 0.9); sfx('boom', 1.2); wardenSay('ht_tether');
    }
  } else {
    player.tether = 0;
    const end = aimPoint(dir); if (end.distanceTo(muzzle) > 3) end.copy(muzzle).addScaledVector(end.clone().sub(muzzle).normalize(), 2 + Math.random()); // short fizzling arc
    arcBolt(muzzle, end, 0xffe03a, 0.08); if (Math.random() < 0.3) hitSparks(end, dir, 2, 0xffe03a);
  }
}
function rollCapsule() { return 'heal'; }
function beatPop(text) { const el = $('beatPop'); el.textContent = text; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
function updateWeaponHud() {
  const w = W(); $('ammoMag').textContent = w.mag;
  let label = w.name;
  if (wid() === 'jump') label += player.reload > 0 ? ' · <b style="color:#ff5a1f">VENTING</b>' : ` · HEAT ${Math.round((1 - player.ammo / magSize()) * 100)}%`;
  if (wid() === 'rail' && player.railCharge > 0) label += ' · <b style="color:#2bf0ff">CHARGING</b>';
  if ($('wpn').innerHTML !== label) $('wpn').innerHTML = label;
  $('crosshair').style.transform = 'translate(-50%,-50%)';
}
setFighter(fighterId);
// ---------- Weapon Select & Loadout screen ----------
// Street-poster UI: stickers and cassette-case cards slapped on at angles, color-blocked by weapon category.
const CAT_COLOR = { ENERGY: '#ff2e93', CHEMICAL: '#c6ff2e', BALLISTIC: '#ff5a1f', HEAVY: '#ff9a3a', PRECISION: '#2bf0ff', ELECTRIC: '#ffe03a' };
const KIND_COLOR = { Human: '#ffffff', Humanoid: '#7dffc4', Robot: '#2bf0ff' };
const ICON = {
  slinger: '<rect x="6" y="25" width="44" height="8" rx="2"/><circle cx="28" cy="19" r="14"/><circle cx="28" cy="19" r="4" class="a"/><rect x="40" y="6" width="20" height="4" transform="rotate(28 40 6)"/>',
  splatter: '<rect x="3" y="20" width="22" height="14" rx="7"/><rect x="21" y="15" width="10" height="16"/><polygon points="29,17 61,12 61,22 29,25"/><circle cx="12" cy="27" r="3" class="a"/>',
  flash: '<rect x="8" y="14" width="44" height="22" rx="3"/><rect x="12" y="5" width="32" height="8"/><circle cx="38" cy="25" r="7" class="a"/><circle cx="17" cy="9" r="2" class="a"/>',
  capsule: '<rect x="4" y="20" width="52" height="14" rx="7"/><circle cx="26" cy="13" r="10"/><circle cx="26" cy="13" r="5" class="a"/><rect x="40" y="8" width="4" height="12"/>',
  rifle: '<rect x="4" y="18" width="40" height="9"/><rect x="40" y="20" width="22" height="4"/><rect x="18" y="27" width="7" height="12" class="a"/><rect x="2" y="20" width="8" height="12"/><rect x="20" y="13" width="10" height="5"/>',
  smg: '<rect x="12" y="17" width="30" height="11"/><rect x="40" y="19" width="16" height="6"/><rect x="22" y="28" width="6" height="14" class="a"/><rect x="4" y="20" width="9" height="3"/>',
  plasma: '<rect x="8" y="16" width="40" height="13" rx="6"/><rect x="18" y="12" width="20" height="5" rx="2" class="a"/><rect x="46" y="15" width="14" height="4"/><rect x="46" y="26" width="14" height="4"/>',
  rail: '<rect x="2" y="20" width="18" height="12" rx="2"/><rect x="18" y="23" width="44" height="5"/><rect x="24" y="19" width="4" height="13" class="a"/><rect x="32" y="19" width="4" height="13" class="a"/><rect x="40" y="19" width="4" height="13" class="a"/><rect x="6" y="12" width="14" height="5"/>',
  jump: '<rect x="3" y="15" width="20" height="18" rx="2"/><path d="M23 20 Q36 6 46 13" class="w"/><polygon points="44,6 61,11 51,20"/><path d="M23 28 Q36 40 46 31" class="w"/><polygon points="44,25 61,30 50,37"/><rect x="7" y="11" width="4" height="4" class="a"/>',
};
const PERK_ICON = {
  bounce: '<path d="M4 26 L14 8 L24 26 L34 8" class="w"/><circle cx="34" cy="8" r="4" class="a"/>',
  beat: '<rect x="4" y="16" width="5" height="14"/><rect x="12" y="8" width="5" height="22" class="a"/><rect x="20" y="12" width="5" height="18"/><rect x="28" y="4" width="5" height="26" class="a"/>',
  combo: '<circle cx="10" cy="18" r="7"/><circle cx="20" cy="18" r="7" class="a"/><circle cx="30" cy="18" r="7"/>',
  drop: '<path d="M18 3 C26 14 30 19 30 24 A12 12 0 0 1 6 24 C6 19 10 14 18 3Z" class="a"/>',
  eye: '<path d="M2 18 Q18 2 34 18 Q18 34 2 18Z"/><circle cx="18" cy="18" r="6" class="a"/>',
  splash: '<polygon points="18,2 22,12 33,10 25,18 33,27 22,24 18,34 14,24 3,27 11,18 3,10 14,12" class="a"/>',
  flash: '<polygon points="20,2 8,20 17,20 13,34 28,13 19,13 24,2" class="a"/>',
  close: '<circle cx="18" cy="18" r="14"/><circle cx="18" cy="18" r="8" class="a"/><circle cx="18" cy="18" r="3"/>',
  bulb: '<circle cx="9" cy="14" r="5" class="a"/><circle cx="27" cy="14" r="5" class="a"/><rect x="4" y="22" width="28" height="8"/>',
  gacha: '<path d="M4 18 A14 14 0 0 1 32 18Z" class="a"/><path d="M4 18 A14 14 0 0 0 32 18Z"/>',
  next: '<polygon points="4,6 18,18 4,30"/><polygon points="18,6 32,18 18,30" class="a"/>',
  bomb: '<circle cx="16" cy="21" r="12"/><rect x="22" y="4" width="4" height="9" class="a"/><circle cx="28" cy="4" r="3" class="a"/>',
  bass: '<circle cx="18" cy="18" r="15" class="w"/><circle cx="18" cy="18" r="9" class="w"/><circle cx="18" cy="18" r="4" class="a"/>',
  push: '<polygon points="2,12 20,12 20,4 34,18 20,32 20,24 2,24" class="a"/>',
  bolt: '<polygon points="22,2 6,20 16,20 12,34 30,14 20,14 26,2" class="a"/>',
  whip: '<path d="M4 30 Q8 4 20 14 T34 6" class="w"/><circle cx="34" cy="6" r="3" class="a"/>',
  cell: '<rect x="4" y="9" width="26" height="18" rx="2"/><rect x="30" y="14" width="4" height="8"/><rect x="8" y="13" width="12" height="10" class="a"/>',
};
const GEAR = {
  slinger: { cat: 'ENERGY', jp: 'エネルギー・スリンガー', serial: 'DA-ORB-45', stats: [3, 3, 3, 3], proj: ['ENERGY ORB', 'エネルギー球', 'Dense orb · 30 m/s · banks ×2 · shockwave pop'],
    desc: 'A forearm launcher built from a salvaged turntable motor and a sawblade lip. It spins up a dense energy orb that banks off concrete twice and pops in a shockwave that reaches behind cover.', sponsor: ['KABOOM NOODLE', 'カブーム麺'], hype: 4,
    perks: [['bounce', 'RICOCHET', 'Orbs bank off walls twice; bank hits deal +20%.'], ['combo', 'CHAIN SPLIT', '3 hits in a row split your next orb in two.'], ['splash', 'SHOCK POP', 'Every orb pops for 15 in a 2.5 m ring.']],
    syn: [['MOCHI DROP', 'Human', 'mochi'], ['B-SIDE', 'Robot']],
    calls: [[[0, 0.02, -0.2], 'SAWBLADE LIP', 'ノコギリ盤'], [[0.1, 0.05, -0.17], 'TONE-ARM SIGHT', '照準'], [[-0.13, -0.05, -0.08], 'FUSED CELL STACK', 'セル']] },
  splatter: { cat: 'CHEMICAL', jp: 'スプラッター・ジェット', serial: 'DA-ACD-08', stats: [2, 3, 3, 4], proj: ['CORROSIVE GLOB', '腐食弾', 'Gravity arc · puddle burns 30/s · corrodes'],
    desc: 'A riot-foam sprayer refilled with industrial slag. Lob heavy globs over cover; they splat into hissing puddles that own doorways and eat through armor.', sponsor: ['NEKOCOLA', 'ネコーラ'], hype: 3,
    perks: [['drop', 'ACID POOL', 'Puddles slow and burn 30 HP/s for 3 s.'], ['eye', 'CORRODE', 'Splashed rivals take +15% damage for 3 s.'], ['push', 'HAZMAT', 'Your own puddles do not slow you; you move 10% faster on them.']],
    syn: [['GASKET', 'Human', 'gasket'], ['SHELLBACK', 'Humanoid', 'shellback']],
    calls: [[[0, 0, -0.5], 'RAG-WRAPPED NOZZLE', 'ノズル'], [[0, -0.06, -0.14], 'PRESSURE VALVE', 'バルブ'], [[0, -0.15, 0.08], 'RIOT-FOAM TANK', '暴徒鎮圧タンク']] },
  flash: { cat: 'BALLISTIC', jp: 'フラッシュバルブ', serial: 'DA-FLK-400', stats: [5, 2, 1, 4], proj: ['FLAK BURST', '散弾', '9 red-hot shards · 25° cone · 6 m'],
    desc: 'A press camera with the lens swapped for a short scrap-loaded barrel. Nine red-hot shards per pull: two clean bursts end any fight inside a doorway, and a full hit blinds.', sponsor: ['DENPA MOBILE', '電波モバイル'], hype: 5,
    perks: [['close', 'POINT BLANK', 'Up to 126 damage inside 4 m, nothing past 14 m.'], ['flash', 'PRESS FLASH', '5+ shards blind the target for 0.8 s.'], ['eye', 'HOT SHRAPNEL', 'Every shard is its own pellet: aim the middle of the cone.']],
    syn: [['SHUTTER', 'Human', 'shutter'], ['UNIT 404', 'Robot']],
    calls: [[[0, 0.115, -0.3], '4-BULB FLASH BAR', 'フラッシュ'], [[0.05, 0, -0.36], 'SCRAP BARREL', '銃身'], [[-0.1, 0.1, -0.2], 'WIND-UP WHEEL', '巻き上げ']] },
  capsule: { cat: 'HEAVY', jp: 'カプセル・キャノン', serial: 'DA-SLG-100', stats: [5, 1, 4, 2], proj: ['HEAVY SLUG', '重弾', 'Rebar slug · 120 m/s · smoke trail · stagger'],
    desc: 'A gutted capsule machine on a steel pipe barrel. Crank a capsule of sheared rebar into the breech and punch it across the yard: two hits end the round, a miss leaves you cranking.', sponsor: ['KABOOM NOODLE', 'カブーム麺'], hype: 5,
    perks: [['bomb', 'REBAR SLUG', '82 body, 123 head. Falls off past 30 m.'], ['push', 'STAGGER', 'Every hit knocks the target back and freezes them for a beat.'], ['next', 'HAND CRANK', '1.1 s between shots. Make each one count.']],
    syn: [['PIXIE TAPE', 'Human', 'pixie'], ['GACHA GRAN', 'Human']],
    calls: [[[0, 0.13, -0.2], 'CAPSULE HOPPER', 'ホッパー'], [[0.1, 0.05, -0.2], 'CRANK', 'クランク'], [[0, 0, -0.55], 'PIPE BARREL', '砲口']] },
  rail: { cat: 'PRECISION', jp: 'サード・レール', serial: 'DA-RAIL-750', stats: [4, 2, 5, 1], proj: ['PRECISION RAIL', '電磁レール', 'Hitscan bolt · 50 m · pierces thin cover'],
    desc: 'A rail gun wound from a stolen subway third-rail coil. The coils glow for a heartbeat, then a white-cyan bolt crosses the whole yard and leaves its line hanging in the air.', sponsor: ['OMNIPARDON CORP', 'オムニパードン'], hype: 6,
    perks: [['bolt', 'PIERCE', 'Punches through one thin surface for 80% damage.'], ['eye', 'MUGSHOT', 'A hit marks the target through walls for 2 s.'], ['next', 'LONG SHOT', 'Hits from over 35 m spike viewer hype.']],
    syn: [['STATIC NANA', 'Human'], ['RIOT ROSE', 'Human']],
    calls: [[[0, 0.01, -0.62], 'COPPER WINDINGS', 'コイル'], [[0, 0.11, -0.15], 'CRACKED SCOPE', 'スコープ'], [[0, -0.12, -0.08], 'CAPACITOR PACK', 'コンデンサ']] },
  rifle: { cat: 'BALLISTIC', jp: 'ヤード・ライフル', serial: 'DA-AR-600', stats: [3, 4, 4, 1], proj: ['RIFLE ROUNDS', 'ライフル弾', 'Full-auto hitscan · 600 rpm · 60 m'],
    desc: 'Pieced together in the motor-pool from a pipe receiver and a guard-tower rail. Dependable, accurate, full-auto: hold the trigger and walk your rounds onto the target.', sponsor: ['NEKOCOLA', 'ネコーラ'], hype: 3,
    perks: [['close', 'ALL-ROUNDER', 'Full damage to 30 m, 60% at 60 m.'], ['eye', 'STEADY OPTIC', 'Aiming down sights cuts spread by 75%.'], ['bomb', 'BURST CONTROL', 'Spread grows while you hold; let go to reset.']],
    syn: [['RIOT ROSE', 'Human'], ['UNIT 404', 'Robot', 'unit404']],
    calls: [[[0, 0.11, -0.12], 'SALVAGED OPTIC', '照準'], [[0, -0.12, -0.24], '32-ROUND MAG', 'マガジン'], [[0, -0.02, 0.15], 'TAPED STOCK', 'ストック']] },
  smg: { cat: 'BALLISTIC', jp: 'セル・バザー', serial: 'DA-SMG-900', stats: [2, 5, 2, 3], proj: ['SMG ROUNDS', '短機関銃弾', 'Full-auto hitscan · 900 rpm · 12 m'],
    desc: 'An extinguisher valve, a sheet-steel box and a spring from the laundry press. It sprays 900 rounds a minute and turns every corridor into yours.', sponsor: ['DENPA MOBILE', '電波モバイル'], hype: 4,
    perks: [['next', 'BUZZ SAW', '900 rpm: the fastest trigger in the yard.'], ['push', 'RUN AND GUN', 'No movement penalty while firing.'], ['close', 'CLOSE QUARTERS', 'Falls to 45% damage past 30 m.']],
    syn: [['HAULER 9', 'Humanoid'], ['SHUTTER', 'Human', 'shutter']],
    calls: [[[0, 0.01, -0.36], 'COOLING SHROUD', '冷却'], [[0, -0.14, -0.1], 'STICK MAG', 'マガジン'], [[0, -0.02, 0.12], 'WIRE STOCK', 'ストック']] },
  plasma: { cat: 'ENERGY', jp: 'イオン・スピッター', serial: 'DA-ION-85', stats: [3, 4, 3, 2], proj: ['PLASMA BOLTS', 'プラズマ弾', 'Full-auto bolts · 85 m/s · tight spread'],
    desc: 'A prototype riot-suppression emitter stolen from the guard armory. It spits a stream of mint plasma bolts that barely spread, so the skill is leading your target.', sponsor: ['OMNIPARDON CORP', 'オムニパードン'], hype: 5,
    perks: [['bolt', 'PLASMA STREAM', 'Bolts travel 85 m/s: lead moving targets.'], ['eye', 'LASER STRAIGHT', 'The tightest full-auto spread in the yard.'], ['splash', 'SCORCH', 'Every bolt leaves a glowing burn on walls.']],
    syn: [['SHELLBACK', 'Humanoid', 'shellback'], ['UNIT 404', 'Robot', 'unit404']],
    calls: [[[0, 0.055, -0.2], 'ION CELL', 'セル'], [[0.04, 0, -0.52], 'EMITTER PRONGS', 'エミッター'], [[0, -0.08, -0.08], 'HEAT SINK', '放熱']] },
  jump: { cat: 'ELECTRIC', jp: 'ジャンプ・スタート', serial: 'DA-12V-404', stats: [2, 4, 2, 4], proj: ['ARC TETHER', '電撃テザー', 'Hold to latch · 12 m · 90 dmg/s · stun'],
    desc: 'Jumper clamps torn off the cell-block generator and wired to a car battery. Hold the trigger and a crackling filament latches on and keeps cooking until it breaks or overheats.', sponsor: ['OMNIPARDON CORP', 'オムニパードン'], hype: 4,
    perks: [['whip', 'LIVE WIRE', 'Once latched, the tether sticks through strafes.'], ['bolt', 'CLOSE THE CIRCUIT', '1.5 s of unbroken tether stuns for 0.6 s.'], ['cell', 'OVERHEAT', '3 s of heat, then a 1.5 s vent. Pillars break the line.']],
    syn: [['UNIT 404', 'Robot', 'unit404'], ['HAULER 9', 'Humanoid']],
    calls: [[[0.07, 0.02, -0.45], 'CLAMP JAWS', 'クランプ'], [[0, -0.07, 0], 'CAR BATTERY', 'バッテリー'], [[-0.07, -0.02, -0.15], 'COILED CABLE', 'ケーブル']] },
};
const GEAR_ORDER = ['rifle', 'smg', 'plasma', 'rail', 'capsule', 'slinger', 'splatter', 'flash', 'jump'];

// ---------- SIDEARMS (secondary slot) + MELEE ----------
// sidearms: a second gun you swap to with 1 / 2, X or the mouse wheel (own ammo, own sight); never in the primary list
const SIDE_ORDER = ['holdout', 'stitcher', 'sixer'];
WEAPONS.holdout = { name: 'HOLDOUT 9', mag: 12, reload: 1.3, gap: 0.17, side: true, hint: 'SEMI-AUTO PISTOL: one shot per pull, 24 body / 42 head. Light, accurate, quick to swap to.' };
WEAPONS.stitcher = { name: 'STITCHER', mag: 20, reload: 1.5, gap: 0.075, side: true, hint: 'MACHINE PISTOL: 800 rpm spray, 10 body / 15 head. Hose it up close.' };
WEAPONS.sixer = { name: 'SIX-BANGER', mag: 6, reload: 2.1, gap: 0.45, side: true, hint: 'HEAVY REVOLVER: one shot per pull, 46 body / 80 head. Slow, brutal, needs aim.' };
WEAPONS.holdout.model = (mk) => { // compact pistol: slide, frame, grip tape
  mk(new THREE.BoxGeometry(0.055, 0.06, 0.24), 0x3a3f4b, 0, 0.02, -0.17);
  mk(new THREE.BoxGeometry(0.05, 0.035, 0.2), 0x26262b, 0, -0.025, -0.16);
  const mag = mk(new THREE.BoxGeometry(0.045, 0.14, 0.06), 0x14101e, 0, -0.1, -0.06); mag.rotation.x = 0.2;
  mk(new THREE.BoxGeometry(0.06, 0.012, 0.03), 0xff5a1f, 0, 0.055, -0.27, { glow: true }); // front sight dot
  return { mag, tip: new THREE.Vector3(0, 0.02, -0.3) };
};
WEAPONS.stitcher.model = (mk) => { // boxy machine pistol with a forward grip
  mk(new THREE.BoxGeometry(0.06, 0.075, 0.26), 0x5a4a40, 0, 0.01, -0.17);
  mk(new THREE.CylinderGeometry(0.02, 0.02, 0.1, 8).rotateX(Math.PI / 2), 0x14101e, 0, 0.015, -0.34);
  const mag = mk(new THREE.BoxGeometry(0.04, 0.2, 0.05), 0x26262b, 0, -0.13, -0.08);
  mk(new THREE.BoxGeometry(0.035, 0.09, 0.04), 0x26262b, 0, -0.07, -0.24);
  mk(new THREE.BoxGeometry(0.065, 0.01, 0.2), 0xffb35a, 0, 0.05, -0.17, { glow: true });
  return { mag, tip: new THREE.Vector3(0, 0.015, -0.4) };
};
WEAPONS.sixer.model = (mk) => { // long-barrel revolver with a fat cylinder
  mk(new THREE.CylinderGeometry(0.022, 0.022, 0.26, 10).rotateX(Math.PI / 2), 0x9aa3ad, 0, 0.02, -0.25);
  const mag = mk(new THREE.CylinderGeometry(0.045, 0.045, 0.08, 12).rotateX(Math.PI / 2), 0x3a3f4b, 0, 0.0, -0.1);
  mk(new THREE.BoxGeometry(0.045, 0.13, 0.06), 0x5a3a2a, 0, -0.08, -0.01).rotation.x = 0.35;
  mk(new THREE.BoxGeometry(0.05, 0.03, 0.14), 0x26262b, 0, 0.04, -0.12);
  return { mag, tip: new THREE.Vector3(0, 0.02, -0.39) };
};
Object.assign(AUTO_GUNS, {
  holdout: { body: 24, head: 42, range: 45, fall: [20, 45, 0.6], hip: 0.01, ads: 0.003, move: 0.006, bloom: 0.006, bloomMax: 0.02, col: 0xff8a4a, snd: 'rifle', semi: true },
  stitcher: { body: 10, head: 15, range: 28, fall: [10, 25, 0.45], hip: 0.03, ads: 0.016, move: 0.006, bloom: 0.004, bloomMax: 0.05, col: 0xffb35a, snd: 'smg' },
  sixer: { body: 46, head: 80, range: 50, fall: [25, 50, 0.65], hip: 0.02, ads: 0.002, move: 0.01, bloom: 0.02, bloomMax: 0.03, col: 0xffd27a, snd: 'rifle', semi: true },
});
Object.assign(HANDLING, { holdout: { kick: 0.02, shake: 0.03, move: 1 }, stitcher: { kick: 0.007, shake: 0.016, move: 1 }, sixer: { kick: 0.06, shake: 0.1, move: 0.95 } });
Object.assign(PLAYER_REACH, { holdout: 'mid', stitcher: 'close', sixer: 'mid' });
const sideGear = (cat, serial, stats, proj, desc, perks) => ({ cat, jp: '', serial, stats, proj, desc, sponsor: ['YARD ISSUE', ''], hype: 2, perks, syn: [], calls: [] });
Object.assign(GEAR, {
  holdout: sideGear('BALLISTIC', 'DA-P9-12', [3, 3, 3, 5], ['9MM', '', 'Semi-auto hitscan · one shot per pull'], 'A guard\'s holdout pistol with the serial filed off. Light enough to draw mid-sprint.', [['next', 'QUICK DRAW', 'Fastest swap in the yard.'], ['eye', 'STEADY', 'Tight spread when aiming.']]),
  stitcher: sideGear('BALLISTIC', 'DA-MP-800', [2, 5, 1, 4], ['9MM', '', 'Full-auto hitscan · 800 rpm · 10 m'], 'Two pistols welded into one angry box. It stitches anything inside ten metres.', [['next', 'STITCH', '800 rpm sidearm.'], ['close', 'SHORT LEASH', 'Falls off fast past 10 m.']]),
  sixer: sideGear('HEAVY', 'DA-RV-6', [5, 1, 4, 2], ['.50 SLUG', '', 'Semi-auto hitscan · 46 body / 80 head'], 'A six-shot hand cannon from the evidence locker. Every pull is a decision.', [['bomb', 'HAND CANNON', 'Two body shots nearly drop anyone.'], ['eye', 'DEADEYE', 'Near-zero spread aiming.']]),
});
Object.assign(ICON, {
  holdout: '<rect x="14" y="16" width="32" height="9"/><rect x="18" y="25" width="9" height="16" class="a"/>',
  stitcher: '<rect x="12" y="16" width="34" height="11"/><rect x="22" y="27" width="7" height="16" class="a"/><rect x="38" y="27" width="5" height="9"/>',
  sixer: '<rect x="18" y="17" width="34" height="5"/><circle cx="20" cy="22" r="6"/><rect x="10" y="24" width="8" height="16" class="a"/>',
});
let sidearmId = 'holdout';
try { const v = localStorage.getItem('deadair.sidearm'); if (WEAPONS[v]?.side) sidearmId = v; } catch (e) { /* storage unavailable */ }
function setSidearm(id) { if (!WEAPONS[id]?.side) return; sidearmId = id; try { localStorage.setItem('deadair.sidearm', id); } catch (e) { /* storage unavailable */ } }
function swapWeapon(to) { // 1 / 2 / X / wheel: primary <-> sidearm, each keeps its own ammo
  if (match.state === 'menu' || MODE().gungame || player.hp <= 0 || player.meleeSwing > 0) return;
  const cur = player.slot || 'primary'; to = to || (cur === 'primary' ? 'secondary' : 'primary'); if (to === cur) return;
  if (cur === 'primary') player.primary = wid();
  (player.stash || (player.stash = {}))[cur] = player.ammo;
  player.slot = to; weaponId = to === 'primary' ? player.primary : sidearmId;
  buildViewGun(); player.swapT = SWAP_T; player.ammo = player.stash[to] ?? magSize(); player.reload = 0; player.cd = 0.28; player.bloom = 0; player.railCharge = 0; player.tether = 0;
  sfx('crank', 0.5); updateHud();
}
// weapon swap animation: the new gun swings up from below the screen, muzzle first dipped, then settles
const SWAP_T = 0.32;
function applySwapPose(dt) {
  if (!(player.swapT > 0)) return;
  player.swapT = Math.max(0, player.swapT - dt);
  const k = player.swapT / SWAP_T, e = k * k * (3 - 2 * k), over = Math.sin((1 - k) * Math.PI) * 0.15 * (1 - k); // eased, with a tiny settle at the end
  viewGun.position.y -= 0.3 * e; viewGun.position.x += 0.06 * e;
  viewGun.rotation.x -= 0.95 * e - over * 0.3; viewGun.rotation.z += 0.45 * e;
}
function restorePrimary() { // matches always start, and menus always show, the primary
  if (player.slot === 'secondary' && player.primary) { weaponId = player.primary; buildViewGun(); }
  player.slot = 'primary'; player.stash = {}; player.primary = wid();
}
addEventListener('wheel', (e) => { if (match.state === 'playing' && !paused && Math.abs(e.deltaY) > 20 && performance.now() - (player.wheelT || 0) > 250) { player.wheelT = performance.now(); swapWeapon(); } }, { passive: true });
// melee: F (or the touch HIT button) swings the convict's melee weapon; always ready, no ammo
const MELEE_ORDER = ['pipe', 'shiv', 'chain', 'baton'];
const MELEE = {
  pipe: { name: 'LEAD PIPE', desc: 'Heavy swing, big hit, slow recovery', dmg: 60, range: 2.3, cd: 0.75, arc: 0.7, col: 0x9aa3ad },
  shiv: { name: 'CELL SHIV', desc: 'Quick stab, double damage from behind', dmg: 38, range: 1.9, cd: 0.4, arc: 0.75, back: 2, col: 0xd8d2c2 },
  chain: { name: 'BIKE CHAIN', desc: 'Longest reach, wide arc', dmg: 45, range: 3, cd: 0.7, arc: 0.5, col: 0x6a707c },
  baton: { name: 'SHOCK BATON', desc: 'Zaps and stuns the rival for 0.8 s', dmg: 32, range: 2.3, cd: 0.6, arc: 0.7, stun: 0.8, col: 0x2bf0ff },
};
let meleeId = 'pipe';
try { const v = localStorage.getItem('deadair.melee'); if (MELEE[v]) meleeId = v; } catch (e) { /* storage unavailable */ }
function setMelee(id) { if (!MELEE[id]) return; meleeId = id; buildViewMelee(); try { localStorage.setItem('deadair.melee', id); } catch (e) { /* storage unavailable */ } }
const viewMelee = new THREE.Group(); viewMelee.visible = false; camera.add(viewMelee);
// first-person STIM jab: left fist brings the injector up into view, then punches it down into the thigh; the gun dips out of the way
const viewStim = new THREE.Group(); viewStim.visible = false; camera.add(viewStim);
{ const fist = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.08, 0.09), toon(0x1a1820)); outline(fist, 0.006); viewStim.add(fist);
  const sy = stimProp(2.4); sy.position.set(0, 0.1, 0.005); viewStim.add(sy); viewStim.userData.sy = sy; }
function updateViewStim() {
  const k = healK(player.stimJab), on = k > 0 && !thirdPerson && player.hp > 0; viewStim.visible = on; if (!on) return;
  const ss = (a, b) => { const x = Math.min(1, Math.max(0, (k - a) / (b - a))); return x * x * (3 - 2 * x); };
  const up = ss(0, 0.3), stab = ss(0.34, 0.48), out = ss(0.82, 1);
  viewStim.position.set(-0.24 + 0.1 * up, -0.5 + 0.36 * up - 0.3 * stab - 0.2 * out, -0.42 + 0.06 * stab);
  viewStim.rotation.set(0.25 * up - 0.5 * stab, 0, -0.4 + 0.3 * up);
  viewStim.userData.sy.userData.fluid.scale.y = Math.max(0.05, 1 - ss(0.45, 0.8));
  const dip = Math.sin(Math.min(1, k * 1.2) * Math.PI); viewGun.position.y -= 0.1 * dip; viewGun.rotation.z += 0.35 * dip;
}
function buildViewMelee() {
  viewMelee.clear(); const M = MELEE[meleeId], mk = (geo, col, x, y, z, glow) => { const m = new THREE.Mesh(geo, glow ? new THREE.MeshBasicMaterial({ color: col }) : toon(col)); m.position.set(x, y, z); outline(m, 0.006); viewMelee.add(m); return m; };
  mk(new THREE.CylinderGeometry(0.022, 0.025, 0.14, 8), 0x26262b, 0, -0.05, 0); // grip
  if (meleeId === 'pipe') { mk(new THREE.CylinderGeometry(0.024, 0.024, 0.55, 10), M.col, 0, 0.3, 0); mk(new THREE.CylinderGeometry(0.035, 0.035, 0.06, 10), 0x5a5f6b, 0, 0.57, 0); }
  else if (meleeId === 'shiv') { const b = mk(new THREE.ConeGeometry(0.03, 0.26, 4), M.col, 0, 0.15, 0); b.scale.z = 0.3; mk(new THREE.BoxGeometry(0.03, 0.02, 0.05), 0xffe03a, 0, 0.02, 0); }
  else if (meleeId === 'chain') { for (let i = 0; i < 9; i++) { const l = mk(new THREE.TorusGeometry(0.025, 0.008, 4, 8), M.col, 0, 0.04 + i * 0.045, 0); l.rotation.y = i % 2 ? Math.PI / 2 : 0; } }
  else { mk(new THREE.CylinderGeometry(0.026, 0.026, 0.45, 10), 0x14101e, 0, 0.25, 0); mk(new THREE.CylinderGeometry(0.03, 0.03, 0.07, 10), M.col, 0, 0.5, 0, true); }
  viewMelee.position.set(0.22, -0.2, -0.35); viewMelee.scale.setScalar(0.8);
}
function meleeAttack() {
  if (RACE() || !canShoot() || match.state !== 'playing' || player.hp <= 0 || player.meleeT > 0 || player.stimJab > 0) return;
  const M = MELEE[meleeId]; player.meleeT = M.cd; player.meleeSwing = 0.26; player.reload = 0; player.cd = Math.max(player.cd, 0.32); player.mouseDown = false;
  sfx('slide', 0.8);
  const fwd = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw)), eye = new THREE.Vector3(player.pos.x, player.pos.y + player.eye, player.pos.z).add(leanOff());
  if (SW()) { const d = swarmNearest(eye.clone().addScaledVector(fwd, M.range * 0.6), M.range * 0.8); if (d) { droneDamage(d, M.dmg, false, d.pos.clone(), fwd); hitSparks(d.pos, fwd, 8); sfx('clang', 0.8); } return; }
  if (TM()) { const u = squadNearest(eye.clone().addScaledVector(fwd, M.range * 0.6), M.range * 0.8); if (u) { const c = sqEye(u.pos, 1.2); squadDamage(u, M.dmg * (M.back && fwd.dot(new THREE.Vector3(Math.sin(u.yaw), 0, Math.cos(u.yaw))) > 0.3 ? M.back : 1), false, c, fwd); if (M.stun) u.stun = M.stun; sfx('clang', 0.8); } return; }
  if (bot.dead) return;
  const c = botCenter().add(botLeanOff(0.75)), to = c.clone().sub(eye), flat = new THREE.Vector3(to.x, 0, to.z), dist = flat.length();
  const facing = fwd.dot(flat.clone().normalize());
  if (dist < M.range + 2.5 && facing > 0.6 && dist > M.range * 0.6) player.vel.addScaledVector(fwd, 6); // lunge in
  if (dist > M.range + 0.5 || facing < M.arc || Math.abs(to.y) > 1.7 || blocked(eye, c)) return;
  const bf = new THREE.Vector3(Math.sin(bot.yaw), 0, Math.cos(bot.yaw)), behind = bf.dot(flat.clone().normalize()) > 0.3; // bot faces away from you
  const dmg = M.dmg * (behind && M.back ? M.back : 1);
  stats.you.hits++; stats.you.shots++;
  damageBot(dmg, false, c, fwd); hitSparks(c, fwd, 10); sfx('clang', 1); addShake(0.08); hitStop = Math.max(hitStop, 0.05);
  if (M.stun && !bot.dead) { bot.stun = Math.max(bot.stun || 0, M.stun); bot.seeTime = 0; }
  if (!bot.dead) bot.kb = fwd.clone().multiplyScalar(5);
  if (behind && M.back) beatPop('BACKSTAB');
}
buildViewMelee();
function updateMelee(dt) {
  player.meleeT = Math.max(0, (player.meleeT || 0) - dt);
  const s = player.meleeSwing || 0; player.meleeSwing = Math.max(0, s - dt);
  const on = s > 0 && !thirdPerson; viewMelee.visible = on;
  if (on) { const k = 1 - s / 0.26; viewMelee.rotation.set(-0.4 - 1.6 * k, 0.2, 0.9 - 1.8 * k); viewMelee.position.set(0.25 - 0.35 * k, -0.18 + 0.05 * Math.sin(k * Math.PI), -0.4); viewGun.position.y -= 0.12 * Math.sin(k * Math.PI); }
}
const STAT_NAMES = ['DAMAGE', 'FIRE RATE', 'RANGE', 'HANDLING'];
const lo = { sel: 0, open: false, rdr: null, scene: null, cam: null, holder: null, model: null, spring: 0, t: 0, labels: [] };
function svg(inner, vb = '0 0 64 40') { return `<svg viewBox="${vb}" aria-hidden="true">${inner}</svg>`; }
function buildLoadoutList() {
  $('loList').innerHTML = GEAR_ORDER.map((id, i) => {
    const g = GEAR[id];
    return `<button class="lo-card" data-i="${i}" style="--c:${CAT_COLOR[g.cat]};--tilt:${i % 2 ? 2.5 : -2}deg">
      <span class="lo-icon">${svg(ICON[id])}</span>
      <span class="lo-cname">${WEAPONS[id].name}<small>${g.jp}</small></span>
      <span class="lo-cat">${g.cat}</span><span class="lo-stamp-mini ${g.sponsor ? '' : 'cb'}">${g.custom ? 'HOMEMADE' : g.sponsor ? 'SPONSORED' : 'CONTRABAND'}</span>${edOn() ? edX('g:' + id) : ''}</button>`;
  }).join('');
  $('loList').querySelectorAll('.lo-card').forEach((b) => b.onclick = () => selectGear(+b.dataset.i));
  if (edOn()) edWire($('loList'));
}
function selectGear(i, quiet = false) {
  lo.sel = (i + GEAR_ORDER.length) % GEAR_ORDER.length;
  const id = GEAR_ORDER[lo.sel], g = GEAR[id], w = WEAPONS[id], acc = CAT_COLOR[g.cat];
  const root = $('loadout'); root.style.setProperty('--acc', acc);
  root.querySelectorAll('.lo-card').forEach((c, k) => { c.classList.toggle('on', k === lo.sel); if (k === lo.sel) { c.classList.remove('slam'); void c.offsetWidth; c.classList.add('slam'); c.scrollIntoView({ block: 'nearest' }); } });
  $('loName').innerHTML = `${w.name}<small>${g.jp}</small>`;
  $('loTag').textContent = `${g.cat} // ${g.serial}`;
  $('loSponsor').innerHTML = g.sponsor ? `SPONSORED BY<b>${g.sponsor[0]}</b><small>${g.sponsor[1]}</small>` : `HOMEMADE<b>CELL BLOCK</b><small>自作</small>`;
  document.body.classList.toggle('wcustom', !!w.custom);
  $('loSponsor').classList.remove('pop'); void $('loSponsor').offsetWidth; $('loSponsor').classList.add('pop');
  $('loStamp').classList.remove('on');
  $('loSerial').textContent = g.serial;
  // stats: chunky segmented bars, filled one segment at a time
  $('loStats').innerHTML = `<h3>SPEC SHEET <small>性能</small></h3>` + STAT_NAMES.map((n, k) =>
    `<div class="lo-stat"><span>${n}</span><span class="lo-bar">${[0, 1, 2, 3, 4].map((s) => `<i class="${s < g.stats[k] ? 'f' : ''}" style="transition-delay:${s * 35 + k * 40}ms"></i>`).join('')}</span></div>`).join('') +
    `<div class="lo-stat lo-hype"><span>CROWD HYPE RATING</span><span class="lo-stars">${[0, 1, 2, 3, 4, 5].map((s) => `<i class="${s < g.hype ? 'f' : ''}" style="transition-delay:${200 + s * 45}ms">★</i>`).join('')}</span></div>` +
    `<p class="lo-desc">${g.desc}</p>`;
  requestAnimationFrame(() => $('loStats').querySelectorAll('.lo-bar i.f, .lo-stars i.f').forEach((s) => s.classList.add('on')));
  // perks as sticker badges + synergy by character category
  const sig = g.syn.find((s) => s[2]);
  const synOn = g.syn.some((x) => x[2] === fighterId) || g.syn.some((x) => x[1] === F().kind);
  $('loPerks').innerHTML = `<h3>PERKS & SYNERGY <small>特典</small></h3><div class="lo-badges ${synOn ? 'syn' : ''}">` + g.perks.map(([ic, name, txt], k) =>
    `<div class="lo-badge" style="--d:${k * 80}ms;--r:${[-4, 3, -2][k]}deg"><span class="lo-picon">${svg(PERK_ICON[ic], '0 0 36 36')}</span><b>${name}</b><span>${txt}</span></div>`).join('') + `</div>` +
    `<div class="lo-syn">${['Human', 'Humanoid', 'Robot'].map((kind) => {
      const who = g.syn.filter((s) => s[1] === kind);
      return `<div class="lo-kind ${who.length ? 'yes' : ''} ${kind === F().kind ? 'mine' : ''}" style="--k:${KIND_COLOR[kind]}"><em>${kind.toUpperCase()}</em>${who.length ? who.map((s) => `<span class="${s[2] === fighterId ? 'me' : ''}">${s[0]}${s[2] ? '' : ' <i>SOON</i>'}</span>`).join('') : '<span class="none">—</span>'}</div>`;
    }).join('')}</div>` +
    `<p class="lo-sig">${sig && sig[2] === fighterId ? `★ SIGNATURE SYNERGY: ${sig[0]} deals +10% with this` : g.syn.some((x) => x[1] === F().kind) ? `★ ${F().kind.toUpperCase()} SYNERGY: +5% damage for ${F().name}` : sig ? `Signature: ${sig[0]} (+10%) · ${g.syn.map((x) => x[1]).filter((v, i, a) => a.indexOf(v) === i).join(' / ')} convicts get +5%` : 'No synergy for this convict'}</p>`;
  // 3D preview model
  setPreviewModel(id); setPreviewFx(id);
  // callout labels
  $('loLabels').innerHTML = g.calls.map(([, en, jp], k) => `<div class="lo-call ${k % 2 ? 'r' : 'l'}" style="top:${18 + k * 27}%">${en}<small>${jp}</small></div>`).join('');
  if (!quiet) { if (LO_LINE[id]) wardenSay(LO_LINE[id], { urgent: true }); uiSound('scratch'); setTimeout(() => uiSound('click'), 90); root.classList.remove('shake'); void root.offsetWidth; root.classList.add('shake'); }
}
function setPreviewModel(id) {
  if (!lo.scene) return;
  if (lo.model) lo.holder.remove(lo.model);
  const grp = new THREE.Group();
  const built = WEAPONS[id].model((geo, col, x, y, z, o = {}) => {
    const m = new THREE.Mesh(geo, o.glass ? new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthWrite: false }) : charMat(col, 0xffffff));
    m.position.set(x, y, z); if (!o.glass) outline(m, 0.008); grp.add(m); return m;
  });
  if (built.capsule) built.capsule.material = charMat(0xff8a1f, 0xffffff);
  const box = new THREE.Box3().setFromObject(grp), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  grp.position.sub(c); lo.model = new THREE.Group(); lo.model.add(grp); lo.model.userData.inner = grp;
  lo.model.userData.scale = 0.75 / Math.max(size.x, size.y, size.z);
  lo.holder.add(lo.model); lo.spring = 0; lo.springV = 0;
}
// ---- Loadout: looping live preview of each weapon's projectile + VFX ----
const PV_COL = { holdout: 0xff8a4a, stitcher: 0xffb35a, sixer: 0xffd27a, rifle: 0xffd27a, smg: 0xffb35a, plasma: 0x7dffc4, slinger: 0xff3d8b, splatter: 0xc6ff2e, flash: 0xff5a1f, capsule: 0xffb070, rail: 0x2bf0ff, jump: 0xffe03a };
const bm = (c, o = 1, extra = {}) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, side: THREE.DoubleSide, ...extra });
function buildPreviewFx(id) {
  const g = new THREE.Group(), col = PV_COL[id], X0 = -0.6, X1 = 0.5, Y = -0.14;
  const add = (m) => { g.add(m); return m; };
  const target = add(new THREE.Mesh(new THREE.RingGeometry(0.05, 0.07, 20), bm(0xffffff, 0.5))); target.position.set(X1, Y, 0);
  let tick;
  if (id === 'jump') {
    const ln = [0xffe03a, 0xffffff].map((c) => add(new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: c, transparent: true }))));
    const a = new THREE.Vector3(X0, Y, 0), b = new THREE.Vector3(X1, Y, 0);
    tick = (t) => { const on = (t % 2.2) < 1.6; ln.forEach((l, i) => { l.visible = on; if (on) l.geometry.setFromPoints(jag(a, b, 14, i ? 0.03 : 0.08)); }); target.material.color.setHex(on ? col : 0xffffff); };
  } else if (id === 'capsule') {
    const slug = add(new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 8).rotateZ(Math.PI / 2), bm(0xffb070)));
    const puffs = [...Array(10)].map(() => add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.03, 0), bm(0x6a6470, 0.6))));
    const spark = add(new THREE.Mesh(starShape(7, 0.09, 0.04), bm(0xffffff)));
    tick = (t) => { const k = (t % 1.2) / 0.18, x = X0 + (X1 - X0) * Math.min(1, k); slug.visible = k < 1; slug.position.set(x, Y, 0);
      puffs.forEach((p, i) => { const px = x - i * 0.06; p.visible = px > X0 && k < 2.2; p.position.set(px, Y + i * 0.006, 0); p.scale.setScalar(1 + i * 0.25 + Math.max(0, k - 1) * 2); p.material.opacity = 0.55 * (1 - i / 10) * Math.max(0, 1 - Math.max(0, k - 1)); });
      spark.visible = k >= 1 && k < 1.5; spark.position.set(X1, Y, 0); spark.scale.setScalar(1 + (k - 1) * 3); spark.rotation.z = t * 5; };
  } else if (id === 'slinger') {
    const orb = add(new THREE.Group()); orb.add(new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), bm(0xffffff)), new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), bm(col, 0.55)));
    const r = add(new THREE.Mesh(new THREE.RingGeometry(0.06, 0.07, 24), bm(0x0a0616))); orb.add(r);
    const shock = add(new THREE.Mesh(new THREE.RingGeometry(0.06, 0.08, 28), bm(col)));
    tick = (t) => { const k = (t % 1.6) / 1.2, x = X0 + (X1 - X0) * Math.min(1, k); // zigzag ricochet between two rails
      const tri = Math.abs(((k * 3) % 2) - 1); orb.visible = k < 1; orb.position.set(x, Y - 0.12 + tri * 0.24, 0); orb.scale.setScalar(1 + Math.sin(t * 22) * 0.15);
      shock.visible = k >= 1; shock.position.set(X1, orb.position.y, 0); shock.scale.setScalar(1 + (k - 1) * 12); shock.material.opacity = Math.max(0, 1 - (k - 1) * 3); };
  } else if (id === 'splatter') {
    const glob = add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.04, 1), bm(col)));
    const pud = add(new THREE.Mesh(new THREE.CircleGeometry(0.12, 14), bm(col, 0.7))); pud.rotation.x = -Math.PI / 2 + 0.35;
    const bub = [...Array(5)].map(() => add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.014, 0), bm(col))));
    tick = (t) => { const k = (t % 2) / 0.7, u = Math.min(1, k); glob.visible = k < 1; glob.position.set(X0 + (X1 - X0) * u, Y + 0.05 + Math.sin(u * Math.PI) * 0.3 - u * 0.12, 0);
      pud.visible = k >= 1; pud.position.set(X1, Y - 0.08, 0); pud.scale.setScalar(Math.min(1, (k - 1) * 4)); pud.material.opacity = 0.5 + Math.sin(t * 9) * 0.2;
      bub.forEach((b, i) => { const ph = (t * 1.4 + i / 5) % 1; b.visible = k >= 1.1; b.position.set(X1 + (i - 2) * 0.04, Y - 0.08 + ph * 0.15, 0); b.material.opacity = 1 - ph; }); };
  } else if (AUTO_GUNS[id] && !AUTO_GUNS[id].beam) { // a stream of rounds / bolts hitting the target
    const n = 6, rounds = [...Array(n)].map(() => add(new THREE.Mesh(id === 'plasma' || AUTO_GUNS[id].bolt ? new THREE.SphereGeometry(0.018, 8, 6) : new THREE.PlaneGeometry(0.09, 0.008), bm(col))));
    const flare = add(new THREE.Mesh(starShape(6, 0.05, 0.02), bm(0xffffff)));
    const rate = WEAPONS[id].custom ? Math.max(0.07, Math.min(0.4, WEAPONS[id].gap)) : id === 'smg' ? 0.066 : id === 'plasma' ? 0.085 : 0.1, travel = id === 'plasma' || AUTO_GUNS[id].bolt ? 0.22 : 0.08;
    tick = (t) => { rounds.forEach((r, i) => { const k = ((t - i * rate) % (rate * n)) / travel; r.visible = k >= 0 && k < 1; r.position.set(X0 + (X1 - X0) * k, Y + (Math.sin(i * 7) * 0.015), 0); });
      const ph = (t % rate) / rate; flare.visible = ph < 0.4; flare.position.set(X1, Y, 0); flare.rotation.z = t * 20; target.material.color.setHex(ph < 0.5 ? col : 0xffffff); };
  } else if (id === 'rail' || AUTO_GUNS[id]?.beam) { // coil glow, instant bolt, afterimage hangs then fades
    const glow = add(new THREE.Mesh(new THREE.CircleGeometry(0.04, 16), bm(0x9ff8ff)));
    const core = add(new THREE.Mesh(new THREE.PlaneGeometry(X1 - X0, 0.006), bm(0xffffff))), sheath = add(new THREE.Mesh(new THREE.PlaneGeometry(X1 - X0, 0.026), bm(col, 0.6)));
    const flare = add(new THREE.Mesh(starShape(8, 0.1, 0.035), bm(0x9ff8ff)));
    for (const m of [core, sheath]) m.position.set((X0 + X1) / 2, Y, 0);
    tick = (t) => { const k = t % 1.4; glow.position.set(X0, Y, 0); glow.visible = k < 0.3; glow.scale.setScalar(0.5 + k * 3);
      const on = k >= 0.3 && k < 0.75, f = on ? 1 - (k - 0.3) / 0.45 : 0; core.visible = sheath.visible = on; core.material.opacity = f; sheath.material.opacity = 0.6 * f;
      flare.visible = k >= 0.3 && k < 0.45; flare.position.set(X1, Y, 0); flare.scale.setScalar(1 + (k - 0.3) * 8); target.material.color.setHex(on ? col : 0xffffff); };
  } else { // flak
    const sh = [...Array(9)].map((_, i) => add(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.008, 0.008), bm(i % 3 ? col : 0xffe0a0))));
    const fl = add(new THREE.Mesh(starShape(8, 0.1, 0.04), bm(0xff8a3a)));
    tick = (t) => { const k = (t % 1.1) / 0.3; fl.visible = k < 0.4; fl.position.set(X0, Y, 0); fl.scale.setScalar(1 + k * 2);
      sh.forEach((s, i) => { const a = (i - 4) * 0.05, d = Math.min(k, 1.4) * 0.75; s.visible = k < 1.4; s.position.set(X0 + Math.cos(a) * d, Y + Math.sin(a) * d, 0); s.rotation.z = a; s.material.opacity = Math.max(0, 1.4 - k); }); };
  }
  g.traverse((o) => { if (o.material) { o.material.depthTest = false; o.renderOrder = 10; } });
  return { g, tick };
}
function setPreviewFx(id) {
  if (lo.pv) { lo.scene.remove(lo.pv.g); lo.pv.g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); }
  lo.pv = buildPreviewFx(id); lo.scene.add(lo.pv.g);
  const p = GEAR[id].proj, el = $('loPType');
  el.innerHTML = `<em>PROJECTILE</em><b>${p[0]}</b><small>${p[1]}</small><span>${p[2]}</span>`;
  el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
}
function initPreview() {
  const canvas = $('loCanvas');
  lo.rdr = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  lo.rdr.setPixelRatio(Math.min(devicePixelRatio, 2));
  lo.scene = new THREE.Scene();
  lo.scene.add(new THREE.AmbientLight(0xffffff, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(1.5, 2, 2); lo.scene.add(key);
  lo.cam = new THREE.PerspectiveCamera(32, 1, 0.01, 20); lo.cam.position.set(0, 0.35, 1.6); lo.cam.lookAt(0, 0, 0);
  lo.holder = new THREE.Group(); lo.holder.position.y = 0.12; lo.scene.add(lo.holder);
}
function sizePreview() {
  const c = $('loCanvas'), w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return;
  lo.rdr.setSize(w, h, false); lo.cam.aspect = w / h; lo.cam.updateProjectionMatrix();
}
const _lv = new THREE.Vector3();
function loTick() {
  if (!lo.open) return;
  requestAnimationFrame(loTick);
  const dt = 1 / 60; lo.t += dt;
  if (lo.model) {
    // spring-loaded slam in: overshoots and settles
    lo.springV += (1 - lo.spring) * 260 * dt; lo.springV *= Math.exp(-14 * dt); lo.spring += lo.springV * dt;
    lo.model.scale.setScalar(lo.model.userData.scale * Math.max(0.01, lo.spring));
    lo.holder.rotation.y = lo.t * 0.6 + Math.sin(lo.t * Math.PI * BPM / 60) * 0.03; // turntable, nodding to the beat
    lo.holder.rotation.x = 0.15;
  }
  if (lo.pv) lo.pv.tick(lo.t);
  lo.rdr.render(lo.scene, lo.cam);
  // callout lines: from each label to its anchor on the spinning model
  const g = GEAR[GEAR_ORDER[lo.sel]], box = $('loPreview').getBoundingClientRect(), cv = $('loCanvas').getBoundingClientRect();
  const labels = $('loLabels').children; let lines = '';
  g.calls.forEach(([a], k) => {
    if (!lo.model || !labels[k]) return;
    _lv.set(...a); lo.model.userData.inner.localToWorld(_lv); _lv.project(lo.cam);
    const ax = cv.left - box.left + (_lv.x + 1) / 2 * cv.width, ay = cv.top - box.top + (1 - _lv.y) / 2 * cv.height;
    const lr = labels[k].getBoundingClientRect(), right = k % 2;
    const lx = (right ? lr.left : lr.right) - box.left, ly = lr.top - box.top + lr.height / 2;
    const ex = lx + (right ? -18 : 18);
    lines += `<polyline points="${lx},${ly} ${ex},${ly} ${ax},${ay}"/><circle cx="${ax}" cy="${ay}" r="4"/>`;
  });
  $('loCallouts').innerHTML = lines;
}
function openLoadout() {
  if (!lo.rdr) initPreview();
  buildLoadoutList(); // rebuilt each time: saved junk guns come and go
  hud.menu.classList.add('hidden'); $('loadout').classList.remove('hidden');
  $('loBug').textContent = `● LIVE // MODE: ${MODES[modeId].name}`;
  $('loBug').style.setProperty('--c', MODES[modeId].color);
  renderConvicts();
  lo.open = true; sizePreview();
  selectGear(Math.max(0, GEAR_ORDER.indexOf(wid())), true); uiSound('click');
  loTick();
}
function renderConvicts() {
  const f = F();
  $('loConvicts').innerHTML = ['Human', 'Humanoid', 'Robot'].map((kind) => `<div class="cv-group" style="--k:${KIND_COLOR[kind]}"><em>${kind.toUpperCase()}</em>` +
    Object.entries(FIGHTERS).filter(([, x]) => x.kind === kind).map(([id, x]) => `<button class="cv ${id === fighterId ? 'on' : ''}" data-id="${id}"><span class="sw">${x.css.map((c) => `<i style="background:${c}"></i>`).join('')}</span>${x.name}<small>#${x.inmate}</small></button>`).join('') + `</div>`).join('');
  $('loConvicts').querySelectorAll('.cv').forEach((b) => b.onclick = () => { setFighter(b.dataset.id); uiSound('click'); renderConvicts(); selectGear(lo.sel, true); });
  const [pn, pt] = PASSIVE[f.kind];
  $('loFighter').innerHTML = `<span class="lo-id">INMATE #${f.inmate}</span><b>${f.name}</b><span class="lo-class" style="background:${KIND_COLOR[f.kind]}">${f.kind.toUpperCase()}</span>` +
    `<span class="lo-crime"><em>CRIME</em>${f.crime}</span><span class="lo-crime"><em class="ps">PASSIVE</em>${pn}: ${pt}${f.crimeId ? ` · ${CRIMES[f.crimeId].perk}: ${CRIMES[f.crimeId].text}` : ''}</span>`;
}
function closeLoadout(toMenu = true) {
  lo.open = false; $('loadout').classList.add('hidden'); if (toMenu) openCreator();
}
$('loBack').onclick = () => { uiSound('click'); channelSwitch(() => { closeLoadout(false); showLobby(); }); };
$('loEquip').onclick = () => { // LOCK IN // GO LIVE
  if (lo.browse) return;
  if (lo.locking) return; lo.locking = true;
  setWeapon(GEAR_ORDER[lo.sel]); uiSound('click');
  { const e = fighterId === 'custom' && roster.find((x) => x.id === rosterSlot); if (e && e.w !== wid()) { e.w = wid(); rosterStore(); } } // remember the preferred weapon sfx('rack', 1.2); setTimeout(() => sfx('boom', 1.2), 120);
  $('loStamp').classList.remove('on'); void $('loStamp').offsetWidth; $('loStamp').classList.add('on');
  $('loEquip').classList.remove('slam'); void $('loEquip').offsetWidth; $('loEquip').classList.add('slam');
  lo.locking = false; closeLoadout(false); showLobby();
};
addEventListener('keydown', (e) => {
  if (!lo.open) return;
  if (e.code === 'ArrowDown' || e.code === 'ArrowRight' || e.code === 'KeyS') { e.preventDefault(); selectGear(lo.sel + 1); }
  if (e.code === 'ArrowUp' || e.code === 'ArrowLeft' || e.code === 'KeyW') { e.preventDefault(); selectGear(lo.sel - 1); }
  if (e.code === 'Enter') $('loEquip').click();
  if (e.code === 'Escape') $('loBack').click();
});
addEventListener('resize', () => { if (lo.open) sizePreview(); });

// ---------- ARMOR VESTS: pickup shields (1v1 and wave modes, offline) ----------
// Two vest spots per map, mirrored between the spawns. A vest gives 50 shield on top of health; shield soaks damage first
// and cracks with a glassy break sound. The convict wears the vest while any shield is left. Respawns 30 s after pickup.
const VEST = { shield: 50, respawn: 30, first: 8, col: 0x2bb8ff };
const vests = [];
const vestOn = () => !NET.on && !SW() && !TM();
function vestModel(scale = 1) { // chunky plate carrier: dark olive panels, blue accent strip, shoulder straps
  const g = new THREE.Group(), M = (c) => toon(c);
  const front = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.1), M(0x3c4430)); front.position.set(0, 0, 0.15); outline(front, 0.015); g.add(front);
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.1), M(0x3c4430)); back.position.set(0, 0, -0.15); outline(back, 0.015); g.add(back);
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.32, 0.26), M(0x2a3022)); side.position.set(sx * 0.22, -0.07, 0); g.add(side);
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.36), M(0x2a3022)); strap.position.set(sx * 0.14, 0.25, 0); g.add(strap);
  }
  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 0.02), new THREE.MeshBasicMaterial({ color: VEST.col })); strip.position.set(0, 0.06, 0.205); g.add(strip);
  for (const x of [-0.12, 0, 0.12]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.13, 0.05), M(0x4a5338)); p.position.set(x, -0.14, 0.215); g.add(p); } // mag pouches
  g.scale.setScalar(scale); return g;
}
function vestSpots() { // two ground spots either side of the line between the spawns
  const a = SPAWNS[0], b = SPAWNS[1], mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
  let px = -(b.z - a.z), pz = b.x - a.x; const L = Math.hypot(px, pz) || 1; px /= L; pz /= L;
  const ground = waypoints.filter((w) => !w.st);
  return [1, -1].map((s) => {
    const tx = mx + px * 8 * s, tz = mz + pz * 8 * s;
    let best = null, bd = Infinity; for (const w of ground) { const d = (w.x - tx) ** 2 + (w.z - tz) ** 2; if (d < bd) { bd = d; best = w; } }
    return best ? new THREE.Vector3(best.x, 0, best.z) : new THREE.Vector3(tx, 0, tz);
  });
}
function vestReset() {
  for (const v of vests) scene.remove(v.g); freeTree(...vests.map((v) => v.g)); vests.length = 0;
  player.shield = 0; bot.shield = 0; vestWear(playerMesh, false); vestWear(botMesh, false); vestHud();
  if (!vestOn() || !document.body.classList.contains('ingame')) return;
  for (const p of vestSpots()) {
    const g = new THREE.Group(), m = vestModel(1.1); m.position.y = 0.9; g.add(m);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.68, 28), new THREE.MeshBasicMaterial({ color: VEST.col, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; g.add(ring);
    g.position.copy(p); scene.add(g); vests.push({ g, m, ring, t: VEST.first });
  }
}
function vestWear(mesh, on) { // show / hide the worn vest on a convict's chest bone
  if (!mesh) return;
  const rb = mesh.userData.rigBody, bone = rb?.userData?.bones?.Spine2 || rb?.userData?.bones?.Spine1;
  let w = mesh.userData.vestWorn;
  if (on && !w) {
    w = vestModel(); mesh.userData.vestWorn = w;
    if (bone) { bone.updateWorldMatrix(true, false); const ws = new THREE.Vector3(); bone.getWorldScale(ws); const ms = new THREE.Vector3(); mesh.getWorldScale(ms); w.scale.set(0.88 * ms.x / ws.x, 0.88 * ms.y / ws.y, 0.88 * ms.z / ws.z); w.position.set(0, 0.06 * ms.y / ws.y, 0.01 * ms.z / ws.z); bone.add(w); }
    else { w.position.set(0, 1.38, 0); mesh.add(w); }
  }
  if (w) w.visible = !!on;
}
function vestHud() {
  let el = $('vestBar');
  if (!el) {
    const h = $('health'); if (!h) return;
    el = document.createElement('div'); el.id = 'vestBar';
    el.style.cssText = 'height:8px;margin-top:3px;background:rgba(20,16,30,.7);border:3px solid var(--ink);transform:skewX(-12deg);display:none';
    el.innerHTML = '<div style="height:100%;width:0;background:#2bb8ff;transition:width .15s"></div>'; h.appendChild(el);
  }
  const s = Math.max(0, player.shield || 0); el.style.display = s > 0 ? 'block' : 'none'; el.firstChild.style.width = (s / VEST.shield) * 100 + '%';
}
function vestSoak(who, dmg, point) { // shield takes the hit first; returns what is left for health
  const s = who.shield || 0; if (s <= 0 || dmg <= 0) return dmg;
  const took = Math.min(s, dmg); who.shield = s - took;
  if (who.shield <= 0) { who.shield = 0; sfx('vestBreak'); vestWear(who === player ? playerMesh : botMesh, false); if (point) { hitSparks(point, _UP, 14, VEST.col); starBurst(point, VEST.col, 0.6); } if (who === player) beatPop('SHIELD BROKEN'); }
  else { const now = performance.now(); if (now - (who.vestSfxT || 0) > 120) { who.vestSfxT = now; sfx('vestHit', 0.8); } if (point) hitSparks(point, _UP, 5, VEST.col); }
  if (who === player) vestHud();
  return dmg - took;
}
function vestGive(who, v) {
  who.shield = VEST.shield; v.t = VEST.respawn; sfx('vestOn'); boostRing(v.g.position, VEST.col);
  vestWear(who === player ? playerMesh : botMesh, true); if (who === player) { beatPop('+50 SHIELD'); vestHud(); }
}
window.__deadairVest = { vests, VEST, vestReset: () => vestReset(), vestWear: (m, on) => vestWear(m, on) };
function updateVests(dt) {
  if (!vests.length || match.state !== 'playing') return;
  const now = performance.now();
  for (const v of vests) {
    const up = v.t <= 0; if (!up) v.t -= dt;
    v.m.visible = v.ring.visible = up; if (!up) continue;
    v.m.rotation.y += dt * 1.6; v.m.position.y = 0.9 + Math.sin(now / 300) * 0.08; v.ring.scale.setScalar(1 + Math.sin(now / 200) * 0.1);
    const near = (p) => Math.hypot(p.x - v.g.position.x, p.z - v.g.position.z) < 1.3 && Math.abs(p.y - v.g.position.y) < 1.4;
    if (player.hp > 0 && (player.shield || 0) < VEST.shield && near(player.pos)) { vestGive(player, v); continue; }
    if (!bot.dead && (bot.shield || 0) < VEST.shield && near(bot.pos)) { vestGive(bot, v); continue; }
    // the rival goes for a free vest when it has lost track of you
    if (!bot.dead && !(bot.shield > 0) && bot.mode === 'hunt' && (bot.unseenT || 0) > 1 && !(bot.vestCd > 0) && bot.pos.distanceTo(v.g.position) < 16 && reachable(v.g.position)) { bot.mode = 'flank'; bot.target = v.g.position.clone(); } // only a vest it can walk straight to (no path-finding)
  }
}
// ---------- GUN LAB: build your own junk gun ----------
// Saved guns live in localStorage deadair.guns. Each one registers as a full weapon (WEAPONS/GEAR/ICON/HANDLING/AUTO_GUNS),
// so it shows in the WEAPONS tab, the convict loadout slots, matches and the match log. Parts only change the look;
// the stat sliders share one points budget, so nothing can be maxed across the board.
CAT_COLOR.SALVAGE = '#ffb35a';
const GUN_KEY = 'deadair.guns', GUN_MAX = 12, GUN_BUDGET = 26;
const GPAINT = { rust: [0x7a4a32, 'RUST'], army: [0x4f5a3c, 'ARMY'], chalk: [0xbdb5a0, 'CHALK'], navy: [0x2e3a55, 'NAVY'], cherry: [0x7c2b35, 'CHERRY'], black: [0x2a2a30, 'BLACKTOP'], hazard: [0xb8921e, 'HAZARD'], teal: [0x2f6a60, 'TEAL'], plum: [0x4a3a6a, 'PLUM'], chrome: [0x9aa3ad, 'CHROME'], bone: [0xd8cfb8, 'BONE'] };
const GACC = { orange: [0xff5a1f, 'ORANGE'], pink: [0xff2e93, 'PINK'], mint: [0x7dffc4, 'MINT'], sun: [0xffe03a, 'SUN'], cyan: [0x2bf0ff, 'CYAN'], red: [0xff2e2e, 'RED'], white: [0xf2f2f2, 'WHITE'], violet: [0xb04aff, 'VIOLET'], lime: [0xb6ff3a, 'LIME'] };
const gcz = (r1, r2, h, s = 14) => new THREE.CylinderGeometry(r1, r2, h, s).rotateX(Math.PI / 2); // cylinder along the barrel axis
const gcy = (r1, r2, h, s = 14) => new THREE.CylinderGeometry(r1, r2, h, s);
const gbx = (x, y, z) => new THREE.BoxGeometry(x, y, z);
// bodies carry the snap points every other part attaches to: front (barrel), top (sight), bot (mag/grip), back (stock)
const JUNK = {
  body: {
    can: ['SPRAY CAN', { front: -0.33, top: 0.05, bot: -0.05, back: 0.03, w: 0.05 }, (mk, P) => {
      mk(gcz(0.05, 0.05, 0.3, 18), P.paint, 0, 0, -0.12); mk(gcz(0.05, 0.036, 0.04, 18), 0xb8bcc4, 0, 0, -0.29);
      mk(gcz(0.014, 0.014, 0.03, 8), 0xe8e2d0, 0, 0, -0.325); mk(gcz(0.052, 0.052, 0.07, 18), P.acc, 0, 0, -0.08); }],
    toolbox: ['TOOLBOX', { front: -0.32, top: 0.093, bot: -0.05, back: 0.04, w: 0.052 }, (mk, P) => {
      mk(gbx(0.1, 0.1, 0.36), P.paint, 0, 0, -0.14); mk(gbx(0.104, 0.012, 0.364), 0x14101e, 0, 0.02, -0.14);
      for (const z of [-0.06, -0.22]) mk(gbx(0.014, 0.036, 0.014), 0x9aa3ad, 0, 0.066, z);
      mk(gbx(0.018, 0.012, 0.18), 0x26262b, 0, 0.087, -0.14); mk(gbx(0.03, 0.022, 0.01), P.acc, 0, 0.0, -0.322); }],
    tin: ['PAINT TIN', { front: -0.22, top: 0.075, bot: -0.075, back: 0.0, w: 0.075 }, (mk, P) => {
      mk(gcz(0.075, 0.075, 0.2, 20), P.paint, 0, 0, -0.11);
      for (const z of [-0.01, -0.21]) mk(new THREE.TorusGeometry(0.075, 0.007, 6, 20), 0x9aa3ad, 0, 0, z);
      for (const [x, h] of [[-0.03, 0.05], [0.02, 0.08], [0.05, 0.035]]) mk(gbx(0.014, h, 0.012), P.acc, x, 0.07 - h / 2, -0.215); }],
    lunch: ['LUNCHBOX', { front: -0.29, top: 0.05, bot: -0.05, back: 0.0, w: 0.06 }, (mk, P) => {
      mk(gbx(0.12, 0.1, 0.28), P.paint, 0, 0, -0.145); mk(gbx(0.124, 0.014, 0.284), P.acc, 0, 0.01, -0.145);
      mk(gbx(0.03, 0.03, 0.012), 0x9aa3ad, 0, 0.01, -0.29); }],
    vhs: ['VHS DECK', { front: -0.33, top: 0.032, bot: -0.032, back: 0.04, w: 0.08 }, (mk, P) => {
      mk(gbx(0.16, 0.064, 0.36), 0x26262b, 0, 0, -0.14); mk(gbx(0.164, 0.03, 0.01), P.paint, 0, 0, -0.322);
      mk(gbx(0.09, 0.008, 0.012), 0x0a0616, 0, 0.004, -0.327); mk(gbx(0.03, 0.01, 0.006), P.acc, 0.05, -0.008, -0.327, { glow: true }); }],
    extinguisher: ['EXTINGUISHER', { front: -0.37, top: 0.058, bot: -0.058, back: 0.04, w: 0.058 }, (mk, P) => {
      mk(gcz(0.058, 0.058, 0.34, 18), P.paint, 0, 0, -0.15); mk(gcz(0.058, 0.03, 0.06, 18), P.paint, 0, 0, -0.35);
      mk(gcz(0.06, 0.06, 0.05, 18), 0xe8e2d0, 0, 0, -0.12); mk(gbx(0.03, 0.05, 0.06), 0x26262b, 0, 0.07, -0.33); mk(gcz(0.061, 0.061, 0.012, 18), P.acc, 0, 0, -0.2); }],
    boombox: ['BOOMBOX', { front: -0.33, top: 0.06, bot: -0.06, back: 0.03, w: 0.1 }, (mk, P) => {
      mk(gbx(0.2, 0.12, 0.36), P.paint, 0, 0, -0.15); for (const z of [-0.06, -0.24]) { mk(gcy(0.045, 0.045, 0.012, 18).rotateZ(Math.PI / 2), 0x14101e, 0.104, 0, z); mk(gcy(0.02, 0.02, 0.014, 12).rotateZ(Math.PI / 2), P.acc, 0.107, 0, z); }
      mk(gbx(0.02, 0.05, 0.2), 0x9aa3ad, 0, 0.085, -0.15); mk(gbx(0.14, 0.03, 0.006), 0x0a0616, 0, 0.02, -0.333); mk(gbx(0.04, 0.012, 0.004), P.acc, 0.04, 0.02, -0.336, { glow: true }); }],
    thermos: ['THERMOS', { front: -0.36, top: 0.046, bot: -0.046, back: 0.02, w: 0.046 }, (mk, P) => {
      mk(gcz(0.046, 0.046, 0.3, 18), P.paint, 0, 0, -0.15); mk(gcz(0.05, 0.05, 0.07, 18), 0x9aa3ad, 0, 0, -0.33);
      mk(gcz(0.047, 0.047, 0.03, 18), P.acc, 0, 0, -0.05); mk(gcz(0.047, 0.047, 0.012, 18), P.acc, 0, 0, -0.27); }],
    register: ['CASH DRAWER', { front: -0.3, top: 0.07, bot: -0.05, back: 0.03, w: 0.09 }, (mk, P) => {
      mk(gbx(0.18, 0.12, 0.33), P.paint, 0, 0.01, -0.135); mk(gbx(0.16, 0.04, 0.012), 0x14101e, 0, -0.01, -0.302);
      for (let k = 0; k < 3; k++) mk(gbx(0.03, 0.012, 0.03), P.acc, -0.05 + k * 0.05, 0.075, -0.2 + k * 0.02); mk(gbx(0.04, 0.012, 0.006), 0xe8e2d0, 0, -0.01, -0.31); }],
    jerry: ['JERRY CAN', { front: -0.3, top: 0.07, bot: -0.07, back: 0.03, w: 0.06 }, (mk, P) => {
      mk(gbx(0.12, 0.14, 0.32), P.paint, 0, 0, -0.13); for (const y of [-0.03, 0.03]) mk(gbx(0.124, 0.012, 0.3), 0x14101e, 0, y, -0.13);
      mk(gcy(0.016, 0.016, 0.04, 10), P.acc, 0, 0.085, -0.27); mk(gbx(0.03, 0.02, 0.14), 0x26262b, 0, 0.08, -0.08); }],
    cooler: ['COOLER BOX', { front: -0.32, top: 0.07, bot: -0.06, back: 0.03, w: 0.1 }, (mk, P) => {
      mk(gbx(0.2, 0.13, 0.35), 0xe8e2d0, 0, 0, -0.145); mk(gbx(0.204, 0.035, 0.354), P.paint, 0, 0.05, -0.145);
      mk(gbx(0.03, 0.02, 0.12), P.acc, 0, 0.078, -0.145); mk(gbx(0.204, 0.012, 0.012), P.acc, 0, -0.03, -0.32); }],
    mailbox: ['MAILBOX', { front: -0.34, top: 0.08, bot: -0.05, back: 0.03, w: 0.065 }, (mk, P) => {
      mk(gbx(0.13, 0.08, 0.36), P.paint, 0, -0.01, -0.15); mk(gcz(0.065, 0.065, 0.36, 18), P.paint, 0, 0.03, -0.15);
      mk(gbx(0.006, 0.08, 0.016), P.acc, 0.07, 0.07, -0.08); mk(gbx(0.006, 0.03, 0.05), P.acc, 0.07, 0.1, -0.06); }],
    arcade: ['ARCADE STICK', { front: -0.3, top: 0.04, bot: -0.04, back: 0.03, w: 0.11 }, (mk, P) => {
      mk(gbx(0.22, 0.08, 0.33), P.paint, 0, 0, -0.135); mk(gcy(0.008, 0.008, 0.06, 8), 0x14101e, -0.05, 0.07, -0.1); mk(new THREE.SphereGeometry(0.022, 10, 8), P.acc, -0.05, 0.1, -0.1);
      for (const [x, z] of [[0.03, -0.08], [0.07, -0.08], [0.03, -0.14], [0.07, -0.14]]) mk(gcy(0.014, 0.014, 0.012, 12), [0xff2e55, 0xffe03a, 0x2bf0ff, 0x7dffc4][(x * 100 + z * 10) & 3], x, 0.045, z, { glow: true }); }],
    speaker: ['SPEAKER CAB', { front: -0.3, top: 0.08, bot: -0.08, back: 0.03, w: 0.09 }, (mk, P) => {
      mk(gbx(0.18, 0.16, 0.33), 0x26262b, 0, 0, -0.135); mk(gcz(0.06, 0.06, 0.01, 20), P.paint, 0, 0, -0.302); mk(gcz(0.025, 0.025, 0.014, 14), P.acc, 0, 0, -0.306);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) mk(gbx(0.02, 0.02, 0.012), 0x9aa3ad, sx * 0.08, sy * 0.07, -0.302); }],
  },
  barrel: {
    pipe: ['COPPER PIPE', 0.42, (mk, f) => { mk(gcz(0.022, 0.022, 0.4, 12), 0xb8733a, 0, 0, f - 0.2); mk(gcz(0.03, 0.03, 0.04, 12), 0x8a5a2a, 0, 0, f - 0.02); mk(gcz(0.028, 0.028, 0.03, 12), 0x8a5a2a, 0, 0, f - 0.39); }],
    drain: ['DRAIN PIPE', 0.31, (mk, f) => { mk(gcz(0.04, 0.04, 0.3, 16), 0xa8aca8, 0, 0, f - 0.15); mk(gcz(0.048, 0.048, 0.05, 16), 0x8a8e88, 0, 0, f - 0.03); mk(gcz(0.032, 0.032, 0.004, 16), 0x0a0616, 0, 0, f - 0.302); }],
    pump: ['BIKE PUMP', 0.4, (mk, f, P) => { mk(gcz(0.026, 0.026, 0.33, 14), 0x3b4e78, 0, 0, f - 0.165); mk(gcz(0.03, 0.03, 0.03, 14), P.acc, 0, 0, f - 0.05); mk(gcz(0.008, 0.013, 0.07, 8), 0x14101e, 0, 0, f - 0.365); }],
    torch: ['FLASHLIGHT', 0.29, (mk, f) => { mk(gcz(0.026, 0.026, 0.2, 14), 0x3a3f4b, 0, 0, f - 0.1); mk(gcz(0.044, 0.028, 0.08, 16), 0x9aa3ad, 0, 0, f - 0.24); mk(gcz(0.038, 0.038, 0.005, 16), 0xfff2c0, 0, 0, f - 0.283, { glow: true }); }],
    bottle: ['BOTTLE NECK', 0.34, (mk, f) => { mk(gcz(0.04, 0.04, 0.18, 16), 0x2f6a3a, 0, 0, f - 0.09); mk(gcz(0.016, 0.04, 0.07, 16), 0x2f6a3a, 0, 0, f - 0.215); mk(gcz(0.016, 0.016, 0.08, 12), 0x2f6a3a, 0, 0, f - 0.29); mk(gcz(0.02, 0.02, 0.012, 12), 0xc8a24a, 0, 0, f - 0.33); }],
    twin: ['TWIN PIPES', 0.38, (mk, f) => { for (const x of [-0.022, 0.022]) mk(gcz(0.016, 0.016, 0.36, 10), 0x9aa3ad, x, 0, f - 0.18); for (const z of [0.06, 0.3]) mk(gbx(0.08, 0.02, 0.02), 0x14101e, 0, 0, f - z); }],
    exhaust: ['EXHAUST PIPE', 0.36, (mk, f) => { mk(gcz(0.034, 0.034, 0.3, 16), 0xb8bcc4, 0, 0, f - 0.15); mk(gcz(0.046, 0.04, 0.07, 16), 0xd8dce4, 0, 0, f - 0.32); mk(gcz(0.036, 0.036, 0.004, 16), 0x0a0616, 0, 0, f - 0.356); mk(gcz(0.04, 0.04, 0.02, 16), 0x5a3a28, 0, 0, f - 0.1); }],
    horn: ['MEGAPHONE', 0.32, (mk, f, P) => { mk(gcz(0.024, 0.024, 0.12, 14), 0x26262b, 0, 0, f - 0.06); mk(gcz(0.09, 0.026, 0.2, 20), P.acc, 0, 0, f - 0.22); mk(gcz(0.084, 0.084, 0.004, 20), 0x0a0616, 0, 0, f - 0.321); }],
    rebar: ['REBAR BUNDLE', 0.46, (mk, f) => { for (const [x, y] of [[-0.018, -0.01], [0.018, -0.01], [0, 0.02]]) mk(gcz(0.011, 0.011, 0.44, 8), 0x8a5a3a, x, y, f - 0.22); for (const z of [0.08, 0.24, 0.4]) mk(new THREE.TorusGeometry(0.03, 0.004, 4, 12), 0x9aa3ad, 0, 0, f - z); }],
    nozzle: ['HOSE NOZZLE', 0.27, (mk, f, P) => { mk(gcz(0.03, 0.03, 0.12, 14), 0x2f7a3a, 0, 0, f - 0.06); mk(gcz(0.018, 0.03, 0.12, 14), P.acc, 0, 0, f - 0.18); mk(gcz(0.014, 0.014, 0.03, 10), 0xc8a24a, 0, 0, f - 0.255); }],
    rod: ['CURTAIN ROD', 0.52, (mk, f, P) => { mk(gcz(0.012, 0.012, 0.48, 10), 0xc8a24a, 0, 0, f - 0.24); mk(new THREE.SphereGeometry(0.022, 10, 8), P.acc, 0, 0, f - 0.5); for (const z of [0.12, 0.3]) mk(new THREE.TorusGeometry(0.02, 0.005, 4, 12), 0x9aa3ad, 0, 0, f - z); }],
    stove: ['STOVE PIPE', 0.34, (mk, f) => { mk(gcz(0.05, 0.05, 0.32, 18), 0x26262b, 0, 0, f - 0.16); for (const z of [0.05, 0.17, 0.29]) mk(gcz(0.053, 0.053, 0.012, 18), 0x5a5a62, 0, 0, f - z); mk(gcz(0.044, 0.044, 0.004, 18), 0x0a0616, 0, 0, f - 0.322); }],
    umbrella: ['UMBRELLA', 0.44, (mk, f, P) => { mk(gcz(0.009, 0.009, 0.42, 8), 0x9aa3ad, 0, 0, f - 0.21); for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; mk(gbx(0.012, 0.012, 0.22), P.acc, Math.cos(a) * 0.022, Math.sin(a) * 0.022, f - 0.2); } mk(gcz(0.004, 0.012, 0.04, 8), 0x14101e, 0, 0, f - 0.43); }],
    triple: ['TRIPLE STACK', 0.4, (mk, f) => { for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2 + Math.PI / 2; mk(gcz(0.014, 0.014, 0.38, 10), 0x6a707c, Math.cos(a) * 0.024, Math.sin(a) * 0.024, f - 0.19); } mk(gcz(0.044, 0.044, 0.03, 14), 0x26262b, 0, 0, f - 0.36); }],
    syringe: ['GIANT SYRINGE', 0.38, (mk, f, P) => { mk(gcz(0.03, 0.03, 0.26, 14), 0xffffff, 0, 0, f - 0.13, { glass: true }); mk(gcz(0.024, 0.024, 0.2, 12), P.acc, 0, 0, f - 0.15, { glow: true }); mk(gcz(0.006, 0.006, 0.1, 6), 0xd8dce4, 0, 0, f - 0.32); mk(gcz(0.036, 0.036, 0.012, 14), 0x9aa3ad, 0, 0, f - 0.01); }],
  },
  mag: {
    soda: ['SODA CAN', (mk, y, z) => { const m = mk(gcy(0.033, 0.033, 0.12, 14), 0xa83232, 0, y - 0.06, z); mk(gcy(0.03, 0.03, 0.008, 14), 0xb8bcc4, 0, y - 0.124, z); mk(gcy(0.034, 0.034, 0.03, 14), 0xe8e2d0, 0, y - 0.06, z); return m; }],
    tape: ['TAPE ROLL', (mk, y, z) => { const m = mk(new THREE.TorusGeometry(0.04, 0.018, 8, 18).rotateY(Math.PI / 2), 0xb8b0a0, 0, y - 0.058, z); mk(gbx(0.03, 0.06, 0.003), 0xb8b0a0, 0, y - 0.11, z + 0.04); return m; }],
    battery: ['BATTERY PACK', (mk, y, z, P) => { const m = mk(gbx(0.06, 0.11, 0.08), 0x3b4e78, 0, y - 0.055, z); mk(gbx(0.062, 0.02, 0.082), P.acc, 0, y - 0.08, z); return m; }],
    jar: ['GLOW JAR', (mk, y, z, P) => { const m = mk(gcy(0.036, 0.036, 0.1, 14), 0xffffff, 0, y - 0.055, z, { glass: true }); mk(gcy(0.029, 0.029, 0.07, 12), P.acc, 0, y - 0.065, z, { glow: true }); mk(gcy(0.038, 0.038, 0.014, 14), 0x9aa3ad, 0, y - 0.004, z); return m; }],
    drum: ['CAN DRUM', (mk, y, z, P) => { const m = mk(gcy(0.065, 0.065, 0.045, 18).rotateZ(Math.PI / 2), 0x3a3f4b, 0, y - 0.065, z); mk(new THREE.TorusGeometry(0.066, 0.006, 6, 18).rotateY(Math.PI / 2), P.acc, 0.024, y - 0.065, z); return m; }],
    tapes: ['CASSETTE STACK', (mk, y, z, P) => { const m = mk(gbx(0.05, 0.12, 0.085), 0x26262b, 0, y - 0.06, z); for (let k = 0; k < 4; k++) mk(gbx(0.052, 0.006, 0.07), k % 2 ? P.acc : 0xe8e2d0, 0, y - 0.018 - k * 0.028, z); return m; }],
    fuel: ['FUEL CAN', (mk, y, z, P) => { const m = mk(gbx(0.06, 0.13, 0.1), 0xa83232, 0, y - 0.065, z); mk(gcy(0.012, 0.012, 0.03, 8), P.acc, 0, y - 0.005, z - 0.03); mk(gbx(0.062, 0.01, 0.06), 0x14101e, 0, y - 0.09, z); return m; }],
    coil: ['SPRING COIL', (mk, y, z, P) => { const m = mk(gcy(0.012, 0.012, 0.13, 8), 0x9aa3ad, 0, y - 0.065, z); for (let k = 0; k < 6; k++) mk(new THREE.TorusGeometry(0.03, 0.006, 4, 14).rotateX(Math.PI / 2), P.acc, 0, y - 0.012 - k * 0.022, z); return m; }],
    tennis: ['BALL TUBE', (mk, y, z, P) => { const m = mk(gcy(0.034, 0.034, 0.15, 14), 0xffffff, 0, y - 0.075, z, { glass: true }); for (let k = 0; k < 2; k++) mk(new THREE.SphereGeometry(0.03, 12, 8), 0xc8ff3a, 0, y - 0.035 - k * 0.064, z); mk(gcy(0.036, 0.036, 0.014, 14), P.acc, 0, y - 0.155, z); return m; }],
    gas: ['GAS CYLINDER', (mk, y, z, P) => { const m = mk(gcy(0.03, 0.03, 0.13, 14), 0xd84a2a, 0, y - 0.075, z); mk(new THREE.SphereGeometry(0.03, 12, 8), 0xd84a2a, 0, y - 0.14, z); mk(gcy(0.012, 0.012, 0.02, 8), P.acc, 0, y - 0.005, z); return m; }],
    bulb: ['LIGHT BULB', (mk, y, z, P) => { const m = mk(gcy(0.02, 0.02, 0.04, 12), 0x9aa3ad, 0, y - 0.02, z); mk(new THREE.SphereGeometry(0.045, 14, 10), 0xffffff, 0, y - 0.08, z, { glass: true }); mk(new THREE.SphereGeometry(0.02, 8, 6), P.acc, 0, y - 0.08, z, { glow: true }); return m; }],
    spindle: ['CD SPINDLE', (mk, y, z, P) => { const m = mk(gcy(0.05, 0.05, 0.1, 18), 0xffffff, 0, y - 0.06, z, { glass: true }); for (let k = 0; k < 6; k++) mk(gcy(0.046, 0.046, 0.004, 18), k % 2 ? 0xd8dce4 : P.acc, 0, y - 0.025 - k * 0.013, z); mk(gcy(0.052, 0.052, 0.012, 18), 0x14101e, 0, y - 0.115, z); return m; }],
  },
  grip: {
    wrench: ['WRENCH', (mk, y, z) => { mk(gbx(0.03, 0.15, 0.018), 0x9aa3ad, 0, y - 0.07, z).rotation.x = 0.3; mk(gbx(0.06, 0.03, 0.02), 0x9aa3ad, 0, y - 0.14, z + 0.04).rotation.x = 0.3; }],
    bike: ['BIKE GRIP', (mk, y, z, P) => { mk(gcy(0.021, 0.021, 0.13, 12), 0x26262b, 0, y - 0.06, z).rotation.x = 0.3; mk(gcy(0.024, 0.024, 0.016, 12), P.acc, 0, y - 0.125, z + 0.02).rotation.x = 0.3; }],
    stick: ['TAPED STICK', (mk, y, z) => { mk(gbx(0.04, 0.13, 0.05), 0x6a5a3a, 0, y - 0.06, z).rotation.x = 0.3; for (let k = 0; k < 3; k++) mk(gbx(0.044, 0.012, 0.054), 0xe8e2d0, 0, y - 0.03 - k * 0.035, z + k * 0.011).rotation.x = 0.3; }],
    driver: ['SCREWDRIVER', (mk, y, z, P) => { mk(gcy(0.022, 0.018, 0.12, 10), P.acc, 0, y - 0.065, z).rotation.x = 0.3; mk(gcy(0.006, 0.006, 0.04, 6), 0x9aa3ad, 0, y - 0.005, z - 0.004); }],
    hammer: ['HAMMER HANDLE', (mk, y, z) => { mk(gbx(0.03, 0.15, 0.04), 0x8a6a3a, 0, y - 0.07, z).rotation.x = 0.3; mk(gbx(0.034, 0.03, 0.044), 0x26262b, 0, y - 0.14, z + 0.04).rotation.x = 0.3; }],
    bat: ['BAT HANDLE', (mk, y, z, P) => { mk(gcy(0.018, 0.024, 0.15, 12), 0xc8a26a, 0, y - 0.07, z).rotation.x = 0.3; mk(gcy(0.03, 0.03, 0.014, 12), P.acc, 0, y - 0.145, z + 0.04).rotation.x = 0.3; }],
    drill: ['DRILL GRIP', (mk, y, z, P) => { mk(gbx(0.04, 0.14, 0.06), P.acc, 0, y - 0.065, z).rotation.x = 0.25; mk(gbx(0.044, 0.05, 0.09), 0x26262b, 0, y - 0.14, z + 0.025).rotation.x = 0.25; mk(gbx(0.016, 0.03, 0.02), 0x14101e, 0, y - 0.02, z - 0.04); }],
    plunger: ['PLUNGER HANDLE', (mk, y, z) => { mk(gcy(0.016, 0.016, 0.14, 10), 0x8a5a3a, 0, y - 0.065, z).rotation.x = 0.3; mk(new THREE.SphereGeometry(0.03, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0xa83232, 0, y - 0.14, z + 0.04).rotation.x = Math.PI + 0.3; }],
    knuckle: ['KNUCKLE GUARD', (mk, y, z) => { mk(gbx(0.035, 0.13, 0.04), 0x26262b, 0, y - 0.06, z).rotation.x = 0.3; mk(new THREE.TorusGeometry(0.06, 0.006, 4, 16, Math.PI).rotateY(Math.PI / 2), 0xc8a24a, 0, y - 0.06, z - 0.03); }],
  },
  stock: {
    none: ['NO STOCK', () => {}],
    broom: ['BROOM HANDLE', (mk, z) => { mk(gcz(0.014, 0.014, 0.3, 10), 0xc8a26a, 0, -0.01, z + 0.15); mk(gbx(0.08, 0.07, 0.05), 0x8a6a3a, 0, -0.01, z + 0.31); for (let k = -2; k <= 2; k++) mk(gbx(0.01, 0.02, 0.05), 0xd8c27a, k * 0.016, -0.055, z + 0.31); }],
    chair: ['CHAIR LEG', (mk, z) => { mk(gcz(0.024, 0.016, 0.26, 12), 0x5a3a28, 0, -0.02, z + 0.13); mk(gcz(0.02, 0.02, 0.03, 12), 0x14101e, 0, -0.02, z + 0.275); }],
    hanger: ['COAT HANGER', (mk, z) => { mk(gbx(0.01, 0.01, 0.24), 0x9aa3ad, 0, 0.02, z + 0.12); mk(gbx(0.01, 0.01, 0.24), 0x9aa3ad, 0, -0.07, z + 0.12); mk(gbx(0.01, 0.1, 0.01), 0x9aa3ad, 0, -0.025, z + 0.24); }],
    skate: ['SKATE DECK', (mk, z, P) => { mk(gbx(0.02, 0.09, 0.3), P.acc, 0, -0.02, z + 0.16); for (const zz of [0.06, 0.26]) for (const y of [-0.05, 0.01]) mk(gcy(0.014, 0.014, 0.016, 10).rotateZ(Math.PI / 2), 0xe8e2d0, 0.02, y, z + zz); }],
    crutch: ['CRUTCH', (mk, z) => { for (const y of [0.02, -0.05]) mk(gcz(0.008, 0.008, 0.26, 8), 0x9aa3ad, 0, y, z + 0.13); mk(gbx(0.04, 0.1, 0.04), 0x26262b, 0, -0.015, z + 0.27); }],
    shovel: ['SHOVEL GRIP', (mk, z, P) => { mk(gcz(0.016, 0.016, 0.22, 10), 0xc8a26a, 0, -0.01, z + 0.11); mk(new THREE.TorusGeometry(0.045, 0.01, 6, 14).rotateY(Math.PI / 2), P.acc, 0, -0.01, z + 0.26); }],
    pan: ['FRYING PAN', (mk, z) => { mk(gcz(0.012, 0.012, 0.14, 8), 0x26262b, 0, -0.01, z + 0.07); mk(gcy(0.09, 0.08, 0.03, 20).rotateZ(Math.PI / 2), 0x2a2a30, 0, -0.01, z + 0.22); }],
    tire: ['BIKE TIRE', (mk, z, P) => { mk(gcz(0.012, 0.012, 0.12, 8), 0x9aa3ad, 0, -0.01, z + 0.06); mk(new THREE.TorusGeometry(0.08, 0.018, 8, 20).rotateY(Math.PI / 2), 0x14101e, 0, -0.01, z + 0.2); mk(new THREE.TorusGeometry(0.06, 0.004, 4, 20).rotateY(Math.PI / 2), P.acc, 0, -0.01, z + 0.2); }],
    pipe: ['PIPE FRAME', (mk, z) => { for (const y of [0.02, -0.06]) mk(gcz(0.012, 0.012, 0.24, 8), 0xb8733a, 0, y, z + 0.12); mk(gcy(0.012, 0.012, 0.1, 8), 0xb8733a, 0, -0.02, z + 0.24); for (const y of [0.02, -0.06]) mk(new THREE.SphereGeometry(0.016, 8, 6), 0x8a5a2a, 0, y, z + 0.24); }],
  },
  sight: {
    none: ['NO SIGHT', () => {}],
    cap: ['BOTTLE CAP', (mk, y, z, P) => { mk(gbx(0.006, 0.03, 0.006), 0x9aa3ad, 0, y + 0.015, z - 0.08); mk(gcy(0.018, 0.018, 0.008, 12).rotateX(Math.PI / 2), P.acc, 0, y + 0.036, z - 0.08); mk(gbx(0.03, 0.02, 0.008), 0x9aa3ad, 0, y + 0.01, z + 0.1); }],
    roll: ['CARDBOARD SCOPE', (mk, y, z, P) => { mk(gcz(0.028, 0.028, 0.12, 14), 0xc8a26a, 0, y + 0.04, z); mk(gcz(0.024, 0.024, 0.003, 14), P.acc, 0, y + 0.04, z - 0.061, { glass: true }); mk(gbx(0.02, 0.016, 0.06), 0x26262b, 0, y + 0.008, z); }],
    laser: ['LASER POINTER', (mk, y, z) => { mk(gcz(0.009, 0.009, 0.14, 10), 0x9aa3ad, 0, y + 0.012, z - 0.02); mk(new THREE.SphereGeometry(0.008, 8, 6), 0xff2e55, 0, y + 0.012, z - 0.092, { glow: true }); }],
    binos: ['OPERA GLASSES', (mk, y, z) => { for (const x of [-0.022, 0.022]) { mk(gcz(0.018, 0.022, 0.09, 12), 0x26262b, x, y + 0.035, z); mk(gcz(0.016, 0.016, 0.003, 12), 0x9ff8ff, x, y + 0.035, z - 0.046, { glass: true }); } mk(gbx(0.02, 0.016, 0.03), 0x9aa3ad, 0, y + 0.008, z); }],
    dot: ['WATCH FACE', (mk, y, z, P) => { mk(gbx(0.05, 0.05, 0.008), 0x26262b, 0, y + 0.035, z - 0.02); mk(gcz(0.018, 0.018, 0.004, 14), 0xe8e2d0, 0, y + 0.035, z - 0.026); mk(new THREE.SphereGeometry(0.005, 6, 4), P.acc, 0, y + 0.035, z - 0.03, { glow: true }); mk(gbx(0.03, 0.012, 0.05), 0x14101e, 0, y + 0.005, z - 0.02); }],
    tincan: ['TIN CAN SCOPE', (mk, y, z, P) => { mk(gcz(0.03, 0.03, 0.14, 16), 0xb8bcc4, 0, y + 0.045, z); for (const k of [-0.04, 0, 0.04]) mk(gcz(0.031, 0.031, 0.006, 16), 0x8a8e88, 0, y + 0.045, z + k); mk(gcz(0.026, 0.026, 0.003, 16), P.acc, 0, y + 0.045, z - 0.071, { glass: true }); mk(gbx(0.02, 0.016, 0.06), 0x26262b, 0, y + 0.008, z); }],
    magnifier: ['MAGNIFIER', (mk, y, z) => { mk(new THREE.TorusGeometry(0.035, 0.006, 6, 20), 0x26262b, 0, y + 0.05, z - 0.05); mk(gcz(0.033, 0.033, 0.003, 20), 0x9ff8ff, 0, y + 0.05, z - 0.05, { glass: true }); mk(gbx(0.012, 0.03, 0.012), 0x26262b, 0, y + 0.01, z - 0.05); }],
    post: ['IRON POSTS', (mk, y, z, P) => { mk(gbx(0.008, 0.035, 0.008), 0x9aa3ad, 0, y + 0.017, z - 0.1); mk(new THREE.SphereGeometry(0.007, 8, 6), P.acc, 0, y + 0.037, z - 0.1, { glow: true }); for (const x of [-0.012, 0.012]) mk(gbx(0.006, 0.03, 0.008), 0x9aa3ad, x, y + 0.015, z + 0.1); }],
    glowstick: ['GLOW STICK', (mk, y, z, P) => { mk(gcz(0.008, 0.008, 0.16, 8), P.acc, 0.02, y + 0.012, z, { glow: true }); for (const k of [-0.05, 0.05]) mk(gbx(0.03, 0.006, 0.012), 0x9aa3ad, 0.01, y + 0.006, z + k); }],
  },
  deco: {
    tape: ['DUCT TAPE', (mk, A) => { for (const k of [0.3, 0.68]) mk(gbx(A.w * 2 + 0.01, A.top - A.bot + 0.01, 0.028), 0x9aa3ad, 0, (A.top + A.bot) / 2, A.back + (A.front - A.back) * k); }],
    zip: ['ZIP TIES', (mk, A) => { for (const k of [0.03, 0.09, 0.15]) mk(new THREE.TorusGeometry(0.03, 0.004, 4, 12), 0x14101e, 0, 0, A.front - k); }],
    chain: ['CHAIN', (mk, A) => { for (let k = 0; k < 6; k++) { const t = k / 5, l = mk(new THREE.TorusGeometry(0.014, 0.004, 4, 10), 0x8a8e98, A.w + 0.004, A.bot - 0.02 - Math.sin(t * Math.PI) * 0.05, A.back + (A.front - A.back) * (0.1 + t * 0.8)); l.rotation.y = k % 2 ? Math.PI / 2 : 0; } }],
    bolts: ['BOLTS', (mk, A) => { for (const sx of [-1, 1]) for (let k = 0; k < 4; k++) mk(new THREE.SphereGeometry(0.009, 6, 4), 0x8a8e98, sx * (A.w + 0.002), A.top * 0.5, A.back + (A.front - A.back) * (0.15 + k * 0.22)); }],
    nails: ['NAILS', (mk, A) => { for (let k = 0; k < 4; k++) { const n = mk(gcy(0.004, 0.004, 0.06, 5), 0xb8bcc4, (k % 2 ? 1 : -1) * A.w * 0.5, A.top + 0.02, A.front + 0.03 + k * 0.025); n.rotation.z = (k % 2 ? -1 : 1) * 0.3; } }],
    stickers: ['STICKERS', (mk, A) => { for (const sx of [-1, 1]) [['icon', 0.04, 0.4], ['num', 0.04, 0.7], ['tape', 0.07, 0.15]].forEach(([kind, w, k]) => {
      const st = mk(new THREE.PlaneGeometry(w, kind === 'tape' ? 0.018 : w), 0xffffff, sx * (A.w + 0.006), (A.top + A.bot) / 2, A.back + (A.front - A.back) * k, { glass: true });
      st.material = new THREE.MeshBasicMaterial({ map: stickerTex(kind), transparent: true, alphaTest: 0.1, color: 0xcfcfcf, side: THREE.DoubleSide }); st.rotation.y = sx * Math.PI / 2; }); }],
    antenna: ['ANTENNA', (mk, A, P) => { mk(gcy(0.004, 0.004, 0.22, 6), 0x9aa3ad, -A.w * 0.6, A.top + 0.11, A.back - 0.02).rotation.x = 0.35; mk(new THREE.SphereGeometry(0.01, 8, 6), P.acc, -A.w * 0.6, A.top + 0.21, A.back + 0.02, { glow: true }); }],
    lights: ['STRING LIGHTS', (mk, A) => { const cols = [0xff2e55, 0xffe03a, 0x2bf0ff, 0x7dffc4, 0xff8a1f]; for (let k = 0; k < 7; k++) { const t = k / 6; mk(new THREE.SphereGeometry(0.008, 6, 4), cols[k % 5], (k % 2 ? 1 : -1) * (A.w + 0.004), A.top - (A.top - A.bot) * (0.2 + 0.6 * Math.abs(Math.sin(t * 3))), A.back + (A.front - A.back) * t, { glow: true }); } }],
    spikes: ['SPIKES', (mk, A) => { for (let k = 0; k < 5; k++) mk(new THREE.ConeGeometry(0.01, 0.04, 6), 0xb8bcc4, 0, A.top + 0.02, A.back + (A.front - A.back) * (0.1 + k * 0.2)); }],
    patch: ['RAG WRAP', (mk, A, P) => { mk(gbx(A.w * 2 + 0.014, A.top - A.bot + 0.014, 0.06), 0x8a7a5a, 0, (A.top + A.bot) / 2, A.back + (A.front - A.back) * 0.5); mk(gbx(A.w * 2 + 0.016, 0.01, 0.062), P.acc, 0, A.top * 0.3, A.back + (A.front - A.back) * 0.5); }],
    dice: ['FUZZY DICE', (mk, A) => { for (const [dz, c] of [[0.0, 0xff2e93], [0.04, 0xf2f2f2]]) { const z = A.back + (A.front - A.back) * 0.3 + dz; mk(gcy(0.002, 0.002, 0.05, 4), 0x14101e, A.w + 0.006, A.bot - 0.025, z); mk(gbx(0.026, 0.026, 0.026), c, A.w + 0.006, A.bot - 0.062, z); } }],
    keys: ['KEYCHAIN', (mk, A, P) => { const z = A.back + (A.front - A.back) * 0.15; mk(new THREE.TorusGeometry(0.014, 0.003, 4, 12).rotateY(Math.PI / 2), 0x9aa3ad, -A.w - 0.006, A.bot - 0.015, z); for (const [dy, dz] of [[-0.04, -0.01], [-0.035, 0.012]]) mk(gbx(0.004, 0.04, 0.012), 0xc8a24a, -A.w - 0.008, A.bot + dy, z + dz); mk(new THREE.SphereGeometry(0.01, 8, 6), P.acc, -A.w - 0.008, A.bot - 0.06, z, { glow: true }); }],
    bandana: ['BANDANA', (mk, A, P) => { const z = A.back + (A.front - A.back) * 0.8; mk(gbx(A.w * 2 + 0.012, A.top - A.bot + 0.012, 0.035), P.acc, 0, (A.top + A.bot) / 2, z); for (const sx of [-1, 1]) { const t = mk(gbx(0.01, 0.06, 0.025), P.acc, sx * 0.015, A.top + 0.02, z); t.rotation.z = sx * 0.6; } }],
    caps: ['BOTTLE CAPS', (mk, A) => { const cols = [0xd84a2a, 0xc8a24a, 0x2e3a55, 0x3c7a3a]; for (let k = 0; k < 4; k++) mk(gcy(0.013, 0.013, 0.005, 10).rotateZ(Math.PI / 2), cols[k], A.w + 0.004, A.top * 0.4 - (k % 2) * 0.02, A.back + (A.front - A.back) * (0.35 + k * 0.1)); }],
  },
};
const GSLOTS = [['body', 'BODY'], ['barrel', 'BARREL'], ['mag', 'MAG'], ['grip', 'GRIP'], ['stock', 'STOCK'], ['sight', 'SIGHT'], ['deco', 'EXTRAS'], ['stk', 'STICKERS'], ['paint', 'COLORS']];
const GSTAT = [['dmg', 'DAMAGE'], ['rof', 'FIRE RATE'], ['range', 'RANGE'], ['acc', 'ACCURACY'], ['mag', 'MAG SIZE'], ['reload', 'RELOAD SPEED']];
const GTYPES = {
  slug: { name: 'SCRAP SLUGS', jp: 'スクラップ弾', cost: 0, desc: 'Instant hitscan rounds' },
  bolt: { name: 'PLASMA BOLTS', jp: 'プラズマ弾', cost: 0, desc: 'Glowing bolts at 70 m/s, +10% damage, lead your target' },
  beam: { name: 'ARC BEAM', jp: 'アーク光線', cost: 3, desc: 'Instant beam that barely loses damage with range' },
  scatter: { name: 'SCATTER SHELLS', jp: '散弾', cost: 2, desc: '8 pellets per pull in a cone. Huge up close, useless at range', k: 0.32, r: 0.38, pellets: 8, cone: 0.075, semi: true, short: 0.55, magK: 0.4 },
  burst: { name: 'BURST FIRE', jp: '三点射', cost: 1, desc: 'Three quick rounds per pull, then a short pause', k: 1.05, burst: 3, semi: true },
  single: { name: 'SINGLE SHOT', jp: '単発', cost: 0, desc: 'One heavy, accurate round per pull. Double damage, slow trigger', k: 2.1, r: 0.42, acc: 0.5, semi: true, far: 1.3 },
  ricochet: { name: 'RICOCHET BOLTS', jp: '跳弾', cost: 2, desc: 'Slow glowing bolts that bounce off walls twice. Hit around corners', k: 0.95, bolt: 55, bounce: 2 },
};
const gLvCost = (L) => (L - 1) + Math.max(0, L - 5); // levels past 5 cost double
const gunCost = (g) => GSTAT.reduce((s, [k]) => s + gLvCost(g.stats[k]), 0) + GTYPES[g.type].cost;
function gunNumbers(g) {
  const s = g.stats, T = GTYPES[g.type] || {}, body = Math.max(1, Math.round((8 + 3.6 * (s.dmg - 1)) * (g.type === 'bolt' ? 1.1 : T.k || 1))), rps = (1.8 + 1.1 * (s.rof - 1)) * (T.r || 1);
  const f0 = (8 + 4 * (s.range - 1)) * (T.short || T.far || 1) * (T.short ? 0.75 : 1), range = Math.round((25 + 5 * (s.range - 1)) * (T.short || 1)), hip = 0.05 * Math.pow(0.72, s.acc - 1) * (T.acc || 1);
  let mag = 4 + Math.round(Math.pow((s.mag - 1) / 9, 1.3) * 56); if (T.magK) mag = Math.max(2, Math.round(mag * T.magK)); if (T.burst) mag = Math.max(T.burst, Math.ceil(mag / T.burst) * T.burst);
  const gap = T.burst ? Math.max(0.3, T.burst / rps) : 1 / rps, pel = T.pellets || 1;
  return { body, head: Math.round(body * 1.5), rps, rpm: Math.round(rps * 60), gap, range, fall: [Math.round(f0), Math.min(range, Math.round(f0 * 2)), g.type === 'beam' ? 0.85 : T.pellets ? 0.1 : 0.4 + 0.04 * (s.range - 1)],
    hip, ads: hip * 0.35, move: hip * 0.5, bloom: hip * 0.25, bloomMax: hip * 1.5 + 0.008, pellets: T.pellets || 0, cone: T.cone || 0, burst: T.burst || 0, semi: !!T.semi,
    mag, reload: Math.round((3.2 - 0.25 * (s.reload - 1)) * 100) / 100, dps: Math.round(body * pel * (T.burst ? T.burst / gap : rps)) };
}
function gunLayout(p) { // snap points for this body
  const A = JUNK.body[p.body][1], len = JUNK.barrel[p.barrel][1];
  return { ...A, tip: A.front - len, magZ: A.back + (A.front - A.back) * 0.62, gripZ: A.back + (A.front - A.back) * 0.12, mid: (A.front + A.back) / 2 };
}

// ---- per-part colors + stickers ----
const GCOL = { ...GPAINT, ...GACC }; // every paint and accent can color any single part
const GCOL_SLOTS = [['body', 'BODY'], ['barrel', 'BARREL'], ['mag', 'MAG'], ['grip', 'GRIP'], ['stock', 'STOCK'], ['sight', 'SIGHT']];
function gTint(mk, key) { // recolor one part: keeps its light/dark detail, glow and glass stay as they are
  const c = GCOL[key]?.[0]; if (c == null) return mk;
  const T = new THREE.Color(c);
  return (geo, col, x, y, z, o = {}) => {
    if (o.glow || o.glass) return mk(geo, col, x, y, z, o);
    const src = new THREE.Color(col), l = 0.2126 * src.r + 0.7152 * src.g + 0.0722 * src.b;
    return mk(geo, T.clone().multiplyScalar(Math.min(1.25, 0.45 + 1.1 * l)).getHex(), x, y, z, o);
  };
}
// stickers: 64 px die-cut decals drawn on canvas (all original doodles)
const STK_C = {};
const stkBase = (g, w, bg, round = true) => { g.clearRect(0, 0, w, w); g.fillStyle = '#f4efe2'; g.beginPath(); if (round) g.arc(32, 32, 31, 0, 7); else g.roundRect(2, 2, 60, 60, 8); g.fill(); g.fillStyle = bg; g.beginPath(); if (round) g.arc(32, 32, 27, 0, 7); else g.roundRect(6, 6, 52, 52, 6); g.fill(); };
const stkPoly = (g, pts, col) => { g.fillStyle = col; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); };
const stkText = (g, t, col, size, y = 33, font = 'Russo One') => { g.fillStyle = col; g.font = `400 ${size}px "${font}", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, 32, y); };
const SINK = '#14101e';
const STK = {
  skull: ['SKULL', (g, w) => { stkBase(g, w, SINK); g.fillStyle = '#f4efe2'; g.beginPath(); g.arc(32, 28, 15, 0, 7); g.fill(); g.fillRect(24, 36, 16, 10); g.fillStyle = SINK; for (const x of [26, 38]) { g.beginPath(); g.arc(x, 28, 4.5, 0, 7); g.fill(); } stkPoly(g, [[32, 33], [29, 38], [35, 38]], SINK); for (const x of [27, 31, 35]) g.fillRect(x, 42, 2, 4); }],
  star: ['STAR', (g, w) => { stkBase(g, w, '#ff2e93'); const pts = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 9 : 21; pts.push([32 + Math.cos(a) * r, 33 + Math.sin(a) * r]); } stkPoly(g, pts, '#ffe03a'); }],
  bolt: ['LIGHTNING', (g, w) => { stkBase(g, w, SINK); stkPoly(g, [[36, 10], [20, 36], [30, 36], [26, 54], [44, 26], [34, 26]], '#ffe03a'); }],
  heart: ['HEART', (g, w) => { stkBase(g, w, '#f4efe2'); g.fillStyle = '#e0283c'; g.beginPath(); g.moveTo(32, 50); g.bezierCurveTo(8, 34, 14, 12, 32, 22); g.bezierCurveTo(50, 12, 56, 34, 32, 50); g.fill(); }],
  eye: ['EYE', (g, w) => { stkBase(g, w, '#2bf0ff'); g.fillStyle = '#f4efe2'; g.beginPath(); g.ellipse(32, 32, 20, 11, 0, 0, 7); g.fill(); g.fillStyle = SINK; g.beginPath(); g.arc(32, 32, 7, 0, 7); g.fill(); g.fillStyle = '#f4efe2'; g.fillRect(34, 28, 3, 3); }],
  flame: ['FLAME', (g, w) => { stkBase(g, w, SINK); g.fillStyle = '#ff6a1a'; g.beginPath(); g.moveTo(32, 10); g.bezierCurveTo(46, 26, 48, 38, 42, 48); g.bezierCurveTo(36, 56, 26, 56, 22, 48); g.bezierCurveTo(16, 38, 24, 30, 26, 20); g.bezierCurveTo(28, 28, 32, 28, 32, 10); g.fill(); g.fillStyle = '#ffe03a'; g.beginPath(); g.ellipse(32, 44, 6, 9, 0, 0, 7); g.fill(); }],
  crown: ['CROWN', (g, w) => { stkBase(g, w, '#7c2b35'); stkPoly(g, [[14, 44], [14, 22], [23, 32], [32, 16], [41, 32], [50, 22], [50, 44]], '#ffd21f'); g.fillStyle = '#2bf0ff'; g.fillRect(29, 36, 6, 5); }],
  eight: ['8-BALL', (g, w) => { stkBase(g, w, SINK); g.fillStyle = '#f4efe2'; g.beginPath(); g.arc(32, 30, 10, 0, 7); g.fill(); stkText(g, '8', SINK, 16, 31); }],
  smile: ['SMILE', (g, w) => { stkBase(g, w, '#ffe03a'); g.fillStyle = SINK; g.fillRect(23, 22, 5, 9); g.fillRect(36, 22, 5, 9); g.lineWidth = 4; g.strokeStyle = SINK; g.beginPath(); g.arc(32, 32, 13, 0.3, Math.PI - 0.3); g.stroke(); }],
  deadair: ['DEAD AIR', (g, w) => { stkBase(g, w, '#ff2e55', false); stkText(g, 'DEAD', '#f4efe2', 16, 24); stkText(g, 'AIR', SINK, 18, 42); }],
  barcode: ['BARCODE', (g, w) => { stkBase(g, w, '#f4efe2', false); g.fillStyle = SINK; let x = 12; for (let i = 0; i < 16; i++) { const bw = 1 + ((i * 7) % 3); g.fillRect(x, 14, bw, 28); x += bw + 1.5; } stkText(g, '0451', SINK, 9, 50); }],
  thirteen: ['LUCKY 13', (g, w) => { stkBase(g, w, '#e3d6b0'); stkText(g, '13', '#a8322e', 26); }],
  trefoil: ['HAZARD', (g, w) => { stkBase(g, w, '#ffd21f'); g.fillStyle = SINK; for (let k = 0; k < 3; k++) { const a = -Math.PI / 2 + k * Math.PI * 2 / 3; g.beginPath(); g.moveTo(32, 32); g.arc(32, 32, 20, a - 0.5, a + 0.5); g.closePath(); g.fill(); } g.fillStyle = '#ffd21f'; g.beginPath(); g.arc(32, 32, 6, 0, 7); g.fill(); g.fillStyle = SINK; g.beginPath(); g.arc(32, 32, 4, 0, 7); g.fill(); }],
  nope: ['NOPE', (g, w) => { stkBase(g, w, '#f4efe2'); g.strokeStyle = '#e0283c'; g.lineWidth = 6; g.beginPath(); g.arc(32, 32, 19, 0, 7); g.stroke(); g.beginPath(); g.moveTo(19, 19); g.lineTo(45, 45); g.stroke(); }],
  note: ['MUSIC NOTE', (g, w) => { stkBase(g, w, '#7a5cff'); g.fillStyle = '#f4efe2'; g.fillRect(28, 16, 4, 26); g.fillRect(28, 16, 14, 4); g.fillRect(38, 16, 4, 20); for (const [x, y] of [[25, 43], [35, 37]]) { g.beginPath(); g.ellipse(x, y, 6, 4.5, -0.4, 0, 7); g.fill(); } }],
  warn: ['WARNING', (g, w) => { stkBase(g, w, SINK, false); stkPoly(g, [[32, 12], [54, 50], [10, 50]], '#ffd21f'); g.fillStyle = SINK; g.fillRect(30, 24, 4, 14); g.fillRect(30, 41, 4, 4); }],
  kiken: ['危 DANGER', (g, w) => { stkBase(g, w, '#e0283c', false); stkText(g, '危', '#f4efe2', 34, 34, 'sans-serif'); }],
  dice: ['DICE', (g, w) => { stkBase(g, w, '#2e3a55', false); g.fillStyle = '#f4efe2'; g.beginPath(); g.roundRect(16, 16, 32, 32, 5); g.fill(); g.fillStyle = SINK; for (const [x, y] of [[23, 23], [32, 32], [41, 41], [41, 23], [23, 41]]) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); } }],
  cherry: ['CHERRIES', (g, w) => { stkBase(g, w, '#f4efe2'); g.strokeStyle = '#3c7a3a'; g.lineWidth = 3; g.beginPath(); g.moveTo(24, 40); g.quadraticCurveTo(30, 20, 40, 14); g.moveTo(40, 40); g.lineTo(40, 14); g.stroke(); g.fillStyle = '#e0283c'; for (const x of [23, 40]) { g.beginPath(); g.arc(x, 43, 8, 0, 7); g.fill(); } }],
  alien: ['ALIEN', (g, w) => { stkBase(g, w, SINK); g.fillStyle = '#7dffc4'; g.beginPath(); g.ellipse(32, 30, 15, 18, 0, 0, 7); g.fill(); g.fillStyle = SINK; for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(32 + sx * 7, 30, 5, 8, sx * 0.5, 0, 7); g.fill(); } }],
  cat: ['CAT', (g, w) => { stkBase(g, w, '#ff8a1f'); g.fillStyle = SINK; g.beginPath(); g.arc(32, 36, 15, 0, 7); g.fill(); stkPoly(g, [[18, 30], [20, 14], [30, 24]], SINK); stkPoly(g, [[46, 30], [44, 14], [34, 24]], SINK); g.fillStyle = '#b6ff3a'; for (const x of [26, 38]) g.fillRect(x - 2, 32, 4, 5); }],
  vip: ['VIP', (g, w) => { stkBase(g, w, '#ffd21f', false); stkText(g, 'VIP', SINK, 20); }],
  peace: ['PEACE', (g, w) => { stkBase(g, w, '#20e3b2'); g.strokeStyle = '#f4efe2'; g.lineWidth = 4; g.beginPath(); g.arc(32, 32, 18, 0, 7); g.moveTo(32, 14); g.lineTo(32, 50); g.moveTo(32, 32); g.lineTo(19, 45); g.moveTo(32, 32); g.lineTo(45, 45); g.stroke(); }],
  diamond: ['DIAMOND', (g, w) => { stkBase(g, w, SINK); stkPoly(g, [[20, 24], [26, 16], [38, 16], [44, 24], [32, 48]], '#2bf0ff'); stkPoly(g, [[20, 24], [44, 24], [32, 48]], '#9ff8ff'); }],
  moon: ['MOON', (g, w) => { stkBase(g, w, '#2e3a55'); g.fillStyle = '#ffe03a'; g.beginPath(); g.arc(30, 32, 16, 0, 7); g.fill(); g.fillStyle = '#2e3a55'; g.beginPath(); g.arc(38, 27, 14, 0, 7); g.fill(); }],
  tape: ['TAPE', (g, w) => { stkBase(g, w, SINK, false); g.fillStyle = '#f4efe2'; g.fillRect(12, 20, 40, 24); g.fillStyle = SINK; for (const x of [24, 40]) { g.beginPath(); g.arc(x, 32, 5, 0, 7); g.fill(); } g.fillStyle = '#ff2e93'; g.fillRect(12, 20, 40, 5); }],
  spray: ['SPRAY CAN', (g, w) => { stkBase(g, w, '#f4efe2'); g.fillStyle = '#7a5cff'; g.fillRect(24, 22, 16, 28); g.fillStyle = SINK; g.fillRect(28, 16, 8, 6); g.fillStyle = '#ff2e93'; for (const [x, y] of [[44, 14], [48, 18], [46, 11], [51, 14]]) g.fillRect(x, y, 2, 2); }],
};
const stkTex = (k) => STK_C[k] || (STK_C[k] = canvasTex(64, 64, STK[k][1]));
function gStickers(mk, L, list) { // sticker slaps along both sides of the body, alternating left / right
  const n = list.length;
  list.forEach((k, i) => {
    if (!STK[k]) return;
    const sx = i % 2 ? 1 : -1, row = Math.floor(i / 2), rows = Math.ceil(n / 2), t = (row + 1) / (rows + 1), sz = Math.min(0.07, Math.max(0.035, (L.top - L.bot) * 0.8));
    const st = mk(new THREE.PlaneGeometry(sz, sz), 0xffffff, sx * (L.w + 0.007), (L.top + L.bot) / 2 + (row % 2 ? -0.004 : 0.004), L.back + (L.front - L.back) * t, { glass: true });
    st.material = new THREE.MeshBasicMaterial({ map: stkTex(k), transparent: true, alphaTest: 0.1, side: THREE.DoubleSide }); st.rotation.y = sx * Math.PI / 2;
  });
}
function gunModel(p) {
  return (mk) => {
    const P = { paint: GPAINT[p.paint][0], acc: GACC[p.acc][0] }, L = gunLayout(p);
    const C = p.cols || {};
    JUNK.body[p.body][2](gTint(mk, C.body), P);
    JUNK.barrel[p.barrel][2](gTint(mk, C.barrel), L.front, P);
    const mag = JUNK.mag[p.mag][1](gTint(mk, C.mag), L.bot, L.magZ, P);
    JUNK.grip[p.grip][1](gTint(mk, C.grip), L.bot, L.gripZ, P);
    JUNK.stock[p.stock][1](gTint(mk, C.stock), L.back, P);
    JUNK.sight[p.sight][1](gTint(mk, C.sight), L.top, L.mid, P);
    for (const d of p.deco) JUNK.deco[d]?.[1](mk, L, P);
    gStickers(mk, L, p.stk || []);
    return { mag, tip: new THREE.Vector3(0, 0, L.tip), raw: true };
  };
}
function gunIcon(p) { // little flat silhouette for lists, assembled from the same parts
  const B = { can: '<rect x="16" y="13" width="28" height="13" rx="6"/>', toolbox: '<rect x="16" y="13" width="28" height="13"/><rect x="24" y="8" width="12" height="3"/>', tin: '<rect x="20" y="10" width="20" height="18" rx="3"/>',
    lunch: '<rect x="18" y="12" width="26" height="14" rx="2"/>', vhs: '<rect x="14" y="15" width="32" height="9"/>', extinguisher: '<rect x="14" y="13" width="32" height="12" rx="6"/><rect x="40" y="9" width="5" height="5" class="a"/>',
    boombox: '<rect x="14" y="11" width="32" height="15"/><circle cx="22" cy="19" r="4" class="a"/><circle cx="38" cy="19" r="4" class="a"/>', thermos: '<rect x="14" y="14" width="32" height="10" rx="4"/>', register: '<rect x="15" y="11" width="30" height="15"/><rect x="18" y="8" width="12" height="3" class="a"/>',
    jerry: '<rect x="16" y="10" width="28" height="16"/><rect x="38" y="7" width="4" height="3" class="a"/>', cooler: '<rect x="14" y="10" width="32" height="16"/><rect x="14" y="10" width="32" height="4" class="a"/>', mailbox: '<rect x="15" y="13" width="30" height="12"/><rect x="15" y="9" width="30" height="8" rx="4"/>', arcade: '<rect x="14" y="15" width="32" height="10"/><circle cx="24" cy="11" r="3" class="a"/>', speaker: '<rect x="15" y="9" width="30" height="18"/><circle cx="30" cy="18" r="5" class="a"/>' }[p.body] || '';
  const br = { pipe: '<rect x="44" y="17" width="18" height="4"/>', drain: '<rect x="44" y="14" width="14" height="10"/>', pump: '<rect x="44" y="16" width="18" height="6"/>', torch: '<rect x="44" y="16" width="10" height="6"/><rect x="54" y="13" width="7" height="12" class="a"/>',
    bottle: '<rect x="44" y="14" width="9" height="10"/><rect x="53" y="17" width="9" height="4"/>', twin: '<rect x="44" y="14" width="18" height="3"/><rect x="44" y="21" width="18" height="3"/>',
    exhaust: '<rect x="44" y="15" width="16" height="8"/>', horn: '<polygon points="44,17 52,17 62,11 62,27 52,21 44,21" class="a"/>', rebar: '<rect x="44" y="15" width="19" height="2"/><rect x="44" y="19" width="19" height="2"/><rect x="44" y="23" width="19" height="2"/>', nozzle: '<rect x="44" y="16" width="8" height="6"/><rect x="52" y="17" width="7" height="4" class="a"/>',
    rod: '<rect x="44" y="18" width="18" height="2"/><circle cx="62" cy="19" r="2" class="a"/>', stove: '<rect x="44" y="13" width="16" height="12"/>', umbrella: '<rect x="44" y="17" width="18" height="4" class="a"/>', triple: '<rect x="44" y="14" width="18" height="3"/><rect x="44" y="18" width="18" height="3"/><rect x="44" y="22" width="18" height="3"/>', syringe: '<rect x="44" y="15" width="12" height="8" class="a"/><rect x="56" y="18" width="6" height="2"/>' }[p.barrel] || '';
  const mg = { soda: '<rect x="33" y="26" width="7" height="11" class="a"/>', tape: '<circle cx="36" cy="31" r="6" class="a"/>', battery: '<rect x="31" y="26" width="9" height="11" class="a"/>', jar: '<rect x="32" y="26" width="8" height="10" rx="2" class="a"/>', drum: '<circle cx="36" cy="33" r="7" class="a"/>', tapes: '<rect x="32" y="26" width="9" height="11" class="a"/>', fuel: '<rect x="31" y="26" width="10" height="12" class="a"/>', coil: '<rect x="34" y="26" width="4" height="12" class="a"/>', tennis: '<rect x="32" y="26" width="8" height="14" rx="3" class="a"/>', gas: '<rect x="32" y="26" width="8" height="13" rx="4" class="a"/>', bulb: '<circle cx="36" cy="32" r="6" class="a"/>', spindle: '<rect x="30" y="26" width="12" height="10" class="a"/>' }[p.mag] || '';
  const st = { none: '', broom: '<rect x="2" y="17" width="14" height="3"/><rect x="0" y="13" width="4" height="11"/>', chair: '<rect x="3" y="17" width="13" height="5"/>', hanger: '<polygon points="2,14 16,14 16,16 4,16 4,24 16,24 16,26 2,26"/>', skate: '<rect x="1" y="14" width="15" height="10" rx="3" class="a"/>', crutch: '<rect x="2" y="15" width="14" height="2"/><rect x="2" y="22" width="14" height="2"/><rect x="0" y="13" width="4" height="13"/>', shovel: '<rect x="6" y="18" width="10" height="3"/><circle cx="4" cy="19" r="4" class="a"/>', pan: '<rect x="8" y="18" width="8" height="2"/><circle cx="5" cy="19" r="5"/>', tire: '<circle cx="6" cy="19" r="6"/>', pipe: '<rect x="2" y="15" width="14" height="2"/><rect x="2" y="22" width="14" height="2"/><rect x="2" y="15" width="2" height="9"/>' }[p.stock] || '';
  const sg = { none: '', cap: '<rect x="38" y="9" width="4" height="4" class="a"/>', roll: '<rect x="24" y="7" width="14" height="5"/>', laser: '<rect x="28" y="10" width="14" height="2" class="a"/>', binos: '<rect x="26" y="6" width="12" height="3"/><rect x="26" y="10" width="12" height="3"/>', dot: '<rect x="30" y="7" width="6" height="6" class="a"/>', tincan: '<rect x="24" y="6" width="14" height="6"/>', magnifier: '<circle cx="32" cy="7" r="4" class="a"/>', post: '<rect x="40" y="8" width="2" height="5" class="a"/><rect x="18" y="9" width="2" height="4"/>', glowstick: '<rect x="24" y="9" width="16" height="3" class="a"/>' }[p.sight] || '';
  return st + B + br + '<rect x="20" y="26" width="6" height="11"/>' + mg + sg;
}
function gunFix(g) { // keep loaded / edited guns valid and inside the budget
  const pick1 = (slot, v) => (JUNK[slot][v] ? v : Object.keys(JUNK[slot])[0]);
  const p = g.parts = g.parts || {};
  for (const slot of ['body', 'barrel', 'mag', 'grip', 'stock', 'sight']) p[slot] = pick1(slot, p[slot]);
  p.deco = (Array.isArray(p.deco) ? p.deco : []).filter((d) => JUNK.deco[d]).slice(0, 6);
  const cols = {}; for (const [slot] of GCOL_SLOTS) if (GCOL[p.cols?.[slot]]) cols[slot] = p.cols[slot]; p.cols = cols; // per-part colors
  p.stk = (Array.isArray(p.stk) ? p.stk : []).filter((k, i, a) => STK[k] && a.indexOf(k) === i).slice(0, 8); // stickers
  if (!GPAINT[p.paint]) p.paint = 'rust'; if (!GACC[p.acc]) p.acc = 'orange';
  if (!GTYPES[g.type]) g.type = 'slug';
  g.stats = g.stats || {}; for (const [k] of GSTAT) g.stats[k] = Math.max(1, Math.min(10, Math.round(+g.stats[k] || 3)));
  while (gunCost(g) > GUN_BUDGET) { const k = GSTAT.map(([x]) => x).sort((a, b) => g.stats[b] - g.stats[a])[0]; if (g.stats[k] <= 1) { g.type = 'slug'; break; } g.stats[k]--; }
  g.name = String(g.name || 'JUNK GUN').toUpperCase().replace(/[^A-Z0-9 .\-!#'&]/g, '').trim().slice(0, 18) || 'JUNK GUN';
  return g;
}
function gunRegister(g) {
  const n = gunNumbers(g), p = g.parts, id = g.id, col = GACC[p.acc][0], T = GTYPES[g.type], L = gunLayout(p), s = g.stats;
  const pname = (slot) => JUNK[slot][p[slot]][0];
  WEAPONS[id] = { name: g.name, mag: n.mag, reload: n.reload, gap: n.gap, custom: true, model: gunModel(p),
    hint: `${T.name}: ${n.pellets ? n.pellets + ' × ' : ''}${n.body} body / ${n.head} head · ${n.burst ? n.burst + '-round bursts' : n.rpm + ' rpm'} · ${n.mag} rounds · ${n.reload} s reload. Homemade in the cell block.` };
  AUTO_GUNS[id] = { body: n.body, head: n.head, range: n.range, fall: n.fall, hip: n.hip, ads: n.ads, move: n.move, bloom: n.bloom, bloomMax: n.bloomMax, col,
    snd: g.type === 'scatter' ? 'flak' : g.type === 'bolt' || g.type === 'beam' || g.type === 'ricochet' ? 'plasma' : n.body >= 24 ? 'rifle' : 'smg', bolt: g.type === 'bolt' ? 70 : T.bolt || 0, beam: g.type === 'beam',
    bounce: T.bounce || 0, pellets: n.pellets, cone: n.cone, burst: n.burst, semi: n.semi };
  HANDLING[id] = { kick: 0.004 + n.body * 0.00025, shake: 0.012 + n.body * 0.0006, move: 0.98 - s.dmg * 0.012 };
  ICON[id] = gunIcon(p); PV_COL[id] = col; PLAYER_REACH[id] = n.range >= 50 ? 'long' : n.range >= 35 ? 'mid' : 'close';
  const parts = [pname('body'), pname('barrel'), pname('mag'), pname('grip'), p.stock !== 'none' && pname('stock'), p.sight !== 'none' && pname('sight')].filter(Boolean).map((x) => x.toLowerCase());
  GEAR[id] = { cat: 'SALVAGE', jp: '自作銃', serial: 'HM-' + id.slice(2, 8).toUpperCase(), custom: true, hype: 3, syn: [],
    stats: [Math.ceil(s.dmg / 2), Math.ceil(s.rof / 2), Math.ceil(s.range / 2), Math.ceil((s.acc + s.reload) / 4)],
    proj: [T.name, T.jp, `${T.desc} · ${n.rpm} rpm · ${n.range} m`],
    desc: `Homemade in the cell block from a ${parts.slice(0, -1).join(', ')} and a ${parts[parts.length - 1]}. Nobody approved it. It fires anyway.`,
    perks: [['bomb', 'HOMEMADE', `${n.body} body, ${n.head} head per hit. About ${n.dps} damage a second.`], ['next', 'TRIGGER', `${n.rpm} rounds a minute, ${n.mag}-round mag, ${n.reload} s reload.`], ['eye', T.name, T.desc + '.']],
    calls: [[[0, 0, L.tip + 0.04], pname('barrel'), 'バレル'], [[0, L.bot - 0.05, L.magZ], pname('mag'), 'マガジン'], [[0, 0, L.mid], pname('body'), 'ボディ']] };
  if (!GEAR_ORDER.includes(id) && !(window.__edReady && ed.hidden.has('g:' + id))) GEAR_ORDER.push(id); // editor mode may have removed it
}
function gunUnregister(id) {
  for (const t of [WEAPONS, AUTO_GUNS, HANDLING, ICON, PV_COL, PLAYER_REACH, GEAR]) delete t[id];
  const i = GEAR_ORDER.indexOf(id); if (i >= 0) GEAR_ORDER.splice(i, 1);
}
let guns = [];
function gunsLoad() {
  try { const a = JSON.parse(localStorage.getItem(GUN_KEY) || '[]'); guns = Array.isArray(a) ? a.filter((g) => g && /^g_[a-z0-9]+$/.test(g.id)).slice(0, GUN_MAX) : []; } catch (e) { guns = []; }
  guns.forEach((g) => { gunFix(g); gunRegister(g); });
}
function gunsStore() { try { localStorage.setItem(GUN_KEY, JSON.stringify(guns)); } catch (e) { /* storage unavailable */ } }
const gpick = (o) => { const k = Object.keys(o); return k[Math.floor(Math.random() * k.length)]; };
function gunRandomParts() {
  const p = {}; for (const slot of ['body', 'barrel', 'mag', 'grip', 'stock', 'sight']) p[slot] = gpick(JUNK[slot]);
  p.deco = Object.keys(JUNK.deco).filter(() => Math.random() < 0.15).slice(0, 3); p.paint = gpick(GPAINT); p.acc = gpick(GACC); return p;
}
function gunNew() { return gunFix({ id: null, name: 'JUNK GUN', type: 'slug', parts: gunRandomParts(), stats: { dmg: 5, rof: 5, range: 5, acc: 5, mag: 5, reload: 5 } }); }
gunsLoad();
try { const sw = localStorage.getItem('dustline.weapon'); if (!weaponId && sw && WEAPONS[sw]) { weaponId = sw; applyLoadout(); } } catch (e) { /* storage unavailable */ }
// ARC BEAM shot: a solid core + colored sheath that flashes and fades
function beamFx(a, b, col) {
  const len = a.distanceTo(b); if (len < 0.01) return;
  const mid = a.clone().lerp(b, 0.5);
  for (const [r, c, o] of [[0.035, col, 0.55], [0.012, 0xffffff, 1]]) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6, 1, true).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.position.copy(mid); m.lookAt(b); scene.add(m); fx.push({ obj: m, life: 0.09, max: 0.09 });
  }
}

// GUN LAB screen: parts on the left, live 3D model in the middle, stat sliders on a points budget on the right
const gl = { open: false, rdr: null, scene: null, cam: null, holder: null, model: null, tab: 'body', g: null, editing: null, t: 0, yaw: 0, drag: null };
function glInit() {
  gl.rdr = new THREE.WebGLRenderer({ canvas: $('glCanvas'), antialias: true, alpha: true }); gl.rdr.setPixelRatio(Math.min(devicePixelRatio, 2));
  gl.scene = new THREE.Scene(); gl.scene.add(new THREE.AmbientLight(0xffffff, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(1.5, 2, 2); gl.scene.add(key);
  gl.cam = new THREE.PerspectiveCamera(30, 1, 0.01, 20); gl.cam.position.set(0, 0.3, 1.7); gl.cam.lookAt(0, 0, 0);
  gl.holder = new THREE.Group(); gl.scene.add(gl.holder);
  const cv = $('glCanvas');
  cv.addEventListener('pointerdown', (e) => { gl.drag = { x: e.clientX, yaw: gl.yaw }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => { if (gl.drag) gl.yaw = gl.drag.yaw + (e.clientX - gl.drag.x) * 0.01; });
  cv.addEventListener('pointerup', () => { gl.drag = null; });
}
function glModel() {
  if (gl.model) { gl.holder.remove(gl.model); gl.model.traverse((o) => { o.geometry?.dispose(); }); }
  const grp = new THREE.Group();
  const built = gunModel(gl.g.parts)((geo, col, x, y, z, o = {}) => {
    const m = new THREE.Mesh(geo, o.glass ? new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthWrite: false }) : o.glow ? new THREE.MeshBasicMaterial({ color: col }) : charMat(col, 0xffffff));
    m.position.set(x, y, z); if (!o.glass) outline(m, 0.008); grp.add(m); return m;
  });
  void built;
  const box = new THREE.Box3().setFromObject(grp), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  grp.position.sub(c); gl.model = new THREE.Group(); gl.model.add(grp); gl.model.scale.setScalar(0.85 / Math.max(size.x, size.y, size.z)); gl.holder.add(gl.model);
}
function glSize() { const c = $('glCanvas'), w = c.clientWidth, h = c.clientHeight; if (!w || !h) return; gl.rdr.setSize(w, h, false); gl.cam.aspect = w / h; gl.cam.updateProjectionMatrix(); }
function glTick() {
  if (!gl.open) return; requestAnimationFrame(glTick);
  gl.t += 1 / 60; if (!gl.drag) gl.yaw += 0.006;
  gl.holder.rotation.set(0.18, gl.yaw + Math.PI / 2, 0);
  gl.rdr.render(gl.scene, gl.cam);
}
function glOpen(id) {
  if (match.state !== 'menu') return;
  const src = guns.find((x) => x.id === id);
  gl.editing = src ? src.id : null; gl.g = src ? JSON.parse(JSON.stringify(src)) : gunNew(); gl.tab = 'body';
  if (lo.open) closeLoadout(false);
  $('gunlab').classList.remove('hidden'); gl.open = true;
  if (!gl.rdr) glInit(); glSize(); $('glName').value = gl.g.name; $('glMsg').textContent = '';
  $('glDelete').hidden = !gl.editing; $('glTitle').textContent = gl.editing ? 'EDIT GUN' : 'BUILD GUN';
  glRenderParts(); glRenderTune(); glModel(); glTick();
}
function glClose(back = true) {
  gl.open = false; $('gunlab').classList.add('hidden');
  if (back) lbOpen('weapons');
}
function glRenderParts() {
  const p = gl.g.parts;
  $('glTabs').innerHTML = GSLOTS.map(([s, n]) => `<button type="button" data-s="${s}" class="${gl.tab === s ? 'on' : ''}">${n}</button>`).join('');
  let opts;
  if (gl.tab === 'paint') opts = '<h4>PAINT</h4>' + Object.entries(GPAINT).map(([k, [c, n]]) => `<button type="button" class="gl-opt ${p.paint === k ? 'on' : ''}" data-k="paint" data-v="${k}"><i style="background:#${new THREE.Color(c).getHexString()}"></i>${n}</button>`).join('') +
    '<h4>ACCENT + SHOT COLOR</h4>' + Object.entries(GACC).map(([k, [c, n]]) => `<button type="button" class="gl-opt ${p.acc === k ? 'on' : ''}" data-k="acc" data-v="${k}"><i style="background:#${new THREE.Color(c).getHexString()}"></i>${n}</button>`).join('') +
    GCOL_SLOTS.map(([slot, nm]) => `<h4>${nm} COLOR <small>${p.cols?.[slot] ? GCOL[p.cols[slot]][1] : 'AUTO'}</small></h4><div style="display:flex;flex-wrap:wrap;gap:4px;width:100%">` +
      `<button type="button" class="gl-opt ${p.cols?.[slot] ? '' : 'on'}" style="flex:0 0 auto" data-k="col:${slot}" data-v="">AUTO</button>` +
      Object.entries(GCOL).map(([k, [c, n]]) => `<button type="button" class="gl-opt ${p.cols?.[slot] === k ? 'on' : ''}" style="flex:0 0 auto;padding:4px" title="${n}" data-k="col:${slot}" data-v="${k}"><i style="background:#${new THREE.Color(c).getHexString()}"></i></button>`).join('') + '</div>').join('');
  else if (gl.tab === 'stk') opts = `<h4>STICKERS <small>pick up to 8 · ${(p.stk || []).length}/8</small></h4>` + Object.entries(STK).map(([k, [n]]) => `<button type="button" class="gl-opt ${(p.stk || []).includes(k) ? 'on' : ''}" data-k="stk" data-v="${k}"><i style="width:22px;height:22px;border:0;background:url(${stkTex(k).image.toDataURL()}) center/contain no-repeat"></i>${n}</button>`).join('');
  else if (gl.tab === 'deco') opts = '<h4>EXTRAS <small>pick any</small></h4>' + Object.entries(JUNK.deco).map(([k, [n]]) => `<button type="button" class="gl-opt ${p.deco.includes(k) ? 'on' : ''}" data-k="deco" data-v="${k}">${p.deco.includes(k) ? '✓ ' : '+ '}${n}</button>`).join('');
  else opts = `<h4>${GSLOTS.find((x) => x[0] === gl.tab)[1]}</h4>` + Object.entries(JUNK[gl.tab]).map(([k, [n]]) => `<button type="button" class="gl-opt ${p[gl.tab] === k ? 'on' : ''}" data-k="${gl.tab}" data-v="${k}">${n}</button>`).join('');
  $('glOpts').innerHTML = opts;
  $('glTabs').querySelectorAll('button').forEach((b) => b.onclick = () => { gl.tab = b.dataset.s; uiSound('click'); glRenderParts(); });
  $('glOpts').querySelectorAll('.gl-opt').forEach((b) => b.onclick = () => {
    const k = b.dataset.k, v = b.dataset.v;
    if (k === 'deco') p.deco = p.deco.includes(v) ? p.deco.filter((x) => x !== v) : [...p.deco, v];
    else if (k === 'stk') { const a = p.stk || []; p.stk = a.includes(v) ? a.filter((x) => x !== v) : a.length < 8 ? [...a, v] : a; }
    else if (k.startsWith('col:')) { p.cols = p.cols || {}; if (v) p.cols[k.slice(4)] = v; else delete p.cols[k.slice(4)]; }
    else p[k] = v;
    uiSound('click'); glRenderParts(); glModel(); glRenderNums();
  });
}
function glRenderTune() {
  const g = gl.g;
  $('glType').innerHTML = '<em>SHOT TYPE</em>' + Object.entries(GTYPES).map(([k, t]) => `<button type="button" class="${g.type === k ? 'on' : ''}" data-t="${k}" title="${t.desc}">${t.name}${t.cost ? ` <small>${t.cost} PTS</small>` : ''}</button>`).join('');
  $('glType').querySelectorAll('button').forEach((b) => b.onclick = () => {
    const t = b.dataset.t, was = g.type; g.type = t;
    if (gunCost(g) > GUN_BUDGET) { g.type = was; $('glMsg').textContent = `Not enough points for ${GTYPES[t].name}. Lower a slider first.`; uiSound('click'); return; }
    $('glMsg').textContent = ''; uiSound('click'); glRenderTune();
  });
  $('glSliders').innerHTML = GSTAT.map(([k, n]) => `<label class="gl-sl"><span>${n}</span><input type="range" min="1" max="10" step="1" value="${g.stats[k]}" data-k="${k}"><b>${g.stats[k]}</b></label>`).join('');
  $('glSliders').querySelectorAll('input').forEach((inp) => inp.oninput = () => {
    const k = inp.dataset.k, want = +inp.value, was = g.stats[k]; g.stats[k] = want;
    while (gunCost(g) > GUN_BUDGET && g.stats[k] > was) g.stats[k]--; // can't spend points you don't have
    if (g.stats[k] < want) $('glMsg').textContent = 'Out of points: lower another stat to push this one higher.'; else $('glMsg').textContent = '';
    inp.value = g.stats[k]; inp.nextElementSibling.textContent = g.stats[k]; glRenderBudget(); glRenderNums();
  });
  glRenderBudget(); glRenderNums();
}
function glRenderBudget() {
  const used = gunCost(gl.g), left = GUN_BUDGET - used;
  $('glBudget').innerHTML = `<em>POINTS LEFT</em><b class="${left ? '' : 'zero'}">${left}</b><span class="gl-pips">${[...Array(GUN_BUDGET)].map((_, i) => `<i class="${i < used ? 'u' : ''}"></i>`).join('')}</span><small>Every stat starts at 1. Levels past 5 cost 2 points each.</small>`;
}
function glRenderNums() {
  const n = gunNumbers(gl.g), deg = (r) => (r * 180 / Math.PI).toFixed(1);
  $('glNums').innerHTML = `<span><em>DAMAGE</em><b>${n.pellets ? n.pellets + '×' : ''}${n.body}</b><small>HEAD ${n.head}</small></span><span><em>FIRE RATE</em><b>${n.burst ? Math.round(60 / n.gap) : n.rpm}</b><small>${n.burst ? 'BURSTS/MIN' : n.semi ? 'RPM · SEMI' : 'RPM'}</small></span><span><em>DPS</em><b>${n.dps}</b><small>PER SEC</small></span>` +
    `<span><em>RANGE</em><b>${n.fall[0]}–${n.range}</b><small>M</small></span><span><em>SPREAD</em><b>${deg(n.hip)}°</b><small>HIP</small></span><span><em>MAG</em><b>${n.mag}</b><small>ROUNDS</small></span><span><em>RELOAD</em><b>${n.reload}</b><small>SEC</small></span>`;
}
function glSave() {
  const g = gl.g; g.name = $('glName').value; gunFix(g);
  if (!gl.editing) { if (guns.length >= GUN_MAX) { $('glMsg').textContent = `The bench holds ${GUN_MAX} guns. Delete one first.`; return; } g.id = 'g_' + Date.now().toString(36); guns.push(g); }
  else { const i = guns.findIndex((x) => x.id === gl.editing); g.id = gl.editing; guns[i] = g; }
  gunRegister(g); gunsStore(); uiSound('click');
  if (wid() === g.id) applyLoadout(); // refresh the equipped copy
  glClose(false); lbOpen('weapons'); selectGear(Math.max(0, GEAR_ORDER.indexOf(g.id)), true);
}
function glDelete() {
  const b = $('glDelete'); if (b.dataset.c !== '1') { b.dataset.c = '1'; b.textContent = 'CONFIRM DELETE?'; setTimeout(() => { b.dataset.c = ''; b.textContent = 'DELETE'; }, 3000); return; }
  b.dataset.c = ''; b.textContent = 'DELETE';
  const id = gl.editing; guns = guns.filter((x) => x.id !== id); gunsStore();
  let touched = false; for (const e of roster) if (e.w === id) { e.w = 'rifle'; touched = true; } if (touched) rosterStore();
  if (weaponId === id) setWeapon('rifle');
  gunUnregister(id); glClose();
}
$('glCancel').onclick = () => { uiSound('click'); glClose(); };
$('glSave').onclick = glSave; $('glDelete').onclick = glDelete;
$('glRandom').onclick = () => { gl.g.parts = gunRandomParts(); uiSound('click'); glRenderParts(); glModel(); };
$('loBuild').onclick = () => { uiSound('click'); glOpen(null); };
$('loEditGun').onclick = () => { uiSound('click'); glOpen(GEAR_ORDER[lo.sel]); };
addEventListener('keydown', (e) => { if (gl.open && e.code === 'Escape' && document.activeElement !== $('glName')) { e.stopImmediatePropagation(); glClose(); } }, true);
addEventListener('resize', () => { if (gl.open) glSize(); });

// ---------- Mode select (channel select) ----------
const MODES = {
  duel: { name: '1V1 PARDON DUEL', jp: '恩赦デュエル', ch: '01', tag: 'BEST OF 3 ROUNDS', color: '#ff2e93', clock: 90, sd: 20, hp: MAX_HP,
    desc: 'The classic. 150 HP, 90-second rounds, DEAD AIR sudden death in the last 20. First to two rounds wins. Goes on your record.' },
  waves: { name: 'ENDLESS WAVES', jp: '無限ウェーブ', ch: '02', tag: 'ONE LIFE · NO BREAKS', color: '#ffe03a', clock: Infinity, sd: 0, hp: MAX_HP, waves: true,
    desc: 'One life, no breaks. Drop a convict and the next one is already coming. Every downed convict drops a med kit (+50 HP), and the rivals get sharper every 3 waves. How long can you stay on air?' },
  tourney: { name: 'PARDON TOURNAMENT', jp: '恩赦トーナメント', ch: '03', tag: 'QUARTER → SEMI → GRAND FINAL', color: '#2bf0ff', clock: 90, sd: 20, hp: MAX_HP, tourney: true,
    desc: 'Three best-of-3 bouts in a row, each rival tougher than the last. Lose once and you are out. Win the Grand Final for the pardon.' },
};
delete MODES.tourney; // removed at Bort's request (2026-12-10); tournament code paths stay dormant
MODES.gungame = { name: 'GUN GAME', jp: 'ガンゲーム', ch: '03', tag: '9 WEAPONS · FIRST THROUGH WINS', color: '#c6ff2e', clock: Infinity, sd: 0, hp: MAX_HP, gungame: true,
  desc: 'Same gun for both. Every kill moves you up to the next weapon. First to land a kill with the last one wins. Loadouts are ignored.' };
const GG = ['rifle', 'smg', 'plasma', 'slinger', 'splatter', 'jump', 'capsule', 'flash', 'rail']; // fixed Gun Game ladder
const STAGES = ['QUARTERFINAL', 'SEMIFINAL', 'GRAND FINAL'];
const tour = { stage: 0, beaten: [] };
const stepDiff = (d, n) => { const L = ['easy', 'normal', 'hard']; return L[Math.min(2, Math.max(0, L.indexOf(d) + n))]; };
const MODE_ICON = {
  duel: '<circle cx="18" cy="20" r="11"/><circle cx="46" cy="20" r="11"/><text x="32" y="26" text-anchor="middle" class="a" font-size="16" font-weight="900">VS</text>',
  waves: '<path d="M2 30 Q10 14 18 30 T34 30 T50 30 T62 30" class="w"/><path d="M2 20 Q10 4 18 20 T34 20 T50 20 T62 20" class="w"/><circle cx="54" cy="8" r="5" class="a"/>',
  tourney: '<path d="M4 6h10v8h10v12H14v8H4M60 6H50v8H40v12h10v8h10" class="w"/><rect x="26" y="14" width="12" height="16" class="a"/>',
  gungame: '<path d="M6 32h10V22h10V12h10V4h10" class="w"/><path d="M48 2l10 4-10 4z" class="a"/>',
};
let modeId = 'duel', diffId = 'normal';
try { if (DIFF[localStorage.getItem('dustline.diff')]) diffId = localStorage.getItem('dustline.diff'); } catch (e) { /* storage unavailable */ }
const MODE = () => MODES[match.mode || modeId];
// ---------- DRONE HUNT: solo, endless drone swarms from every side ----------
MODES.drones = { name: 'DRONE HUNT', jp: 'ドローン狩り', ch: '04', tag: 'SOLO · ENDLESS SWARMS', color: '#2bf0ff', clock: Infinity, sd: 0, hp: MAX_HP, drones: true,
  desc: 'No rival, just drones. Swarms come in from every side, wave after wave, and each wave is faster, smarter and bigger. Points per drone, bonus for combos and quick kills. One life.' };
MODE_ICON.drones = '<circle cx="32" cy="20" r="7" class="a"/><path d="M8 10h14M42 10h14M15 10v6l10 4M49 10v6l-10 4M20 32l6-6M44 32l-6-6" class="w"/>';
// TEAM MODES (big map only): solo with bot teammates, or online co-op with a friend on your team
MODES.tdm = { name: 'TEAM DEATHMATCH', jp: 'チームデスマッチ', ch: '05', tag: 'TEAMS · FIRST TO 30 KILLS', color: '#20e3b2', clock: Infinity, sd: 0, hp: MAX_HP, team: 'tdm',
  desc: 'MINT vs PINK on any map (BROADCAST DISTRICT is the big one). 4 vs 4 on the big map, 3 vs 3 on the others: you plus bot teammates, or you and a friend online. Every drop is a point; first team to 30 or the most after 8 minutes wins. Respawn in 5 seconds.' };
MODES.ctf = { name: 'CAPTURE THE FLAG', jp: 'フラッグ戦', ch: '06', tag: 'TEAMS · FIRST TO 3 CAPTURES', color: '#ff7a1a', clock: Infinity, sd: 0, hp: MAX_HP, team: 'ctf',
  desc: '3 vs 3. Run into the PINK lot, grab their flag and bring it home while your own flag is safe. You spawn a short run from your own flag, close enough to defend it. Touch your dropped flag to send it home. Solo with bot teammates or online co-op. First to 3 captures, 10 minutes.' };
MODES.rush = { name: 'FLAG RUSH', jp: 'フラッグラッシュ', ch: '07', tag: 'FREE FOR ALL · 3 FLAGS · MOST WINS', color: '#ffe03a', clock: Infinity, sd: 0, hp: MAX_HP, team: 'rush', race: true,
  desc: 'A pure movement race, every convict for themselves. No guns, no fighting, no teams: three runners drop in somewhere random on a 240 m street. Three flags land one at a time (the first about a minute in), an arrow points the way. Slide, jump, hit the boost strips. Most flags wins; one each is a draw.' };
const RACE = () => !!MODES[match.mode]?.race && match.state !== 'menu'; // FLAG RUSH: movement only, every weapon is off
MODE_ICON.rush = '<path d="M32 36V6" class="w"/><path d="M32 7l18 6-18 6z" class="a"/><circle cx="10" cy="30" r="4" class="w"/><circle cx="54" cy="30" r="4" class="w"/><circle cx="20" cy="10" r="4" class="w"/>';
MODE_ICON.tdm = '<circle cx="14" cy="14" r="6" class="a"/><circle cx="26" cy="22" r="6" class="a"/><circle cx="38" cy="14" r="6" class="w"/><circle cx="50" cy="22" r="6" class="w"/>';
MODE_ICON.ctf = '<path d="M14 36V4" class="w"/><path d="M14 5l22 7-22 7z" class="a"/><path d="M50 36V14" class="w"/><path d="M50 15l-12 4 12 4z" class="w"/>';
const DRONE_T = {
  gnat: { name: 'GNAT', hp: 20, r: 0.34, speed: 8.5, pts: 50, dmg: 6, from: 1, eye: 0xffe600 },
  brick: { name: 'BRICK', hp: 120, r: 0.62, speed: 3.4, pts: 160, dmg: 18, armor: 0.6, from: 2, eye: 0xff7a1a },
  spitter: { name: 'SPITTER', hp: 45, r: 0.44, speed: 5, pts: 110, dmg: 9, from: 3, eye: 0xff2e93 },
  diver: { name: 'DIVER', hp: 35, r: 0.42, speed: 7, pts: 130, dmg: 30, from: 4, eye: 0xff3b2e },
};
const SW_DIFF = { easy: { hp: 0.8, dmg: 0.7 }, normal: { hp: 1, dmg: 1 }, hard: { hp: 1.25, dmg: 1.3 } };
const SW = () => !!MODE().drones && match.state !== 'menu';
const swarm = { list: [], shots: [], queue: [], wave: 0, spawnT: 0, breakT: 0, combo: 0, lastKill: -9, pts: 0, kills: 0, best: 0, quick: 0, byType: {}, waves: [], cur: null, lastBy: null };
const swNow = () => performance.now() / 1000;
const swGeo = {
  ball: new THREE.SphereGeometry(1, 16, 12), hex: new THREE.CylinderGeometry(1, 1, 1, 6), disc: new THREE.CylinderGeometry(1, 1, 0.04, 14),
  cone: new THREE.ConeGeometry(1, 1, 10), arm: new THREE.BoxGeometry(1, 0.06, 0.08), eye: new THREE.SphereGeometry(1, 10, 8),
};
const swMat = { body: toon(0x2a2d3a), plate: toon(0x4a4f5e), dark: toon(0x15141c), rotor: new THREE.MeshBasicMaterial({ color: 0xb8c0d8, transparent: true, opacity: 0.35, depthWrite: false }) };
function swPart(geo, mat, s, p, ink = 0.02) { const m = new THREE.Mesh(geo, mat); m.scale.set(...s); m.position.set(...p); if (ink) outline(m, ink / Math.max(...s)); return m; }
function droneMesh(type) { // original drone designs: dark bodies, one bright accent (the eye / lights)
  const T = DRONE_T[type], g = new THREE.Group(), eyeMat = new THREE.MeshBasicMaterial({ color: T.eye }), rotors = [];
  const rotor = (x, y, z, r) => { const d = swPart(swGeo.disc, swMat.rotor, [r, 1, r], [x, y, z], 0); g.add(d); rotors.push(d); if (x || z) { const a = swPart(swGeo.arm, swMat.dark, [Math.hypot(x, z), 1, 1], [x / 2, y - 0.03, z / 2], 0); a.rotation.y = -Math.atan2(z, x); g.add(a); } };
  if (type === 'gnat') {
    g.add(swPart(swGeo.ball, swMat.body, [0.2, 0.15, 0.24], [0, 0, 0]));
    g.add(swPart(swGeo.eye, eyeMat, [0.07, 0.06, 0.05], [0, 0.01, 0.2], 0));
    rotor(0.24, 0.08, 0, 0.12); rotor(-0.24, 0.08, 0, 0.12);
    g.add(swPart(swGeo.cone, swMat.dark, [0.04, 0.16, 0.04], [0, -0.16, -0.05], 0));
  } else if (type === 'brick') {
    g.add(swPart(swGeo.hex, swMat.plate, [0.46, 0.42, 0.46], [0, 0, 0]));
    g.add(swPart(swGeo.hex, swMat.dark, [0.5, 0.08, 0.5], [0, 0.22, 0]));
    g.add(swPart(swGeo.hex, swMat.dark, [0.5, 0.08, 0.5], [0, -0.22, 0]));
    g.add(swPart(swGeo.arm, eyeMat, [0.36, 1.2, 0.6], [0, 0.04, 0.42], 0)); // visor slit
    for (const [x, z] of [[0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]]) rotor(x, 0.3, z, 0.22);
  } else if (type === 'spitter') {
    g.add(swPart(swGeo.ball, swMat.body, [0.3, 0.26, 0.3], [0, 0, 0]));
    g.add(swPart(swGeo.eye, eyeMat, [0.1, 0.1, 0.06], [0, 0.04, 0.27], 0));
    const gun = swPart(swGeo.hex, swMat.dark, [0.06, 0.3, 0.06], [0, -0.22, 0.14]); gun.rotation.x = Math.PI / 2; g.add(gun);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.035, 6, 24), swMat.dark); ring.rotation.x = Math.PI / 2; ring.position.y = 0.1; g.add(ring);
    rotor(0, 0.24, 0, 0.36);
  } else { // diver: a dart that hangs nose-down before it drops
    const body = swPart(swGeo.cone, swMat.body, [0.2, 0.62, 0.2], [0, 0, 0]); body.rotation.x = Math.PI; g.add(body);
    for (let i = 0; i < 3; i++) { const f = swPart(swGeo.arm, swMat.plate, [0.3, 1, 1], [0, 0.22, 0], 0); f.rotation.y = i * Math.PI / 3; g.add(f); }
    g.add(swPart(swGeo.eye, eyeMat, [0.07, 0.07, 0.07], [0, -0.2, 0.12], 0));
    rotor(0, 0.36, 0, 0.3);
  }
  g.userData = { rotors, eyeMat, eye: T.eye };
  return g;
}
function swarmClear() {
  for (const d of swarm.list) scene.remove(d.mesh); for (const s of swarm.shots) scene.remove(s.mesh);
  swarm.list.length = 0; swarm.shots.length = 0; swarm.queue.length = 0;
}
function swarmReset() {
  swarmClear(); Object.assign(swarm, { qn: 0, hold: 0, wave: 0, spawnT: 0, breakT: 2.2, combo: 0, lastKill: -9, pts: 0, kills: 0, best: 0, quick: 0, byType: {}, waves: [], cur: null, lastBy: null });
  for (const k of Object.keys(DRONE_T)) swarm.byType[k] = { spawned: 0, kills: 0, dmgToYou: 0, shotsAtYou: 0, hitsOnYou: 0 };
  // no convict rival: park the bot out of the arena
  bot.dead = true; bot.death = null; bot.hp = 0; bot.pos.set(0, -50, 0); botMesh.visible = false;
  rival.name = 'DRONE SWARM'; $('botName').textContent = 'SWARM'; document.body.classList.add('dronehunt'); updateSwarmHud();
}
function swarmWave() { // build the next wave's spawn queue: more drones, new types unlock, everything a bit faster and smarter
  const w = ++swarm.wave; swarm.cur = { wave: w, t0: swNow(), kills: 0, dmgTaken: 0, shots0: stats.you.shots, hits0: stats.you.hits, pts0: swarm.pts };
  const n = Math.min(60, Math.round(5 + 2.6 * w)), q = [];
  const wt = { gnat: 1, brick: w >= 2 ? 0.2 + 0.03 * w : 0, spitter: w >= 3 ? 0.28 + 0.03 * w : 0, diver: w >= 4 ? 0.22 + 0.03 * w : 0 };
  for (const [k, T] of Object.entries(DRONE_T)) if (T.from === w) q.push(k); // every new type shows up the wave it unlocks
  const tot = Object.values(wt).reduce((a, b) => a + b, 0);
  while (q.length < n) { let r = Math.random() * tot; for (const [k, v] of Object.entries(wt)) { if ((r -= v) <= 0) { q.push(k); break; } } }
  for (let i = q.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [q[i], q[j]] = [q[j], q[i]]; }
  // spawn in small packs from random sides, so pressure comes from every direction
  swarm.queue = []; let side = 0, edge = 0;
  q.forEach((t, i) => { if (i % 3 === 0) { side = (Math.random() * 4) | 0; edge = (Math.random() * 2 - 1) * (ARENA - 4); } swarm.queue.push({ t, side, edge: edge + (Math.random() - 0.5) * 6 }); });
  swarm.spawnT = 0.2; match.round = w;
  banner(`WAVE ${w}`); hype(0.5); sfx('boom', 0.6);
  setTimeout(() => { if (match.state === 'playing' && SW()) banner(''); }, 1700);
  updateSwarmHud();
}
function swarmSpawn(e) {
  const T = DRONE_T[e.t], w = swarm.wave, dm = SW_DIFF[match.baseDiff] || SW_DIFF.normal, L = ARENA - 1;
  const pos = new THREE.Vector3(e.side === 0 ? L : e.side === 1 ? -L : e.edge, 5 + Math.random() * 4, e.side === 2 ? L : e.side === 3 ? -L : e.edge);
  pos.x = Math.max(-L, Math.min(L, pos.x)); pos.z = Math.max(-L, Math.min(L, pos.z));
  const mesh = droneMesh(e.t); mesh.position.copy(pos); scene.add(mesh);
  const elite = w >= 5 && Math.random() < Math.min(0.4, 0.05 * (w - 4)); // ELITE drones from wave 5: tougher, faster, hit harder
  const hp = Math.round(T.hp * dm.hp * (1 + 0.07 * (w - 1)) * (elite ? 1.8 : 1));
  if (elite) { mesh.scale.setScalar(1.25); mesh.userData.eye = 0xffffff; }
  swarm.list.push({ id: (swarm.nid = (swarm.nid || 0) + 1), type: e.t, T: elite ? { ...T, r: T.r * 1.2, speed: T.speed * 1.2, dmg: T.dmg * 1.4, pts: T.pts * 2 } : T, elite, hp, max: hp, pos, vel: new THREE.Vector3(), mesh, born: swNow(), cd: 1 + Math.random(), side: Math.random() < 0.5 ? -1 : 1, ph: Math.random() * 6, state: 'fly', st: 0, flash: 0, chk: 0, climb: 0, juke: 0 });
  swarm.byType[e.t].spawned++;
}
const swSpeed = () => Math.min(1.9, 1 + 0.07 * (swarm.wave - 1)); // faster every wave
const swSmart = () => Math.min(1, (swarm.wave - 1) / 8); // 0 = dumb homing, 1 = flanks, leads shots, dodges your aim
const swDmg = (T) => T.dmg * (SW_DIFF[match.baseDiff] || SW_DIFF.normal).dmg * Math.min(1.8, 1 + 0.05 * (swarm.wave - 1));
function swHurt(d, dmg, big) { swarm.lastBy = d.type; swarm.byType[d.type].dmgToYou += dmg; swarm.byType[d.type].hitsOnYou++; if (swarm.cur) swarm.cur.dmgTaken += dmg; hurtPlayer(dmg, d.pos.clone(), big); }
function updateSwarm(dt, pass = 0) { // pass 1/2: co-op host, drones after me / after my friend
  if (!MODE().drones || match.state === 'menu') { if (swarm.list.length || swarm.shots.length) swarmClear(); return; }
  if (!pass && coop()) { if (NET.host) swarmCoopHost(dt); else { swarmGuest(dt); updateSwarmHud(); } return; }
  const now = swNow(), t = now;
  for (const d of swarm.list) { // looks first, so they keep hovering between waves and after the run
    for (const r of d.mesh.userData.rotors) r.rotation.y += dt * 40;
    d.flash = Math.max(0, d.flash - dt * 5); const es = d.elite ? 1.25 : 1, s = (1 + d.flash * 0.18) * es; d.mesh.scale.set(s, (1 + d.flash * 0.1) * es, s);
    const blink = d.state === 'lock' ? (Math.sin(now * 26) > 0 ? 0xffffff : d.mesh.userData.eye) : d.charge > 0 ? 0xffffff : d.flash > 0.4 ? 0xffffff : d.mesh.userData.eye;
    d.mesh.userData.eyeMat.color.setHex(blink);
  }
  if (match.state !== 'playing') { for (const d of swarm.list) { d.pos.y += Math.sin(t * 2 + d.ph) * dt * 0.3; d.mesh.position.copy(d.pos); } return; }
  // waves: a short breather, then the next one streams in
  if (pass !== 2 && !swarm.list.length && !swarm.hold && !swarm.queue.length) {
    if (swarm.wave > 0 && swarm.cur && !swarm.cur.done) swarmWaveClear();
    const bt0 = Math.ceil(swarm.breakT);
    if ((swarm.breakT -= dt) <= 0) swarmWave();
    else if (swarm.wave > 0 && swarm.breakT <= 3 && Math.ceil(swarm.breakT) !== bt0) banner(String(Math.ceil(swarm.breakT))); // next-wave count-in
  }
  if (pass !== 2 && swarm.queue.length && (swarm.spawnT -= dt) <= 0) { swarmSpawn(swarm.queue.shift()); swarm.spawnT = Math.max(0.22, 0.55 / (1 + 0.08 * swarm.wave)); }
  const P = playerAimPoint(), sp = swSpeed(), sm = swSmart(), look = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion), L = ARENA - 0.8;
  for (let i = swarm.list.length - 1; i >= 0; i--) {
    const d = swarm.list[i], T = d.T, to = P.clone().sub(d.pos), dist = to.length(), dir = to.clone().divideScalar(dist || 1);
    d.cd -= dt; d.st += dt; d.charge = Math.max(0, (d.charge || 0) - dt);
    const want = new THREE.Vector3(); let speed = T.speed * sp, steer = 3;
    const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(d.side);
    if (d.type === 'gnat') {
      want.copy(dir); if (dist > 4) want.addScaledVector(side, 0.35 + sm * 0.6 * Math.min(1, dist / 12)).addScaledVector(side, Math.sin(t * 5 + d.ph) * 0.5);
      if (d.cd <= 0 && dist < 0.95) { swHurt(d, swDmg(T), false); sfx('zap', 0.6); d.cd = 0.9; d.vel.copy(dir).multiplyScalar(-9).setY(3); }
      steer = 5;
    } else if (d.type === 'brick') {
      want.copy(dir); if (d.cd > 0.6) want.negate();
      if (d.cd <= 0 && dist < 1.3) { swHurt(d, swDmg(T), true); sfx('clang', 1); addShake(0.15); player.vel.addScaledVector(dir.clone().setY(0).normalize(), 7); d.cd = 1.6; d.vel.copy(dir).multiplyScalar(-5); }
      steer = 1.5;
    } else if (d.type === 'spitter') {
      const flat = Math.hypot(to.x, to.z), hy = 3.6 + Math.sin(d.ph) * 1.2;
      want.copy(side).multiplyScalar(0.9); if (flat < 10) want.addScaledVector(dir, -1); else if (flat > 18) want.addScaledVector(dir, 1);
      want.y += (P.y + hy - d.pos.y) * 0.5;
      if (d.cd <= 0.25 && !d.charge && dist < 32 && d.cd > 0) d.charge = 0.25; // eye flashes white just before it fires
      if (d.cd <= 0 && dist < 32) { d.cd = (2.4 - sm * 0.9) * (0.8 + Math.random() * 0.4); if (!blocked(d.pos, P)) swShoot(d, P, sm); }
      speed *= 0.8;
    } else { // diver: climb above you, lock, drop
      if (d.state === 'fly') { const above = new THREE.Vector3(player.pos.x + d.side * 3, 10, player.pos.z + 2).sub(d.pos); want.copy(above).normalize(); if (above.length() < 2.5 || d.st > 4.5) { d.state = 'lock'; d.st = 0; sfx('disc', 0.5); } }
      else if (d.state === 'lock') { speed = 0.5; want.set(0, 0, 0); if (d.st > 0.75 - sm * 0.25) { const aimAt = player.pos.clone().addScaledVector(player.vel, 0.45 * sm).setY(player.pos.y + 0.6); d.vel.copy(aimAt.sub(d.pos).normalize().multiplyScalar(19 * Math.min(1.4, sp))); d.state = 'dive'; d.st = 0; } }
      else { d.mesh.position.copy(d.pos.addScaledVector(d.vel, dt)); d.mesh.lookAt(d.pos.clone().add(d.vel)); d.mesh.rotateX(Math.PI / 2);
        if (d.pos.y < 0.4 || d.st > 2 || P.distanceTo(d.pos) < 1.1 || (d.chk -= dt) <= 0 && (d.chk = 0.05, blocked(d.pos, d.pos.clone().addScaledVector(d.vel, 0.06)))) swBoom(d, false);
        continue; }
    }
    // dodge: smarter drones juke sideways when you hold your crosshair on them
    if (sm > 0.25 && d.type !== 'brick' && (d.juke -= dt) <= 0 && dist < 30) { const a = look.angleTo(d.pos.clone().sub(camera.position).normalize()); if (a < 0.06) { d.vel.addScaledVector(side, (5 + 5 * sm) * (Math.random() < 0.5 ? -1 : 1)); d.juke = 1.6 - sm * 0.7; } }
    // separation + walls: don't stack up, climb over cover
    for (const o of swarm.list) if (o !== d) { const dx = d.pos.x - o.pos.x, dy = d.pos.y - o.pos.y, dz = d.pos.z - o.pos.z, q = dx * dx + dy * dy + dz * dz, rr = (T.r + o.T.r) * 1.6; if (q < rr * rr && q > 1e-6) { const k = (rr - Math.sqrt(q)) * 2; want.x += dx * k; want.y += dy * k * 0.5; want.z += dz * k; } }
    if ((d.chk -= dt) <= 0) { d.chk = 0.25; d.climb = blocked(d.pos, d.pos.clone().addScaledVector(want.clone().normalize(), 1.6)) ? 1 : 0; }
    if (d.climb) want.y += 1.4;
    if (d.type !== 'spitter' && d.type !== 'diver' && dist > 3) want.y += (P.y + 0.3 - d.pos.y) * 0.1;
    want.normalize().multiplyScalar(speed);
    d.vel.lerp(want, Math.min(1, steer * dt));
    d.pos.addScaledVector(d.vel, dt);
    d.pos.x = Math.max(-L, Math.min(L, d.pos.x)); d.pos.z = Math.max(-L, Math.min(L, d.pos.z)); d.pos.y = Math.max(0.7, Math.min(14, d.pos.y));
    d.mesh.position.copy(d.pos); d.mesh.position.y += Math.sin(t * 7 + d.ph) * 0.04;
    d.mesh.rotation.set(Math.min(0.5, d.vel.length() * 0.04), Math.atan2(dir.x, dir.z), -d.vel.dot(side) * 0.03);
  }
  for (let i = swarm.shots.length - 1; i >= 0; i--) { // spitter bolts
    if ((pass === 1 && swarm.shots[i].tm) || (pass === 2 && !swarm.shots[i].tm)) continue;
    const s = swarm.shots[i], prev = s.pos.clone(); s.life -= dt; s.pos.addScaledVector(s.vel, dt); s.mesh.position.copy(s.pos);
    const px = s.pos.x - player.pos.x, pz = s.pos.z - player.pos.z;
    if (player.hp > 0 && px * px + pz * pz < 0.45 * 0.45 && s.pos.y > player.pos.y && s.pos.y < player.pos.y + 1.9) { const d = { type: 'spitter', pos: prev }; swHurt(d, s.dmg, false); impact(s.pos, 0xff2e93); s.life = 0; }
    else if (s.pos.y < 0.05 || (s.chk = (s.chk || 0) + 1) % 2 === 0 && blocked(prev, s.pos)) { impact(s.pos, 0xff2e93); s.life = 0; }
    if (s.life <= 0) { scene.remove(s.mesh); swarm.shots.splice(i, 1); }
  }
  updateSwarmHud();
}
function swShoot(d, P, sm) {
  const speed = 20 + swarm.wave * 0.6, aim = P.clone().setY(P.y - 0.25);
  if (sm > 0.35) aim.addScaledVector(player.vel, (d.pos.distanceTo(P) / speed) * sm); // leads your movement on later waves
  aim.x += (Math.random() - 0.5) * (1.4 - sm); aim.z += (Math.random() - 0.5) * (1.4 - sm);
  const mesh = new THREE.Mesh(swGeo.eye, new THREE.MeshBasicMaterial({ color: 0xff2e93 })); mesh.scale.setScalar(0.1);
  const pos = d.pos.clone(); mesh.position.copy(pos); scene.add(mesh);
  swarm.shots.push({ pos, vel: aim.sub(pos).normalize().multiplyScalar(speed), mesh, life: 3, dmg: swDmg(d.T), tm: !!NET.proxy });
  { const sh = swarm.shots[swarm.shots.length - 1]; if (NET.on && NET.host && coop()) netSend({ t: 'sws', p: [r2(pos.x), r2(pos.y), r2(pos.z)], v: [r2(sh.vel.x), r2(sh.vel.y), r2(sh.vel.z)] }); }
  swarm.byType.spitter.shotsAtYou++; sfx('orb', 0.35);
}
function swBoom(d, byYou) { // diver detonation: hurts you if it lands close; shot down in the air it also takes nearby drones with it
  const p = d.pos.clone(), R = 2.8; swRemove(d);
  starBurst(p.clone().setY(Math.max(0.5, p.y)), 0xff7a1a, 1.4); boostRing(p, 0xff7a1a); sfx('boom', 1.1); addShake(0.12);
  const pc = playerAimPoint(), dd = pc.distanceTo(p);
  if (dd < R && player.hp > 0) swHurt(d, swDmg(d.T) * (byYou ? 0.4 : 1) * (1 - 0.5 * dd / R), true);
  if (byYou) for (const o of [...swarm.list]) { const k = o.pos.distanceTo(p); if (k < R + o.T.r) droneDamage(o, 60 * (1 - 0.5 * k / R), false, o.pos.clone(), o.pos.clone().sub(p).normalize(), true); }
}
function swRemove(d) { const i = swarm.list.indexOf(d); if (i >= 0) swarm.list.splice(i, 1); scene.remove(d.mesh); }
function droneDamage(d, dmg, head, point, dir, chain) {
  if (d.hp <= 0 || match.state !== 'playing') return;
  if (d.T.armor) dmg *= d.T.armor;
  if (head) dmg *= 1.25;
  dmg = Math.round(dmg * (signature() ? 1.1 : classSyn() ? 1.05 : 1));
  if (coop() && !NET.host) { // co-op guest: the host owns the drones
    stats.you.dmg += Math.min(Math.max(d.hp, 0), dmg); if (head) stats.you.heads++; dmgNumber(point, dmg, head); d.flash = 1; showHit(head); sfx(head ? 'head' : 'hit', 0.7);
    hitSparks(point, dir, head ? 10 : 6, d.T.armor ? 0xffe0a0 : d.mesh.userData.eye); netSend({ t: 'ddmg', id: d.id, d: dmg }); return;
  }
  stats.you.dmg += Math.min(Math.max(d.hp, 0), dmg); if (head) stats.you.heads++; dmgNumber(point, dmg, head);
  d.hp -= dmg; d.flash = 1; showHit(head); sfx(head ? 'head' : 'hit', 0.7);
  hitSparks(point, dir, head ? 10 : 6, d.T.armor ? 0xffe0a0 : d.mesh.userData.eye); if (d.T.armor) sfx('clang', 0.5);
  if (d.type !== 'brick') d.vel.addScaledVector(dir, 2.5);
  if (d.hp <= 0) droneKill(d, chain);
}
function droneKill(d, chain) {
  const now = swNow(), T = d.T, w = swarm.wave;
  swarm.combo = now - swarm.lastKill < 2.5 ? swarm.combo + 1 : 1; swarm.lastKill = now; swarm.best = Math.max(swarm.best, swarm.combo);
  const quick = now - d.born < 4, mult = Math.min(3, 1 + 0.25 * (swarm.combo - 1));
  const pts = Math.round(T.pts * (1 + 0.1 * (w - 1)) * mult * (quick ? 1.5 : 1) * (DIFF_MUL[match.baseDiff] || 1));
  swarm.pts += pts; swarm.kills++; if (quick) swarm.quick++; swarm.byType[d.type].kills++; if (swarm.cur) swarm.cur.kills++; stats.you.kills++;
  beatPop(`+${pts}${swarm.combo > 1 ? ` · x${swarm.combo} COMBO` : ''}${quick ? ' · QUICK' : ''}${chain ? ' · CHAIN' : ''}`);
  hype(0.15 + Math.min(0.5, swarm.combo * 0.05), 'mint');
  if (d.type === 'diver') { swBoom(d, true); return; }
  const p = d.pos.clone(); swRemove(d);
  starBurst(p, d.mesh.userData.eye, 0.5 + T.r); hitSparks(p, _UP, 10, d.mesh.userData.eye); dustPuff(p.clone().setY(Math.max(0.2, p.y - 0.4)), 3, 0.18); sfx('boom', 0.45);
  if (d.type === 'brick' && Math.random() < 0.4) { dropHeal(p); if (NET.on && NET.host && coop()) netSend({ t: 'heal', p: [r2(p.x), r2(p.y), r2(p.z)] }); }
}
function swarmWaveClear() {
  const c = swarm.cur; c.done = true; c.time = Math.round((swNow() - c.t0) * 10) / 10;
  const clean = c.dmgTaken < 1, bonus = Math.round(250 * c.wave * (clean ? 1.5 : 1) * (DIFF_MUL[match.baseDiff] || 1));
  swarm.pts += bonus; match.you++;
  swarm.waves.push({ wave: c.wave, time_s: c.time, kills: c.kills, dmg_taken: Math.round(c.dmgTaken), shots: stats.you.shots - c.shots0, hits: stats.you.hits - c.hits0, pts: swarm.pts - c.pts0 });
  commitRound(true);
  player.hp = Math.min(pMax(), player.hp + 25); player.nades = Math.min(NADE_COUNT + 1, (player.nades || 0) + 1); player.stims = Math.min(STIM.max, (player.stims || 0) + 1);
  banner(`WAVE ${c.wave} CLEARED`, `+${bonus}${clean ? ' · CLEAN' : ''}`); hype(0.8);
  setTimeout(() => { if (match.state === 'playing' && SW()) banner(''); }, 1500);
  if (NET.on && NET.host && coop()) { netSend({ t: 'swc', w: c.wave, b: bonus, cl: clean ? 1 : 0 }); coopRevive(); }
  swarm.breakT = Math.min(9, 6 + 0.25 * c.wave); // longer breather between waves to reload, heal and reposition
}
// hit tests used by the weapons (rays, projectile sweeps, splash, aim assist)
function swarmRay(o, d, maxT) {
  let best = null;
  for (const x of swarm.list) {
    const r = x.T.r * 1.2, oc = x.pos.clone().sub(o), tc = oc.dot(d); if (tc < 0) continue;
    const q = oc.lengthSq() - tc * tc; if (q > r * r) continue;
    const t = tc - Math.sqrt(r * r - q); if (t > maxT || (best && t > best.t)) continue;
    best = { t, point: o.clone().addScaledVector(d, Math.max(0, t)), head: q < (x.T.r * 0.35) ** 2, drone: x };
  }
  return best;
}
function swarmSweep(o, step, hitR) {
  const len2 = step.lengthSq(); let best = null;
  for (const x of swarm.list) {
    const k = len2 > 1e-8 ? Math.max(0, Math.min(1, x.pos.clone().sub(o).dot(step) / len2)) : 1, q = o.clone().addScaledVector(step, k), dd = q.distanceTo(x.pos);
    if (dd < x.T.r + hitR * 0.5 && (!best || k < best.k)) best = { k, point: q, head: dd < x.T.r * 0.35 };
  }
  return best;
}
function swarmNearest(p, maxD = Infinity) { let b = null, bd = maxD; for (const x of swarm.list) { const d = x.pos.distanceTo(p) - x.T.r; if (d < bd) { bd = d; b = x; } } return b; }
function swarmSplash(point, radius, maxDmg, dir) {
  let any = false, src = point.clone().setY(Math.max(point.y, 0.3));
  for (const x of [...swarm.list]) { const d = x.pos.distanceTo(point) - x.T.r * 0.5; if (d > radius || blocked(src, x.pos)) continue; any = true; droneDamage(x, maxDmg * (1 - 0.6 * Math.max(0, d) / radius), false, x.pos.clone(), dir); }
  return any;
}
function swarmAssist(dir, maxAng) {
  const o = aimOrigin(dir); let best = null, ba = maxAng;
  for (const x of swarm.list) { const to = x.pos.clone().sub(o), d = to.length(); if (d > 60) continue; const a = dir.angleTo(to.clone().normalize()); if (a < ba && !blocked(o, o.clone().addScaledVector(to, (d - 0.4) / d))) { ba = a; best = to; } }
  return best ? dir.clone().lerp(best.normalize(), 0.75).normalize() : dir;
}
function updateSwarmHud() {
  const el = $('swHud'); if (!el) return;
  if (!SW()) { el.classList.add('hidden'); return; }
  const left = swarm.list.length + (swarm.queue.length || swarm.qn || 0), cmb = swNow() - swarm.lastKill < 2.5 && swarm.combo > 1;
  el.innerHTML = `<span><em>SCORE</em><b>${swarm.pts.toLocaleString('en-US')}</b></span><span><em>WAVE ${Math.max(1, swarm.wave)}</em><b>${left}</b><small>DRONES LEFT</small></span><span class="${cmb ? 'hot' : ''}"><em>COMBO</em><b>x${cmb ? swarm.combo : 1}</b><small>${swarm.kills} DOWN</small></span>`;
  el.classList.remove('hidden');
}
// game mode: a small pop-up over the lobby's mode button (no separate screen)
function renderModePop() {
  $('modePop').innerHTML = '<em>GAME MODE</em>' + Object.entries(MODES).map(([id, m]) => `
    <button type="button" class="mp-row${id === modeId ? ' on' : ''}" data-id="${id}" style="--c:${m.color}">
      <span class="mp-icon">${svg(MODE_ICON[id])}</span><span class="mp-txt"><b>${m.name}</b><small>${m.tag}</small></span>${id === modeId ? '<i>✓</i>' : ''}
    </button>`).join('');
  $('modePop').querySelectorAll('.mp-row').forEach((b) => b.onclick = (e) => { e.stopPropagation(); pickMode(b.dataset.id); });
}
function openModes() { if (match.state !== 'menu') return; uiSound('click'); renderModePop(); $('modePop').hidden = false; $('lbModeBtn').setAttribute('aria-expanded', 'true'); }
function closeModes() { $('modePop').hidden = true; $('lbModeBtn').setAttribute('aria-expanded', 'false'); }
function pickMode(id) {
  if (NET.conn?.open && MODES[id]) netSend({ t: 'mode', id }); // online: the mode is shared
  modeId = id; uiSound('scratch'); if (id === 'tourney') { tour.stage = 0; tour.beaten = []; tour.pts = 0; }
  closeModes(); lbRefresh();
}
{
  const showDiff = () => document.querySelectorAll('#lbDiff button').forEach((b) => b.classList.toggle('on', b.dataset.d === diffId));
  document.querySelectorAll('#lbDiff button').forEach((b) => b.onclick = () => { diffId = b.dataset.d; try { localStorage.setItem('dustline.diff', diffId); } catch (e) { /* storage unavailable */ } uiSound('click'); showDiff(); });
  showDiff();
  addEventListener('pointerdown', (e) => { if (!$('modePop').hidden && !e.target.closest('#modePop, #lbModeBtn')) closeModes(); });
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && !$('modePop').hidden) { e.stopImmediatePropagation(); closeModes(); } }, true);
}
// CRT channel switch + spray-paint wipe between screens
function channelSwitch(swap, fx = false) {
  if (!fx) { swap(); return; } // menus and tabs switch instantly; the CRT switch only plays going on air
  const el = $('tvfx'), cv = $('tvNoise'), g = cv.getContext('2d');
  cv.width = 160; cv.height = 90; el.classList.remove('hidden', 'run'); void el.offsetWidth; el.classList.add('run');
  uiSound('static');
  const t0 = performance.now();
  (function noise() {
    const t = performance.now() - t0; if (t > 420) return;
    const img = g.createImageData(160, 90);
    for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
    g.putImageData(img, 0, 0); requestAnimationFrame(noise);
  })();
  setTimeout(swap, 300);
  setTimeout(() => el.classList.add('hidden'), 820);
}

// ---------- Convict Creator screen: CONVICT INTAKE // BUILD YOUR CONTENDER ----------
const CR_TABS = [['build', 'BUILD', ['body', 'build', 'skin', 'grime', 'pose']], ['hair', 'HAIR', ['hair', 'hairCol']], ['hats', 'HATS', ['hat', 'hatCol', 'eyes', 'neck']], ['shirts', 'SHIRTS', ['shirt', 'shirtCol', 'print']],
  ['pants', 'PANTS', ['pants', 'pantsCol', 'pprint']], ['shoes', 'SHOES', ['shoes', 'shoesCol']], ['props', 'PROPS', ['gear', 'props']], ['face', 'FACE', ['face', 'brows', 'beard', 'marks', 'led', 'scar']], ['robot', 'HEAD UNIT', ['rhead', 'rface', 'rglow', 'rant', 'rears', 'rdecal']], ['chassis', 'CHASSIS', ['rchassis', 'rlimbs', 'rpaint', 'rcol2', 'rwear']], ['mods', 'MODS', ['head', 'torso', 'arms', 'legs', 'flair', 'pal']]];
const crTabsFor = (kind) => CR_TABS.filter(([id]) => (kind === 'Robot' ? !['hair', 'hats'].includes(id) : !['robot', 'chassis'].includes(id)));
const CR_ICON = { // tiny tab pictograms (24x24)
  build: '<path d="M12 3a3 3 0 1 1 0 6a3 3 0 1 1 0-6M7 11h10l-2 6h-2v4h-2v-4H9z"/>', hair: '<path d="M4 13C4 6 8 3 12 3s8 3 8 10c-2-3-4-4-8-4s-6 1-8 4z"/>',
  hats: '<path d="M5 14c0-6 3-9 7-9s7 3 7 9zM3 15h18v3H3z"/>', shirts: '<path d="M8 3l-5 4 3 4 2-1v11h8V10l2 1 3-4-5-4c-1 2-2 3-4 3S9 5 8 3z"/>',
  pants: '<path d="M6 3h12l1 18h-5l-2-11-2 11H5z"/>', shoes: '<path d="M3 14l2-8h5l2 4 8 3 1 4H3z"/>', props: '<path d="M7 5h10v14H7zM9 8h6v4H9zM11 14h2v2h-2z"/>',
  face: '<path d="M12 3c5 0 8 4 8 9s-3 9-8 9-8-4-8-9 3-9 8-9zM8 10h3v2H8zM13 10h3v2h-3zM9 15h6v2H9z"/>',
  robot: '<path d="M11 1h2v3h-2zM4 5h16v13H4zM7 9h4v3H7zM13 9h4v3h-4zM8 14h8v2H8zM1 9h3v5H1zM20 9h3v5h-3z"/>', chassis: '<path d="M7 3h10l3 4v6l-3 2v6H7v-6l-3-2V7zM10 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0M9 12h6v1H9z"/>', mods: '<path d="M10 2h4l1 3 3-1 2 3-2 2 2 3-2 3-3-1-1 3h-4l-1-3-3 1-2-3 2-3-2-2 2-3 3 1zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6"/>',
};
const COL_SLOT = { hairCol: HAIRCOLS, hatCol: WASHES, shirtCol: WASHES, pantsCol: WASHES, shoesCol: WASHES, led: LEDS, rglow: RGLOW, rcol2: WASHES };
const HUMAN_ONLY = ['hair', 'hairCol', 'hat', 'hatCol', 'eyes', 'beard', 'brows', 'face'];
const cr = { tab: 'build', open: false, rdr: null, t: 0, rot: 0.5, rotT: 0.5, drag: null, mug: false, model: null, idle: 0 };
const crPresetOn = () => fighterId !== 'custom';
function saveCustom() { try { localStorage.setItem('deadair.custom', JSON.stringify(custom)); } catch (e) { /* storage unavailable */ } }
function crInit() {
  const canvas = $('crCanvas');
  cr.rdr = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  cr.rdr.setPixelRatio(Math.min(devicePixelRatio, 2));
  cr.scene = new THREE.Scene();
  cr.scene.add(new THREE.AmbientLight(0xffffff, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(1.5, 2.5, 2.5); cr.scene.add(key);
  cr.cam = new THREE.PerspectiveCamera(30, 1, 0.1, 30); cr.cam.position.set(0, 1.25, 5.6); cr.cam.lookAt(0, 1.1, 0);
  cr.holder = new THREE.Group(); cr.scene.add(cr.holder);
  // drag to spin
  canvas.addEventListener('pointerdown', (e) => { cr.drag = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (cr.drag === null) return; cr.rotT += (e.clientX - cr.drag) * 0.012; cr.drag = e.clientX; });
  const up = () => { cr.drag = null; }; canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  document.querySelectorAll('#creator .cr-rot button').forEach((b) => b.onclick = () => {
    uiSound('click');
    if (b.dataset.a) cr.rotT += +b.dataset.a * Math.PI / 4;
    else { const r = +b.dataset.r, k = Math.round((cr.rotT - r) / (Math.PI * 2)); cr.rotT = r + k * Math.PI * 2; }
  });
  $('crName').addEventListener('input', () => {
    custom.name = $('crName').value.toUpperCase().replace(/[^A-Z0-9 \-_.!]/g, '').slice(0, 14);
    if ($('crName').value !== custom.name) $('crName').value = custom.name;
    toCustom(false); crChanged(false);
  });
  $('crName').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') $('crName').blur(); });
  $('crRandAll').onclick = () => { randomizeBuild(); uiSound('scratch'); toCustom(false); crChanged(); $('crName').value = custom.name; };
  $('crRand').onclick = () => { custom.name = randomCallsign(); $('crName').value = custom.name; uiSound('scratch'); toCustom(false); crChanged(false); $('crName').classList.remove('pop'); void $('crName').offsetWidth; $('crName').classList.add('pop'); };
  $('crMugBtn').onclick = () => { cr.mug = !cr.mug; uiSound('static'); if (cr.mug) { const k = Math.round(cr.rotT / (Math.PI * 2)); cr.rotT = k * Math.PI * 2; } crRender(); };
  $('crBack').onclick = () => { if (hub.fresh) return hubFreshEnd(false); uiSound('click'); saveCustom(); channelSwitch(() => { closeCreator(); showLobby(); }); };
  $('crNext').onclick = () => { if (hub.fresh) return hubFreshEnd(true); uiSound('scratch'); saveCustom(); channelSwitch(() => { closeCreator(); showLobby(); }); };
  addEventListener('resize', () => { if (cr.open) crSize(); });
  addEventListener('keydown', (e) => { if (cr.open && e.code === 'Escape') $('crBack').click(); });
}
function toCustom(render = true) { if (fighterId !== 'custom') { setFighter('custom'); if (render) crRender(); } }
function crSize() {
  const c = $('crCanvas'), w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
  cr.rdr.setSize(w, h, false); cr.cam.aspect = w / h;
  cr.baseZ = Math.max(5.2, 4.3 / Math.min(1, w / h * 1.1)); cr.cam.position.set(0, 1.2, cr.baseZ); cr.cam.lookAt(0, 1.12, 0); cr.cam.updateProjectionMatrix();
}
function crModel() {
  const f = F();
  if (cr.model) cr.holder.remove(cr.model);
  const rig = RIG.ready ? makeRig(f, { weapon: W().model, clip: 'Rest' }) : null;
  if (rig) { cr.model = rig; if (rig.userData.gun) rig.userData.gun.visible = false; cr.holder.add(rig); cr.squash = 1; return; }
  cr.model = makeRival({ ...f.look, kind: f.kind, extras: f.extras, weapon: W().model });
  cr.model.children[5].rotation.x = -0.15; cr.model.children[4].rotation.x = -0.1; // relaxed arms on the turntable
  cr.model.children[cr.model.children.length - 1].visible = false; // the weapon is picked on the next screen
  cr.holder.add(cr.model); cr.squash = 1;
}
function crChanged(rebuild = true) {
  FIGHTERS.custom = customFighter(); saveCustom(); hubSync();
  if (fighterId === 'custom') { applyLoadout(); if (rebuild) crModel(); }
  crRender();
}
const edOn = () => !!(window.__edReady && ed.on);
function chip(slot, id, label, on, extra = '') { return `<button class="cr-chip ${on ? 'on' : ''}" data-slot="${slot}" data-id="${id}" ${extra}>${label}</button>`; }
function crRender() {
  const f = F(), preset = crPresetOn(), kind = custom.kind;
  $('creator').classList.toggle('preset', preset);
  // quick-pick presets
  $('crQuick').innerHTML = `<em>QUICK-PICK</em>` + Object.entries(FIGHTERS).filter(([id]) => id !== 'custom').map(([id, x]) =>
    `<button class="cv ${id === fighterId ? 'on' : ''}" data-id="${id}" style="--k:${KIND_COLOR[x.kind]}"><span class="sw">${x.css.map((c) => `<i style="background:${c}"></i>`).join('')}</span>${x.name}</button>`).join('') +
    `<button class="cv cr-own ${preset ? '' : 'on'}" data-id="custom" style="--k:#ffe03a">★ BUILD YOUR OWN: ${custom.name || 'NO-NAME'}</button>`;
  $('crQuick').querySelectorAll('.cv').forEach((b) => b.onclick = () => { setFighter(b.dataset.id); uiSound('click'); crModel(); crRender(); });
  // dossier
  if (document.activeElement !== $('crName')) $('crName').value = custom.name;
  $('crKind').innerHTML = KINDS.map((k) => `<button class="cr-kind-b ${k === kind ? 'on' : ''}" data-k="${k}" style="--k:${KIND_COLOR[k]}"><b>${k.toUpperCase()}</b><small>${KIND_BLURB[k]}</small></button>`).join('');
  $('crKind').querySelectorAll('button').forEach((b) => b.onclick = () => { custom.kind = b.dataset.k; uiSound('scratch'); toCustom(false); crChanged(); wardenSay('in_' + b.dataset.k.toLowerCase(), { urgent: true }); });
  $('crCrimes').innerHTML = Object.entries(CRIMES).map(([id, x], i) => `<button class="cr-crime ${id === custom.crime ? 'on' : ''}" data-id="${id}" style="--r:${[-3, 2, -1.5, 3][i]}deg">${x.name}<small>${x.jp}</small></button>`).join('');
  $('crCrimes').querySelectorAll('button').forEach((b) => b.onclick = () => { custom.crime = b.dataset.id; uiSound('click'); toCustom(false); crChanged(false); });
  const cx = CRIMES[custom.crime], [pn, pt] = PASSIVE[kind];
  $('crPerk').innerHTML = `<span><em>CRIME PERK</em>${cx.perk}: ${cx.text}</span><span><em class="ps">${kind.toUpperCase()}</em>${pn}: ${pt}</span>`;
  // mods: tabbed catalog
  const slotHtml = (slot) => {
    if (kind === 'Robot' && HUMAN_ONLY.includes(slot)) return slot === 'hair' || slot === 'hat' || slot === 'beard' ? `<div class="cr-slot"><h4>${WARD[slot].label}<small>${WARD[slot].jp}</small></h4><p class="cr-note">Chassis heads can't wear this. Pick a head in MODS.</p></div>` : '';
    if (kind !== 'Robot' && WARD[slot]?.robot) return '';
    if (COL_SLOT[slot]) return `<div class="cr-slot"><h4>${slot === 'led' ? 'COLLAR LED STATUS' : slot === 'hairCol' ? 'HAIR COLOR / DYE' : slot === 'rglow' ? 'EYE & LIGHT GLOW' : slot === 'rcol2' ? 'SECOND PAINT COLOR' : 'COLOR / WASH'}<small>色</small></h4><div class="cr-chips">` +
      COL_SLOT[slot].map(([hex, n], i) => chip(slot, i, `<i class="dot" style="background:${hex}"></i>${n}`, (custom[slot] ?? 0) === i)).join('') +
      (slot === 'led' ? '' : `<label class="cr-chip cr-pick ${typeof custom[slot] === 'string' ? 'on' : ''}"><input type="color" data-pick="${slot}" value="${colHex(custom[slot] ?? 0, COL_SLOT[slot])}">PICK ANY COLOR</label>`) + `</div></div>`;
    if (WARD[slot]) { const w = WARD[slot], on = (id) => (w.multi ? (custom[slot] || []).includes(id) : custom[slot] === id);
      return `<div class="cr-slot"><h4>${w.label}<small>${w.jp}</small></h4><div class="cr-chips">` + (edOn() ? ED_ALL.w[slot] : w.opts).map((o) => { const key = `w:${slot}:${o[0]}`; return edOn() && edOff(key) ? edGhost(key, o[1]) : chip(slot, o[0], (w.multi ? (on(o[0]) ? '☑ ' : '☐ ') : '') + o[1] + (edOn() ? edX(key) : ''), on(o[0])); }).join('') + `</div></div>`; }
    if (slot === 'skin') return `<div class="cr-slot"><h4>${kind === 'Robot' ? 'CHASSIS FINISH' : kind === 'Humanoid' ? 'BIO-MOD TINT' : 'SKIN TONE'}<small>肌</small></h4><div class="cr-chips">` +
      SKINS[kind].map(([hex, n], i) => chip('skin', i, `<i class="dot" style="background:${hex}"></i>${n}`, custom.skin === i)).join('') + `</div></div>`;
    if (slot === 'pal') return `<div class="cr-slot"><h4>GRIMY BASE + ACCENT PALETTE<small>配色</small></h4><div class="cr-pals">` +
      PALETTES.map((p, i) => `<button class="cr-pal ${custom.pal === i ? 'on' : ''}" data-slot="pal" data-id="${i}" title="${p.name}">${p.c.map((c) => `<i style="background:${c}"></i>`).join('')}<small>${p.name}</small></button>`).join('') + `</div></div>`;
    const m = MODS[slot];
    return `<div class="cr-slot"><h4>${m.label}<small>${m.jp}</small></h4><div class="cr-chips">` + (edOn() ? ED_ALL.m[slot] : m.opts).filter((o) => o[2].includes(kind)).map((o) => { const key = `m:${slot}:${o[0]}`; return edOn() && edOff(key) ? edGhost(key, o[1]) : chip(slot, o[0], o[1] + (edOn() ? edX(key) : ''), custom[slot] === o[0]); }).join('') + `</div></div>`;
  };
  const TABS = crTabsFor(kind), tab = TABS.find((t) => t[0] === cr.tab) || TABS[0];
  $('crMods').innerHTML = `<nav class="cr-tabs">${TABS.map(([id, n]) => `<button class="cr-tab ${id === tab[0] ? 'on' : ''}" data-tab="${id}" title="${n}"><svg viewBox="0 0 24 24" aria-hidden="true">${CR_ICON[id]}</svg>${n}</button>`).join('')}</nav>` +
    `<button class="cr-fit" id="crFit" type="button">⟳ RANDOMIZE FIT</button>` + tab[2].map(slotHtml).join('');
  $('crFit').onclick = () => { randomFit(); uiSound('scratch'); toCustom(false); crChanged(); };
  $('crMods').querySelectorAll('.cr-tab').forEach((b) => b.onclick = () => { cr.tab = b.dataset.tab; uiSound('click'); crRender(); });
  $('crMods').querySelectorAll('[data-slot]').forEach((b) => b.onclick = () => {
    const slot = b.dataset.slot;
    if (WARD[slot]?.multi) { const a = new Set(custom[slot] || []); a.has(b.dataset.id) ? a.delete(b.dataset.id) : a.add(b.dataset.id); custom[slot] = [...a]; }
    else custom[slot] = slot === 'pal' || slot === 'skin' || COL_SLOT[slot] ? +b.dataset.id : b.dataset.id;
    if (slot === 'body') bodyDefaults(custom);
    uiSound('click'); toCustom(false); crChanged(); b.classList.add('slam');
  });
  if (edOn()) edWire($('crMods'));
  $('crMods').querySelectorAll('[data-pick]').forEach((inp) => inp.onchange = () => { custom[inp.dataset.pick] = inp.value.toLowerCase(); uiSound('click'); toCustom(false); crChanged(); });
  const wn = (slot) => (WARD[slot].opts.find((o) => o[0] === custom[slot]) || [, '—'])[1];
  $('crRecord').innerHTML = f.custom ? `<em>INTAKE RECORD</em>` + [['BUILD', modName('build', custom.build)], ['HAIR', kind === 'Robot' ? '—' : wn('hair')], ['TOP', wn('shirt')], ['PANTS', wn('pants')], ['SHOES', wn('shoes')], ['CARRY', (custom.props || []).length ? custom.props.map((id) => WARD.props.opts.find((o) => o[0] === id)[1]).join(', ') : 'NOTHING'], ['COLLAR', modName('scar', custom.scar)]].map(([k, v]) => `<span><b>${k}</b>${v}</span>`).join('') : `<em>INTAKE RECORD</em><span>${f.tag}</span>`;
  // mugshot / broadcast card
  $('crStage').classList.toggle('mug', cr.mug);
  $('crMugBtn').textContent = cr.mug ? 'TURNTABLE VIEW' : 'MUGSHOT CARD';
  const mods = f.custom ? [wn('shirt'), wn('pants'), wn('shoes'), ...['head', 'torso'].filter((k) => custom[k] !== 'none').map((k) => modName(k, custom[k]))] : [f.tag];
  $('crMug').innerHTML = `<div class="mg-top"><span class="mg-live">● LIVE</span> DEAD AIR <span>//</span> CONVICT PROFILE <small>デッド・エアー</small></div>
    <div class="mg-card" style="--p:${f.css[0]};--s:${f.css[1]};--a:${f.css[2]}"><b>${f.name}</b><span class="mg-id">INMATE #${f.inmate} · ${f.kind.toUpperCase()}</span>
    <span class="mg-crime"><em>CRIME</em>${f.crime}</span><span class="mg-mods">${mods.join(' · ')}</span><span class="mg-sw">${f.css.map((c) => `<i style="background:${c}"></i>`).join('')}</span></div>`;
  $('crBug').textContent = `● LIVE // MODE: ${MODES[modeId].name}`; $('crBug').style.setProperty('--c', MODES[modeId].color);
  $('creator').style.setProperty('--acc', f.css[2]);
  crSaveUi();
}
function openCreator() {
  wakeAudio();
  if (!cr.rdr) crInit();
  $('creator').classList.remove('hidden'); cr.open = true;
  crSize(); crModel(); crRender(); crLoop = (crLoop || 0) + 1; cr.last = 0; crTick(crLoop);
}
let crLoop = 0;
function closeCreator() { cr.open = false; $('creator').classList.add('hidden'); }

// ---------- CELLBLOCK ROSTER // SAVE INMATE: up to 10 saved convicts in localStorage ----------
const ROSTER_MAX = 10, ROSTER_KEY = 'deadair.roster';
const ROSTER_SEED = [ // starter dossiers (original convicts, brand-free gear)
  { name: 'STATIC-9', kind: 'Human', crime: 'pirate', build: 'runner', pal: 3, skin: 0, grime: 'survivor', pose: 'glare', scar: 'bomb', flair: 'nosig', inmate: '0044',
    hair: 'fade', hairCol: 0, hat: 'none', eyes: 'y2k', neck: 'phonesneck', shirt: 'denim', shirtCol: 1, pants: 'carpenter', pantsCol: 0, shoes: 'hitop', shoesCol: 8, props: ['walkman', 'spray'], beard: 'stubble', marks: ['brow'], led: 3, w: 'jump' },
  { name: 'MOTH QUEEN', kind: 'Humanoid', crime: 'chassis', build: 'overclock', pal: 4, skin: 0, grime: 'scraped', pose: 'twitch', scar: 'bolts', flair: 'kiken', inmate: '0313',
    head: 'optics', hair: 'braids', hairCol: 8, hat: 'beanielow', hatCol: 0, eyes: 'none', neck: 'gaiter', shirt: 'hoodie', shirtCol: 6, pants: 'trackp', pantsCol: 0, shoes: 'combat', shoesCol: 0, props: ['tape', 'fingerless'], beard: 'clean', marks: ['nose'], led: 4, w: 'splatter' },
  { name: 'RUST-BYTE', kind: 'Robot', crime: 'vandal', build: 'enforcer', pal: 6, skin: 3, grime: 'scraped', pose: 'rest', scar: 'repair', flair: 'e404', inmate: '0404',
    head: 'crt', torso: 'plate', arms: 'clamp', legs: 'brace', shirt: 'track', shirtCol: 3, pants: 'coverall', pantsCol: 3, shoes: 'steel', shoesCol: 0, props: ['keys', 'chain'], led: 1, w: 'capsule' },
];
let roster = [], rosterSlot = null;
function rosterNew(c, weapon) { return { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), c: { ...c, props: [...(c.props || [])], marks: [...(c.marks || [])] }, w: WEAPONS[weapon] ? weapon : 'slinger', t: Date.now() }; }
function rosterLoad() {
  let raw = null;
  try { raw = localStorage.getItem(ROSTER_KEY); rosterSlot = localStorage.getItem('deadair.slot'); } catch (e) { /* storage unavailable */ }
  try { roster = raw ? JSON.parse(raw) : null; } catch (e) { roster = null; }
  if (!Array.isArray(roster)) roster = ROSTER_SEED.map(({ w, ...c }) => { const x = { v: 2, ...c }; fixCustom(x); return rosterNew(x, w); });
  roster = roster.filter((e) => e && e.c && e.id).slice(0, ROSTER_MAX); roster.forEach((e) => { e.c.v = 2; fixCustom(e.c); if (!WEAPONS[e.w]) e.w = e.w === 'boom' ? 'rail' : 'slinger'; });
  if (!roster.some((e) => e.id === rosterSlot)) rosterSlot = null;
  rosterStore();
}
function rosterStore() { try { localStorage.setItem(ROSTER_KEY, JSON.stringify(roster)); localStorage.setItem('deadair.slot', rosterSlot || ''); } catch (e) { /* storage unavailable */ } rosterCount(); }
function rosterCount() { document.querySelectorAll('.rs-open b').forEach((b) => { b.textContent = `[${roster.length}]`; }); }
const rsCode = (e) => `#${e.c.inmate}-${{ Human: 'BLK', Humanoid: 'LAB', Robot: 'SCR' }[e.c.kind]}`;
function rsGear(c) {
  const n = (slot, id) => ((WARD[slot].opts.find((o) => o[0] === id) || [, ''])[1]);
  const top = c.torso && c.torso !== 'none' ? modName('torso', c.torso) : n('shirt', c.shirt);
  const prop = (c.props || []).length ? n('props', c.props[0]).split(/[ ,(]+/).slice(0, 2).join(' ') : 'EMPTY POCKETS';
  return `${c.kind.toUpperCase()} // ${top.replace(/\s*\(.*\)/, '')} + ${prop}`;
}
// mini cel-shaded mugshot: one shared offscreen renderer, cached per look
const rsThumb = { rdr: null, cache: {} };
function rosterThumb(e) {
  const key = JSON.stringify(e.c); if (rsThumb.cache[key]) return rsThumb.cache[key];
  if (!rsThumb.rdr) {
    const t = rsThumb; t.rdr = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); t.rdr.setSize(150, 180, false);
    t.scene = new THREE.Scene(); t.scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const key2 = new THREE.DirectionalLight(0xffffff, 2.2); key2.position.set(1.2, 2.5, 2.5); t.scene.add(key2);
    const rim = new THREE.DirectionalLight(0x9a7cff, 1.6); rim.position.set(-2, 1.5, -2); t.scene.add(rim);
    t.cam = new THREE.PerspectiveCamera(24, 150 / 180, 0.1, 20); t.cam.position.set(0.35, 1.55, 3.4); t.cam.lookAt(0, 1.45, 0);
  }
  const t = rsThumb, f = customFighter(e.c);
  const m = makeRival({ ...f.look, kind: f.kind, extras: f.extras, weapon: WEAPONS[e.w]?.model || WEAPONS.slinger.model });
  m.children[m.children.length - 1].visible = false; m.rotation.y = 0.35; t.scene.add(m);
  t.rdr.render(t.scene, t.cam); const url = t.rdr.domElement.toDataURL('image/png');
  t.scene.remove(m); m.traverse((o) => { o.geometry?.dispose?.(); });
  return (t.cache[key] = url);
}
// convict codes: compact, shareable, versioned
const CODE_KEYS = ['name', 'kind', 'crime', 'build', 'head', 'torso', 'arms', 'legs', 'scar', 'flair', 'pose', 'grime', 'pal', 'skin', 'inmate', 'hair', 'hairCol', 'hat', 'hatCol', 'eyes', 'neck', 'shirt', 'shirtCol', 'pants', 'pantsCol', 'shoes', 'shoesCol', 'props', 'beard', 'marks', 'led', 'face', 'body', 'print', 'pprint', 'gear', 'brows'];
function convictCode(e) {
  const arr = CODE_KEYS.map((k) => (Array.isArray(e.c[k]) ? e.c[k].join('.') : e.c[k] ?? '')); arr.push(e.w);
  return 'DA1-' + btoa(unescape(encodeURIComponent(arr.join('~')))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function parseCode(str) {
  const m = String(str || '').trim().match(/^DA1-([A-Za-z0-9_-]+)$/); if (!m) return null;
  let arr; try { arr = decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))).split('~'); } catch (e) { return null; }
  if (arr.length === CODE_KEYS.length - 2) arr.splice(arr.length - 1, 0, 'none', 'none', ''); // codes made before prints/gear existed
  if (arr.length !== CODE_KEYS.length + 1) return null;
  const c = { v: 2 }; CODE_KEYS.forEach((k, i) => { const v = arr[i]; c[k] = k === 'props' || k === 'marks' || k === 'gear' ? (v ? v.split('.') : []) : /Col$|^pal$|^skin$|^led$/.test(k) ? (/^#[0-9a-f]{6}$/i.test(v) ? v : +v || 0) : v; });
  if (!KINDS.includes(c.kind)) return null;
  fixCustom(c); return rosterNew(c, arr[arr.length - 1]);
}
// save from the creator
function rosterSave(asNew) {
  fixCustom(); const w = wid();
  const cur = !asNew && roster.find((e) => e.id === rosterSlot);
  if (cur) { cur.c = rosterNew(custom, w).c; cur.w = w; cur.t = Date.now(); }
  else {
    if (roster.length >= ROSTER_MAX) { rsFlash('CELLBLOCK FULL // EXPUNGE A FILE FIRST'); openRoster(); return false; }
    const e = rosterNew(custom, w); roster.push(e); rosterSlot = e.id;
  }
  rosterStore(); crSaveUi();
  const st = $('crStamp'); st.classList.remove('on'); void st.offsetWidth; st.classList.add('on');
  uiSound('scratch'); sfx('rack', 1.1); setTimeout(() => sfx('boom', 1.3), 140);
  wardenSay('rs_filed', { urgent: true }); return true;
}
function crSaveUi() { // OVERWRITE vs SAVE AS NEW only when editing a filed convict
  const filed = roster.find((e) => e.id === rosterSlot) && fighterId === 'custom';
  $('crSaveAs').classList.toggle('hidden', !filed); $('crSaveMain').innerHTML = filed ? 'OVERWRITE DOSSIER' : 'SAVE CONVICT <span>//</span> LOCK DOSSIER';
  $('crSave').classList.toggle('hidden', !(fighterId === 'custom'));
}
function rsFlash(msg) { const el = $('rsMsg'); if (!el) return; el.textContent = msg; el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); }
// roster drawer
const rs = { open: false, confirm: null, from: null };
function openRoster() {
  wakeAudio(); rs.open = true; rs.confirm = null;
  rs.from = cr.open ? 'creator' : lo.open ? 'loadout' : 'lobby';
  $('roster').classList.remove('hidden'); uiSound('click'); renderRoster();
}
function closeRoster() { rs.open = false; $('roster').classList.add('hidden'); }
function useEntry(e, go) { // LOAD / EDIT or EQUIP FOR 1V1
  Object.keys(custom).forEach((k) => delete custom[k]); Object.assign(custom, JSON.parse(JSON.stringify(e.c)));
  rosterSlot = e.id; saveCustom(); rosterStore();
  FIGHTERS.custom = customFighter(); fighterId = 'custom'; try { localStorage.setItem('dustline.fighter', 'custom'); } catch (x) { /* storage unavailable */ }
  setWeapon(e.w);
  closeRoster(); uiSound('scratch');
  if (go === 'edit') {
    if (cr.open) { crModel(); crRender(); return; }
    channelSwitch(() => { hud.menu.classList.add('hidden'); if (lo.open) closeLoadout(false); openCreator(); });
  } else {
    if (lo.open) { renderConvicts(); selectGear(Math.max(0, GEAR_ORDER.indexOf(wid())), true); return; }
    if (!cr.open && !hud.menu.classList.contains('hidden')) { lbRefresh(); return; } // equipped from the lobby: stay here
    channelSwitch(() => { if (cr.open) closeCreator(); openLoadout(); });
  }
}
// PLAYER PROFILE: weapon performance for one preset (tracked in the background)
function renderProfile(key, title) {
  rs.profile = { key, title };
  const r = loadWStats()[key] || {}, rows = Object.entries(r).filter(([w]) => WEAPONS[w]).sort((a, b) => b[1].rounds - a[1].rounds);
  const tot = rows.reduce((t, [, x]) => { for (const k in x) t[k] = (t[k] || 0) + x[k]; return t; }, {});
  const pct = (a, b) => (b ? Math.round(100 * a / b) + '%' : '—');
  const fav = rows[0] ? WEAPONS[rows[0][0]].name : '—';
  const best = rows.filter(([, x]) => x.rounds >= 3).sort((a, b) => b[1].roundsWon / b[1].rounds - a[1].roundsWon / a[1].rounds)[0];
  $('rsCount').textContent = 'PLAYER PROFILE';
  $('rsCards').innerHTML = `<section class="pf">
    <div class="pf-head"><button class="pf-back" type="button">◀ ROSTER</button><b>${title}</b><span>プロフィール · WEAPON PERFORMANCE</span>
      <button class="pf-reset" type="button">${rs.confirmReset ? 'CONFIRM RESET?' : 'RESET STATS'}</button></div>
    <div class="pf-tiles">${[['ROUNDS', tot.rounds || 0], ['ROUND W–L', `${tot.roundsWon || 0}–${tot.deaths || 0}`], ['MATCH WINS', `${tot.matchWins || 0}/${tot.matches || 0}`], ['ACCURACY', pct(tot.hits, tot.shots)], ['HEADSHOTS', tot.heads || 0], ['DAMAGE', Math.round(tot.dmg || 0)],
      ['MOST USED', fav], ['BEST WIN RATE', best ? WEAPONS[best[0]].name : '—'], ['BEST WAVE', loadNum('deadair.bestWave')], ['TITLES', loadNum('deadair.titles')]].map(([k, v]) => `<div><em>${k}</em><b>${v}</b></div>`).join('')}</div>
    ${rows.length ? `<table class="pf-t"><thead><tr><th>WEAPON</th><th>ROUNDS</th><th>W–L</th><th>WIN %</th><th>ACC</th><th>DMG / RND</th><th>HS</th><th>KILLS</th></tr></thead><tbody>` +
      rows.map(([w, x]) => `<tr><td><i style="background:${CAT_COLOR[GEAR[w]?.cat] || '#fff'}"></i>${WEAPONS[w].name}</td><td>${x.rounds}</td><td>${x.roundsWon}–${x.deaths}</td><td>${pct(x.roundsWon, x.rounds)}</td><td>${pct(x.hits, x.shots)}</td><td>${x.rounds ? Math.round(x.dmg / x.rounds) : 0}</td><td>${x.heads}</td><td>${x.kills}</td></tr>`).join('') + `</tbody></table>`
      : `<p class="pf-none">No rounds on file yet. Play a few matches with this convict and every weapon's numbers show up here.</p>`}
    <p class="pf-note">${trackStats ? 'Stats are recorded in the background after every round.' : 'Stat tracking is OFF (turn it on from the main menu).'}</p></section>`;
  if (hub.on) {
    const e = roster.find((x) => x.id === rosterSlot);
    $('rsCards').querySelector('.pf-head').insertAdjacentHTML('beforeend', `<div class="hub-acts"><button type="button" data-a="dup" ${roster.length >= ROSTER_MAX ? 'disabled' : ''}>DUPLICATE</button><button type="button" data-a="code">COPY CODE</button><button type="button" data-a="del" class="del" ${roster.length < 2 ? 'disabled title="Keep at least one convict"' : ''}>${rs.confirm === rosterSlot ? 'CONFIRM DELETE?' : 'DELETE CONVICT'}</button></div>`);
    $('rsCards').querySelectorAll('.hub-acts button').forEach((b) => b.onclick = () => hubAct(e, b.dataset.a));
  }
  $('rsCards').querySelector('.pf-back').onclick = () => { uiSound('click'); rs.profile = null; renderRoster(); };
  $('rsCards').querySelector('.pf-reset').onclick = () => {
    if (!rs.confirmReset) { rs.confirmReset = true; renderProfile(key, title); setTimeout(() => { rs.confirmReset = false; if (rs.profile) renderProfile(key, title); }, 3000); return; }
    const all = loadWStats(); delete all[key]; saveWStats(all); rs.confirmReset = false; rsFlash('STATS RESET'); renderProfile(key, title);
  };
}
function openProfile() { openRoster(); renderProfile(profKey(), F().name); }
function renderRoster() {
  $('rsCards').innerHTML = roster.map((e, i) => {
    const c = e.c, pal = PALETTES[c.pal].c, sel = e.id === rosterSlot && fighterId === 'custom';
    return `<article class="rs-card ${sel ? 'on' : ''}" data-id="${e.id}" style="--p:${pal[0]};--a:${pal[2]};--k:${KIND_COLOR[c.kind]};--tilt:${[-1.5, 1, -0.5, 1.5, -1][i % 5]}deg">
      <div class="rs-mug"><span class="rs-cell">CELL ${String(i + 1).padStart(2, '0')}</span><img alt="" src="${rosterThumb(e)}"><i class="rs-h"></i></div>
      <div class="rs-info"><b>${c.name || 'NO-NAME'} <span>//</span> ${rsCode(e)}</b><span class="rs-kind">${c.kind.toUpperCase()}</span><span class="rs-crime">${CRIMES[c.crime].name}</span>
      <span class="rs-gear">${rsGear(c)}</span><span class="rs-w">PREFERRED: ${WEAPONS[e.w].name}</span></div>
      <div class="rs-act"><button data-a="edit">LOAD / EDIT</button><button data-a="equip" class="hot">EQUIP FOR 1V1</button><button data-a="dup" ${roster.length >= ROSTER_MAX ? 'disabled' : ''}>DUPLICATE</button><button data-a="prof">PROFILE</button><button data-a="code">COPY CODE</button><button data-a="del" class="del">${rs.confirm === e.id ? 'CONFIRM EXPUNGE?' : 'EXPUNGE FILE'}</button></div>
    </article>`;
  }).join('') + (roster.length < ROSTER_MAX ? `<article class="rs-card rs-empty"><div class="rs-mug"><span class="rs-cell">CELL ${String(roster.length + 1).padStart(2, '0')}</span><b>EMPTY<br>CELL</b></div><div class="rs-info"><b>VACANCY</b><span class="rs-gear">Build a convict in the Creator and hit SAVE CONVICT // LOCK DOSSIER.</span></div></article>` : '');
  $('rsCount').textContent = `${roster.length} / ${ROSTER_MAX} FILED`;
  $('rsCards').querySelectorAll('.rs-card[data-id] button').forEach((b) => b.onclick = () => {
    const id = b.closest('.rs-card').dataset.id, e = roster.find((x) => x.id === id); if (!e) return;
    const a = b.dataset.a;
    if (a === 'edit' || a === 'equip') return useEntry(e, a);
    if (a === 'prof') { uiSound('click'); return renderProfile('c:' + e.id, e.c.name || 'NO-NAME'); }
    if (a === 'dup') {
      if (roster.length >= ROSTER_MAX) return; const d = rosterNew(e.c, e.w);
      d.c.name = (e.c.name || 'NO-NAME').slice(0, 11) + ' II'; d.c.inmate = String(1000 + Math.floor(Math.random() * 8999));
      roster.splice(roster.indexOf(e) + 1, 0, d); uiSound('click'); rsFlash('DUPLICATE FILED');
    }
    if (a === 'code') { const code = convictCode(e); $('rsCode').value = code; $('rsCode').select(); navigator.clipboard?.writeText(code).then(() => rsFlash('CONVICT CODE COPIED'), () => rsFlash('CODE READY // COPY IT BELOW')); if (!navigator.clipboard) rsFlash('CODE READY // COPY IT BELOW'); uiSound('click'); return; }
    if (a === 'del') {
      if (rs.confirm !== id) { rs.confirm = id; uiSound('click'); renderRoster(); clearTimeout(rs.ct); rs.ct = setTimeout(() => { rs.confirm = null; if (rs.open) renderRoster(); }, 3000); return; }
      roster = roster.filter((x) => x !== e); if (rosterSlot === id) rosterSlot = null; rs.confirm = null; sfx('boom', 0.8); uiSound('static'); rsFlash('FILE EXPUNGED');
    }
    rosterStore(); renderRoster(); if (cr.open) crSaveUi();
  });
}
{
  rosterLoad();
  $('rsClose').onclick = () => { uiSound('click'); closeRoster(); if (hub.on) lbOpen('lobby'); };
  $('rsImport').onclick = () => {
    const e = parseCode($('rsCode').value);
    if (!e) { rsFlash('BAD CODE // FILE REJECTED'); uiSound('static'); return; }
    if (roster.length >= ROSTER_MAX) { rsFlash('CELLBLOCK FULL // EXPUNGE A FILE FIRST'); return; }
    roster.push(e); rosterStore(); if (hub.on) { hubRender(); renderProfile('c:' + rosterSlot, custom.name || 'NO-NAME'); } else renderRoster(); $('rsCode').value = ''; rsFlash(`${e.c.name} TRANSFERRED IN`); uiSound('scratch');
  };
  $('rsCode').addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') $('rsImport').click(); });
  document.querySelectorAll('.rs-open').forEach((b) => b.onclick = openRoster);
  $('crSaveMain').onclick = () => rosterSave(false);
  $('crSaveAs').onclick = () => rosterSave(true);
  addEventListener('keydown', (ev) => { if (rs.open && ev.code === 'Escape') { ev.stopImmediatePropagation(); closeRoster(); if (hub.on) lbOpen('lobby'); } }, true);
  rosterCount();
}
const _pq = new THREE.Quaternion(), _pe = new THREE.Euler(), _pv = new THREE.Vector3(), PIVOT = new THREE.Vector3(0, 1.98, 0);
function crPose(dt) { // broadcast idle poses: rotate the head parts around the neck, and pose the arms
  const m = cr.model, pose = fighterId === 'custom' ? custom.pose : 'crack';
  if (!m.userData.heads) m.userData.heads = m.children.filter((ch) => ch.userData.part === 'head' || (ch.isMesh && ch.position.y > 1.74 && ch.position.y < 2.5 && Math.abs(ch.position.x) < 0.35 && !ch.userData.part)).map((ch) => ({ ch, p: ch.position.clone(), q: ch.quaternion.clone() }));
  const t = cr.t, gun = m.children[m.children.length - 1], [la, ra] = [m.children[4], m.children[5]];
  let hx = 0, hz = 0;
  gun.visible = pose === 'rest';
  const [el, er] = [la.userData.lower, ra.userData.lower], elb = (a, b_) => { if (el) { el.rotation.set(a, 0, 0); er.rotation.set(b_ ?? a, 0, 0); } };
  la.rotation.z = -0.06; ra.rotation.z = 0.06; elb(-0.22); // relaxed shoulders, soft elbows
  if (pose === 'glare') elb(-0.3); else if (pose === 'rest') elb(-0.2, -0.7);
  { const [L, R] = [m.children[0], m.children[1]]; L.rotation.z = -0.05; R.rotation.set(-0.08, 0, 0.07); // contrapposto: weight on the left leg
    if (L.userData.lower) { L.userData.lower.rotation.x = 0.03; R.userData.lower.rotation.x = 0.18; } m.rotation.z = 0.025; }
  if (pose === 'crack') { const ph = t % 3.2; hz = ph < 0.9 ? Math.sin(ph / 0.9 * Math.PI) * 0.38 : ph > 1.4 && ph < 2.3 ? -Math.sin((ph - 1.4) / 0.9 * Math.PI) * 0.38 : 0; la.rotation.x = ra.rotation.x = -0.1; }
  else if (pose === 'glare') { hx = 0.22; la.rotation.x = ra.rotation.x = -1.35; la.rotation.z = 0.75; ra.rotation.z = -0.75; }
  else if (pose === 'rest') { ra.rotation.x = -2.5; ra.rotation.z = 0.25; la.rotation.x = -0.1; gun.position.set(0.3, 1.86, -0.05); gun.rotation.set(-1.9, 0, 0.15); hz = 0.08; }
  else if (pose === 'twitch') { cr.tw = (cr.tw ?? 0) - dt; if (cr.tw < -0.12) { cr.tw = 0.6 + Math.random() * 1.2; cr.twx = (Math.random() - 0.5) * 0.3; cr.twz = (Math.random() - 0.5) * 0.4; } if (cr.tw < 0) { hx = cr.twx; hz = cr.twz; } la.rotation.x = ra.rotation.x = -0.1; }
  _pq.setFromEuler(_pe.set(hx, 0, hz));
  for (const h of m.userData.heads) { _pv.copy(h.p).sub(PIVOT).applyQuaternion(_pq).add(PIVOT); h.ch.position.copy(_pv); h.ch.quaternion.copy(_pq).multiply(h.q); }
}
function crTick(id) {
  if (!cr.open || id !== crLoop) return; // one loop only: reopening the creator used to stack a second loop (double-speed jitter)
  requestAnimationFrame(() => crTick(id));
  const now = performance.now(), dt = cr.last ? Math.min(0.05, (now - cr.last) / 1000) : 1 / 60; cr.last = now; cr.t += dt; // real time, same pace as the lobby on any refresh rate
  cr.rot += (cr.rotT - cr.rot) * Math.min(1, dt * 10);
  cr.holder.rotation.y = cr.rot;
  const fy = cr.mug ? 1.92 : 1.16, fz = cr.mug ? cr.baseZ * 0.4 : cr.baseZ; // mugshot: head-and-shoulders framing
  cr.cam.position.y += (fy + 0.08 - cr.cam.position.y) * Math.min(1, dt * 8); cr.cam.position.z += (fz - cr.cam.position.z) * Math.min(1, dt * 8); cr.cam.lookAt(0, cr.cam.position.y - 0.08, 0);
  if (cr.model?.userData.rig) { // rigged convict: skeletal idle; WEAPON REST pose = combat guard with the weapon
    const guard = fighterId === 'custom' && custom.pose === 'rest';
    if (!cr.model.userData.force) cr.model.userData.play(guard ? 'Idle' : 'Rest'); if (cr.model.userData.gun) cr.model.userData.gun.visible = guard;
    rigUpdate(cr.model, dt);
  } else if (cr.model) { // beat-driven idle bounce with a little squash
    const beat = cr.t * BPM / 60, ph = beat % 1, b = Math.pow(1 - ph, 3);
    cr.model.position.y = Math.abs(Math.sin(beat * Math.PI)) * 0.05;
    cr.squash += (1 - cr.squash) * dt * 8;
    cr.model.scale.set(cr.squash * (1 + b * 0.025), (2 - cr.squash) * (1 - b * 0.035), cr.squash * (1 + b * 0.025));
    cr.model.children[4].rotation.z = -0.1 - b * 0.08; cr.model.children[5].rotation.z = 0.1 + b * 0.08;
    crPose(dt);
  }
  cr.rdr.render(cr.scene, cr.cam);
}

// ---------- After dark: the deserted DEAD AIR broadcast ruins ----------
// Rich colored darkness (indigo/violet, never flat black), sharp pools of light, empty stands,
// dead monitors and slow, gentle flicker. DEAD AIR blackouts fade the lights down and surge them back.
const dark = { t: 0, level: 1, target: 1, phase: 'on', timer: 38, hold: 0, beacons: [], monitors: [], lamps: [] };
{
  scene.background.set(0x07080f); scene.fog.color.set(0x0f1222); scene.fog.near = 22; scene.fog.far = 78;
  dark.hemi = scene.children.find((o) => o.isHemisphereLight);
  dark.hemi.color.set(0x5c6aa8); dark.hemi.groundColor.set(0x16131f); dark.hemi.intensity = 0.5;
  sun.color.set(0x9aa8d8); sun.intensity = 0.5; // cold moonlight through the roof opening
  dark.base = { hemi: dark.hemi.intensity, sun: sun.intensity };
  // Night color scripts for the light pools: lockdown yard, static arcade, furnace depot
  const pools = [[0xb6ff2e, -10, -8], [0x2bf0ff, 9, 9], [0xff2e93, -11, 10], [0xffa21a, 11, -9], [0xffd400, 0, 1], [0xff2e55, 0, -15]];
  stadium.spots.forEach((s, i) => {
    const [col, x, z] = pools[(i * (IS_TOUCH ? 2 : 1)) % pools.length];
    s.spot.color.set(col); s.beam.material.color.set(col); s.lens.material.color.set(col);
    s.spot.angle = 0.27; s.spot.penumbra = 0.12; s.fixed = new THREE.Vector3(x, 0, z);
    s.flicker = i % 3 === 1 ? { v: 1, to: 1, hold: 2 + Math.random() * 3 } : null; // a few tired floodlights
  });
  // Nobody came: hide the crowd, leave rows of empty, faded seats (a few knocked over)
  for (const k of ['bodies', 'heads', 'arms']) crowd[k].visible = false;
  const seats = crowd.fans.filter((_, i) => i % 2 === 0), seatCols = [0x4a2a78, 0x1f4a6e, 0x6e2a5a, 0x3a3462];
  const seatMk = (geo) => { const m = new THREE.InstancedMesh(geo, toon(0xffffff), seats.length); scene.add(m); return m; };
  const seatBase = seatMk(new THREE.BoxGeometry(0.5, 0.12, 0.45).translate(0, 0.3, 0)), seatBack = seatMk(new THREE.BoxGeometry(0.5, 0.5, 0.08).translate(0, 0.55, 0.22));
  const sc = new THREE.Color(), sm = new THREE.Matrix4(), sq = new THREE.Quaternion(), se = new THREE.Euler(), sp = new THREE.Vector3(), ss = new THREE.Vector3(1, 1, 1);
  seats.forEach((f, i) => {
    const tipped = Math.random() < 0.08;
    se.set(tipped ? -1.2 : 0, f.face + Math.PI, tipped ? 0.3 : 0); sq.setFromEuler(se); sp.set(f.x, f.y, f.z);
    sm.compose(sp, sq, ss); seatBase.setMatrixAt(i, sm); seatBack.setMatrixAt(i, sm);
    sc.set(pick(seatCols)); seatBase.setColorAt(i, sc); seatBack.setColorAt(i, sc);
  });
  // Dead windows and street lamps: most are out, a couple still buzz on
  const deadGlass = new THREE.MeshBasicMaterial({ color: 0x241c50 }), deadBulb = new THREE.MeshBasicMaterial({ color: 0x3a3456 });
  scene.traverse((o) => {
    if (!o.isMesh || !o.material || !o.material.isMeshBasicMaterial || !o.material.color) return;
    const hex = o.material.color.getHex();
    if (hex === 0xffe98a && Math.random() < 0.8) o.material = deadGlass;
    else if (hex === 0xfff3a0) {
      if (o.geometry.type === 'SphereGeometry' && o.position.y > 5 && dark.lamps.length < 2) { o.material = new THREE.MeshBasicMaterial({ color: 0xffb03a }); dark.lamps.push({ m: o.material, v: 1, to: 1, hold: 1 + Math.random() * 3 }); }
      else o.material = deadBulb;
    }
  });
  // Big glowing billboards and screens would flood the dark: dim them, so only small accents blaze
  scene.traverse((o) => {
    if (!o.isMesh || !o.material?.isMeshBasicMaterial || !o.material.map || o.geometry.type !== 'PlaneGeometry') return;
    const { width = 0, height = 0 } = o.geometry.parameters; if (width * height < 3 || o.material.userData.dimmed) return;
    o.material.color.multiplyScalar(0.5); o.material.userData.dimmed = true;
  });
  for (const l of stadium.leds) l.scale.x = 0.62; // half the LED ribbon is dead
  // Faded wall stencils, lit by a neon edge strip
  const stencilMat = (en, jp, col) => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 0.6, map: canvasTex(1024, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.transform(1, 0, -0.16, 1, 24, 0); g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = "900 150px 'Russo One', Impact, sans-serif"; g.fillText(en, w / 2, 100, w - 40);
    g.font = "900 54px 'Russo One', 'Noto Sans JP', sans-serif"; g.fillText(jp, w / 2, 212);
    g.globalCompositeOperation = 'destination-out'; // stencil bridges + wear
    for (let x = 30; x < w; x += 96) g.fillRect(x, 0, 6, 180);
    for (let i = 0; i < 160; i++) { g.globalAlpha = Math.random() * 0.8; g.fillRect(Math.random() * w, Math.random() * h, 3 + Math.random() * 14, 2 + Math.random() * 6); }
  }) });
  const stencils = [['ESCAPE BLOCK // 04', '脱走ブロック', '#2bf0ff'], ['SECTOR LOCKDOWN', 'セクター封鎖', '#ffd400'], ['DEAD AIR', 'デッド・エアー', '#ff2e93'], ['CONVICT ZONE', '囚人区域', '#b6ff2e']];
  stencils.forEach(([en, jp, col], side) => {
    const ang = side * Math.PI / 2, d = HALL - 0.06;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(16, 4), stencilMat(en, jp, col));
    m.position.set(Math.sin(ang) * d, 13.6, Math.cos(ang) * d); m.rotation.y = ang + Math.PI; scene.add(m);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(16.5, 0.12, 0.08), new THREE.MeshBasicMaterial({ color: col }));
    strip.position.set(Math.sin(ang) * (d - 0.05), 11.4, Math.cos(ang) * (d - 0.05)); strip.rotation.y = ang; scene.add(strip);
  });
  // Dead monitors bolted to the hall walls: NO SIGNAL, color bars, static. They change slowly.
  const monTex = [
    canvasTex(160, 120, (g, w, h) => { g.fillStyle = '#101a5a'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = "900 26px 'Russo One', Impact, sans-serif"; g.textAlign = 'center'; g.fillText('NO SIGNAL', w / 2, h / 2 + 4); g.font = "900 13px 'Noto Sans JP', sans-serif"; g.fillText('信号なし', w / 2, h / 2 + 26); }),
    canvasTex(160, 120, (g, w, h) => { ['#c8c8c8', '#c8c800', '#00c8c8', '#00c800', '#c800c8', '#c80000', '#0000c8'].forEach((c, i) => { g.fillStyle = c; g.fillRect(i * w / 7, 0, w / 7 + 1, h * 0.75); }); g.fillStyle = '#14101e'; g.fillRect(0, h * 0.75, w, h); }),
    canvasTex(160, 120, (g, w, h) => { for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const v = (Math.random() * 160) | 0; g.fillStyle = `rgb(${v},${v},${v + 30})`; g.fillRect(x, y, 2, 2); } }),
    canvasTex(160, 120, (g, w, h) => { g.fillStyle = '#05040c'; g.fillRect(0, 0, w, h); g.fillStyle = '#ff2e55'; g.font = "18px 'Share Tech Mono', monospace"; g.fillText('● OFF AIR', 12, 24); }),
  ];
  dark.monTex = monTex; const housing = toon(0x2a2440);
  for (let side = 0; side < 4; side++) for (const off of [-22, -7, 7, 22]) {
    if (Math.random() < 0.25) continue;
    const ang = side * Math.PI / 2, d = HALL - 0.6, y = 7.2 + Math.random() * 1.6;
    const g = new THREE.Group(); g.position.set(Math.sin(ang) * d + Math.cos(ang) * off, y, Math.cos(ang) * d - Math.sin(ang) * off); g.rotation.y = ang + Math.PI + (Math.random() - 0.5) * 0.3; g.rotation.z = (Math.random() - 0.5) * 0.15; scene.add(g);
    const b = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 1.1), housing); outline(b, 0.05); g.add(b);
    const mat = new THREE.MeshBasicMaterial({ map: monTex[(Math.random() * 4) | 0], color: 0x9a90c0 });
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.1), mat); scr.position.z = 0.56; g.add(scr);
    dark.monitors.push({ mat, hold: 2 + Math.random() * 6 });
  }
  // Hazard beacons on the blast walls: slow amber/crimson pulse (never a strobe)
  for (const [x, z, col] of [[-ARENA + 0.4, -ARENA + 0.4, 0xff2e55], [ARENA - 0.4, ARENA - 0.4, 0xff2e55], [ARENA - 0.4, -ARENA + 0.4, 0xffa21a], [-ARENA + 0.4, ARENA - 0.4, 0xffa21a]]) {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.2, 10), toon(0x2a2440)); base.position.set(x, WALL_H + 0.1, z); scene.add(base);
    const m = new THREE.MeshBasicMaterial({ color: col }), dome = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), m);
    dome.position.set(x, WALL_H + 0.2, z); outline(dome, 0.02); scene.add(dome);
    const pl = new THREE.PointLight(col, 0, 9, 1.6); pl.position.set(x, WALL_H + 0.6, z); scene.add(pl);
    dark.beacons.push({ m, pl, col: new THREE.Color(col), ph: Math.random() * 6 });
  }
  // Rusted scaffolding towers in two corners of the hall (flat colors, no grime)
  const rust = toon(0xc8562a), teal = toon(0x1d5a6a);
  for (const [cx, cz] of [[-HALL + 4, -HALL + 4], [HALL - 4, HALL - 4]]) {
    for (let lvl = 0; lvl < 4; lvl++) {
      const y = lvl * 3;
      for (const [dx, dz] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3, 0.14), rust); p.position.set(cx + dx, y + 1.5, cz + dz); scene.add(p); }
      const deck = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 3.2), teal); deck.position.set(cx, y + 3, cz); outline(deck, 0.04); scene.add(deck);
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.08, 4.2, 0.08), rust); brace.position.set(cx, y + 1.5, cz - 1.5); brace.rotation.z = lvl % 2 ? 0.78 : -0.78; scene.add(brace);
    }
  }
  // A few small original spray tags (Bort: tags only, no murals)
  const tagTex = (text, col, col2) => canvasTex(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.save(); g.translate(w / 2, h / 2); g.rotate(-0.12);
    g.font = "900 58px 'Russo One', Impact, sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = 12; g.strokeStyle = col2; g.strokeText(text, 0, 0); g.fillStyle = col; g.fillText(text, 0, 0);
    g.fillStyle = col; for (let i = 0; i < 5; i++) { const x = -70 + Math.random() * 140; g.fillRect(x, 14, 3, 14 + Math.random() * 26); } // drips
    g.restore();
  });
  const tags = [['D.A.', '#ff2e93', '#14101e'], ['OFF AIR', '#2bf0ff', '#14101e'], ['NO PARDON', '#ffd400', '#14101e'], ['404 WAS HERE', '#b6ff2e', '#14101e'], ['STAY TUNED?', '#ffffff', '#ff2e93']];
  tags.forEach(([t, c, c2], i) => {
    const side = i % 4, ang = side * Math.PI / 2 + Math.PI, d = ARENA - 0.08, off = -12 + i * 5.5;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.75), new THREE.MeshBasicMaterial({ map: tagTex(t, c, c2), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, color: 0xb8b0d8 }));
    m.position.set(Math.sin(ang) * -d + Math.cos(ang) * off, 0.75 + (i % 2) * 0.5, Math.cos(ang) * -d - Math.sin(ang) * off); m.rotation.y = ang + Math.PI; scene.add(m);
  });
}
// Gentle flicker toward a target: one change at most every ~1.5 s, eased, never a strobe
function easeFlicker(f, dt, lo = 0.25) {
  f.hold -= dt; if (f.hold <= 0) { f.to = f.to < 1 ? 1 : lo + Math.random() * 0.3; f.hold = f.to < 1 ? 0.6 + Math.random() * 0.8 : 2 + Math.random() * 4; }
  f.v += (f.to - f.v) * Math.min(1, dt * 4); return f.v;
}
function updateDark(dt) {
  dark.t += dt;
  const live = match.state === 'playing';
  // DEAD AIR blackout: lights fade down, hold, then surge back with a soft overshoot
  if (live) {
    dark.timer -= dt;
    if (dark.phase === 'on' && dark.timer <= 0) { dark.phase = 'out'; dark.target = 0.12; dark.hold = 3; uiSound('static'); beatPop('SIGNAL LOST'); }
    else if (dark.phase === 'out') { dark.hold -= dt; if (dark.hold <= 0) { dark.phase = 'surge'; dark.target = 1.35; dark.hold = 0.9; beatPop('BACK ON AIR'); } }
    else if (dark.phase === 'surge') { dark.hold -= dt; if (dark.hold <= 0) { dark.phase = 'on'; dark.target = 1; dark.timer = 35 + Math.random() * 20; } }
  } else if (dark.phase !== 'on') { dark.phase = 'on'; dark.target = 1; dark.timer = 30 + Math.random() * 15; }
  dark.level += (dark.target - dark.level) * Math.min(1, dt * (dark.phase === 'out' ? 1.6 : 3));
  const L = dark.level;
  dark.hemi.intensity = dark.base.hemi * (0.45 + 0.55 * L); sun.intensity = dark.base.sun * L;
  for (const s of stadium.spots) s.lvl = L * (s.flicker ? easeFlicker(s.flicker, dt) : 1);
  for (const l of stadium.leds) l.visible = L > 0.4;
  for (const b of dark.beacons) { // slow pulse; brighter while the lights are out
    const p = 0.5 + 0.5 * Math.sin(dark.t * 1.6 + b.ph), boost = 1 + (1 - Math.min(1, L)) * 1.5;
    b.m.color.copy(b.col).multiplyScalar(0.35 + 0.65 * p); b.pl.intensity = (0.6 + 2.4 * p) * boost;
  }
  for (const l of dark.lamps) l.m.color.setHSL(0.09, 1, 0.12 + 0.45 * easeFlicker(l, dt, 0.1) * Math.min(1, L));
  for (const m of dark.monitors) { m.hold -= dt; if (m.hold <= 0) { m.hold = 3 + Math.random() * 6; m.mat.map = pick(dark.monTex); } m.mat.color.setScalar(0.35 + 0.3 * Math.min(1, L)); }
}

// ---------- Escape block: brutal, grimy lockdown sector (stylized, painted, never photoreal) ----------
const block = { steam: [], vents: [], lamps: [], tubes: [], search: [], t: 0 };
{
  const wallAt = (side, off, y, inset = 0.08) => { // a point on the inner face of a perimeter wall + its facing
    const ang = side * Math.PI / 2 + Math.PI, d = ARENA - inset;
    return { x: Math.sin(ang) * -d + Math.cos(ang) * off, y, z: Math.cos(ang) * -d - Math.sin(ang) * off, ry: ang + Math.PI };
  };
  const decal = (tex, w, h, p, tint = 0xffffff, opacity = 1) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, color: tint, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
    m.position.set(p.x, p.y, p.z); m.rotation.y = p.ry; scene.add(m); return m;
  };
  // Brutalist board-formed concrete on the hall walls: plank lines, tie holes, water stains, ink hatching
  const concrete = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#5a5e66'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) { g.fillStyle = y % 64 ? '#555960' : '#5e626a'; g.fillRect(0, y, w, 30); g.fillStyle = '#3a3d44'; g.fillRect(0, y + 30, w, 2); }
    g.fillStyle = '#2a2c33'; for (let y = 48; y < h; y += 128) for (let x = 40; x < w; x += 128) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    for (let i = 0; i < 6; i++) { const x = Math.random() * w; const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(30,32,40,.5)'); gr.addColorStop(1, 'rgba(30,32,40,0)'); g.fillStyle = gr; g.fillRect(x, 0, 10 + Math.random() * 30, h * (0.4 + Math.random() * 0.6)); }
    g.strokeStyle = 'rgba(20,16,30,.35)'; g.lineWidth = 2;
    for (let i = 0; i < 26; i++) { const x = Math.random() * w, y = Math.random() * h; for (let k = 0; k < 6; k++) { g.beginPath(); g.moveTo(x + k * 6, y); g.lineTo(x + k * 6 + 14, y + 18); g.stroke(); } }
  });
  concrete.repeat.set(4, 2);
  const concreteMat = toon(0xffffff, concrete);
  scene.traverse((o) => { if (o.isMesh && o.geometry.type === 'BoxGeometry' && o.geometry.parameters.height === ROOF_Y && o.geometry.parameters.width > HALL) o.material = concreteMat; });
  // Razor wire coiled along the top of every perimeter wall (one instanced draw)
  const perSide = 64, coil = new THREE.InstancedMesh(new THREE.TorusGeometry(0.3, 0.018, 4, 14), toon(0x8a8e98), perSide * 4);
  const cm = new THREE.Matrix4(), cq = new THREE.Quaternion(), ce = new THREE.Euler(), cp = new THREE.Vector3(), cs = new THREE.Vector3(1, 1, 1);
  for (let side = 0, i = 0; side < 4; side++) for (let k = 0; k < perSide; k++, i++) {
    const p = wallAt(side, -ARENA + (k + 0.5) * (ARENA * 2 / perSide), WALL_H + 0.32, -0.15);
    ce.set(0.25 * Math.sin(k * 1.7), p.ry + Math.PI / 2 + 0.35 * Math.sin(k * 2.3), 0.2); cq.setFromEuler(ce); cp.set(p.x, p.y, p.z);
    coil.setMatrixAt(i, cm.compose(cp, cq, cs));
  }
  scene.add(coil);
  for (let side = 0; side < 4; side++) for (let k = 0; k <= 8; k++) { // razor-wire posts
    const p = wallAt(side, -ARENA + k * ARENA / 4, WALL_H + 0.35, -0.15);
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.7, 0.06), toon(0x3a3d44)); post.position.set(p.x, p.y, p.z); scene.add(post);
  }
  // Leaking steam pipes along two walls, with flanges, rust streaks running down from each leak
  const pipeMat = toon(0x6b4a3a), flangeMat = toon(0x3a3d44);
  const rustTex = canvasTex(64, 256, (g, w, h) => { g.clearRect(0, 0, w, h); for (let i = 0; i < 7; i++) { const x = 8 + Math.random() * 48, gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(170,80,30,.9)'); gr.addColorStop(1, 'rgba(120,50,20,0)'); g.fillStyle = gr; g.fillRect(x, 0, 3 + Math.random() * 6, h * (0.4 + Math.random() * 0.6)); } });
  for (const side of [0, 2]) {
    const a = wallAt(side, 0, WALL_H - 0.35, 0.3);
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, ARENA * 2 - 1, 14).rotateZ(Math.PI / 2), pipeMat); pipe.position.set(a.x, a.y, a.z); pipe.rotation.y = a.ry; outline(pipe, 0.02); scene.add(pipe);
    for (let k = -4; k <= 4; k++) { const f = wallAt(side, k * 4.6, WALL_H - 0.35, 0.3); const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 14).rotateZ(Math.PI / 2), flangeMat); fl.position.set(f.x, f.y, f.z); fl.rotation.y = f.ry; scene.add(fl); }
    for (const off of [-11, 3, 15]) {
      const v = wallAt(side, off, WALL_H - 0.45, 0.3); block.vents.push({ p: new THREE.Vector3(v.x, v.y, v.z), t: Math.random() });
      decal(rustTex, 0.6, 2.4, wallAt(side, off, WALL_H - 1.6, 0.07), 0xffffff, 0.8);
    }
  }
  // Stained drainage grates and scorch marks from past duels on the asphalt
  const grate = canvasTex(128, 96, (g, w, h) => { g.fillStyle = '#16171c'; g.fillRect(0, 0, w, h); g.fillStyle = '#5a5e66'; for (let x = 6; x < w; x += 14) g.fillRect(x, 6, 6, h - 12); g.strokeStyle = '#2a2c33'; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6); });
  const stain = canvasTex(128, 128, (g, w, h) => { const r = g.createRadialGradient(64, 64, 4, 64, 64, 62); r.addColorStop(0, 'rgba(20,22,30,.75)'); r.addColorStop(1, 'rgba(20,22,30,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); });
  const scorch = canvasTex(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h); const r = g.createRadialGradient(128, 128, 6, 128, 128, 120); r.addColorStop(0, 'rgba(10,8,14,.95)'); r.addColorStop(0.5, 'rgba(14,12,20,.7)'); r.addColorStop(1, 'rgba(14,12,20,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(8,6,12,.9)'; g.lineWidth = 4; for (let i = 0; i < 22; i++) { const a = Math.random() * 6.3, r0 = 30 + Math.random() * 20, r1 = 80 + Math.random() * 40; g.beginPath(); g.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0); g.lineTo(128 + Math.cos(a) * r1, 128 + Math.sin(a) * r1); g.stroke(); }
  });
  const floorDecal = (tex, w, h, x, z, rot = 0, y = 0.014) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); m.rotation.set(-Math.PI / 2, 0, rot); m.position.set(x, y, z); scene.add(m); };
  for (const [x, z] of [[-6, -12], [7, 12], [-15, 4], [15, -4], [3, -3], [-3, 6]]) { floorDecal(stain, 2.2, 2.2, x, z); floorDecal(grate, 1.2, 0.9, x, z, Math.random(), 0.018); }
  for (const [x, z, s] of [[-9, 2, 3.2], [10, -1, 2.6], [1, 11, 2.8], [-2, -10, 3.4], [16, 14, 2.2], [-17, -15, 2.4]]) floorDecal(scorch, s, s, x, z, Math.random() * 6);
  // Torn warning stencils, scratched tally marks, smeared spray on the perimeter walls
  const torn = (en, jp, bg, fg) => canvasTex(512, 160, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.font = "900 56px 'Russo One', Impact, sans-serif"; g.textAlign = 'center'; g.fillText(en, w / 2, 76, w - 30);
    g.font = "900 26px 'Russo One', 'Noto Sans JP', sans-serif"; g.fillText(jp, w / 2, 124);
    g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.moveTo(w, 0); // torn-off corner and ragged bottom edge
    for (let x = w; x > w * 0.62; x -= 18) g.lineTo(x, Math.random() * 40 + (w - x) * 0.25); g.lineTo(w, h); g.fill();
    g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 14) g.lineTo(x, h - 6 - Math.random() * 18); g.lineTo(w, h); g.fill();
    for (let i = 0; i < 90; i++) { g.globalAlpha = Math.random() * 0.7; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 18, 2 + Math.random() * 5); }
  });
  const tally = canvasTex(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(230,226,214,.85)'; g.lineWidth = 4; g.lineCap = 'round';
    for (let grp = 0; grp < 5; grp++) { const x0 = 12 + grp * 48; for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(x0 + k * 9, 24 + Math.random() * 6); g.lineTo(x0 + k * 9 + Math.random() * 4, 96); g.stroke(); } if (grp < 4) { g.beginPath(); g.moveTo(x0 - 6, 84); g.lineTo(x0 + 34, 34); g.stroke(); } }
  });
  const smear = canvasTex(256, 128, (g, w, h) => { g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(255,46,85,.75)'; g.lineWidth = 16; g.lineCap = 'round'; g.beginPath(); g.moveTo(20, 80); g.bezierCurveTo(80, 20, 150, 110, 236, 40); g.stroke(); g.lineWidth = 3; for (let i = 0; i < 5; i++) { const x = 40 + i * 40; g.beginPath(); g.moveTo(x, 70); g.lineTo(x, 100 + Math.random() * 24); g.stroke(); } });
  const notices = [['EXECUTION SECTOR', '処刑区域', '#ffd400', '#14101e'], ['ESCAPE ATTEMPT = LETHAL FORCE', '脱走は射殺', '#d8d4c8', '#b0102a'], ['LOCKDOWN', '封鎖中', '#b0102a', '#f2efe6'], ['EXECUTION SECTOR', '処刑区域', '#ffd400', '#14101e']];
  notices.forEach(([en, jp, bg, fg], side) => { const p = wallAt(side, -6 + side * 3, 3.55, 0.09); const m = decal(torn(en, jp, bg, fg), 3.2, 1, p, 0xb8b4ac); m.rotation.z = (Math.random() - 0.5) * 0.06; });
  for (let side = 0; side < 4; side++) { decal(tally, 1.1, 0.55, wallAt(side, 9 - side * 2, 1.25, 0.09), 0xffffff, 0.8); if (side % 2) decal(smear, 1.4, 0.7, wallAt(side, -15, 2.2, 0.09), 0xffffff, 0.8); }
  // Reinforced blast doors set into two walls
  const doorTex = canvasTex(256, 288, (g, w, h) => {
    g.fillStyle = '#3c4048'; g.fillRect(0, 0, w, h); g.fillStyle = '#2c2f36'; for (let y = 20; y < h; y += 54) g.fillRect(10, y, w - 20, 8);
    for (let x = 0; x < w; x += 36) { g.fillStyle = (x / 36) % 2 ? '#14101e' : '#e0b000'; g.beginPath(); g.moveTo(x, h - 40); g.lineTo(x + 36, h - 40); g.lineTo(x + 18, h); g.lineTo(x - 18, h); g.fill(); }
    g.fillStyle = '#1e2026'; g.fillRect(w / 2 - 3, 0, 6, h - 40);
    for (let y = 30; y < h - 40; y += 40) for (const x of [16, w - 16]) { g.fillStyle = '#6a6e78'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); }
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(150,70,30,0)'); gr.addColorStop(1, 'rgba(150,70,30,.35)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f2efe6'; g.font = "900 26px 'Russo One', Impact, sans-serif"; g.textAlign = 'center'; g.fillText('BLOCK D', w / 2, 120);
  });
  for (const side of [1, 3]) {
    const p = wallAt(side, 0, 1.9, 0.12);
    const door = new THREE.Mesh(new THREE.BoxGeometry(3.4, 3.8, 0.24), [toon(0x2c2f36), toon(0x2c2f36), toon(0x2c2f36), toon(0x2c2f36), toon(0xffffff, doorTex), toon(0x2c2f36)]);
    door.position.set(p.x, p.y, p.z); door.rotation.y = p.ry; outline(door, 0.04); scene.add(door);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.4, 0.4), toon(0x5a5e66)); const fp = wallAt(side, 0, 3.95, 0.18); frame.position.set(fp.x, fp.y, fp.z); frame.rotation.y = fp.ry; outline(frame, 0.03); scene.add(frame);
  }
  // Grated steel catwalks overhead, with cold fluorescent tubes underneath
  const grateTex = canvasTex(128, 128, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = '#4a4e58'; for (let i = 0; i < w; i += 16) { g.fillRect(i, 0, 4, h); g.fillRect(0, i, w, 4); } });
  grateTex.repeat.set(2, 30);
  const grateMat = new THREE.MeshToonMaterial({ map: grateTex, gradientMap: steps, transparent: true, alphaTest: 0.5, side: THREE.DoubleSide });
  const railMat = toon(0x3a3d44), tubeOn = new THREE.MeshBasicMaterial({ color: 0xdff4ff });
  for (const z of [-9, 9]) {
    const deck = new THREE.Mesh(new THREE.PlaneGeometry(1.6, HALL * 2), grateMat); deck.rotation.set(-Math.PI / 2, 0, Math.PI / 2); deck.position.set(0, 9, z); scene.add(deck);
    for (const dz of [-0.8, 0.8]) { const rail = new THREE.Mesh(new THREE.BoxGeometry(HALL * 2, 0.06, 0.06), railMat); rail.position.set(0, 10, z + dz); scene.add(rail);
      const kick = new THREE.Mesh(new THREE.BoxGeometry(HALL * 2, 0.16, 0.04), railMat); kick.position.set(0, 9.08, z + dz); scene.add(kick); }
    for (let x = -HALL + 3; x < HALL; x += 6) {
      for (const dz of [-0.8, 0.8]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1, 0.05), railMat); post.position.set(x, 9.5, z + dz); scene.add(post); }
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, ROOF_Y - 9, 5), railMat); rod.position.set(x, (ROOF_Y + 9) / 2, z); scene.add(rod);
      if (Math.abs(x) < 20) { const tmat = Math.abs(x) === 9 ? new THREE.MeshBasicMaterial({ color: 0xdff4ff }) : tubeOn;
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 8).rotateZ(Math.PI / 2), tmat); tube.position.set(x + 3, 8.85, z); scene.add(tube);
        if (tmat !== tubeOn) block.tubes.push({ m: tmat, v: 1, to: 1, hold: 2 + Math.random() * 3 }); }
    }
  }
  // Caged floodlights on the walls (a couple of them tired and flickering slowly)
  const cageMat = toon(0x24262c);
  for (let side = 0; side < 4; side++) for (const off of [-14, 14]) {
    const p = wallAt(side, off, 3.9, 0.3), g = new THREE.Group(); g.position.set(p.x, p.y, p.z); g.rotation.y = p.ry; scene.add(g);
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff0c8 }), bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), bulbMat); g.add(bulb);
    for (const a of [0, 1, 2, 3]) { const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.4, 0.03), cageMat); bar.position.set(Math.cos(a * 1.57) * 0.2, 0, Math.sin(a * 1.57) * 0.2 + 0.05); g.add(bar); }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.02, 4, 12).rotateX(Math.PI / 2), cageMat); g.add(ring);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.35), cageMat); arm.position.z = -0.2; g.add(arm);
    if ((side + (off > 0 ? 1 : 0)) % 3 === 0) block.lamps.push({ m: bulbMat, v: 1, to: 1, hold: 1 + Math.random() * 4 });
  }
  // Security searchlights: two cold, narrow beams sweeping slowly across the yard
  for (const [x, z, ph] of [[-HALL + 3, -HALL + 3, 0], [HALL - 3, HALL - 3, 2.6]]) {
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 0.9, 14).rotateX(Math.PI / 2), cageMat); head.position.set(x, 15, z); outline(head, 0.04); scene.add(head);
    const sl = new THREE.SpotLight(0xe8f0ff, 8, 80, 0.1, 0.15, 0); sl.position.set(x, 15, z); scene.add(sl); scene.add(sl.target);
    const len = 30, beam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 2.6, len, 18, 1, true).translate(0, -len / 2, 0).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xe8f0ff, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    beam.position.copy(sl.position); scene.add(beam);
    block.search.push({ sl, beam, head, len, ph });
  }
  dark.base.hemi *= 0.8; // deeper shadows, stark contrast
}
const _sv = new THREE.Vector3();
function updateBlock(dt) {
  block.t += dt; const L = Math.min(1, dark.level);
  for (const s of block.search) { // slow figure-eight sweep
    _sv.set(Math.sin(block.t * 0.13 + s.ph) * 16, 0, Math.sin(block.t * 0.21 + s.ph * 1.7) * 14);
    s.sl.target.position.copy(_sv); s.beam.lookAt(_sv); s.beam.scale.z = s.sl.position.distanceTo(_sv) / s.len; s.head.lookAt(_sv);
    s.sl.intensity = 8 * L; s.beam.material.opacity = 0.035 * L;
  }
  for (const l of block.lamps) l.m.color.setRGB(1, 0.94, 0.78).multiplyScalar(0.15 + 0.85 * easeFlicker(l, dt, 0.15) * L);
  for (const tb of block.tubes) tb.m.color.setRGB(0.87, 0.96, 1).multiplyScalar(0.12 + 0.88 * easeFlicker(tb, dt, 0.1) * L);
  for (const fl of block.tubeLight || []) fl.intensity = 6 * L;
  for (const v of (MAPS[curMap]?.big ? [] : block.vents)) { // leaking steam: soft puffs that drift up and fade
    v.t -= dt; if (v.t > 0) continue; v.t = 0.35 + Math.random() * 0.4;
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: 0xc8ccd8, transparent: true, opacity: 0.35, depthWrite: false }));
    m.position.copy(v.p); scene.add(m); fx.push({ obj: m, life: 1.8, max: 1.8, expand: 0.9, drift: new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.7, (Math.random() - 0.5) * 0.3) });
  }
}
// ---------- Street signage + props (inspired by early-2000s cel-shaded street games, all original) ----------
// Low-res hand-painted signs with crisp pixels, dense collages, vertical banners, kiosks and vending machines, kept dim for the night arena.
const SIGN_PAL = ['#2f6f5e', '#c8662a', '#e3d6b0', '#a8322e', '#c9a43a', '#28406a', '#5a8a3a', '#7a3a6a', '#d9cfa8', '#1f2a2e'];
const SIGN_JP = ['脱獄', '恩赦', '看守', '電波', '夜行', '自由', '禁止', '監視中', '電池', '麺', '鍵屋', '放送中', '第四区', '無料', '危険', '修理', 'ラジオ', '質屋', '弁当', '薬局'];
const SIGN_EN = ['NO EXIT', 'RADIO', '24H', 'OPEN', 'KEYS', 'LIVE', 'REPAIR', 'NOODLE', 'CELL 4', 'BLOCK B', 'NIGHT', 'CHEAP'];
const SIGN_ICON = { // tiny pixel pictograms drawn on an 8x8 grid
  key: ['..##....', '.#..#...', '.#..#...', '..##....', '...#....', '...##...', '...#....', '...##...'],
  bolt: ['....##..', '...##...', '..##....', '.#####..', '...##...', '..##....', '.##.....', '##......'],
  cup: ['........', '#.#.#...', '.#.#....', '######..', '#....###', '#....#.#', '#....###', '.####...'],
  eye: ['........', '..####..', '.#....#.', '#..##..#', '#..##..#', '.#....#.', '..####..', '........'],
  star: ['...#....', '...#....', '#######.', '.#####..', '..###...', '.##.##..', '.#...#..', '........'],
  tape: ['########', '#......#', '#.#..#.#', '#......#', '########', '.#....#.', '.######.', '........'],
};
const rnd = (a, b) => a + Math.random() * (b - a);
function pixelTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter;
  redrawables.push(() => { g.clearRect(0, 0, w, h); draw(g, w, h); t.needsUpdate = true; }); t.minFilter = THREE.NearestMipmapLinearFilter;
  return t;
}
function pxIcon(g, name, x, y, s, col) { g.fillStyle = col; SIGN_ICON[name].forEach((row, j) => [...row].forEach((ch, i) => { if (ch === '#') g.fillRect(x + i * s, y + j * s, s, s); })); }
function grime(g, w, h) { // worn edges, rust drips, scuffs
  g.fillStyle = 'rgba(20,14,10,.35)'; for (let i = 0; i < w / 4; i++) g.fillRect(Math.random() * w | 0, Math.random() * h | 0, 1 + (Math.random() * 2 | 0), 1);
  g.fillStyle = 'rgba(120,60,30,.35)'; for (let i = 0; i < 3; i++) { const x = Math.random() * w | 0; g.fillRect(x, h * 0.6 | 0, 1, h * 0.4 | 0); }
}
function signTexture(kind) {
  const bg = pick(SIGN_PAL), fg = pick(SIGN_PAL.filter((c) => c !== bg)), ink = '#14101e';
  if (kind === 'v') return pixelTex(24, 80, (g, w, h) => { // vertical banner: stacked kana/kanji
    g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.fillRect(0, 0, w, 5); g.fillRect(0, h - 5, w, 5);
    const word = pick(SIGN_JP); g.fillStyle = ink === bg ? '#fff' : (Math.random() < 0.5 ? ink : '#f4ecd8'); g.font = '900 15px "Noto Sans JP", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    [...word].slice(0, 4).forEach((ch, i) => g.fillText(ch, w / 2, 14 + i * 17)); grime(g, w, h);
  });
  if (kind === 'shop') return pixelTex(96, 32, (g, w, h) => { // shop sign: icon box + word + small english
    g.fillStyle = ink; g.fillRect(0, 0, w, h); g.fillStyle = bg; g.fillRect(2, 2, w - 4, h - 4);
    g.fillStyle = fg; g.fillRect(4, 4, 24, 24); pxIcon(g, pick(Object.keys(SIGN_ICON)), 8, 8, 2, ink);
    g.fillStyle = '#f4ecd8'; g.font = '900 15px "Noto Sans JP", sans-serif'; g.textBaseline = 'middle'; g.fillText(pick(SIGN_JP), 32, 13, 60);
    g.fillStyle = fg; g.font = '700 7px "Chakra Petch", sans-serif'; g.fillText(pick(SIGN_EN), 33, 25); grime(g, w, h);
  });
  if (kind === 'num') return pixelTex(40, 52, (g, w, h) => { // number poster
    g.fillStyle = '#e3d6b0'; g.fillRect(0, 0, w, h); g.fillStyle = bg; g.fillRect(0, 0, w, 10);
    g.fillStyle = fg === '#e3d6b0' ? '#a8322e' : fg; g.font = '400 19px "Russo One", sans-serif'; g.textAlign = 'center'; g.fillText(String(100 + (Math.random() * 899 | 0)), w / 2, 34);
    g.fillStyle = ink; g.fillRect(4, 42, w - 8, 2); g.fillRect(4, 46, w - 16, 2); grime(g, w, h);
  });
  if (kind === 'pict') return pixelTex(40, 52, (g, w, h) => { // pictogram poster
    g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.fillRect(3, 3, w - 6, 32);
    pxIcon(g, pick(Object.keys(SIGN_ICON)), 8, 7, 3, ink);
    g.fillStyle = '#f4ecd8'; g.font = '900 9px "Noto Sans JP", sans-serif'; g.textAlign = 'center'; g.fillText(pick(SIGN_JP), w / 2, 46); grime(g, w, h);
  });
  return pixelTex(64, 24, (g, w, h) => { // stripe: plain lettering band
    g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.fillRect(0, h - 4, w, 4);
    g.fillStyle = '#f4ecd8'; g.font = '700 11px "Chakra Petch", sans-serif'; g.textBaseline = 'middle'; g.fillText(pick(SIGN_EN), 4, 10); grime(g, w, h);
  });
}
const SIGN_SIZE = { v: [0.6, 2], shop: [2.4, 0.8], num: [0.8, 1.04], pict: [0.8, 1.04], stripe: [1.6, 0.6] };
const signPool = {};
function signMat(kind, lit) { // small pool per kind so textures are shared
  const pool = signPool[kind] = signPool[kind] || [];
  if (pool.length < 6) pool.push(signTexture(kind));
  const map = pick(pool), k = lit ? 1 : rnd(0.32, 0.5);
  return new THREE.MeshBasicMaterial({ map, color: new THREE.Color(k, k * 0.95, k * 0.92) }); // dim, warm: they read in the dark without glowing
}
function signMesh(kind, s = 1, lit = false) {
  const [w, h] = SIGN_SIZE[kind], grp = new THREE.Group();
  const back = new THREE.Mesh(new THREE.BoxGeometry(w * s + 0.06, h * s + 0.06, 0.08), new THREE.MeshBasicMaterial({ color: 0x0c0a10 })); back.position.z = -0.045; grp.add(back);
  grp.add(new THREE.Mesh(new THREE.PlaneGeometry(w * s, h * s), signMat(kind, lit)));
  return grp;
}
{
  // Dense sign collage bands on the hall walls, above the arena wall line
  const kinds = ['shop', 'shop', 'v', 'num', 'pict', 'stripe'], perWall = IS_TOUCH ? 18 : 34;
  for (let side = 0; side < 4; side++) {
    const ang = side * Math.PI / 2, nx = Math.sin(ang), nz = Math.cos(ang); // wall at -n*HALL facing +n
    for (let i = 0; i < perWall; i++) {
      const kind = pick(kinds), s = rnd(1.2, 2.2), m = signMesh(kind, s, Math.random() < 0.12);
      const u = rnd(-HALL + 3, HALL - 3), y = rnd(6, 12.5), d = HALL - 0.15 - rnd(0, 0.5);
      m.position.set(-nx * d + nz * u, y, -nz * d - nx * u); m.rotation.y = ang; m.rotation.z = rnd(-0.04, 0.04); scene.add(m);
    }
  }
  // Free-spot check against existing cover so new props never block lanes
  const free = (x, z, r) => colliders.every((c) => Math.max(c.maxX - c.minX, c.maxZ - c.minZ) > 12 || x + r < c.minX - 0.6 || x - r > c.maxX + 0.6 || z + r < c.minZ - 0.6 || z - r > c.maxZ + 0.6);
  const spots = []; for (let k = 0; k < 60 && spots.length < 10; k++) {
    const side = k % 4, off = rnd(-ARENA + 3, ARENA - 3), inset = ARENA - 1.1, ang = side * Math.PI / 2;
    const x = -Math.sin(ang) * inset + Math.cos(ang) * off, z = -Math.cos(ang) * inset - Math.sin(ang) * off;
    if (free(x, z, 0.8) && spots.every((p) => Math.hypot(p.x - x, p.z - z) > 6)) spots.push({ x, z, ry: ang });
  }
  // Vending machine: lit can rows, coin slot, dented panel
  const canTex = pixelTex(32, 48, (g, w, h) => {
    g.fillStyle = '#1a1e24'; g.fillRect(0, 0, w, h); g.fillStyle = '#a8322e'; g.fillRect(0, 0, w, 9);
    g.fillStyle = '#f4ecd8'; g.font = '700 6px "Chakra Petch", sans-serif'; g.fillText('NEKOCOLA', 3, 7);
    const cols = ['#c8662a', '#2f6f5e', '#a8322e', '#c9a43a', '#28406a'];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) { g.fillStyle = cols[(r + c) % 5]; g.fillRect(3 + c * 5.5, 12 + r * 7, 4, 5); g.fillStyle = '#e3d6b0'; g.fillRect(3 + c * 5.5, 12 + r * 7, 4, 1); }
    g.fillStyle = '#c9a43a'; g.fillRect(24, 42, 5, 3); grime(g, w, h);
  });
  const vending = () => {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new RoundedBoxGeometry(1.1, 1.95, 0.8, 2, 0.05), toon(0x8a2a2a)); body.position.y = 0.975; outline(body, 0.03); g.add(body);
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.4), new THREE.MeshBasicMaterial({ map: canTex, color: 0xb0b0b0 })); front.position.set(0, 1.15, 0.405); g.add(front);
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.18, 0.06), toon(0x14101e)); slot.position.set(0, 0.25, 0.41); g.add(slot);
    const glow = new THREE.PointLight(0xffb070, 1.6, 4, 2); glow.position.set(0, 1.2, 0.9); g.add(glow);
    return g;
  };
  // Newsstand kiosk: awning, magazine rack collage, cash box
  const magTex = pixelTex(64, 32, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = pick(SIGN_PAL); g.fillRect((i % 4) * 16 + 1, (i / 4 | 0) * 16 + 1, 14, 14); g.fillStyle = '#f4ecd8'; g.fillRect((i % 4) * 16 + 3, (i / 4 | 0) * 16 + 3, 8, 2); } grime(g, w, h); });
  const kiosk = () => {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new RoundedBoxGeometry(1.6, 1.0, 0.9, 2, 0.04), toon(0x2f6f5e)); base.position.y = 0.5; outline(base, 0.03); g.add(base);
    const rack = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.75), new THREE.MeshBasicMaterial({ map: magTex, color: 0x9a9a9a })); rack.position.set(0, 0.55, 0.455); g.add(rack);
    for (const sx of [-0.75, 0.75]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.2, 6), toon(0x2a2730)); p.position.set(sx, 1.6, 0.4); g.add(p); }
    const awn = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.06, 1.1), toon(0xc8662a)); awn.position.set(0, 2.2, 0.2); awn.rotation.x = 0.18; outline(awn, 0.02); g.add(awn);
    const sign = signMesh('shop', 0.6); sign.position.set(0, 2.45, 0.7); g.add(sign);
    return g;
  };
  // Nobori: vertical shop flags on stands (decor, no collision)
  const nobori = () => {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.6, 6), toon(0x2a2730)); pole.position.y = 1.3; g.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 1.7), signMat('v', false)); flag.material.side = THREE.DoubleSide; flag.position.set(0.27, 1.6, 0); g.add(flag);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.12, 10), toon(0x2a2730)); foot.position.y = 0.06; g.add(foot);
    return g;
  };
  const makers = [vending, kiosk, vending, kiosk];
  spots.slice(0, 4).forEach((p, i) => { const m = makers[i](); m.rotation.y = p.ry; addProp(m, p.x, p.z, 0.75, i % 2 ? 2.2 : 1.95); });
  spots.slice(4, 10).forEach((p) => { const m = nobori(); m.position.set(p.x, 0, p.z); m.rotation.y = p.ry + rnd(-0.4, 0.4); scene.add(m); });
  // Rooftop-style pole sign looming over one corner: tri-color block letters in a neon-tube frame
  const big = new THREE.Group(); big.position.set(-(ARENA + 4.5), 0, -(ARENA + 4.5)); big.rotation.y = Math.PI / 4; scene.add(big);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 12, 10), toon(0x3a3d44)); mast.position.y = 6; big.add(mast);
  const boardTex = pixelTex(96, 64, (g, w, h) => {
    g.fillStyle = '#e3d6b0'; g.fillRect(0, 0, w, h); g.fillStyle = '#28406a'; g.fillRect(0, 0, w, 6); g.fillRect(0, h - 6, w, 6);
    g.font = '900 38px "Noto Sans JP", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#28406a'; g.fillText('恩赦', w / 2 + 2, 30); g.fillStyle = '#a8322e'; g.fillText('恩赦', w / 2, 28);
    g.fillStyle = '#14101e'; g.font = '700 8px "Chakra Petch", sans-serif'; g.fillText('PARDON · 看守放送局', w / 2, 52); grime(g, w, h);
  });
  const board = new THREE.Mesh(new RoundedBoxGeometry(7, 4.6, 0.4, 2, 0.1), [toon(0x2a2730), toon(0x2a2730), toon(0x2a2730), toon(0x2a2730), new THREE.MeshBasicMaterial({ map: boardTex, color: 0x8a8580 }), toon(0x2a2730)]);
  board.position.y = 13.5; outline(board, 0.06); big.add(board);
  const tubeMat = new THREE.MeshBasicMaterial({ color: 0xd04a2a }); // neon tube frame, steady (never strobes)
  const frame = [[-3.6, 11.1], [3.6, 11.1], [3.6, 15.9], [-3.6, 15.9], [-3.6, 11.1]].map(([x, y]) => new THREE.Vector3(x, y, 0.3));
  big.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(frame, false, 'catmullrom', 0), 40, 0.07, 6), tubeMat));
  const bl = new THREE.PointLight(0xff6a3a, 6, 14, 2); bl.position.set(0, 13.5, 2.5); big.add(bl);
}
// ---- Heavier hit feel: cel-shaded sparks, screen shake, metallic clang ----
let shake = 0;
const _shk = new THREE.Vector3();
function hitSparks(point, dir, n = 8, color = 0xffe03a) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.025, 0.22 + Math.random() * 0.2), new THREE.MeshBasicMaterial({ color: i % 3 ? color : 0xffffff, transparent: true }));
    const vel = dir.clone().multiplyScalar(-2 - Math.random() * 2).add(new THREE.Vector3((Math.random() - 0.5) * 6, Math.random() * 4, (Math.random() - 0.5) * 6));
    m.position.copy(point); m.lookAt(_shk.copy(point).add(vel)); scene.add(m); fx.push({ obj: m, life: 0.22, max: 0.22, vel });
  }
  const star = new THREE.Mesh(new THREE.CircleGeometry(0.22, 5), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: THREE.DoubleSide }));
  star.position.copy(point); star.lookAt(camera.position); scene.add(star); fx.push({ obj: star, life: 0.08, max: 0.08, expand: 14 });
}
function addShake(a) { if (NET.proxy) return; shake = Math.min(0.35, shake + a); }

// ---------- Main loop ----------
const clock = new THREE.Clock();
// ---------- ONLINE 1V1: peer-to-peer duel with a friend (WebRTC via PeerJS and its free public broker) ----------
// Each side runs its own convict; the other one is shown in the rival's body. The shooter decides hits and sends the damage,
// the victim owns its health and says when it died. The host picks the map, starts rounds and calls time-outs.
const NET = {
  on: false, conn: null, peer: null, host: false, code: '', remote: null, again: false, remAgain: false,
  sendT: 0, botHp: MAX_HP, dmgT: 0, head: false, tgt: null, tYaw: 0, vel: new THREE.Vector3(), rAir: false, rSlide: false, forceKill: false, ray: new THREE.Raycaster(),
};
const NET_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const netClean = (s, n = 20) => String(s ?? '').replace(/[<>&"'`\\]/g, '').slice(0, n);
const netNum = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
const netV3 = (a) => (Array.isArray(a) && a.length === 3 && a.every((x) => Number.isFinite(+x)) ? new THREE.Vector3(+a[0], +a[1], +a[2]) : null);
const r2 = (x) => Math.round(x * 100) / 100;
const NET_DIAG = { direct: '-', relay: '-' };
function netDiag(k, v) { NET_DIAG[k] = v; let el = $('npDiag'); if (!el) { el = document.createElement('small'); el.id = 'npDiag'; el.style.cssText = 'display:block;opacity:.55;font-size:11px;margin:-4px 0 8px'; $('npMsg').after(el); } el.textContent = `net v5 · ${NET.host ? 'host' : 'guest'} · direct: ${NET_DIAG.direct} · relay: ${NET_DIAG.relay}`; }
function netMsg(t, cls = '') { const el = $('npMsg'); if (!el) return; el.textContent = t; el.className = cls; }
function netLoadLib() {
  if (window.Peer) return Promise.resolve(window.Peer);
  return new Promise((ok, bad) => { const s = document.createElement('script'); s.src = 'vendor/peerjs.min.js'; s.onload = () => (window.Peer ? ok(window.Peer) : bad(new Error('no Peer'))); s.onerror = () => bad(new Error('peerjs failed to load')); document.head.appendChild(s); });
}
function netPeerOpts() { // ?peerhost=host:port points at a self-hosted PeerJS server (used for local tests)
  const q = new URLSearchParams(location.search).get('peerhost'); const o = { debug: 0 };
  if (q) { const [host, port] = q.split(':'); Object.assign(o, { host, port: +port || 9000, path: '/', secure: location.protocol === 'https:', config: { iceServers: [] } }); }
  return o;
}
function netMe() { return { t: 'me', id: fighterId, c: fighterId === 'custom' ? F().src : null, w: GEAR_ORDER.includes(weaponId) ? weaponId : wid(), n: netClean(F().name) }; }
function netSend(o) { try { if (NET.conn && NET.conn.open) NET.conn.send(o); } catch (e) { /* channel closed */ } }
// --- RELAY: when a direct WebRTC link can't be made (strict home routers, phone networks), game messages go through a
// free public MQTT broker over a secure WebSocket instead. Tiny MQTT 3.1.1 client: connect, subscribe, publish (QoS 0), ping.
const NET_BROKERS = (() => { const q = new URLSearchParams(location.search).get('mqtt'); return q ? [q] : ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt', 'wss://test.mosquitto.org:8081/mqtt']; })();
const netRelayOnly = new URLSearchParams(location.search).has('relay');
function mqttClient(url) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const vlen = (n) => { const o = []; do { let b = n % 128; n = Math.floor(n / 128); if (n > 0) b |= 128; o.push(b); } while (n > 0); return o; };
  const str = (s) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  const pkt = (h, body) => new Uint8Array([h, ...vlen(body.length), ...body]);
  const C = { url, open: false, onmsg: null, onclose: null, ws: null, pid: 1, buf: new Uint8Array(0), ping: 0 };
  C.ready = new Promise((ok, bad) => {
    let ws; try { ws = new WebSocket(url, ['mqtt']); } catch (e) { bad(e); return; }
    C.ws = ws; ws.binaryType = 'arraybuffer';
    const to = setTimeout(() => { bad(new Error('timeout')); try { ws.close(); } catch (e) { /* closed */ } }, 7000);
    ws.onopen = () => { const id = 'deadair' + Math.random().toString(36).slice(2, 12); ws.send(pkt(0x10, [...str('MQTT'), 4, 2, 0, 30, ...str(id)])); };
    ws.onerror = () => { clearTimeout(to); bad(new Error('ws error')); };
    ws.onclose = () => { clearTimeout(to); clearInterval(C.ping); const was = C.open; C.open = false; bad(new Error('closed')); if (was) C.onclose?.(); };
    ws.onmessage = (ev) => {
      const add = new Uint8Array(ev.data), b = new Uint8Array(C.buf.length + add.length); b.set(C.buf); b.set(add, C.buf.length); C.buf = b;
      for (;;) { // split the stream into MQTT packets
        let i = 1, mul = 1, len = 0, byte; if (C.buf.length < 2) break;
        do { if (i >= C.buf.length) return; byte = C.buf[i++]; len += (byte & 127) * mul; mul *= 128; } while (byte & 128);
        if (C.buf.length < i + len) break;
        const type = C.buf[0] >> 4, body = C.buf.slice(i, i + len); C.buf = C.buf.slice(i + len);
        if (type === 2) { clearTimeout(to); if (body[1] === 0) { C.open = true; C.ping = setInterval(() => { try { ws.send(new Uint8Array([0xc0, 0])); } catch (e) { /* closed */ } }, 20000); ok(C); } else bad(new Error('refused')); }
        else if (type === 3) { const tl = (body[0] << 8) | body[1], topic = dec.decode(body.slice(2, 2 + tl)), off = 2 + tl; /* QoS 0 only: no packet id */ C.onmsg?.(topic, dec.decode(body.slice(off))); }
      }
    };
  });
  C.sub = (topic) => { const p = C.pid++; C.ws.send(pkt(0x82, [p >> 8, p & 255, ...str(topic), 0])); };
  C.pub = (topic, text) => { if (C.open) C.ws.send(pkt(0x30, [...str(topic), ...enc.encode(text)])); };
  C.close = () => { C.onclose = null; try { C.ws.send(new Uint8Array([0xe0, 0])); C.ws.close(); } catch (e) { /* closed */ } };
  return C;
}
const netTopic = (code, side) => `deadair-v1/${code.toLowerCase()}/${side}`;
function netRelayConn(cli, code, mySide) { // wraps a broker link as a "connection" like PeerJS's
  const other = mySide === 'h' ? 'g' : 'h', c = { open: true, relay: true, h: {} };
  c.on = (ev, fn) => { c.h[ev] = fn; }; c.via = (cli.url || '').replace(/^wss?:\/\//, '').split(/[:/]/)[0];
  c.send = (o) => cli.pub(netTopic(code, other), JSON.stringify(o));
  c.close = () => { if (!c.open) return; c.open = false; try { c.send({ t: 'bye' }); } catch (e) { /* gone */ } };
  return c;
}
function netReset() { // forget the connection (the match, if any, ends elsewhere)
  NET.tryRelay = null;
  try { NET.conn?.close(); } catch (e) { /* closed */ } try { NET.peer?.destroy(); } catch (e) { /* gone */ }
  for (const c of NET.relays || []) try { c.close(); } catch (e) { /* closed */ }
  NET.relays = []; NET.conn = NET.peer = null; NET.remote = null; NET.again = NET.remAgain = false; NET.lastRx = 0; clearTimeout(NET.fallT);
  $('npStart').hidden = true; $('npCodeBox').hidden = true; $('npHost').disabled = $('npJoin').disabled = false;
}
async function netRelayUp(side, code, onData) { // connect to every broker that answers, all at once (both sides use all of them, so they always share one)
  const names = NET_BROKERS.map((u) => u.replace(/^wss?:\/\//, '').split(/[:/]/)[0].replace(/^(broker|test)\./, '')), st = names.map(() => '…');
  const show = () => netDiag('relay', names.map((n, i) => `${n} ${st[i]}`).join(', '));
  show();
  const res = await Promise.all(NET_BROKERS.map(async (url, i) => {
    const cli = mqttClient(url);
    try { await cli.ready; } catch (e) { st[i] = '✗'; show(); return null; }
    if (NET.code !== code) { cli.close(); return null; }
    st[i] = '✓'; show();
    cli.onmsg = (topic, text) => { let d; try { d = JSON.parse(text); } catch (e) { return; } onData(cli, d); };
    cli.sub(netTopic(code, side)); NET.relays.push(cli); return cli;
  }));
  return res.filter(Boolean);
}
function netAdopt(c, how) { // a link is live: use it (first one wins)
  if (NET.conn && NET.conn.open) return false; netDiag(how === 'relay' ? 'relay' : 'direct', how === 'relay' ? 'CONNECTED via ' + (c.via || '?') : 'CONNECTED');
  NET.conn = c; NET.lastRx = performance.now(); NET.via = how; clearTimeout(NET.fallT);
  netSend(netMe());
  netMsg((NET.host ? 'Friend connected! Press PLAY ONLINE.' : 'Connected! Waiting for the host to start…') + (how === 'relay' ? ' (via relay)' : ''), 'ok');
  if (NET.host) { netSend({ t: 'mode', id: modeId }); netSend({ t: 'map', id: $('lbMap')?.value || 'random' }); } // the guest's lobby follows the host's picks
  $('npStart').hidden = !NET.host; netLobbyUI(); setTimeout(() => { if (NET.conn === c && match.state === 'menu') $('netPanel').classList.add('hidden'); }, 1800);
  if (how === 'direct') setTimeout(() => { // a direct link that never carries data is half-open: drop it and use the relay
    if (NET.conn !== c || c.gotData) return; NET.conn = null; try { c.close(); } catch (e) { /* gone */ } netDiag('direct', 'no data, dropped');
    netMsg(NET.host ? 'Room open. Waiting for your friend…' : 'Direct link failed. Trying the relay…'); $('npStart').hidden = true; NET.tryRelay?.();
  }, 5000);
  return true;
}
async function netHost(tries = 0) {
  netReset(); netMsg('Opening a room…'); $('npHost').disabled = true;
  let code = ''; for (let i = 0; i < 5; i++) code += NET_ABC[(Math.random() * NET_ABC.length) | 0];
  NET.host = true; NET.code = code;
  const shown = () => { if (NET.code !== code || !$('npCodeBox').hidden) return; $('npCode').textContent = code; $('npCodeBox').hidden = false; netMsg('Room open. Send the code to your friend and wait here.', 'ok'); };
  // relay side of the room: a guest whose direct link fails says hello here
  netRelayUp('h', code, (cli, d) => {
    if (NET.code !== code) return;
    if (d.t === 'hi') { if (NET.conn?.open && !NET.conn.relay && NET.conn.gotData && performance.now() - NET.lastRx < 3000) return; /* healthy direct link: the guest will ignore the relay */ if (NET.conn?.open && !NET.conn.relay) { const old = NET.conn; NET.conn = null; try { old.close(); } catch (e) { /* gone */ } netDiag('direct', 'half-open, dropped'); } if (NET.conn?.relay && NET.conn.open) { NET.conn.send({ t: 'hi' }); NET.conn.send(netMe()); return; } const c = netRelayConn(cli, code, 'h'); c.send({ t: 'hi' }); netAdopt(c, 'relay'); return; }
    if (NET.conn?.relay) { NET.lastRx = performance.now(); try { netOnData(d); } catch (e) { /* bad packet */ } }
  }).then((ok) => { if (ok.length) shown(); });
  if (netRelayOnly) return;
  let Peer; try { Peer = await netLoadLib(); } catch (e) { return; }
  if (NET.code !== code) return;
  const peer = new Peer('deadair-' + code.toLowerCase(), netPeerOpts()); NET.peer = peer;
  peer.on('open', () => { netDiag('direct', 'room open'); shown(); });
  peer.on('connection', (c) => { c.on('open', () => { if (!netAdopt(c, 'direct')) { if (NET.conn?.relay) { /* direct link came up late: keep the relay that already works */ } c.close(); return; } netWire(c); }); });
  peer.on('error', (e) => {
    netDiag('direct', 'error ' + (e.type || e.message));
    if (e.type === 'unavailable-id' && tries < 4) { netHost(tries + 1); return; }
    if (NET.peer !== peer || !$('npCodeBox').hidden) return;
    setTimeout(() => { if (NET.code === code && $('npCodeBox').hidden) { netMsg('Cannot reach the online service. Check your internet and try again.', 'err'); $('npHost').disabled = false; } }, 8000);
  });
  peer.on('disconnected', () => { if (NET.peer === peer && !peer.destroyed) try { peer.reconnect(); } catch (e) { /* gone */ } });
}
async function netJoin(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  if (code.length !== 5) { netMsg('Type the 5-letter room code.', 'err'); return; }
  if (NET.host && code === NET.code && $('npCodeBox').hidden === false) { netMsg('That is your own room. Type this code on your FRIEND\'s device instead, and wait here.', 'err'); return; }
  netReset(); netMsg('Joining ' + code + '…'); $('npJoin').disabled = true;
  NET.host = false; NET.code = code;
  let relayCli = null, triedRelay = false;
  const relayReady = netRelayUp('g', code, (cli, d) => {
    if (NET.code !== code) return;
    if (d.t === 'hi') { if (!NET.conn?.open) netAdopt(netRelayConn(cli, code, 'g'), 'relay'); return; }
    if (NET.conn?.relay) { NET.lastRx = performance.now(); try { netOnData(d); } catch (e) { /* bad packet */ } }
  }).then((ok) => { relayCli = ok; return ok; });
  const tryRelay = async () => { // direct link failed or is slow: say hello on the relay (repeat a few times)
    if (triedRelay || NET.code !== code || NET.conn?.open) return; triedRelay = true;
    const clis = await relayReady; if (!clis.length) { netMsg('Cannot reach any relay server from this device. Check the internet connection.', 'err'); $('npJoin').disabled = false; return; }
    netMsg('Direct link blocked by the network. Trying the relay…');
    for (let i = 0; i < 10 && NET.code === code && !NET.conn?.open; i++) { for (const cli of clis) cli.pub(netTopic(code, 'h'), JSON.stringify({ t: 'hi' })); await new Promise((r) => setTimeout(r, 1000)); }
    if (NET.code === code && !NET.conn?.open) failMsg();
  };
  NET.tryRelay = () => { triedRelay = false; tryRelay(); };
  const failMsg = () => { if (NET.code !== code || NET.conn?.open) return; netMsg('No answer from room ' + code + '. Check the code, and that your friend still has the room open.', 'err'); $('npJoin').disabled = false; };
  NET.fallT = setTimeout(tryRelay, 6000); // give the direct link 6 s
  if (netRelayOnly) { tryRelay(); return; }
  let Peer; try { Peer = await netLoadLib(); } catch (e) { tryRelay(); return; }
  if (NET.code !== code) return;
  const peer = new Peer(undefined, netPeerOpts()); NET.peer = peer;
  peer.on('open', () => {
    netDiag('direct', 'calling host'); const c = peer.connect('deadair-' + code.toLowerCase(), { reliable: true, serialization: 'json' });
    setTimeout(() => { try { const pc = c.peerConnection; if (pc && !c.open) { netDiag('direct', 'ice ' + pc.iceConnectionState); pc.addEventListener('iceconnectionstatechange', () => netDiag('direct', 'ice ' + pc.iceConnectionState)); } } catch (e) { /* none */ } }, 500);
    c.on('open', () => { if (netAdopt(c, 'direct')) netWire(c); else c.close(); });
    c.on('error', () => tryRelay());
  });
  peer.on('error', (e) => { netDiag('direct', 'error ' + (e.type || e.message)); if (NET.peer !== peer) return; clearTimeout(NET.fallT); tryRelay(); });
}
function netDirectLost(c) { // the direct link dropped: try the relay before giving up
  NET.conn = null; netDiag('direct', 'lost'); if (!NET.host) NET.tryRelay?.();
  setTimeout(() => { if (!NET.conn?.open && NET.code) { NET.conn = c; netGone(); } }, 15000);
}
function netWire(c) { // PeerJS link events
  c.on('data', (d) => { c.gotData = true; if (NET.conn !== c) return; NET.lastRx = performance.now(); try { netOnData(d); } catch (e) { /* bad packet */ } });
  c.on('close', () => { if (NET.conn === c) netDirectLost(c); });
  c.on('error', () => { if (NET.conn === c) netDirectLost(c); });
}
setInterval(() => { // heartbeat both ways; a silent link for 10 s counts as gone
  if (!NET.conn?.open) return; netSend({ t: 'hb' });
  if (NET.lastRx && performance.now() - NET.lastRx > 10000) netGone();
}, 2000);
function netGone() {
  setTimeout(netLobbyUI, 0);
  if (!NET.conn) return; try { NET.conn.open && NET.conn.relay && (NET.conn.open = false); } catch (e) { /* gone */ } NET.conn = null; NET.lastRx = 0; $('npStart').hidden = true;
  netMsg('Your friend disconnected.', 'err'); $('npHost').disabled = $('npJoin').disabled = false;
  if (NET.on && match.state !== 'menu') { banner('SIGNAL LOST', 'YOUR FRIEND LEFT THE MATCH'); NET.quiet = true; setTimeout(() => { if (NET.on) channelSwitch(() => leaveMatch(() => showLobby())); }, 2500); }
  if (match.post) $('pmRematch').innerHTML = 'FRIEND LEFT';
}
function netRemoteFighter() {
  const r = NET.remote || {}; let f = null;
  if (r.id === 'custom' && r.c && typeof r.c === 'object') { try { f = customFighter(JSON.parse(JSON.stringify(r.c))); } catch (e) { f = null; } }
  else if (FIGHTERS[r.id] && r.id !== 'custom') f = FIGHTERS[r.id];
  f = f || FIGHTERS.mochi || Object.values(FIGHTERS)[0];
  return { ...f, name: netClean(r.n || f.name) || 'FRIEND', tag: netClean(f.tag, 60) };
}
function netDressRival() {
  const f = netRemoteFighter(); let w = NET.remote && GEAR_ORDER.includes(NET.remote.w) ? NET.remote.w : GEAR_ORDER[0];
  if (MODE().gungame && match.state !== 'menu') w = GG[Math.min(GG.length - 1, match.bot || 0)];
  Object.assign(rival, { name: f.name, tag: 'ONLINE · ' + f.tag, css: f.css, kind: f.kind, mine: false }); rival.f = f;
  dressBot(w); $('botName').textContent = rival.name; $('score').style.setProperty('--bot', rival.css[2]);
}
function netLaunch(map, mode = 'duel', tp = viewPref) { // both sides: start the match on the host's map, mode and camera
  if (!NET_MODES.includes(mode)) mode = 'duel'; modeId = mode; match.netView = !!tp;
  $('netPanel').classList.add('hidden'); $('postMatch').classList.add('hidden'); $('settings').classList.add('hidden');
  NET.again = NET.remAgain = false; NET.quiet = false; NET.tgt = null;
  if (MAPS[map]) { setMap(map); match.map = map; match.keepMap = true; }
  wakeAudio(); if (NET.host) lockPointer();
  channelSwitch(() => {
    cancelAnimationFrame(lb.raf); NET.on = true; if (mode !== 'duel' && mode !== 'gungame') { MATE.down = false; MATE.death = null; MATE.tgt = null; MATE.key = ''; } startMatch('normal', mode); NET.botHp = bot.hp; if (coop()) { mateDress(); resetPose(MATE.mesh); } $('bug').textContent = `● LIVE // ONLINE · ${MODES[mode].name} · ${NET.host ? 'HOST' : 'GUEST'}`;
    if (!NET.host && !IS_TOUCH && document.pointerLockElement !== renderer.domElement) { setPaused(true); $('pzHint').textContent = 'CLICK RESUME TO TAKE CONTROL · THE MATCH IS LIVE'; }
  }, true);
}
function netBegin() { // host: new map, tell the friend, go
  if (!NET.host || !NET.conn?.open) return;
  const mode = NET_MODES.includes(modeId) ? modeId : 'duel', again = match.post && match.map && MAPS[match.map], map = again ? (NET.newMap ? otherMap(mode) : match.map) : pickMap(mode); NET.newMap = false; netSend( // rematch: same map unless either player asked for a new one
    { ...netMe(), t: 'start', map, mode, v: viewPref ? '3p' : '1p' }); netLaunch(map, mode, viewPref);
}
function netOnData(d) {
  if (!d || typeof d !== 'object') return;
  if (typeof d.t === 'string' && d.t[0] === 'q' && sqOnNet(d)) return; // team modes
  switch (d.t) {
    case 'stim': if (coop()) { MATE.stimJab = STIM.jab; if (MATE.mesh) boostRing(MATE.mesh.position, 0x3aff7a); } else { bot.stimJab = STIM.jab; boostRing(bot.pos, 0x3aff7a); } break; // the friend jabbed a stim
    case 'me': NET.remote = { id: String(d.id || ''), c: d.c || null, w: String(d.w || ''), n: netClean(d.n) }; if (NET.on) (coop() ? mateDress() : netDressRival()); if (!NET.on) netMsg(NET.host ? `${NET.remote.n || 'Friend'} is here! Press PLAY ONLINE.` : `Connected to ${NET.remote.n || 'the host'}. Waiting for them to start…`, 'ok'); break;
    case 'full': netMsg('That room already has two players.', 'err'); netReset(); break;
    case 'start': if (NET.host) break; NET.remote = { id: String(d.id || ''), c: d.c || null, w: String(d.w || ''), n: netClean(d.n) }; netSend(netMe()); netLaunch(String(d.map || ''), String(d.mode || 'duel'), d.v === '3p'); break;
    case 's': { // the friend's convict: position, facing, motion, health
      const p = netV3(d.p); if (!p) break;
      if (coop()) { MATE.tgt = p; MATE.tYaw = netNum(d.y); MATE.vel.set(netNum(d.v?.[0]), 0, netNum(d.v?.[1])); MATE.air = !!d.a; MATE.slide = !!d.sl; MATE.crouch = !!d.c; MATE.lean = netNum(d.l); MATE.hp = netNum(d.hp, MATE.hp); netFlush(); break; }
      NET.tgt = p; NET.tYaw = netNum(d.y); NET.vel.set(netNum(d.v?.[0]), 0, netNum(d.v?.[1])); NET.rAir = !!d.a; NET.rSlide = !!d.sl; NET.rCrouch = !!d.c; NET.rLean = netNum(d.l);
      netFlush(); // send any damage dealt since the last frame before taking their health
      if (match.state === 'playing' && !bot.dead && performance.now() - NET.dmgT > 400) bot.hp = NET.botHp = Math.max(1, netNum(d.hp, bot.hp));
      break;
    }
    case 'fire': { // the friend fired: tracer from their gun along their aim, plus the bang
      if (!NET.on || (bot.dead && !coop())) break; const m = netV3(d.m), dir = netV3(d.d); if (!m || !dir || dir.lengthSq() < 0.5) break; dir.normalize();
      NET.ray.set(m, dir); NET.ray.far = 120; const h = NET.ray.intersectObjects(solids, true)[0];
      tracer(m, h ? h.point : m.clone().addScaledVector(dir, 120), 0x20e3b2);
      if (coop()) { MATE.anim.kick = 1; sfx('shot', Math.max(0.15, 1 - MATE.mesh.position.distanceTo(player.pos) / 50)); break; }
      (bot.anim || (bot.anim = {})).kick = 1; stats.bot.shots++;
      sfx('shot', Math.max(0.15, 1 - bot.pos.distanceTo(player.pos) / 50)); break;
    }
    case 'dmg': { // the friend hit me
      if (!NET.on || match.state !== 'playing' || player.hp <= 0) break;
      const dmg = Math.min(400, Math.max(0, netNum(d.d))), head = !!d.h; if (!dmg) break;
      stats.bot.hits++; if (head) stats.bot.heads++; (player.anim || (player.anim = {})).flinch = head ? 1.4 : 1;
      const chest = playerAimPoint(); bloodSpray(chest, chest.clone().sub(bot.pos).setY(0).normalize(), head ? 14 : 7); hype(head ? 0.5 : 0.12, 'pink');
      hurtPlayer(dmg, bot.pos.clone(), head);
      if (player.hp > 0 && player.hp <= MAX_HP * 0.3 && !match.lowYou) { match.lowYou = true; if (caster.talk <= 0) say('youlow'); }
      break;
    }
    case 'died': if (NET.on && match.state === 'playing' && !bot.dead) { NET.forceKill = true; killBot(); NET.forceKill = false; } break;
    case 'tko': if (NET.on && !NET.host && match.state === 'playing' && player.hp > 0) { banner('TIME!', 'DECISION BY RATINGS'); match.timeout = true; player.hp = 0; stats.bot.kills++; endRound(false); } break;
    case 'round': if (NET.on && !NET.host && match.state !== 'menu') { match.you = netNum(d.g); match.bot = netNum(d.h); match.round = netNum(d.n, match.round + 1); banner(''); resetRound(); } break;
    case 'again': NET.remAgain = true; if (d.nm) NET.newMap = true; if (match.post) $('pmRematch').innerHTML = NET.again ? 'STARTING…' : 'FRIEND WANTS A REMATCH <span>▶</span>'; if (NET.host && NET.again) netBegin(); break;
    case 'lobby': if (NET.on && match.state !== 'menu') { NET.quiet = true; banner('FRIEND LEFT THE MATCH', 'BACK TO THE LOBBY'); setTimeout(() => { if (NET.on) channelSwitch(() => leaveMatch(() => { showLobby(); netLobbyUI(); })); }, 1500); } break;
    case 'bye': netGone(); break;
    case 'hb': case 'hi': break;
    case 'sw': if (!NET.host && coop() && match.state !== 'menu') swarmGuestSnap(d); break;
    case 'sws': { if (NET.host || !coop()) break; const p = netV3(d.p), v = netV3(d.v); if (!p || !v) break; const mesh = new THREE.Mesh(swGeo.eye, new THREE.MeshBasicMaterial({ color: 0xff2e93 })); mesh.scale.setScalar(0.1); mesh.position.copy(p); scene.add(mesh); swarm.shots.push({ pos: p, vel: v, mesh, life: 3 }); sfx('orb', 0.35); break; }
    case 'heal': { if (NET.host || !coop()) break; const p = netV3(d.p); if (p) dropHeal(p); break; }
    case 'swc': if (NET.host || !coop() || match.state !== 'playing') break; match.you++; coopRevive(); if (!player.down) player.hp = Math.min(pMax(), player.hp + 25); player.nades = Math.min(NADE_COUNT + 1, (player.nades || 0) + 1); player.stims = Math.min(STIM.max, (player.stims || 0) + 1); banner(`WAVE ${netNum(d.w)} CLEARED`, `+${netNum(d.b)}${d.cl ? ' · CLEAN' : ''}`); hype(0.8); setTimeout(() => { if (match.state === 'playing' && SW()) banner(''); }, 1500); break;
    case 'ddmg': { if (!NET.host || !coop()) break; const x = swarm.list.find((o) => o.id === d.id); const dmg = Math.min(400, Math.max(0, netNum(d.d))); if (!x || x.hp <= 0 || !dmg || match.state !== 'playing') break; x.hp -= dmg; x.flash = 1; if (x.hp <= 0) droneKill(x); break; }
    case 'e': { // co-op guest: the host's enemy
      const p = netV3(d.p); if (!p || NET.host) break;
      NET.enemy = { p, y: netNum(d.y), v: new THREE.Vector3(netNum(d.v?.[0]), 0, netNum(d.v?.[1])), a: !!d.a, sl: !!d.sl, l: netNum(d.l), aim: !!d.aim };
      netFlush(); if (match.state === 'playing' && !bot.dead && performance.now() - NET.dmgT > 400) bot.hp = NET.botHp = Math.max(1, netNum(d.hp, bot.hp));
      break;
    }
    case 'etr': { if (NET.host || !NET.on) break; const a = netV3(d.a), b = netV3(d.b); if (!a || !b) break; tracer(a, b, 0x20e3b2); (bot.anim || (bot.anim = {})).kick = 1; sfx('shot', Math.max(0.15, 1 - bot.pos.distanceTo(player.pos) / 50)); break; }
    case 'edmg': { // co-op host: the friend hit the enemy
      if (!NET.host || !coop() || bot.dead || match.state !== 'playing') break;
      const dmg = Math.min(400, Math.max(0, netNum(d.d))); if (!dmg) break;
      bot.hp -= dmg; NET.botHp = bot.hp; (bot.anim || (bot.anim = {})).flinch = d.h ? 1.4 : 1; botHurt(); bot.lastSeen = MATE.mesh.position.clone();
      if (bot.hp <= 0) killBot(); break;
    }
    case 'rival': if (NET.host) break; NET.erival = d; if (NET.on && coop() && match.state !== 'menu') { coopApplyRival(d); if (match.round > 1) wavesIntroCall(); } break;
    case 'wv': if (NET.host || !coop() || match.state === 'menu') break; if (!bot.dead) { NET.forceKill = true; killBot(); NET.forceKill = false; } match.respawnT = 0; match.you = netNum(d.n, match.you); coopRevive(); updateHud(); break;
    case 'down': if (!coop()) break; MATE.down = true; MATE.death = startDeath(MATE.mesh, MATE.yaw); if (player.down) { netSend({ t: 'over' }); NET.overForce = true; endRound(false); NET.overForce = false; } break;
    case 'over': if (coop() && player.down && match.state === 'playing') { NET.overForce = true; endRound(false); NET.overForce = false; } break;
    case 'map': if ((d.id === 'random' || MAPS[d.id]) && match.state === 'menu') { mapPickSet(d.id, true); } break;
    case 'mode': if (MODES[d.id] && match.state === 'menu') { modeId = d.id; lbRefresh(); netLobbyUI(); } break;
  }
}
function netTick(dt) { // every frame in an online match: send my state ~20×/s and any damage I dealt
  if (!NET.on || !NET.conn) return;
  netFlush();
  NET.sendT -= dt; if (NET.sendT > 0) return; NET.sendT = 0.05;
  if (NET.host && coop() && !MODE().team) { coopSendEnemy(0.05); if (MODE().drones && (NET.swS = !NET.swS)) coopSendSwarm(); }
  netSend({ t: 's', p: [r2(player.pos.x), r2(player.pos.y), r2(player.pos.z)], y: r2(player.yaw + Math.PI), v: [r2(player.vel.x), r2(player.vel.z)], hp: Math.round(player.hp), a: player.air ? 1 : 0, sl: player.slide > 0 ? 1 : 0, c: player.crouch ? 1 : 0, l: r2(player.leanA || 0) });
}
function netFlush() { // damage on the rival's body since the last frame goes to the friend (every weapon, splash and melee lands here)
  const d = NET.botHp - bot.hp;
  if (coop() && NET.host) { NET.botHp = bot.hp; NET.head = false; return; } // co-op host: the enemy is mine
  if (d > 0.5 && match.state === 'playing') { netSend({ t: coop() ? 'edmg' : 'dmg', d: Math.round(d), h: NET.head ? 1 : 0 }); NET.dmgT = performance.now(); }
  NET.head = false; NET.botHp = bot.hp;
}
// --- CO-OP (online Endless Waves / Drone Hunt): both players vs the AI. The host runs every enemy and sends it to the guest;
// the friend shows as a teammate body (MATE) that shots pass through. A downed player gets back up when the wave is cleared;
// the run ends when both are down.
const coop = () => NET.on && !!(MODE().waves || MODE().drones || MODE().team);
const MATE = { mesh: new THREE.Group(), tgt: null, yaw: 0, tYaw: 0, vel: new THREE.Vector3(), hp: MAX_HP, air: false, slide: false, lean: 0, down: false, anim: {}, death: null, key: '' };
MATE.mesh.visible = false; scene.add(MATE.mesh);
function mateDress() {
  const f = netRemoteFighter(), w = NET.remote && GEAR_ORDER.includes(NET.remote.w) ? NET.remote.w : GEAR_ORDER[0], key = f.name + '|' + w + '|' + JSON.stringify(NET.remote?.c || NET.remote?.id || '');
  if (key === MATE.key) return; MATE.key = key;
  const m = MATE.mesh; for (const c of [...m.children]) { if (c.userData?.mixer) rigDispose(c); else m.remove(c); }
  for (const k of Object.keys(m.userData)) delete m.userData[k];
  const rg = RIG.ready ? makeRig(f, { weapon: WEAPONS[w].model, clip: 'Idle' }) : null;
  if (rg) { m.add(rg); m.userData.rigBody = rg; }
  else { const r = makeRival({ ...f.look, kind: f.kind, extras: f.extras, weapon: WEAPONS[w].model, rim: 0x9ff7d8 }); while (r.children.length) m.add(r.children[0]); Object.assign(m.userData, r.userData); }
  MATE.anim = {};
}
// ---------- OTHER PLAYERS' FOOTSTEPS ----------
// Every frame: look at how far each rival / squad bot / online mate moved, and play a positional step each stride (js/audio.js stepAt).
// Works for anything that moves on foot, AI or networked, because it only watches positions. No steps while airborne, sliding or dead.
const stepTrack = new Map(), _stepV = new THREE.Vector3(), _stepQ = new THREE.Quaternion();
function othersSteps(dt) {
  const live = new Set();
  if (match.state !== 'menu' && dt > 0) {
    const list = [];
    if (botMesh.visible && !bot.dead && bot.hp > 0) list.push(['bot', bot.pos, true, bot.slide > 0]);
    for (const u of SQ.units) if (!u.dead) list.push([u, u.pos, u.team !== 0, u.slide > 0]);
    if (MATE.mesh.visible && !MATE.death) list.push(['mate', MATE.mesh.position, false, !!MATE.slide]);
    _stepQ.copy(camera.quaternion).invert();
    for (const [key, pos, enemy, sliding] of list) {
      live.add(key);
      let s = stepTrack.get(key);
      if (!s) { stepTrack.set(key, { x: pos.x, y: pos.y, z: pos.z, d: 0.6 }); continue; }
      const dist = Math.hypot(pos.x - s.x, pos.z - s.z), vy = (pos.y - s.y) / dt;
      s.x = pos.x; s.y = pos.y; s.z = pos.z;
      const speed = dist / dt;
      if (dist > 3 || sliding || Math.abs(vy) > 2 || speed < 1.2) { s.d = Math.min(s.d, 0.6); continue; } // respawn/teleport, slide, jump/fall, standing
      s.d += dist;
      const stride = 1.6 + speed * 0.17;
      if (s.d < stride) continue;
      s.d -= stride;
      _stepV.set(pos.x, pos.y + 0.05, pos.z).sub(camera.position);
      if (_stepV.length() > STEP_HEAR) continue;
      _stepV.applyQuaternion(_stepQ);
      stepAt(_stepV.x, _stepV.y, _stepV.z, Math.min(speed, 9), enemy);
    }
  }
  for (const k of stepTrack.keys()) if (!live.has(k)) stepTrack.delete(k);
}
function updateMate(dt) {
  const m = MATE.mesh; m.visible = coop() && match.state !== 'menu' && !!NET.conn;
  if (!m.visible) return;
  if (MATE.death) { updateDeath(m, MATE.death, dt); return; }
  if (MATE.tgt) { if (m.position.distanceTo(MATE.tgt) > 4) m.position.copy(MATE.tgt); else m.position.lerp(MATE.tgt, Math.min(1, dt * 14)); }
  let dy = MATE.tYaw - MATE.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); MATE.yaw += dy * Math.min(1, dt * 16);
  m.rotation.set(0, MATE.yaw, -MATE.lean * LEAN.botRoll);
  const off = animateBody(m, MATE.anim, match.state === 'playing' ? MATE.vel : _zero3, dt, { air: MATE.air, slide: MATE.slide, crouch: MATE.crouch, aim: match.state === 'playing', heal: healK(MATE.stimJab = Math.max(0, (MATE.stimJab || 0) - dt)) });
  if (m.userData.rigBody) m.userData.rigBody.position.y = Math.min(0, off); // crouch/slide drop on the body only (the synced position stays at the feet)
}
function coopDown() { // I went down: tell the friend; if they are down too, the run is over
  netSend({ t: 'down' }); player.down = true; deathTv(true);
  if (MATE.down) { netSend({ t: 'over' }); return false; }
  banner('YOU ARE DOWN', 'YOUR PARTNER HAS TO CLEAR THE WAVE TO GET YOU BACK UP'); return true;
}
function coopRevive() { // a wave was cleared: everyone gets back up
  if (player.down) {
    player.down = false; player.hp = Math.round(pMax() * 0.5); player.death = null; player.hurtT = 0; deathTv(false); resetPose(playerMesh);
    banner('BACK UP', 'YOUR PARTNER CLEARED THE WAVE'); setTimeout(() => { if (match.state === 'playing') banner(''); }, 1400);
  }
  if (MATE.down) { MATE.down = false; MATE.death = null; resetPose(MATE.mesh); }
}
function coopPickMate() { // host: who the enemy goes after (re-decided every ~2 s)
  if (player.hp <= 0 || player.down) return (NET.aiMate = !MATE.down);
  if (MATE.down || !MATE.tgt) return (NET.aiMate = false);
  NET.aiT = (NET.aiT || 0) - 1;
  if (NET.aiT <= 0) { NET.aiT = 120; const dP = bot.pos.distanceTo(player.pos), dM = bot.pos.distanceTo(MATE.mesh.position); NET.aiMate = dM < dP * (NET.aiMate ? 1.25 : 0.8); }
  return NET.aiMate;
}
function withMate(fn) { // run enemy code with the friend standing in for me; damage it does goes to the friend
  const P = player, save = { pos: P.pos.clone(), vel: P.vel.clone(), eye: P.eye, crouch: P.crouch, air: P.air, leanA: P.leanA, hp: P.hp, anim: P.anim };
  P.pos.copy(MATE.mesh.position); P.vel.copy(MATE.vel); P.eye = EYE_STAND; P.crouch = false; P.air = MATE.air; P.leanA = 0; P.hp = 1e6; P.anim = {};
  NET.proxy = true; NET.proxyHead = false;
  try { fn(); } finally {
    const dealt = 1e6 - P.hp; NET.proxy = false;
    P.pos.copy(save.pos); P.vel.copy(save.vel); Object.assign(P, { eye: save.eye, crouch: save.crouch, air: save.air, leanA: save.leanA, hp: save.hp, anim: save.anim });
    if (dealt > 0.5) netSend({ t: 'dmg', d: Math.round(dealt), h: NET.proxyHead ? 1 : 0 });
  }
}
// --- CO-OP DRONE HUNT: the host flies every drone (each one chases the nearer player) and streams the swarm to the guest,
// whose hits are sent back to the host.
function swarmCoopHost(dt) {
  const now = swNow();
  if (!NET.swT || now - NET.swT > 1) { // re-pick targets once a second
    NET.swT = now; const pm = MATE.mesh.position, hostOK = player.hp > 0 && !player.down, mateOK = !MATE.down && !!MATE.tgt;
    for (const d of swarm.list) d.tm = mateOK && (!hostOK || d.pos.distanceTo(pm) < d.pos.distanceTo(player.pos) * (d.tm ? 1.2 : 0.85));
  }
  const all = swarm.list, theirs = all.filter((d) => d.tm), mine = all.filter((d) => !d.tm);
  swarm.list = mine; swarm.hold = theirs.length;
  try { updateSwarm(dt, 1); } finally { swarm.hold = 0; }
  const after = swarm.list; swarm.list = theirs;
  try { if (theirs.length || swarm.shots.some((s) => s.tm)) withMate(() => updateSwarm(dt, 2)); } finally { swarm.list = [...after, ...swarm.list]; }
  updateSwarmHud();
}
function coopSendSwarm() {
  netSend({ t: 'sw', w: swarm.wave, pts: swarm.pts, k: swarm.kills, c: swarm.combo, lk: r2(swNow() - swarm.lastKill), b: swarm.best, q: swarm.queue.length,
    d: swarm.list.map((d) => [d.id, d.type, d.elite ? 1 : 0, r2(d.pos.x), r2(d.pos.y), r2(d.pos.z), r2(d.mesh.rotation.y), Math.round(d.hp), d.state === 'lock' ? 1 : d.state === 'dive' ? 2 : 0]) });
}
function swarmGuestSnap(m) { // guest: apply the host's swarm
  if (!Array.isArray(m.d)) return;
  const seen = new Set();
  for (const a of m.d) {
    if (!Array.isArray(a) || !DRONE_T[a[1]]) continue;
    const [id, type, el, x, y, z, ry, hp, st] = a; seen.add(id);
    let o = swarm.list.find((q) => q.id === id);
    if (!o) {
      const T = DRONE_T[type], mesh = droneMesh(type); if (el) { mesh.scale.setScalar(1.25); mesh.userData.eye = 0xffffff; }
      o = { id, type, elite: !!el, T: el ? { ...T, r: T.r * 1.2 } : T, hp: +hp || 1, max: +hp || 1, pos: new THREE.Vector3(+x, +y, +z), tgt: new THREE.Vector3(), vel: new THREE.Vector3(), mesh, flash: 0, ph: Math.random() * 6, state: 'fly' };
      mesh.position.copy(o.pos); scene.add(mesh); swarm.list.push(o);
    }
    o.tgt.set(+x || 0, +y || 0, +z || 0); o.ry = +ry || 0; if (+hp < o.hp) o.flash = 1; o.hp = +hp; o.state = st === 1 ? 'lock' : st === 2 ? 'dive' : 'fly';
  }
  for (const o of [...swarm.list]) if (!seen.has(o.id)) { // gone on the host: shot down or blew up
    const p = o.pos.clone(); swRemove(o);
    starBurst(p, o.mesh.userData.eye, 0.5 + o.T.r); hitSparks(p, _UP, 10, o.mesh.userData.eye); sfx('boom', o.type === 'diver' ? 1 : 0.45);
  }
  const w = netNum(m.w, swarm.wave);
  if (w !== swarm.wave) { swarm.wave = w; match.round = w; if (w > 0) { banner(`WAVE ${w}`); hype(0.5); sfx('boom', 0.6); setTimeout(() => { if (match.state === 'playing' && SW()) banner(''); }, 1700); } }
  swarm.pts = netNum(m.pts, swarm.pts); swarm.kills = netNum(m.k, swarm.kills); swarm.combo = netNum(m.c, 1); swarm.lastKill = swNow() - netNum(m.lk, 9); swarm.best = netNum(m.b, swarm.best); swarm.qn = netNum(m.q, 0);
}
function swarmGuest(dt) { // guest: drones and bolts, smoothed
  const t = swNow();
  for (const d of swarm.list) {
    for (const r of d.mesh.userData.rotors) r.rotation.y += dt * 40;
    d.flash = Math.max(0, d.flash - dt * 5); const es = d.elite ? 1.25 : 1, s = (1 + d.flash * 0.18) * es; d.mesh.scale.set(s, (1 + d.flash * 0.1) * es, s);
    d.mesh.userData.eyeMat.color.setHex(d.state === 'lock' ? (Math.sin(t * 26) > 0 ? 0xffffff : d.mesh.userData.eye) : d.flash > 0.4 ? 0xffffff : d.mesh.userData.eye);
    if (d.tgt) { if (d.pos.distanceTo(d.tgt) > 6) d.pos.copy(d.tgt); else d.pos.lerp(d.tgt, Math.min(1, dt * 12)); }
    d.mesh.position.copy(d.pos); if (d.state !== 'dive') { d.mesh.position.y += Math.sin(t * 7 + d.ph) * 0.04; d.mesh.rotation.set(0, d.ry || 0, 0); }
  }
  for (let i = swarm.shots.length - 1; i >= 0; i--) { // spitter bolts (looks only: the host decides hits)
    const s = swarm.shots[i], prev = s.pos.clone(); s.life -= dt; s.pos.addScaledVector(s.vel, dt); s.mesh.position.copy(s.pos);
    if (s.pos.y < 0.05 || (s.chk = (s.chk || 0) + 1) % 2 === 0 && blocked(prev, s.pos)) { impact(s.pos, 0xff2e93); s.life = 0; }
    if (s.life <= 0) { scene.remove(s.mesh); swarm.shots.splice(i, 1); }
  }
}
function coopFighterData(f) { // how to rebuild this enemy on the guest
  const id = Object.keys(FIGHTERS).find((k) => FIGHTERS[k] === f && k !== 'custom');
  return id ? { id, c: null } : { id: 'custom', c: f?.src || null };
}
function coopSendRival() { if (!(NET.on && NET.host && coop()) || MODE().drones) return; const fd = coopFighterData(rival.f); netSend({ t: 'rival', ...fd, n: netClean(rival.name), w: rival.w, p: [r2(bot.pos.x), r2(bot.pos.y), r2(bot.pos.z)], y: r2(bot.yaw) }); }
function coopApplyRival(d) { // guest: the host's next enemy
  let f = null;
  if (d.id === 'custom' && d.c && typeof d.c === 'object') { try { f = customFighter(JSON.parse(JSON.stringify(d.c))); } catch (e) { f = null; } }
  else if (FIGHTERS[d.id] && d.id !== 'custom') f = FIGHTERS[d.id];
  f = f || FIGHTERS.mochi || Object.values(FIGHTERS)[0];
  Object.assign(rival, { name: netClean(d.n || f.name) || 'CONVICT', tag: netClean(f.tag, 60), css: f.css, kind: f.kind, mine: false }); rival.f = f;
  dressBot(GEAR_ORDER.includes(d.w) ? d.w : GEAR_ORDER[0]); $('botName').textContent = rival.name; $('score').style.setProperty('--bot', rival.css[2]);
  const p = netV3(d.p); if (p) bot.pos.copy(p); bot.yaw = netNum(d.y, bot.yaw);
  Object.assign(bot, { hp: MODE().hp, dead: false, death: null }); NET.botHp = bot.hp; NET.etgt = null; resetPose(botMesh); botMesh.visible = true; botMesh.rotation.set(0, bot.yaw, 0); match.lowBot = false;
}
function netAnimEnemy(dt) { // guest: the host's enemy, smoothed between packets
  const E = NET.enemy; if (!E) return;
  if (bot.pos.distanceTo(E.p) > 4) bot.pos.copy(E.p); else bot.pos.lerp(E.p, Math.min(1, dt * 14));
  let dy = E.y - bot.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); bot.yaw += dy * Math.min(1, dt * 16); bot.baseY = bot.pos.y;
  botMesh.rotation.y = bot.yaw; botMesh.rotation.z = -(E.l || 0) * LEAN.botRoll; bot.leanA = E.l || 0;
  animateBody(botMesh, bot.anim || (bot.anim = {}), match.state === 'playing' ? E.v : _zero3, dt, { air: E.a, slide: E.sl, aim: E.aim && match.state === 'playing' });
}
const _eLast = new THREE.Vector3(), _eVel = new THREE.Vector3();
function coopSendEnemy(dt) { // host: the enemy's state, 20×/s
  _eVel.subVectors(bot.pos, _eLast).divideScalar(Math.max(dt, 0.016)).setY(0); _eLast.copy(bot.pos);
  if (MODE().drones) return; // Drone Hunt sends the swarm instead
  netSend({ t: 'e', p: [r2(bot.pos.x), r2(bot.pos.y), r2(bot.pos.z)], y: r2(bot.yaw), v: [r2(_eVel.x), r2(_eVel.z)], hp: Math.round(bot.hp), a: bot.hop > 0 ? 1 : 0, sl: bot.slide > 0 ? 1 : 0, l: r2(bot.leanA || 0), aim: bot.seeTime > 0 ? 1 : 0 });
}
function netAnimRemote(dt) { // the friend's convict, smoothed between packets
  if (NET.tgt) {
    if (bot.pos.distanceTo(NET.tgt) > 4) bot.pos.copy(NET.tgt); else bot.pos.lerp(NET.tgt, Math.min(1, dt * 14));
    let dy = NET.tYaw - bot.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); bot.yaw += dy * Math.min(1, dt * 16);
    bot.baseY = bot.pos.y;
  }
  botMesh.rotation.y = bot.yaw; botMesh.rotation.z = -(NET.rLean || 0) * LEAN.botRoll;
  bot.leanA = NET.rLean || 0;
  const off = animateBody(botMesh, bot.anim || (bot.anim = {}), match.state === 'playing' ? NET.vel : _zero3, dt, { air: NET.rAir, slide: NET.rSlide, crouch: NET.rCrouch, aim: match.state === 'playing', heal: healK(bot.stimJab = Math.max(0, (bot.stimJab || 0) - dt)) });
  if (botMesh.userData.rigBody) botMesh.userData.rigBody.position.y = Math.min(0, off); // crouch/slide drop on the body only (the synced position stays at the feet)
  bot.crouchK = bot.anim.ck || 0; // a crouching friend has a lower hitbox (rayBot)
}
function netSendFire(muzzle, dir) { netSend({ t: 'fire', m: [r2(muzzle.x), r2(muzzle.y), r2(muzzle.z)], d: [r2(dir.x), r2(dir.y), r2(dir.z)] }); }
function netRematch(newMap) { NET.again = true; if (newMap) NET.newMap = true; netSend({ t: 'again', nm: newMap ? 1 : 0 }); $('pmRematch').innerHTML = NET.remAgain ? 'STARTING…' : 'WAITING FOR FRIEND…'; if (NET.host && NET.remAgain) netBegin(); }
// MAP PICK in the lobby: RANDOM or one map (saved; online it is shared and the host's pick is played)
function mapPickSet(id, fromNet) {
  if (id !== 'random' && !MAPS[id]) id = 'random';
  try { localStorage.setItem('deadair.mapPick', id); } catch (e) { /* storage unavailable */ }
  const sel = $('lbMap'); if (sel) sel.value = id;
  if (!fromNet && NET.conn?.open) netSend({ t: 'map', id });
}
{
  const sel = $('lbMap');
  sel.innerHTML = '<option value="random">RANDOM</option>' + Object.entries(MAPS).filter(([, m]) => !m.big).map(([k, m]) => `<option value="${k}">${m.name}</option>`).join('');
  let cur = 'random'; try { cur = localStorage.getItem('deadair.mapPick') || 'random'; } catch (e) { /* storage unavailable */ }
  sel.value = MAPS[cur] ? cur : 'random';
  sel.onchange = () => { uiSound('click'); mapPickSet(sel.value); };
  sel.addEventListener('keydown', (e) => e.stopPropagation());
}
const NET_MODES = ['duel', 'gungame', 'waves', 'drones', 'tdm', 'ctf', 'rush']; // modes that work online so far
let netMeSent = '';
function netLobbyUI() { // the normal lobby, with an ONLINE strip and PLAY starting the online match
  const on = !!NET.conn?.open, bar = $('netBar'), pb = $('playBot');
  bar.hidden = !on; $('playOnline').textContent = on ? 'ONLINE ✓' : 'ONLINE 1V1';
  if (!on) { pb.textContent = 'PLAY'; pb.classList.remove('net-wait'); return; }
  const friend = NET.remote?.n || 'your friend', ok = NET_MODES.includes(modeId);
  $('nbTxt').textContent = `WITH ${friend} · ${NET.host ? 'YOU HOST' : 'FRIEND HOSTS'} · ${NET.via === 'relay' ? 'RELAY' : 'DIRECT'}`;
  pb.textContent = !ok ? 'NOT ONLINE YET' : NET.host ? 'PLAY ONLINE' : 'HOST STARTS';
  pb.classList.toggle('net-wait', !ok || !NET.host);
}
setInterval(() => { // in the lobby: keep the friend up to date with my convict and weapon
  if (!NET.conn?.open || match.state !== 'menu') return;
  const me = JSON.stringify(netMe()); if (me !== netMeSent || !NET.remote || Date.now() - (NET.meT || 0) > 5000) { netMeSent = me; NET.meT = Date.now(); netSend(JSON.parse(me)); }
  netLobbyUI();
}, 1000);
function openNet() {
  $('netPanel').classList.remove('hidden'); $('settings').classList.add('hidden');
  if (NET.conn?.open) { $('npStart').hidden = !NET.host; if (NET.host) $('npCodeBox').hidden = false; }
}
$('playOnline').onclick = () => { wakeAudio(); uiSound('click'); openNet(); };
$('npClose').onclick = () => { uiSound('click'); $('netPanel').classList.add('hidden'); };
$('npHost').onclick = () => { uiSound('click'); netHost(); };
$('npJoin').onclick = () => { uiSound('click'); netJoin($('npIn').value); };
$('npIn').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') netJoin($('npIn').value); });
$('npIn').addEventListener('input', () => { $('npIn').value = $('npIn').value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); });
$('npStart').onclick = () => { uiSound('scratch'); netBegin(); };
$('nbLeave').onclick = () => { uiSound('click'); netSend({ t: 'bye' }); netReset(); netLobbyUI(); netMsg('You left the online room.'); };
$('npCopy').onclick = () => {
  const url = location.protocol.startsWith('http') && !/claude|claudeusercontent/.test(location.host) ? `${location.origin}${location.pathname}?join=${NET.code}` : '';
  const txt = url ? `Fight me in DEAD AIR! ${url}` : `Fight me in DEAD AIR! Open ONLINE 1V1 and join room ${NET.code}`;
  navigator.clipboard?.writeText(txt).then(() => netMsg('Invite copied. Paste it to your friend.', 'ok'), () => netMsg('Room code: ' + NET.code, 'ok'));
};
addEventListener('pagehide', () => { netSend({ t: 'bye' }); });
{ const j = new URLSearchParams(location.search).get('join'); if (j) setTimeout(() => { openNet(); $('npIn').value = j.toUpperCase().slice(0, 5); netJoin(j); }, 600); }
// ---------- TEAM MODES: TEAM DEATHMATCH + CAPTURE THE FLAG (4 vs 4 on BROADCAST DISTRICT) ----------
// MINT (your team, south lot) vs PINK (north lot). Squad bots are light: grid A* paths, line-of-sight on the box colliders,
// burst fire with hit rolls (no physics bullets), so eight of them run fine on a phone. Online co-op: the host runs every bot,
// the flags and the score; the guest shows them from 10 Hz snapshots and sends its hits back.
var SQ = { units: [], nid: 0, score: [0, 0], clock: 0, flags: [], feed: [], youK: 0, youD: 0, pResp: 0, pProt: 0, grid: null, gridMap: '', actors: [], know: [null, null], knowT: [0, 0],
  sendT: 0, qd: {}, mateDmg: 0, mateBy: 0, over: false, mateCarry: false, lastBy: null, first: false, markers: [] };
const TEAM_COL = [0x20e3b2, 0xff2e93], TEAM_CSS = ['#20e3b2', '#ff2e93'], TEAM_NAME = ['MINT', 'PINK'];
const TEAM_RULES = { tdm: { goal: 30, time: 480, label: 'FIRST TO 30' }, ctf: { goal: 3, time: 600, label: 'FIRST TO 3 CAPS' }, rush: { goal: 3, time: 480, label: 'MOST FLAGS WINS' } };
const RUSH_FLAGS = 3, RUSH_GAP = 20, RUSH_DELAY = 60, RUSH_COL = 0xffe03a, RUSH_CSS = '#ffe03a'; // FLAG RUSH: the flag lands this many seconds in
const SQ_SPAWN = [[-8, -51], [-4, -52], [0, -51.5], [4, -52], [8, -51], [-15, -46], [15, -47], [-10, -41.5], [10, -41.5]]; // MINT lot; PINK = mirrored
const SQ_FLAG_HOME = [new THREE.Vector3(0, 0, -47), new THREE.Vector3(0, 0, 47)];
const SQ_PATROL = [[-31, -30], [-31, 0], [-31, 30], [0, -24], [0, 0], [0, 24], [31, -30], [31, 0], [31, 30], [14, -22], [-14, -22], [14, 22], [-14, 22], [21, 0], [-21, 0], [-28, -45], [28, 45], [33, -20], [-33, 20]];
const SQ_LANES = [-31, 0, 31];
const TM = () => !!(MODES[match.mode]?.team) && match.state !== 'menu';
const sqRule = () => TEAM_RULES[MODES[match.mode]?.team] || TEAM_RULES.tdm;
const sqCTF = () => MODES[match.mode]?.team === 'ctf';
const sqRush = () => MODES[match.mode]?.team === 'rush';
const sqTDM = () => MODES[match.mode]?.team === 'tdm';
const sqHost = () => !NET.on || NET.host;
function sqSpawnPoint(team, k) {
  if (sqRush() && SQ.grid) return sqRandomSpawn(team);
  const C = sqCTF() && SQ.base?.ctfSpawn?.[team]?.length ? SQ.base.ctfSpawn[team] : SQ.base?.spawn?.[team];
  if (C?.length && match.state === 'playing' && SQ.grid) return sqSafeSpawn(team, C); // mid-match: never next to (or in sight of) an enemy
  if (sqCTF() && SQ.base?.ctfSpawn?.[team]?.length) { const L = SQ.base.ctfSpawn[team]; return L[k % L.length].clone(); }
  const L = SQ.base?.spawn?.[team]; if (L?.length) return L[k % L.length].clone(); const [x, z] = SQ_SPAWN[k % SQ_SPAWN.length]; return team ? new THREE.Vector3(-x, 0, -z) : new THREE.Vector3(x, 0, z); }

// --- markers: a small team diamond over every convict (teammates show through walls) ---
const sqMarkTex = canvasTex(64, 64, (g, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(w / 2, 6); g.lineTo(w - 10, h / 2 - 6); g.lineTo(w / 2, h - 10); g.lineTo(10, h / 2 - 6); g.closePath(); g.fill(); g.strokeStyle = '#0a0812'; g.lineWidth = 5; g.stroke(); });
function sqMarker(team, mine) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: sqMarkTex, color: TEAM_COL[team], depthTest: !mine, depthWrite: false, transparent: true, opacity: mine ? 0.85 : 0.95 }));
  s.scale.setScalar(mine ? 0.34 : 0.26); s.renderOrder = 6; s.userData.squad = true; scene.add(s); return s;
}
// --- flags: pole + cloth in the team colour, a beacon that shows through walls so the objective is always findable ---
const sqFlagTex = canvasTex(64, 64, (g, w, h) => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = '#fff'; g.fillRect(14, 8, 4, 48); g.beginPath(); g.moveTo(18, 8); g.lineTo(54, 18); g.lineTo(18, 30); g.closePath(); g.fill(); });
function sqMakeFlag(team) {
  const g = new THREE.Group(); g.userData.squad = true;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 8), toon(0xd8d4e4)); pole.position.y = 1.2; g.add(pole);
  const col = team === 2 ? RUSH_COL : TEAM_COL[team];
  const cm = toon(col); cm.side = THREE.DoubleSide; cm.emissive = new THREE.Color(col); cm.emissiveIntensity = 0.6;
  const cloth = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, FLAG_W - 1, FLAG_H - 1), cm); // vertices are written in world space by the cloth sim
  cloth.frustumCulled = false; cloth.userData.squad = true; scene.add(cloth); g.userData.cloth = cloth; g.userData.sim = null;
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff })); tip.position.y = 2.42; g.add(tip);
  scene.add(g);
  const bc = new THREE.Sprite(new THREE.SpriteMaterial({ map: sqFlagTex, color: col, depthTest: false, depthWrite: false, transparent: true, opacity: 0.9 }));
  bc.scale.setScalar(0.9); bc.renderOrder = 7; bc.userData.squad = true; scene.add(bc);
  const home = team === 2 ? new THREE.Vector3() : (SQ.base?.home?.[team] || SQ_FLAG_HOME[team]).clone(); let pad = null;
  if (!SQ.base?.big && team !== 2) { pad = new THREE.Group(); pad.userData.squad = true; // the small maps get a glowing pad under each flag
    const r = new THREE.Mesh(new THREE.RingGeometry(1.5, 1.8, 32), new THREE.MeshBasicMaterial({ color: TEAM_COL[team] })); r.rotation.x = -Math.PI / 2; r.position.y = 0.035; pad.add(r);
    const d = new THREE.Mesh(new THREE.CircleGeometry(1.5, 32), new THREE.MeshBasicMaterial({ color: TEAM_COL[team], transparent: true, opacity: 0.12, depthWrite: false })); d.rotation.x = -Math.PI / 2; d.position.y = 0.03; pad.add(d);
    pad.position.copy(home); scene.add(pad); }
  return { team, home, pos: home.clone(), carrier: null, dropT: 0, mesh: g, beacon: bc, pad };
}
function sqFlagCarrierPos(c) { return c === 'me' ? player.pos : c === 'mate' ? MATE.mesh.position : c && c.pos; }

// --- navigation grid (1.5 m cells over the whole map), A* with octile steps, then string-pulled ---
function sqBuildGrid() {
  if (SQ.grid && SQ.gridMap === curMap) return; SQ.gridMap = curMap;
  const C = 1.5, N = Math.ceil(ARENA * 2 / C), walk = new Uint8Array(N * N), R = 0.62;
  const cols = colliders.filter((c) => c.h > 0.45 && (c.y0 || 0) < 1.8);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -ARENA + (i + 0.5) * C, z = -ARENA + (j + 0.5) * C; let ok = Math.abs(x) < ARENA - 0.8 && Math.abs(z) < ARENA - 0.8;
    if (ok) for (const c of cols) { const dx = x - Math.max(c.minX, Math.min(x, c.maxX)), dz = z - Math.max(c.minZ, Math.min(z, c.maxZ)); if (dx * dx + dz * dz < R * R) { ok = false; break; } }
    walk[j * N + i] = ok ? 1 : 0;
  }
  SQ.grid = { C, N, walk, g: new Float32Array(N * N), from: new Int32Array(N * N), stamp: new Uint32Array(N * N), closed: new Uint32Array(N * N), run: 0, heap: [] };
  sqBases();
}
// bases for the map in play: the big map has hand-placed lots; any other map gets a flag spot and spawns at each end,
// found on the walk grid near the duel spawns (every map is point-symmetric, so both teams get the mirror image)
function sqBases() {
  const big = curMap === 'district', G = SQ.grid, N = G.N; // the district has hand-placed lots; every other map gets auto bases
  const snap = (x, z) => { const [i, j] = sqCell(x, z), k = sqNearWalk(i, j); return k < 0 ? new THREE.Vector3(x, 0, z) : new THREE.Vector3(-ARENA + (k % N + 0.5) * G.C, 0, -ARENA + (((k / N) | 0) + 0.5) * G.C); };
  if (big) { SQ.base = { big, home: SQ_FLAG_HOME.map((v) => v.clone()), spawn: [SQ_SPAWN.map(([x, z]) => new THREE.Vector3(x, 0, z)), SQ_SPAWN.map(([x, z]) => new THREE.Vector3(-x, 0, -z))], patrol: SQ_PATROL.map(([x, z]) => new THREE.Vector3(x, 0, z)) }; sqCtfSpawns(); return; }
  const e = ARENA - 5, home0 = snap(0, -e + 1), sp = [];
  const cands = []; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { if (!G.walk[j * N + i]) continue; const x = -ARENA + (i + 0.5) * G.C, z = -ARENA + (j + 0.5) * G.C;
    if (z > -e + 6 || z < -ARENA + 1.5 || Math.abs(x) > 14 || Math.hypot(x - home0.x, z - home0.z) < 3 || !sqWalkAt(-x, -z)) continue; cands.push(new THREE.Vector3(x, 0, z)); }
  cands.sort((a, b) => a.distanceTo(home0) - b.distanceTo(home0));
  for (const c of cands) { if (sp.every((p) => p.distanceTo(c) > 2.6)) sp.push(c); if (sp.length >= 8) break; }
  if (!sp.length) sp.push(snap(SPAWNS[0].x, SPAWNS[0].z));
  const s = ARENA / BIG_HALF;
  SQ.base = { big, home: [home0, snap(-home0.x, -home0.z)], spawn: [sp, sp.map((p) => new THREE.Vector3(-p.x, 0, -p.z))], patrol: SQ_PATROL.map(([x, z]) => snap(x * s, z * s)) };
  if (MAPS[curMap]?.rush) { SQ.base.patrol = []; for (let z = -ARENA + 12; z <= ARENA - 12; z += 18) for (const x of [-RUSH_W * 0.45, RUSH_W * 0.45]) SQ.base.patrol.push(snap(x, z)); } // the narrow street: points along it
  sqCtfSpawns();
}
// CAPTURE THE FLAG spawns: a short run from your own flag (not on top of it), on the way out toward the middle,
// so you can still turn back and defend. Ring around the flag, kept on our own side and reachable on foot.
function sqCtfSpawns() {
  const G = SQ.grid, N = G.N, home = SQ.base.home[0], lo = SQ.base.big ? 12 : Math.max(7, ARENA * 0.28), hi = lo + (SQ.base.big ? 8 : 6), want = (lo + hi) / 2;
  const cands = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { if (!G.walk[j * N + i]) continue; const x = -ARENA + (i + 0.5) * G.C, z = -ARENA + (j + 0.5) * G.C, d = Math.hypot(x - home.x, z - home.z);
    if (d < lo || d > hi || z > home.z * 0.35 || !sqWalkAt(-x, -z)) continue;
    cands.push([new THREE.Vector3(x, 0, z), Math.abs(d - want) + Math.abs(x) * 0.08 + (z < home.z ? 4 : 0)]); } // prefer in front of the flag, near the centre line
  cands.sort((a, b) => a[1] - b[1]);
  const out = [];
  for (const [c] of cands) { if (out.length >= 6) break; if (!out.every((p) => p.distanceTo(c) > 3)) continue; const path = sqPath(c, home); if (path && path.length < 8) out.push(c); }
  SQ.base.ctfSpawn = out.length >= 2 ? [out, out.map((p) => new THREE.Vector3(-p.x, 0, -p.z))] : null;
}
// FLAG RUSH: a random walkable spot that can reach the middle, well away from the other team if possible
function sqRandomCell(tries = 40) {
  const G = SQ.grid, N = G.N;
  for (let n = 0; n < tries; n++) { const k = (Math.random() * N * N) | 0; if (!G.walk[k]) continue;
    const p = new THREE.Vector3(-ARENA + (k % N + 0.5) * G.C, 0, -ARENA + (((k / N) | 0) + 0.5) * G.C); if (Math.abs(p.x) > ARENA - 3 || Math.abs(p.z) > ARENA - 3) continue; return p; }
  return new THREE.Vector3(0, 0, 0);
}
function sqReach(p) { const c = SQ.base?.patrol?.[0] || new THREE.Vector3(); return p.distanceTo(c) < 2 || !!sqPath(p, c); }
// spawn safety: score a spot by how far the nearest living enemy is and whether any enemy can see it
function sqFoes(team) { const F = [];
  if (sqRush()) { if (player.hp > 0) F.push(player.pos); if (NET.on && NET.conn) F.push(MATE.mesh.position); for (const u of SQ.units) if (!u.dead && u.pos.lengthSq() > 0.01) F.push(u.pos); return F; } // free for all: keep away from everyone
  if (team === 1) { if (player.hp > 0 && !(SQ.pResp > 0)) F.push(player.pos); if (NET.on && NET.conn && MATE.hp > 0 && !MATE.death) F.push(MATE.mesh.position); }
  for (const u of SQ.units) if (!u.dead && u.team !== team) F.push(u.pos); return F; }
function sqSpawnScore(p, foes) {
  let near = 60, seen = false; const eye = sqEye(p, 1.4);
  for (const f of foes) { const d = Math.hypot(f.x - p.x, f.z - p.z); if (d < near) near = d; if (!seen && d < 50 && sqLOS(sqEye(f, 1.5), eye)) seen = true; }
  return Math.min(near, 30) - (seen ? 22 : 0) - (near < 14 ? 20 : 0) + Math.random() * 4;
}
function sqSafeSpawn(team, list) {
  const foes = sqFoes(team); let best = null, bs = -1e9;
  for (const c of list) { const sc = sqSpawnScore(c, foes); if (sc > bs) { bs = sc; best = c; } }
  if (bs < 10) { // the usual spots are covered (someone is camping the base): look further back on our own side
    const side = team === 0 ? -1 : 1;
    for (let n = 0; n < 16; n++) { const p = sqRandomCell(); if (p.z * side < ARENA * 0.25 || !sqReach(p)) continue; const sc = sqSpawnScore(p, foes) - 3; if (sc > bs) { bs = sc; best = p; } } }
  return (best || list[0]).clone();
}
function sqRandomSpawn(team) { // FLAG RUSH: anywhere on the map, as far from and as hidden from the other team as we can find
  const foes = sqFoes(team); let best = null, bs = -1e9;
  for (let n = 0; n < 16; n++) { const p = sqRandomCell(); if (!sqReach(p)) continue; const sc = sqSpawnScore(p, foes); if (sc > bs) { bs = sc; best = p; } if (sc > 26) break; }
  return best || sqRandomCell();
}
const sqCell = (x, z) => { const G = SQ.grid; return [Math.max(0, Math.min(G.N - 1, Math.floor((x + ARENA) / G.C))), Math.max(0, Math.min(G.N - 1, Math.floor((z + ARENA) / G.C)))]; };
const sqWalkAt = (x, z) => { const G = SQ.grid, [i, j] = sqCell(x, z); return G.walk[j * G.N + i] === 1; };
function sqNearWalk(i, j) { const G = SQ.grid; if (G.walk[j * G.N + i]) return j * G.N + i;
  for (let r = 1; r < 8; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) { if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue; const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < G.N && b < G.N && G.walk[b * G.N + a]) return b * G.N + a; }
  return -1; }
function sqLineWalk(a, b) { const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(d / 0.5); for (let k = 1; k < n; k++) { const t = k / n; if (!sqWalkAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false; } return true; }
function sqPath(from, to) {
  const G = SQ.grid, N = G.N, [si, sj] = sqCell(from.x, from.z), [gi, gj] = sqCell(to.x, to.z);
  const s = sqNearWalk(si, sj), g = sqNearWalk(gi, gj); if (s < 0 || g < 0) return null;
  const run = ++G.run, H = G.heap; H.length = 0;
  const hx = g % N, hz = (g / N) | 0, heur = (k) => { const dx = Math.abs(k % N - hx), dz = Math.abs(((k / N) | 0) - hz); return (dx + dz) + (Math.SQRT2 - 2) * Math.min(dx, dz); };
  const push = (k, f) => { H.push([f, k]); let i = H.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (H[p][0] <= H[i][0]) break; [H[p], H[i]] = [H[i], H[p]]; i = p; } };
  const pop = () => { const top = H[0], last = H.pop(); if (H.length) { H[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < H.length && H[l][0] < H[m][0]) m = l; if (r < H.length && H[r][0] < H[m][0]) m = r; if (m === i) break; [H[m], H[i]] = [H[i], H[m]]; i = m; } } return top; };
  G.stamp[s] = run; G.g[s] = 0; G.from[s] = -1; push(s, heur(s));
  let found = false, it = 0;
  while (H.length && it++ < 9000) {
    const [, k] = pop(); if (G.closed[k] === run) continue; G.closed[k] = run; if (k === g) { found = true; break; }
    const ki = k % N, kj = (k / N) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue; const a = ki + di, b = kj + dj; if (a < 0 || b < 0 || a >= N || b >= N) continue; const n = b * N + a;
      if (!G.walk[n] || G.closed[n] === run) continue;
      if (di && dj && (!G.walk[kj * N + a] || !G.walk[b * N + ki])) continue; // no cutting corners
      const ng = G.g[k] + (di && dj ? Math.SQRT2 : 1);
      if (G.stamp[n] !== run || ng < G.g[n]) { G.stamp[n] = run; G.g[n] = ng; G.from[n] = k; push(n, ng + heur(n)); }
    }
  }
  if (!found) return null;
  const pts = []; for (let k = g; k >= 0; k = G.from[k]) pts.push(new THREE.Vector3(-ARENA + (k % N + 0.5) * G.C, 0, -ARENA + (((k / N) | 0) + 0.5) * G.C));
  pts.reverse(); if (sqWalkAt(to.x, to.z)) pts[pts.length - 1] = new THREE.Vector3(to.x, 0, to.z);
  const out = []; let a = new THREE.Vector3(from.x, 0, from.z), i = 0; // string pulling: skip every corner we can see past
  while (i < pts.length - 1) { let j = pts.length - 1; while (j > i + 1 && !sqLineWalk(a, pts[j])) j--; out.push(pts[j]); a = pts[j]; i = j; }
  if (!out.length) out.push(pts[pts.length - 1]);
  return out;
}
// line of sight on the box colliders (cheap enough for eight bots), plus smoke
function sqLOS(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, dy = b.y - a.y;
  for (const c of colliders) {
    let t0 = 0, t1 = 1;
    if (Math.abs(dx) < 1e-6) { if (a.x < c.minX || a.x > c.maxX) continue; } else { let u = (c.minX - a.x) / dx, v = (c.maxX - a.x) / dx; if (u > v) [u, v] = [v, u]; t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t0 > t1) continue; }
    if (Math.abs(dz) < 1e-6) { if (a.z < c.minZ || a.z > c.maxZ) continue; } else { let u = (c.minZ - a.z) / dz, v = (c.maxZ - a.z) / dz; if (u > v) [u, v] = [v, u]; t0 = Math.max(t0, u); t1 = Math.min(t1, v); if (t0 > t1) continue; }
    const y = a.y + dy * Math.max(t0, Math.min(t1, 0.5 * (t0 + t1))), lo = Math.min(a.y + dy * t0, a.y + dy * t1);
    if (lo < c.h && Math.max(y, lo) > (c.y0 || 0)) return false;
  }
  return !(smokes.length > 0 && smokeBlocks(a, b));
}

// --- the squad bots ---
function sqRandFighter() { const ids = Object.keys(FIGHTERS).filter((id) => id !== 'custom'); return ids[(Math.random() * ids.length) | 0]; }
function sqDress(u) {
  const f = FIGHTERS[u.fid] || Object.values(FIGHTERS)[0], m = u.mesh;
  for (const c of [...m.children]) { if (c.userData?.mixer) rigDispose(c); else m.remove(c); }
  for (const k of Object.keys(m.userData)) delete m.userData[k]; m.userData.squad = true; m.userData.dynamic = true;
  const W_ = WEAPONS[u.gun] || WEAPONS[GEAR_ORDER[0]];
  const rg = RIG.ready ? makeRig(f, { weapon: W_.model, clip: 'Idle' }) : null;
  if (rg) { m.add(rg); m.userData.rigBody = rg; }
  else { const r = makeRival({ ...f.look, kind: f.kind, extras: f.extras, weapon: W_.model, rim: TEAM_COL[u.team] }); while (r.children.length) m.add(r.children[0]); Object.assign(m.userData, r.userData, { squad: true, dynamic: true }); }
  u.anim = {}; sqLodPrep(u);
}
// distance detail: ink outlines go first (18 m), then the tiny parts like gun screws and charms (35 m); off-screen bots skip drawing
function sqLodPrep(u) {
  const ink = [], small = [], s = new THREE.Vector3(); u.mesh.updateMatrixWorld(true);
  u.mesh.traverse((o) => { if (!o.isMesh) return; if (o.userData.ink || o.material?.side === THREE.BackSide) ink.push(o);
    else if (!o.isSkinnedMesh) { if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); o.getWorldScale(s); if ((o.geometry.boundingSphere?.radius ?? 1) * Math.max(s.x, s.y, s.z) < 0.2) small.push(o); } });
  u.lod = { ink, small, lvl: 0 };
}
function sqLod(u, lvl) { if (!u.lod || u.lod.lvl === lvl) return; u.lod.lvl = lvl; for (const o of u.lod.ink) o.visible = lvl < 1; for (const o of u.lod.small) o.visible = lvl < 2; }
const _sqFr = new THREE.Frustum(), _sqPm = new THREE.Matrix4(), _sqSph = new THREE.Sphere();
function sqNewUnit(team, k, data) {
  const gun = data?.gun || pick(GEAR_ORDER), fid = data?.fid || sqRandFighter(), f = FIGHTERS[fid] || Object.values(FIGHTERS)[0];
  const base = DIFF[team === 0 ? 'normal' : (match.baseDiff || 'normal')] || DIFF.normal, style = pickBotStyle(gun);
  const u = { id: data?.id ?? ++SQ.nid, team, k, fid, gun, name: data?.name || f.name, mesh: new THREE.Group(), pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0, hp: MODE().hp, dead: false, death: null, respawn: 0,
    D: styledDiff(base, style), style, role: 'roam', path: null, pi: 0, goal: null, repath: 0, think: Math.random() * 0.3, tgt: null, seeT: 0, lostT: 9, last: null, cd: 0, burst: 0, pauseT: 0, ammo: 30, reload: 0,
    strafe: Math.random() < 0.5 ? -1 : 1, strafeT: 0, lane: SQ_LANES[(k + team) % 3], via: true, prot: 0, stuckT: 0, lastP: new THREE.Vector3(), shotN: 0, flinch: 0, net: null, fireT: 0 };
  u.mesh.userData.squad = true; scene.add(u.mesh); sqDress(u);
  u.mark = sqMarker(team, team === 0);
  return u;
}
function sqPlace(u, p) {
  if (u.death) leaveCorpse(u.mesh); // the old body stays down
  u.pos.copy(p); u.vel.set(0, 0, 0); u.yaw = u.team === 0 ? 0 : Math.PI; u.hp = MODE().hp; u.dead = false; u.death = null; u.prot = 2; u.path = null; u.goal = null; u.tgt = null; u.seeT = 0; u.ammo = 30; u.reload = 0; u.via = true; u.lane = SQ_LANES[(Math.random() * 3) | 0];
  resetPose(u.mesh); u.mesh.rotation.set(0, u.yaw, 0); u.mesh.position.copy(u.pos); u.mesh.visible = true;
}
function sqClear() {
  for (const u of SQ.units) { for (const c of [...u.mesh.children]) { if (c.userData?.mixer) rigDispose(c); } scene.remove(u.mesh); scene.remove(u.mark); }
  for (const f of SQ.flags) { scene.remove(f.mesh); scene.remove(f.beacon); scene.remove(f.mesh.userData.cloth); f.mesh.userData.cloth.geometry.dispose(); if (f.pad) scene.remove(f.pad); }
  for (const m of SQ.markers) scene.remove(m);
  SQ.units = []; SQ.flags = []; SQ.markers = []; SQ.feed = []; renderFeed();
  $('tmHud')?.classList.add('hidden'); document.body.classList.remove('racemode'); $('flagArrow')?.classList.add('hidden');
}
// match start (from resetRound): teams, spawns, flags, HUD
function sqStart() {
  sqClear(); SQ.score = [0, 0]; SQ.rushBy = null; SQ.rushN = 0; SQ.rushCaps = new Map(); SQ.rushRes = null; SQ.clock = sqRule().time; SQ.youK = SQ.youD = 0; SQ.pResp = 0; SQ.pProt = 2; SQ.over = false; SQ.know = [null, null]; SQ.knowT = [0, 0]; SQ.qd = {}; SQ.mateDmg = 0; SQ.first = false; SQ.lastBy = null;
  sqBuildGrid(); sqlStart();
  bot.dead = true; bot.hp = 0; bot.death = null; botMesh.visible = false; match.respawnT = 0; // no duel rival in the team modes
  const coopOn = NET.on && !!NET.conn, small = !SQ.base.big || !sqTDM(), mine = sqRush() ? 0 : (coopOn ? 2 : 3) - (small ? 1 : 0), theirs = sqRush() ? (coopOn ? 1 : 2) : small ? 3 : 4; // FLAG RUSH: free for all, three runners // 3 v 3 on the small maps, and always in CTF / FLAG RUSH
  if (sqHost()) {
    let k = 2; for (let i = 0; i < mine; i++) SQ.units.push(sqNewUnit(0, k++));
    for (let i = 0; i < theirs; i++) SQ.units.push(sqNewUnit(1, i));
    const roles = ['attack', 'defend', 'attack', 'roam'];
    const nAtk = Math.max(1, Math.min(theirs, Math.round(theirs * 0.5 * (SQ.dna?.attack || 1)))), eRoles = (i) => (i < nAtk ? (i === nAtk - 1 && i > 1 ? 'roam' : 'attack') : 'defend'); // enemy: learned attacker share
    for (const t of [0, 1]) SQ.units.filter((u) => u.team === t).forEach((u, i) => { u.role = t === 0 && mine < 3 ? ['attack', 'defend'][i] : t === 1 && SQ.dna ? eRoles(i) : roles[i % roles.length]; sqPlace(u, sqSpawnPoint(t, u.k)); });
    const seen = {}; for (const u of SQ.units) { const n = (seen[u.name] = (seen[u.name] || 0) + 1); if (n > 1) u.name += ' ' + ['', '', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'][n]; } // no two bots share a name
    if (NET.on && NET.host) netSend({ t: 'qr', u: SQ.units.map((u) => [u.id, u.team, u.fid, u.gun, netClean(u.name), u.k]) });
  } else if (NET.qroster) sqApplyRoster(NET.qroster);
  if (sqCTF()) SQ.flags = [sqMakeFlag(0), sqMakeFlag(1)];
  SQ.rushT = RUSH_DELAY; if (sqRush()) { const f = sqMakeFlag(2); f.live = false; f.mesh.visible = f.beacon.visible = false; SQ.flags = [f]; }
  const sp = sqSpawnPoint(0, NET.on && !NET.host ? 1 : 0);
  player.pos.copy(sp); player.yaw = sqRush() ? Math.atan2(sp.x, sp.z) : Math.PI; player.pitch = 0; // FLAG RUSH: face down the street
  if (coopOn) { const mp = sqSpawnPoint(0, NET.host ? 1 : 0); MATE.mesh.position.copy(mp); MATE.tgt = mp.clone(); MATE.death = null; }
  SQ.mateMark = SQ.mateMark || sqMarker(0, true); SQ.mateMark.visible = false;
  if (sqRush()) { $('youName').textContent = 'YOU'; $('botName').textContent = 'FIELD'; } else { $('youName').textContent = 'MINT'; $('botName').textContent = 'PINK'; } $('score').style.setProperty('--you', TEAM_CSS[0]); $('score').style.setProperty('--bot', TEAM_CSS[1]);
  document.body.classList.add('teammode'); document.body.classList.toggle('racemode', !!MODE().race); $('tmHud')?.classList.remove('hidden');
}
function sqApplyRoster(list) { // guest: build the host's bots
  for (const u of SQ.units) { for (const c of [...u.mesh.children]) if (c.userData?.mixer) rigDispose(c); scene.remove(u.mesh); scene.remove(u.mark); }
  SQ.units = [];
  for (const r of list || []) { if (!Array.isArray(r)) continue; const [id, team, fid, gun, name, k] = r; const u = sqNewUnit(team ? 1 : 0, netNum(k), { id: netNum(id), fid: FIGHTERS[fid] ? fid : null, gun: GEAR_ORDER.includes(gun) ? gun : null, name: netClean(name) });
    sqPlace(u, sqSpawnPoint(u.team, u.k)); SQ.units.push(u); }
}
// everyone in the fight
function sqActors() {
  const A = SQ.actors; A.length = 0;
  A.push({ key: 'me', team: 0, pos: player.pos, alive: player.hp > 0 && !(SQ.pResp > 0), prot: SQ.pProt });
  if (NET.on && NET.conn) A.push({ key: 'mate', team: 0, pos: MATE.mesh.position, alive: MATE.hp > 0 && !MATE.death, prot: 0 });
  for (const u of SQ.units) A.push({ key: u, team: u.team, pos: u.pos, alive: !u.dead, prot: u.prot });
  return A;
}
const sqEye = (p, y = 1.55) => new THREE.Vector3(p.x, (p.y || 0) + y, p.z);
const sqAimY = (a) => (a.key === 'me' ? Math.max(0.6, player.eye - 0.25) : 1.3); // aim at the chest/head that is really there (a crouching player is lower)
const sqName = (key) => key === 'me' ? F().name : key === 'mate' ? (netRemoteFighter().name || 'FRIEND') : key?.name || '?';
const sqTeamOf = (key) => key === 'me' || key === 'mate' ? 0 : key?.team ?? 1;

// one bot: think (targets + goal) 4x a second, move along its path every frame, shoot in bursts
function sqThink(u, A) {
  const D = u.D, eye = sqEye(u.pos);
  // target: the nearest enemy we can actually see (check the three closest)
  const foes = RACE() ? [] : A.filter((a) => a.alive && a.team !== u.team).map((a) => [a, a.pos.distanceTo(u.pos)]).filter((x) => x[1] < 58).sort((p, q) => p[1] - q[1]).slice(0, 3);
  let seen = null; for (const [a, d] of foes) if (sqLOS(eye, sqEye(a.pos, sqAimY(a)))) { seen = a; break; }
  if (seen) { if (!u.tgt || u.tgt.key !== seen.key) u.seeT = 0; u.tgt = seen; u.lostT = 0; u.last = seen.pos.clone(); SQ.know[u.team] = seen.pos.clone(); SQ.knowT[u.team] = 6 * sqG(u, 'intel'); }
  else { u.lostT += 0.25; if (u.tgt && u.lostT > 1.2) u.tgt = null; if (u.last && u.pos.distanceTo(u.last) < 2.5) u.last = null;
    if (match.tp && foes.length) { const c = shoulderCam(eye, u.yaw || 0); if (c) for (const [a] of foes) if (sqLOS(c, sqEye(a.pos, sqAimY(a)))) { u.last = a.pos.clone(); SQ.know[u.team] = a.pos.clone(); SQ.knowT[u.team] = Math.max(SQ.knowT[u.team], 3); break; } } } // 3rd person match: spots you over its shoulder (no shooting)
  // goal
  const ctf = sqCTF(), my = SQ.flags[u.team], their = SQ.flags[1 - u.team]; let goal = null, urgent = false;
  const rf = sqRush() ? SQ.flags[0] : null;
  if (rf?.live) { goal = rf.pos; urgent = true; } // FLAG RUSH: everyone races for the flag
  else if (ctf && their && their.carrier === u) { goal = my.home; urgent = true; }
  else if (ctf && my && my.carrier && u.role !== 'attack') { goal = sqFlagCarrierPos(my.carrier); urgent = true; } // get our flag back
  else if (ctf && my && !my.carrier && my.pos.distanceTo(my.home) > 1 && u.pos.distanceTo(my.pos) < 40) { goal = my.pos; urgent = true; } // return the dropped flag
  else if (ctf && u.role === 'attack') { const c = their?.carrier; goal = c && sqTeamOf(c) === u.team ? sqFlagCarrierPos(c) : their?.pos; }
  else if (ctf && u.role === 'defend') { if (!u.post || Math.random() < 0.08) { const h = my.home; u.post = new THREE.Vector3(h.x + (Math.random() - 0.5) * 14, 0, h.z + (u.team ? -1 : 1) * (5 + Math.random() * 7) * sqG(u, 'post')); } goal = u.post; }
  else if (!u.tgt && u.last && u.lostT < 6 * sqG(u, 'hunt')) goal = u.last; // hunt where we last saw them
  else if (SQ.know[u.team] && SQ.knowT[u.team] > 0 && u.role !== 'defend') goal = SQ.know[u.team];
  if (!goal) { if (!u.roamP || u.pos.distanceTo(u.roamP) < 4 || Math.random() < 0.02) { const P = SQ.base.patrol; u.roamP = P[(Math.random() * P.length) | 0].clone(); } goal = u.roamP; }
  // take the bot's own lane across the middle when going far, so the three lanes all see traffic
  if (u.via && SQ.base.big && Math.abs(goal.z - u.pos.z) > 34 && Math.sign(goal.z) !== Math.sign(u.pos.z || 1) && !urgent) goal = new THREE.Vector3(u.lane, 0, Math.sign(u.pos.z) * -2);
  else if (Math.abs(u.pos.z) < 6) u.via = false;
  if (!u.goal || u.goal.distanceTo(goal) > 2.5 || u.repath <= 0 || !u.path) { u.goal = goal.clone(); u.path = sqPath(u.pos, u.goal); u.pi = 0; u.repath = 2 + Math.random() * 1.5; }
  u.urgent = urgent;
}
function sqUnitUpdate(u, dt, A) {
  const D = u.D;
  u.prot = Math.max(0, u.prot - dt); u.repath -= dt; u.flinch = Math.max(0, u.flinch - dt);
  if ((u.think -= dt) <= 0) { u.think = 0.25; sqThink(u, A); }
  // movement
  let want = new THREE.Vector3(), speed = D.speed * (u.urgent ? 1.05 : 1) * (padAt(u.pos.x, u.pos.z)?.kind === 'strip' ? 1.8 : 1), face = null;
  const t = u.tgt && u.tgt.alive ? u.tgt : null; if (u.tgt && !u.tgt.alive) u.tgt = null;
  const carrying = sqCTF() && SQ.flags[1 - u.team]?.carrier === u;
  if (t) {
    const to = t.pos.clone().sub(u.pos).setY(0), d = to.length(); to.divideScalar(d || 1); face = to;
    const S = D.style || BOT_STYLES.balanced, keep = styleRange(S, 15) * sqG(u, 'keep');
    if ((u.strafeT -= dt) <= 0) { u.strafeT = (0.6 + Math.random() * 1.1) * sqG(u, 'strafe'); if (Math.random() < 0.6) u.strafe *= -1; }
    const push = carrying || (u.urgent && u.path) || (sqRush() && SQ.flags[0]?.live && u.path && d > 6) || (sqCTF() && u.role === 'attack' && u.path && d > 9);
    if (push) { /* objective first: keep running, shoot on the move */ }
    else { want.set(-to.z * u.strafe, 0, to.x * u.strafe).multiplyScalar(0.75); if (d > keep + 4 || S.rush) want.addScaledVector(to, 0.8 * sqG(u, 'chase')); else if (d < keep - 6) want.addScaledVector(to, -0.5); speed *= 0.72; }
  }
  if (want.lengthSq() < 0.01 && u.path && u.pi < u.path.length) { // follow the path
    const n = u.path[u.pi], dx = n.x - u.pos.x, dz = n.z - u.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.7) u.pi++; else want.set(dx / d, 0, dz / d);
  }
  if (u.stun > 0) { u.stun -= dt; want.set(0, 0, 0); }
  // keep a little space from teammates
  for (const o of SQ.units) if (o !== u && !o.dead) { const dx = u.pos.x - o.pos.x, dz = u.pos.z - o.pos.z, q = dx * dx + dz * dz; if (q < 1.6 && q > 1e-4) { const k = (1.27 - Math.sqrt(q)) * 1.6; want.x += dx * k; want.z += dz * k; } }
  if (want.lengthSq() > 1) want.normalize();
  u.vel.lerp(want.multiplyScalar(speed), Math.min(1, dt * 8));
  u.pos.addScaledVector(u.vel, dt); resolveCircle(u.pos, PLAYER_R); u.pos.y = 0;
  if ((u.stuckT += dt) > 0.8) { if (u.pos.distanceTo(u.lastP) < 0.4 && want.lengthSq() > 0.1) { u.strafe *= -1; u.repath = 0; if (u.path) u.pi = Math.min(u.pi + 1, u.path.length); } u.lastP.copy(u.pos); u.stuckT = 0; }
  const fy = face || (u.vel.lengthSq() > 0.3 ? u.vel : null);
  if (fy) { const ty = Math.atan2(fy.x, fy.z); let dy = ty - u.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); u.yaw += dy * Math.min(1, dt * D.turn); }
  // shooting
  u.cd -= dt;
  if (u.reload > 0) { if ((u.reload -= dt) <= 0) u.ammo = 30; }
  else if (t && match.state === 'playing') {
    u.seeT += dt;
    const to = t.pos.clone().sub(u.pos), dYaw = Math.atan2(to.x, to.z) - u.yaw, off = Math.abs(Math.atan2(Math.sin(dYaw), Math.cos(dYaw)));
    if (u.seeT > D.react && off < 0.35 && u.cd <= 0) {
      if (u.burst <= 0) { if ((u.pauseT -= dt) <= 0) { u.burst = 3 + ((Math.random() * 4) | 0); } }
      else { u.burst--; u.cd = Math.max(0.1, D.gap); if (u.burst <= 0) u.pauseT = 0.35 + Math.random() * 0.5; sqFire(u, t); if (--u.ammo <= 0) u.reload = 2; }
    }
  } else u.seeT = Math.max(0, u.seeT - dt);
}
function sqMuzzle(u) { return new THREE.Vector3(u.pos.x + Math.sin(u.yaw) * 0.55 + Math.cos(u.yaw) * 0.18, 1.42, u.pos.z + Math.cos(u.yaw) * 0.55 - Math.sin(u.yaw) * 0.18); }
function sqFire(u, t) {
  const D = u.D, m = sqMuzzle(u), aim = sqEye(t.pos, sqAimY(t)), dist = aim.distanceTo(m);
  if (!sqLOS(sqEye(u.pos), aim) || !sqLOS(m, aim)) return; // the target ducked behind a wall since the last look: hold fire, no shots through walls
  const settle = Math.min(1, u.seeT / Math.max(0.2, D.settle)) * 0.55 + 0.45, mv = t.key === 'me' ? player.vel.length() : t.key === 'mate' ? MATE.vel.length() : t.key.vel.length();
  let p = D.hit * settle * Math.max(0.15, 1.12 - dist / 65) * (mv > 4 ? 0.8 : 1) * (t.key === 'me' && player.crouch ? 0.85 : 1) * (u.flinch > 0 ? 0.6 : 1);
  if (t.key !== 'me' && t.key !== 'mate') p *= 0.8; // bots duel each other a bit slower so the fights you are in decide the game
  const hit = Math.random() < Math.min(0.85, p), head = hit && Math.random() < D.head * 0.55;
  const end = hit ? aim.clone().setY(aim.y + (head ? 0.42 : (Math.random() - 0.5) * 0.5)) : aim.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2.2, (Math.random() - 0.3) * 1.4, (Math.random() - 0.5) * 2.2));
  u.anim.kick = 1; u.fireT = 0.25; u.shotN++;
  const cd = camera.position.distanceTo(m);
  if (cd < 75 && (u.shotN % 2 === 0 || cd < 20)) tracer(m, end, u.team === 0 ? 0x20e3b2 : 0xff5ac8);
  if (cd < 70 && u.shotN % 2 === 0) sfx('shot', Math.max(0.06, 0.75 - cd / 80));
  if (hit) sqHit(t, (head ? 30 : 15) * (u.team === 1 ? (SW_DIFF[match.baseDiff] || SW_DIFF.normal).dmg : 1), u, head);
}
function sqHit(t, dmg, by, head) {
  if (t.prot > 0 || match.state !== 'playing') return;
  if (t.key === 'me') { if (player.hp <= 0) return; SQ.lastBy = by; (player.anim || (player.anim = {})).flinch = head ? 1.4 : 1; hurtPlayer(dmg, by.pos.clone(), head); return; }
  if (t.key === 'mate') { SQ.mateDmg += dmg; SQ.mateBy = by.id; MATE.anim.flinch = 1; return; }
  sqDamageUnit(t.key, dmg, head, by);
}
function sqDamageUnit(u, dmg, head, by) {
  if (u.dead || u.prot > 0) return;
  u.hp -= dmg; u.flinch = 0.25; u.anim.flinch = head ? 1.4 : 1;
  if (by && by !== 'me' && by !== 'mate' && by.pos) { if (!u.tgt) u.last = by.pos.clone(); }
  else if (by === 'me') { u.last = player.pos.clone(); u.lostT = 0; }
  else if (by === 'mate') { u.last = MATE.mesh.position.clone(); u.lostT = 0; }
  if (u.hp <= 0) sqKill(u, by);
}
// your hits (every weapon lands here through damageBot / splash / melee)
function squadDamage(u, dmg, head, point, dir) {
  if (!u || u.dead || u.team === 0 || match.state !== 'playing') return;
  dmg = Math.round(dmg * (signature() ? 1.1 : classSyn() ? 1.05 : 1));
  stats.you.dmg += Math.min(Math.max(u.hp, 0), dmg); if (head) stats.you.heads++;
  if (point) { dmgNumber(point, dmg, head); bloodSpray(point, (dir || _UP).clone().setY(0).normalize(), head ? 18 : 9); hitSparks(point, dir || _UP, head ? 12 : 7); }
  showHit(head); sfx(head ? 'head' : 'hit'); hype(head ? 0.4 : 0.1, 'mint');
  if (NET.on && !NET.host) { const q = SQ.qd[u.id] || (SQ.qd[u.id] = [0, 0]); q[0] += dmg; q[1] = q[1] || (head ? 1 : 0); u.anim.flinch = 1; return; }
  sqDamageUnit(u, dmg, head, 'me');
}
function sqKill(u, by) {
  u.dead = true; u.hp = 0; u.respawn = 5; u.tgt = null; u.path = null; u.death = startDeath(u.mesh, u.yaw); u.mark.visible = false;
  const killerTeam = by === 'me' || by === 'mate' ? 0 : by?.team ?? 1 - u.team;
  if (sqTDM() && killerTeam !== u.team) SQ.score[killerTeam]++;
  if (by === 'me') { SQ.youK++; stats.you.kills++; hype(0.6, 'mint'); sfx('boom', 0.5); if (!SQ.first) { SQ.first = true; wardenSay('ht_first_blood'); } }
  sqFeed(sqName(by), killerTeam, u.name, u.team);
  sqDropFlag(u);
  sqCheckWin();
}
function sqPlayerDied() { // you dropped (from endRound): respawn at your lot in 5 s
  if (SQ.pResp > 0) return;
  SQ.pResp = 5; SQ.youD++; deathTv(true);
  const by = SQ.lastBy; SQ.lastBy = null;
  banner('YOU DROPPED', `${by ? by.name + ' · ' : ''}BACK IN 5`);
  if (NET.on && !NET.host) { netSend({ t: 'qk', by: by?.id ?? -1 }); return; }
  if (NET.on) netSend({ t: 'qk', by: -2 });
  if (sqTDM()) SQ.score[1]++;
  sqFeed(by ? by.name : TEAM_NAME[1], 1, F().name, 0);
  sqDropFlag('me'); sqCheckWin();
}
function sqMateDied(byId) { // host: the friend dropped
  const by = SQ.units.find((u) => u.id === byId);
  if (sqTDM()) SQ.score[1]++;
  sqFeed(by ? by.name : TEAM_NAME[1], 1, sqName('mate'), 0); sqDropFlag('mate'); sqCheckWin();
}
function sqRespawnPlayer() {
  const sp = sqSpawnPoint(0, ((Math.random() * 7) | 0));
  player.pos.copy(sp); player.vel.set(0, 0, 0); player.yaw = sqRush() ? Math.atan2(sp.x, sp.z) : Math.PI; player.pitch = 0; player.air = false; player.camY = null; player.death = null;
  player.hp = pMax(); player.hurtT = 0; Object.assign(player, { ammo: magSize(), reload: 0, cd: 0.4 }); player.nades = Math.max(player.nades || 0, 1);
  resetPose(playerMesh); deathTv(false); SQ.pProt = 2; banner('');
}
// --- flags ---
function sqDropFlag(carrier) {
  for (const f of SQ.flags) if (f.carrier === carrier) {
    const p = sqFlagCarrierPos(carrier); f.carrier = null; f.pos.set(p.x, 0, p.z); f.dropT = 20;
    sqBanner(`${TEAM_NAME[f.team]} FLAG DROPPED`, '', f.team);
  }
}
function sqBanner(b, sub, team, line) {
  banner(b, sub); if (line) wardenSay(line, { urgent: line !== 'mo_taken' && line !== 'mo_captured' }); setTimeout(() => { if (TM() && match.state === 'playing') banner(''); }, 1600); hype(0.6, team === 0 ? 'mint' : 'pink');
  if (NET.on && NET.host) netSend({ t: 'qb', b, s: sub, tm: team, w: line || '' });
}
function sqFlags(dt, A) {
  if (sqRush()) return sqRushFlag(dt, A);
  if (!sqCTF()) return;
  for (const f of SQ.flags) {
    if (f.carrier) {
      const c = f.carrier, alive = c === 'me' ? player.hp > 0 : c === 'mate' ? MATE.hp > 0 && !MATE.death : !c.dead;
      if (!alive) { sqDropFlag(c); continue; }
      f.pos.copy(sqFlagCarrierPos(c));
      const mine = SQ.flags[1 - f.team]; // capture: carrier home while their own flag is home
      if (mine.carrier === null && mine.pos.distanceTo(mine.home) < 1 && f.pos.distanceTo(mine.home) < 2.6) {
        SQ.score[1 - f.team]++; f.carrier = null; f.pos.copy(f.home);
        if (c === 'me') { SQ.youCaps = (SQ.youCaps || 0) + 1; hype(1, 'mint'); }
        sqBanner(`${TEAM_NAME[1 - f.team]} CAPTURED THE FLAG`, `${sqName(c)} · ${SQ.score[0]} – ${SQ.score[1]}`, 1 - f.team, 'mo_captured'); sfx('boom', 0.9);
        sqCheckWin();
      }
      continue;
    }
    if (f.pos.distanceTo(f.home) > 1 && (f.dropT -= dt) <= 0) { f.pos.copy(f.home); sqBanner(`${TEAM_NAME[f.team]} FLAG RETURNED`, '', f.team); continue; }
    for (const a of A) {
      if (!a.alive || Math.hypot(a.pos.x - f.pos.x, a.pos.z - f.pos.z) > 1.6 || Math.abs((a.pos.y || 0) - f.pos.y) > 2) continue;
      if (a.team === f.team) { if (f.pos.distanceTo(f.home) > 1) { f.pos.copy(f.home); f.dropT = 0; sqBanner(`${TEAM_NAME[f.team]} FLAG RETURNED`, sqName(a.key), f.team); } break; }
      if (SQ.flags.some((o) => o.carrier === a.key)) continue;
      f.carrier = a.key; sqBanner(`${TEAM_NAME[a.team]} HAS THE ${TEAM_NAME[f.team]} FLAG`, sqName(a.key), a.team, f.team === 0 ? 'mo_taken' : null); sfx('rack', 1); break;
    }
  }
}
// FLAG RUSH: the flag lands at a random reachable spot after RUSH_DELAY; first team to touch it wins the match
function sqRushPlace() {
  const all = SQ.units.filter((u) => !u.dead).map((u) => u.pos).concat(player.hp > 0 ? [player.pos] : []);
  let best = null, bestS = -1;
  for (let n = 0; n < 20; n++) { const p = sqRandomCell(); if (!sqReach(p)) continue; const near = all.length ? Math.min(...all.map((q) => Math.hypot(q.x - p.x, q.z - p.z))) : 30;
    const s = Math.min(near, 25) - Math.hypot(p.x, p.z) * 0.05; if (s > bestS) { best = p; bestS = s; } } // nobody already standing on it, mild pull to the middle
  return best || sqRandomCell();
}
function sqRushFlag(dt, A) {
  const f = SQ.flags[0]; if (!f) return;
  if (!f.live) {
    const was = SQ.rushT; SQ.rushT = Math.max(0, SQ.rushT - dt);
    if (was > 10 && SQ.rushT <= 10) sqBanner('FLAG LANDS IN 10', '', 0, 'mo_flag10');
    if (SQ.rushT <= 0) { f.home.copy(sqRushPlace()); f.pos.copy(f.home); f.live = true; sqBanner(`FLAG ${SQ.rushN + 1} OF ${RUSH_FLAGS} IS DOWN`, 'GO GET IT', 0, 'mo_flagdown'); sfx('boom', 0.8); }
    return;
  }
  if (SQ.over) return;
  for (const a of A) {
    if (!a.alive || Math.hypot(a.pos.x - f.pos.x, a.pos.z - f.pos.z) > 1.6 || Math.abs((a.pos.y || 0) - f.pos.y) > 2.2) continue;
    const C = SQ.rushCaps, me = a.key === 'me'; C.set(a.key, (C.get(a.key) || 0) + 1); SQ.rushN++; if (me) SQ.youCaps = (SQ.youCaps || 0) + 1;
    f.live = false; SQ.rushT = RUSH_GAP; sqRushScore(); sfx('rack', 1);
    const left = RUSH_FLAGS - SQ.rushN, tops = [...C.values()].sort((p, q) => q - p);
    if (!left || tops[0] > (tops[1] || 0) + left) { sqRushEnd(); return; } // all flags gone, or nobody can catch the leader
    sqBanner(`${sqName(a.key)} GRABBED FLAG ${SQ.rushN}`, `NEXT FLAG IN ${RUSH_GAP} · YOU HAVE ${C.get('me') || 0}`, me ? 0 : 1, 'mo_captured'); return;
  }
}
// FLAG RUSH score: you vs the best of the rest; the match result from the flag counts (a shared top = draw)
function sqRushScore() { const C = SQ.rushCaps, mine = C.get('me') || 0; let best = 0; for (const [k, n] of C) if (k !== 'me') best = Math.max(best, n); SQ.score = [mine, best]; }
function sqRushResult(key) { const C = SQ.rushCaps, n = C.get(key) || 0; let top = 0, cnt = 0; for (const v of C.values()) { if (v > top) { top = v; cnt = 1; } else if (v === top) cnt++; }
  return top === 0 || (n === top && cnt > 1) ? -1 : n === top ? 0 : 1; } // 0 won, -1 draw, 1 lost
function sqRushEnd() {
  const C = SQ.rushCaps; let lead = null, top = 0; for (const [k, v] of C) if (v > top) { top = v; lead = k; }
  SQ.rushBy = sqRushResult(lead) === 0 ? lead : null; SQ.rushRes = { me: sqRushResult('me'), mate: sqRushResult('mate') };
  sqEnd(SQ.rushRes.me, SQ.rushBy ? 'mo_rushwin' : null);
}
// flag cloth: a small verlet sim pinned to the pole, pushed by gusty wind and gravity, so it streams, droops and
// lags behind when a runner carries it. Cheap: 11 x 7 points, 3 constraint passes.
const FLAG_W = 11, FLAG_H = 7, FLAG_LEN = 1.1, FLAG_HT = 0.7;
const _fv = new THREE.Vector3();
function flagWind(t) { const a = 0.7 + Math.sin(t * 0.045) * 0.9, g = 4.6 + Math.max(-2.2, Math.sin(t * 0.63) * Math.sin(t * 1.71 + 1) * 2.6) + Math.sin(t * 0.21) * 0.8; return [Math.cos(a) * g, Math.sin(a) * g]; }
function flagCloth(g, dt, t) {
  const cl = g.userData.cloth, S = g.userData.scl = g.userData.scl || {}, sc = g.scale.x, N = FLAG_W * FLAG_H;
  const dx = FLAG_LEN * sc / (FLAG_W - 1), dy = FLAG_HT * sc / (FLAG_H - 1), diag = Math.hypot(dx, dy);
  g.updateMatrixWorld(true);
  const pin = (j) => g.localToWorld(_fv.set(0.03, 2.35 - (j / (FLAG_H - 1)) * FLAG_HT, 0)); // pole edge, top to bottom
  let sim = g.userData.sim, top = pin(0).clone();
  if (!sim || sim.sc !== sc || top.distanceTo(sim.top) > 3) { // (re)build: hang the cloth straight out from the pole
    sim = g.userData.sim = { p: new Float32Array(N * 3), o: new Float32Array(N * 3), sc, top: top.clone(), acc: 0 };
    for (let j = 0; j < FLAG_H; j++) { const b = pin(j); for (let i = 0; i < FLAG_W; i++) { const k = (j * FLAG_W + i) * 3; sim.p[k] = b.x + i * dx; sim.p[k + 1] = b.y; sim.p[k + 2] = b.z; } }
    sim.o.set(sim.p);
  }
  sim.top.copy(top);
  const [wx, wz] = flagWind(t), P = sim.p, O = sim.o, h = 1 / 60;
  sim.acc = Math.min(sim.acc + dt, 4 * h);
  while (sim.acc >= h) { sim.acc -= h;
    for (let j = 0; j < FLAG_H; j++) for (let i = 1; i < FLAG_W; i++) {
      const k = (j * FLAG_W + i) * 3, fl = Math.sin(t * 9 + i * 0.85 - j * 0.3) * 0.9 + Math.sin(t * 4.3 + i * 0.5) * 0.6; // flutter rides along the cloth
      const ax = wx * (1 + 0.25 * fl), az = wz * (1 + 0.25 * fl), ay = -2.4 + fl * 1.1;
      for (let c = 0; c < 3; c++) { const v = (P[k + c] - O[k + c]) * 0.985; O[k + c] = P[k + c]; P[k + c] += v + (c === 0 ? ax : c === 1 ? ay : az) * h * h * 12; }
    }
    for (let it = 0; it < 3; it++) {
      for (let j = 0; j < FLAG_H; j++) { const b = pin(j), k = j * FLAG_W * 3; P[k] = b.x; P[k + 1] = b.y; P[k + 2] = b.z; }
      for (let j = 0; j < FLAG_H; j++) for (let i = 0; i < FLAG_W; i++) {
        const a = j * FLAG_W + i;
        if (i < FLAG_W - 1) flagLink(P, a, a + 1, dx, i === 0);
        if (j < FLAG_H - 1) flagLink(P, a, a + FLAG_W, dy, i === 0);
        if (i < FLAG_W - 1 && j < FLAG_H - 1) { flagLink(P, a, a + FLAG_W + 1, diag, i === 0); flagLink(P, a + 1, a + FLAG_W, diag, false); }
      }
    }
  }
  const pa = cl.geometry.attributes.position; pa.array.set(P); pa.needsUpdate = true; cl.geometry.computeVertexNormals();
}
function flagLink(P, a, b, rest, pinA) { // keep two cloth points at their rest distance (a pinned point never moves)
  const ka = a * 3, kb = b * 3, x = P[kb] - P[ka], y = P[kb + 1] - P[ka + 1], z = P[kb + 2] - P[ka + 2], d = Math.sqrt(x * x + y * y + z * z) || 1e-6;
  const pinB = (b % FLAG_W) === 0, f = (d - rest) / d;
  if (pinA && pinB) return; const wa = pinA ? 0 : pinB ? 1 : 0.5, wb = pinB ? 0 : pinA ? 1 : 0.5;
  P[ka] += x * f * wa; P[ka + 1] += y * f * wa; P[ka + 2] += z * f * wa; P[kb] -= x * f * wb; P[kb + 1] -= y * f * wb; P[kb + 2] -= z * f * wb;
}
function sqFlagVisuals(dt) {
  const t = performance.now() / 1000;
  for (const f of SQ.flags) {
    const c = f.carrier, g = f.mesh;
    if (c) { const p = sqFlagCarrierPos(c), yaw = c === 'me' ? player.yaw + Math.PI : c === 'mate' ? MATE.yaw : c.yaw;
      g.visible = c !== 'me' || thirdPerson; g.position.set(p.x - Math.sin(yaw) * 0.35, (p.y || 0) + 0.3, p.z - Math.cos(yaw) * 0.35); g.rotation.y = yaw + Math.PI / 2; g.scale.setScalar(0.75); }
    else { g.visible = f.team !== 2 || !!f.live; g.position.copy(f.pos); g.rotation.y = 0; g.scale.setScalar(f.team === 2 ? 1.4 : 1); }
    g.userData.cloth.visible = g.visible; if (g.visible) flagCloth(g, dt, t);
    f.beacon.position.set(g.position.x, (c ? sqFlagCarrierPos(c).y || 0 : 0) + 3.4, g.position.z); f.beacon.visible = c !== 'me' && g.visible;
  }
}
// --- score, clock, win ---
function sqCheckWin() {
  if (SQ.over || !sqHost()) return;
  const R = sqRule(), [a, b] = SQ.score;
  if (sqRush()) { if (SQ.clock <= 0) sqRushEnd(); return; } // FLAG RUSH ends on flags (sqRushEnd) or the clock
  if (a >= R.goal || b >= R.goal || SQ.clock <= 0) sqEnd(a === b ? -1 : a > b ? 0 : 1);
}
function sqEnd(win, line) {
  if (SQ.over) return; SQ.over = true; sqlEnd(win);
  if (NET.on && NET.host) netSend({ t: 'qend', w: win, s: SQ.score, l: line || '', g: sqRush() ? (SQ.rushRes?.mate ?? 1) : undefined }); // FLAG RUSH: did the guest grab it
  match.you = SQ.score[0]; match.bot = SQ.score[1];
  const won = win === 0; commitMatch(won); scoreMatch(won);
  match.state = 'matchEnd'; match.timer = 4; match.post = false; $('postMatch').classList.add('hidden'); deathTv(false);
  banner(win < 0 ? 'DRAW' : won ? 'PARDON GRANTED' : 'DEAD AIR', sqRush() ? (win < 0 ? 'FLAGS SPLIT · NOBODY WALKS' : won ? `YOU TOOK ${SQ.score[0]} FLAGS` : SQ.rushBy ? `${sqName(SQ.rushBy)} TOOK THE MOST FLAGS` : 'OUTRUN') : `${TEAM_NAME[0]} ${SQ.score[0]} – ${SQ.score[1]} ${TEAM_NAME[1]} · YOU ${SQ.youK} KILLS ${SQ.youD} DEATHS`);
  hype(1, won ? 'mint' : 'pink'); wardenSay(line && clipBuf[line] ? line : won ? 'pg_win' : 'da_lose', { urgent: true });
}
// --- kill feed ---
function sqFeed(a, at, b, bt) {
  SQ.feed.unshift({ a, at, b, bt, t: 5 }); SQ.feed.length = Math.min(SQ.feed.length, 4); renderFeed();
  if (NET.on && NET.host) netSend({ t: 'qe', a: netClean(a), at, b: netClean(b), bt });
}
function renderFeed() { const el = $('tmFeed'); if (!el) return; el.innerHTML = (SQ.feed || []).map((e) => `<div><b style="color:${TEAM_CSS[e.at]}">${e.a}</b> ✕ <b style="color:${TEAM_CSS[e.bt]}">${e.b}</b></div>`).join(''); }
function sqArrow() { // FLAG RUSH: an arrow at the top of the screen that always points at the flag
  const el = $('flagArrow'); if (!el) return; const f = sqRush() && SQ.flags[0];
  if (!f?.live || SQ.over) { el.classList.add('hidden'); return; }
  const dx = f.pos.x - player.pos.x, dz = f.pos.z - player.pos.z, y = player.yaw;
  const fwd = -Math.sin(y) * dx - Math.cos(y) * dz, right = Math.cos(y) * dx - Math.sin(y) * dz;
  el.classList.remove('hidden'); el.style.transform = `translateX(-50%) rotate(${Math.atan2(right, fwd).toFixed(3)}rad)`;
}
function sqHud() {
  const el = $('tmHud'); if (!el) return;
  let h = '';
  if (sqRush()) { const f = SQ.flags[0], live = !!f?.live, m = Math.floor(SQ.rushT / 60), sc = Math.ceil(SQ.rushT % 60);
    h += `<span style="--c:${RUSH_CSS}" class="${live ? 'hot' : ''}"><em>FLAG ${Math.min(RUSH_FLAGS, (SQ.rushN || 0) + 1)}/${RUSH_FLAGS}</em><b>${live ? `DOWN · ${Math.round(player.pos.distanceTo(f.pos))} M` : `LANDS IN ${sc === 60 ? m + 1 : m}:${String(sc === 60 ? 0 : sc).padStart(2, '0')}`}</b></span>`; }
  if (sqCTF()) for (const f of SQ.flags) { const st = f.carrier ? (sqTeamOf(f.carrier) === f.team ? 'HOME' : f.carrier === 'me' ? 'YOU HAVE IT' : 'TAKEN · ' + sqName(f.carrier)) : f.pos.distanceTo(f.home) > 1 ? `DROPPED · ${Math.ceil(f.dropT)}` : 'HOME';
    h += `<span style="--c:${TEAM_CSS[f.team]}" class="${st === 'HOME' ? '' : 'hot'}"><em>${TEAM_NAME[f.team]} FLAG</em><b>${st}</b></span>`; }
  sqArrow();
  if (SQ.pResp > 0) h += `<span class="resp"><em>RESPAWN</em><b>${Math.ceil(SQ.pResp)}</b></span>`;
  if (el.innerHTML !== h) el.innerHTML = h;
}
// --- every frame ---
function updateSquad(dt) {
  if (!TM()) { if (SQ.units.length || SQ.flags.length) sqClear(); return; }
  const A = sqActors();
  SQ.pProt = Math.max(0, SQ.pProt - dt);
  if (match.state === 'playing') {
    if (SQ.pResp > 0 && (SQ.pResp -= dt) <= 0) { SQ.pResp = 0; sqRespawnPlayer(); }
    if (sqHost()) {
      SQ.clock = Math.max(0, SQ.clock - dt); if (SQ.clock <= 0) sqCheckWin();
      for (const t of [0, 1]) SQ.knowT[t] -= dt;
      for (const u of SQ.units) {
        if (u.dead) { if ((u.respawn -= dt) <= 0) sqPlace(u, sqSpawnPoint(u.team, u.k + ((Math.random() * 5) | 0))); continue; }
        sqUnitUpdate(u, dt, A);
      }
      sqFlags(dt, A);
    } else SQ.clock = Math.max(0, SQ.clock - dt);
  }
  if (NET.on && NET.conn) sqNet(dt);
  // looks
  const cam = camera.position; camera.updateMatrixWorld(); _sqPm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _sqFr.setFromProjectionMatrix(_sqPm);
  for (const u of SQ.units) {
    if (!sqHost()) sqGuestMove(u, dt);
    u.mesh.position.copy(u.pos);
    _sqSph.center.set(u.pos.x, u.pos.y + 1.1, u.pos.z); _sqSph.radius = 1.7; u.mesh.visible = _sqFr.intersectsSphere(_sqSph);
    const cd = cam.distanceTo(u.pos); sqLod(u, cd > 35 ? 2 : cd > 18 ? 1 : 0);
    if (u.death) { updateDeath(u.mesh, u.death, dt); continue; }
    u.mesh.rotation.set(0, u.yaw, 0);
    const far = cd > 45; u.skip = (u.skip || 0) + dt;
    if (u.mesh.visible && (!far || u.skip > 0.1)) { animateBody(u.mesh, u.anim, match.state === 'playing' ? u.vel : _zero3, u.skip, { aim: !!u.tgt || u.fireT > 0 }); u.skip = 0; }
    u.fireT = Math.max(0, u.fireT - dt);
    u.mark.visible = true; u.mark.position.set(u.pos.x, 2.55, u.pos.z);
  }
  if (SQ.mateMark) { SQ.mateMark.visible = !!(NET.on && NET.conn && MATE.mesh.visible && !MATE.death); SQ.mateMark.position.set(MATE.mesh.position.x, MATE.mesh.position.y + 2.55, MATE.mesh.position.z); }
  if (MATE.death && MATE.hp > 0) { MATE.death = null; resetPose(MATE.mesh); }
  sqFlagVisuals(dt);
  for (const e of SQ.feed) e.t -= dt; if (SQ.feed.length && SQ.feed[SQ.feed.length - 1].t <= 0) { SQ.feed.pop(); renderFeed(); }
  if (MAPS[curMap]?.big) { const px = player.pos.x, pz = player.pos.z; sun.position.set(px + 6, 30, pz + 4); sun.target.position.set(px, 0, pz); sun.target.updateMatrixWorld(); } // shadows follow you on the big map
  sqHud();
}
// --- online co-op ---
function sqNet(dt) {
  if (NET.host) {
    if (SQ.mateDmg > 0.5) { netSend({ t: 'qh', d: Math.round(SQ.mateDmg), by: SQ.mateBy }); SQ.mateDmg = 0; }
    if ((SQ.sendT -= dt) > 0) return; SQ.sendT = 0.1;
    const code = (c) => c === 'me' ? 'h' : c === 'mate' ? 'g' : c ? c.id : 0;
    netSend({ t: 'q', u: SQ.units.map((u) => [u.id, Math.round(u.pos.x * 10), Math.round(u.pos.z * 10), Math.round(u.yaw * 100), Math.round(u.hp), (u.dead ? 1 : 0) | (u.fireT > 0 ? 2 : 0), u.tgt ? code(u.tgt.key) : 0, Math.round(u.vel.x * 10), Math.round(u.vel.z * 10)]),
      s: SQ.score, c: Math.round(SQ.clock), f: SQ.flags.map((f) => [code(f.carrier), Math.round(f.pos.x * 10), Math.round(f.pos.z * 10), Math.round(f.dropT), f.live ? 1 : 0]), r: Math.round((SQ.rushT || 0) * 10), rn: SQ.rushN || 0, rc: sqRush() ? [SQ.rushCaps.get('me') || 0, SQ.rushCaps.get('mate') || 0, Math.max(0, ...[...SQ.rushCaps].filter(([k]) => k !== 'me' && k !== 'mate').map(([, v]) => v))] : 0 });
  } else {
    if ((SQ.sendT -= dt) > 0) return; SQ.sendT = 0.1;
    const list = Object.entries(SQ.qd).map(([id, [d, h]]) => [+id, Math.round(d), h]); if (list.length) { netSend({ t: 'qd', u: list }); SQ.qd = {}; }
  }
}
function sqGuestSnap(d) {
  if (!TM() || NET.host) return;
  const dec = (c) => c === 'h' ? 'mate' : c === 'g' ? 'me' : SQ.units.find((u) => u.id === c) || null;
  for (const r of d.u || []) {
    const u = SQ.units.find((x) => x.id === r[0]); if (!u) continue;
    u.net = { x: r[1] / 10, z: r[2] / 10, y: r[3] / 100 }; u.vel.set(netNum(r[7]) / 10, 0, netNum(r[8]) / 10);
    if (!(SQ.qd[u.id])) u.hp = netNum(r[4], u.hp);
    const dead = !!(r[5] & 1);
    if (dead && !u.dead) { u.dead = true; u.death = startDeath(u.mesh, u.yaw); u.mark.visible = false; }
    else if (!dead && u.dead) { if (u.death) leaveCorpse(u.mesh); u.dead = false; u.death = null; resetPose(u.mesh); u.pos.set(u.net.x, 0, u.net.z); }
    u.gfire = !!(r[5] & 2); u.gtgt = r[6] ? dec(r[6]) : null;
  }
  if (Array.isArray(d.s)) { SQ.score = [netNum(d.s[0]), netNum(d.s[1])]; }
  SQ.clock = netNum(d.c, SQ.clock);
  (d.f || []).forEach((r, i) => { const f = SQ.flags[i]; if (!f) return; f.carrier = r[0] ? dec(r[0]) : null; f.pos.set(r[1] / 10, 0, r[2] / 10); f.dropT = netNum(r[3]); if (f.team === 2) f.live = !!r[4]; });
  if (sqRush()) { SQ.rushT = netNum(d.r, SQ.rushT * 10) / 10; SQ.rushN = netNum(d.rn, SQ.rushN); if (Array.isArray(d.rc)) SQ.score = [netNum(d.rc[1]), Math.max(netNum(d.rc[0]), netNum(d.rc[2]))]; }
}
function sqGuestMove(u, dt) {
  if (!u.net) return;
  const tx = u.net.x, tz = u.net.z; if (Math.hypot(tx - u.pos.x, tz - u.pos.z) > 4) u.pos.set(tx, 0, tz); else { u.pos.x += (tx - u.pos.x) * Math.min(1, dt * 12); u.pos.z += (tz - u.pos.z) * Math.min(1, dt * 12); }
  let dy = u.net.y - u.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); u.yaw += dy * Math.min(1, dt * 14);
  if (u.gfire && !u.dead && u.gtgt && (u.gcd = (u.gcd || 0) - dt) <= 0) { // the host says this bot is shooting: show it
    u.gcd = 0.2 + Math.random() * 0.1; u.anim.kick = 1; u.fireT = 0.25;
    const tp = u.gtgt === 'me' ? player.pos : u.gtgt === 'mate' ? MATE.mesh.position : u.gtgt.pos, m = sqMuzzle(u), end = sqEye(tp, 1.3).add(new THREE.Vector3((Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 1.2));
    const cd = camera.position.distanceTo(m); if (cd < 75) tracer(m, end, u.team === 0 ? 0x20e3b2 : 0xff5ac8); if (cd < 70) sfx('shot', Math.max(0.06, 0.75 - cd / 80));
  }
}
function sqOnNet(d) { // team-mode messages (both sides); returns true if handled
  switch (d.t) {
    case 'qr': if (!NET.host) { NET.qroster = d.u; if (TM()) sqApplyRoster(d.u); } return true;
    case 'q': sqGuestSnap(d); return true;
    case 'qh': if (!NET.host && TM() && match.state === 'playing' && player.hp > 0 && !(SQ.pProt > 0)) { const by = SQ.units.find((u) => u.id === d.by); SQ.lastBy = by || null; hurtPlayer(Math.min(200, Math.max(0, netNum(d.d))), (by ? by.pos : player.pos).clone(), false); } return true;
    case 'qd': if (NET.host && TM()) for (const r of d.u || []) { const u = SQ.units.find((x) => x.id === r[0]); if (u && u.team === 1) sqDamageUnit(u, Math.min(400, Math.max(0, netNum(r[1]))), !!r[2], 'mate'); } return true;
    case 'qk': if (!TM()) return true; MATE.death = startDeath(MATE.mesh, MATE.yaw); MATE.hp = 0; if (NET.host) sqMateDied(netNum(d.by, -1)); return true;
    case 'qe': if (!NET.host) { SQ.feed.unshift({ a: netClean(d.a), at: d.at ? 1 : 0, b: netClean(d.b), bt: d.bt ? 1 : 0, t: 5 }); SQ.feed.length = Math.min(SQ.feed.length, 4); renderFeed(); } return true;
    case 'qb': if (!NET.host && TM()) { banner(netClean(d.b, 60), netClean(d.s, 60)); if (MODE_LINES.has(d.w)) wardenSay(d.w, { urgent: d.w !== 'mo_taken' && d.w !== 'mo_captured' }); setTimeout(() => { if (TM() && match.state === 'playing') banner(''); }, 1600); } return true;
    case 'qend': if (!NET.host && TM()) { if (!sqRush()) SQ.score = [netNum(d.s?.[0]), netNum(d.s?.[1])]; const gw = d.g === 0 || d.g === 1 || d.g === -1 ? d.g : null; sqEnd(gw !== null ? gw : netNum(d.w, -1), MODE_LINES.has(d.l) ? d.l : null); } return true;
  }
  return false;
}
// --- hit tests for your weapons (only the enemy team can be hit) ---
function squadRay(o, d, maxT) {
  const h2 = d.x * d.x + d.z * d.z; if (h2 < 1e-6) return null; let best = null;
  for (const u of SQ.units) {
    if (u.dead || u.team === 0) continue;
    const t = ((u.pos.x - o.x) * d.x + (u.pos.z - o.z) * d.z) / h2; if (t < 0 || t > maxT || (best && t > best.t)) continue;
    const p = o.clone().addScaledVector(d, t); if (Math.hypot(p.x - u.pos.x, p.z - u.pos.z) > 0.5 || p.y < u.pos.y || p.y > u.pos.y + 2.25) continue;
    best = { t, point: p, head: p.y - u.pos.y > 1.72, unit: u };
  }
  return best;
}
function squadSweep(o, step, hitR) {
  const len2 = step.lengthSq(); let best = null;
  for (const u of SQ.units) { if (u.dead || u.team === 0) continue;
    const c = new THREE.Vector3(u.pos.x, Math.max(u.pos.y + 0.3, Math.min(u.pos.y + 1.9, o.y)), u.pos.z), k = len2 > 1e-8 ? Math.max(0, Math.min(1, c.clone().sub(o).dot(step) / len2)) : 1, q = o.clone().addScaledVector(step, k);
    const dd = Math.hypot(q.x - u.pos.x, q.z - u.pos.z); if (dd < 0.45 + hitR * 0.5 && q.y > u.pos.y - 0.1 && q.y < u.pos.y + 2.3 && (!best || k < best.k)) best = { k, point: q, head: q.y - u.pos.y > 1.72 }; }
  return best;
}
function squadNearest(p, maxD = Infinity) { let b = null, bd = maxD; for (const u of SQ.units) { if (u.dead || u.team === 0) continue; const d = Math.hypot(u.pos.x - p.x, u.pos.z - p.z) + Math.max(0, Math.abs(p.y - (u.pos.y + 1.1)) - 1.1); if (d < bd) { bd = d; b = u; } } return b; }
function squadSplash(point, radius, maxDmg, dir) {
  let any = false; const src = point.clone().setY(Math.max(point.y, 0.3));
  for (const u of [...SQ.units]) { if (u.dead || u.team === 0) continue; const c = sqEye(u.pos, 1.1), d = c.distanceTo(point); if (d > radius || blocked(src, c)) continue; any = true; squadDamage(u, maxDmg * (1 - 0.6 * d / radius), false, c, dir); }
  return any;
}
function squadAssist(dir, maxAng) {
  const o = aimOrigin(dir); let best = null, ba = maxAng;
  for (const u of SQ.units) { if (u.dead || u.team === 0) continue; for (const y of [1.25, 1.85]) { const to = new THREE.Vector3(u.pos.x, u.pos.y + y, u.pos.z).sub(o), d = to.length(); if (d > 70) continue; const a = dir.angleTo(to.clone().normalize()); if (a < ba && !blocked(o, o.clone().addScaledVector(to, (d - 0.4) / d))) { ba = a; best = to; } } }
  return best ? dir.clone().lerp(best.normalize(), 0.75).normalize() : dir;
}
function squadZone(z, dt) { // your acid / fire puddles burn enemy bots too
  if ((z.utick = (z.utick || 0) - dt) > 0) return; z.utick = 0.5;
  for (const u of SQ.units) if (!u.dead && u.team === 1 && (u.pos.x - z.x) ** 2 + (u.pos.z - z.z) ** 2 < z.r * z.r) squadDamage(u, z.dps * 0.5, false, sqEye(u.pos, 0.3), _UP);
}
function tick() {
  if (TRAIN) return; // training: the trainer calls step() itself, as fast as it can
  step(Math.min(0.05, clock.getDelta()));
  renderer.render(scene, camera);
  camera.position.sub(_shk);
  requestAnimationFrame(tick);
}
function step(dt) { // one frame of game logic (everything but drawing)
  if (hitStop > 0) { hitStop -= dt; dt *= 0.06; } // freeze-frame on heavy hits
  if (paused && !NET.on) { /* frozen (online the match keeps running) */ } else if (match.state !== 'menu') {
    if (lobbyRig) lobbyRig.visible = false;
    if (match.state === 'countdown') {
      match.timer -= dt;
      while (match.intro?.length && match.timer <= match.intro[0].t) {
        const e = match.intro.shift();
        if (e.say) say(e.say, { urgent: true });
        if (e.fn && match.fn) { wardenPlay(match.fn); match.announced = true; }
        if (e.b === 'YOU' || e.b === rival.name) { /* fighter intro */ }
        if (e.b !== undefined) banner(e.b, e.sub);
        if (e.hype) hype(e.hype);
        if (e.team) hype(0.9, e.team);
      }
      if (!match.announced && match.round === 1) { // the Warden opens the match once, and is done before the fight starts
        const mo = MODE_OPENER[match.mode], fits = (k, pad) => clipBuf[k] && match.timer > clipBuf[k].duration + pad;
        const id = mo ? (fits(mo, 0.3) ? mo : null) : fits('ms_start1', 0.6) ? 'ms_start1' : fits('ms_start2', 0.4) ? 'ms_start2' : null; // never the 1v1 opener in a team or drone mode
        if (id) { match.announced = true; wardenSay(id, { urgent: true, start: true }); } else if (match.timer < 2.8) match.announced = true; // too late (voice still loading): skip it
      }
      if (match.timer <= 3) banner(match.timer > 0 ? String(Math.ceil(match.timer)) : '');
      if (match.timer <= 0) { if (caster.playing) { try { clipSrc?.stop(); } catch (e) { /* done */ } caster.playing = false; } match.state = 'playing'; banner(''); say('fight', { urgent: true }); hype(0.6); }
    } else if (match.state === 'roundEnd') {
      match.timer -= dt;
      if (match.timer <= 0 && !(NET.on && !NET.host)) { match.round++; banner(''); resetRound(); if (NET.on) netSend({ t: 'round', n: match.round, h: match.you, g: match.bot }); } // online: the host starts each round
    } else if (match.state === 'matchEnd') {
      match.timer -= dt;
      if (match.timer <= 0 && !match.post) showPostMatch();
    }
    updatePlayer(dt);
    updateBot(dt); netTick(dt); updateMate(dt);
    if (!paused || NET.on) { updateProjs(dt); updateNades(dt); updateBroadcast(dt); updateSwarm(dt); updateStims(dt); updateSquad(dt); othersSteps(dt); }
    updateHud();
  } else {
    // menu / lobby: fixed shot of one corner of the yard, your convict standing in the middle, idling
    viewGun.visible = false;
    const c = LOBBY_SPOT, toC = new THREE.Vector3(-c.x, 0, -c.z).normalize();
    playerMesh.visible = true; playerMesh.position.set(c.x, 0, c.z); playerMesh.scale.set(1, 1, 1);
    playerMesh.rotation.set(0, Math.atan2(toC.x, toC.z), 0);
    playerMesh.position.y += animateBody(playerMesh, lobbyAnim, _zeroV, dt, { aim: false });
    if (!RIG.done) { playerMesh.visible = false; if (lobbyRig) lobbyRig.visible = false; } // hide the placeholder body until the real models load
    if (RIG.ready) { // rigged convict stands in for the procedural one in the lobby
      const key = fighterId + '|' + (weaponId || '') + '|' + (fighterId === 'custom' ? JSON.stringify(custom) : '');
      if (key !== lobbyRigKey) { rigDispose(lobbyRig); lobbyRig = makeRig(F(), { weapon: W().model, clip: 'Idle' }); lobbyRigKey = key; if (lobbyRig) scene.add(lobbyRig); }
      if (lobbyRig) { lobbyRig.visible = true; playerMesh.visible = false; lobbyRig.position.set(c.x, 0, c.z); lobbyRig.rotation.set(0, Math.atan2(toC.x, toC.z) + 0.35, 0); rigUpdate(lobbyRig, dt); }
    }
    camera.position.set(c.x + toC.x * 4.6, 1.55, c.z + toC.z * 4.6); camera.lookAt(c.x, 1.15, c.z);
    if (camera.fov !== 50) { camera.fov = 50; camera.updateProjectionMatrix(); }
  }
  hitTimer -= dt; if (hitTimer <= 0) $('hitmarker').style.opacity = 0;
  updateFx(dt); updateDoors(dt);
  updateWardenFeed(dt);
  if (!paused) { updateCrowd(dt); updateMC(dt); updateWardenMatch(dt); updateStadium(dt); updateDark(dt); updateBlock(dt); updateDrones(dt); }
  updateBotBar();
  shake = Math.max(0, shake - dt * 1.6); // screen shake: offset only for this frame's render
  _shk.set((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, 0).applyQuaternion(camera.quaternion); camera.position.add(_shk); if (TRAIN) camera.position.sub(_shk);
  if (!TRAIN) perfFrame(dt);
}
resetRound(); match.state = 'menu'; showRecord();
tick();

// Debug/test hook
window.__dustline = { sqEnd: (w) => sqEnd(w), SQL, step: (dt) => step(dt), useLearner, TRAIN, seesFrom, pm: () => playerMesh, AIM_POSE, corpses, BOT_STYLES, GUN_STYLE, pickBotStyle, styledDiff, setMap, MAPS, mapReg, curMap: () => curMap, rollRival, rival, hurtPlayer, GG, RIG, makeRig, lobbyRig: () => lobbyRig, crModelRef: () => cr.model, botMesh, playerMesh, animateBody, throwNade: () => throwNade(), nadesList: () => nades, setNade: (i) => setNade(i), launchNade: (...a) => launchNade(...a), blocked, PERF: null, colliders, groundAt, updatePlayer, keys, STRUCTS, waypoints, botMoveTo, renderer, makeRival, FIGHTERS, warden, wardenSay, stadium, THREE, camera, scene, player, bot, match, startMatch, touch, stats, endRound, setBoard, killBot, clipBuf, updateBot, setFighter, setWeapon, openLoadout, selectGear, openModes, pickMode, dark, openCreator, custom, crChanged, customFighter, projs, fireWeapon, smokes, zones, guns: () => guns, gl, WEAPONS, GEAR, GEAR_ORDER, AUTO_GUNS, wid, mlogLoad: () => mlogLoad(), leaveMatch, glOpen, ed: () => ed, edSet: (k, h) => edSet(k, h), edApply: () => edApply(), roster: () => roster, nadeOrder: () => NADE_ORDER, QFIT, QH, slideOrCrouch: () => slideOrCrouch(), jump: () => jump(), setPaused: (v) => setPaused(v), MOVE, wallNear, ledgeAhead, swarm, droneDamage, swarmRay, loadHS, useStim: () => useStim(), updateStims: (dt) => updateStims(dt), STIM: () => STIM, damageBot: (...a) => damageBot(...a), deathTv: (v) => deathTv(v), setSight: (w, id) => setSight(w, id), sightOf: (w) => sightOf(w), applyLoadout: () => applyLoadout(), openSlots: () => openSlots(), sl: () => sl, renderSlots: () => renderSlots(), viewGun, WARD, randomizeBuild: () => randomizeBuild(), swapWeapon: (t) => swapWeapon(t), meleeAttack: () => meleeAttack(), setSidearm: (i) => setSidearm(i), setMelee: (i) => setMelee(i), sidearm: () => sidearmId, MELEE, playerAimPoint: () => playerAimPoint(), tracer: (a, b, c) => tracer(a, b, c), fxList: () => fx };
Object.assign(window.__dustline, { SQ, updateSquad: (dt) => updateSquad(dt), sqPath: (a, b) => sqPath(a, b), sqLOS: (a, b) => sqLOS(a, b), sqStart: () => sqStart(), squadDamage: (...a) => squadDamage(...a) }); // team modes test hook

// ---------- LOBBY HUB: tabs, convict on a slow turntable, mode + rival level, PLAY ----------
const lb = { rdr: null, scene: null, cam: null, mesh: null, key: '', raf: 0 };
function lbInit() {
  const cv = $('lbModel');
  lb.rdr = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true }); lb.rdr.setPixelRatio(Math.min(2, devicePixelRatio)); lb.rdr.setSize(360, 440, false);
  lb.scene = new THREE.Scene(); lb.scene.add(new THREE.AmbientLight(0xffffff, 0.75));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(1.2, 2.5, 2.5); lb.scene.add(key);
  const rim = new THREE.DirectionalLight(0xff2e55, 2.4); rim.position.set(-2, 1.8, -2); lb.scene.add(rim);
  const rim2 = new THREE.DirectionalLight(0x7a5cff, 1.6); rim2.position.set(2, 1.2, -2); lb.scene.add(rim2);
  lb.cam = new THREE.PerspectiveCamera(26, 360 / 440, 0.1, 30); lb.cam.position.set(0, 1.15, 5.2); lb.cam.lookAt(0, 1.0, 0);
}
function lbRefresh() {
  const f = F(), m = MODES[modeId], w = WEAPONS[wid()];
  { const sel = $('lbMap'); if (sel) { // the big map is only offered in the team modes (which can use every map)
    for (const id of ['district', 'expressway']) { let o = sel.querySelector(`option[value="${id}"]`); if (!o) { o = document.createElement('option'); o.value = id; o.textContent = MAPS[id].name + (MAPS[id].rush ? ' (SPEED)' : ' (BIG)'); sel.appendChild(o); }
      o.hidden = o.disabled = !m.team; } let p = 'random'; try { p = localStorage.getItem('deadair.mapPick') || 'random'; } catch (e) { /* storage unavailable */ }
    sel.value = MAPS[p] && (m.team || !MAPS[p].big) ? p : 'random'; sel.disabled = false; } }
  $('lbName').textContent = f.name; $('lbKind').textContent = ` ${f.kind.toUpperCase()} · ${f.crime || ''}`; $('lbTag').textContent = `INMATE #${f.inmate}`;
  $('lbModeCount').textContent = Object.keys(MODES).length; $('lbModeName').textContent = m.name; $('lbModeTag').textContent = m.tag; $('lbModePips').innerHTML = Object.keys(MODES).map((id) => `<i class="${id === modeId ? 'on' : ''}"></i>`).join(''); $('lbModeBtn').style.setProperty('--mc', m.color);
  $('lbWpn').textContent = `WEAPON: ${w.name} · ${typeof nadesReady !== 'undefined' && nadesReady ? NADES[nadeId].name : ''} ✎`;
  document.querySelectorAll('#lbDiff button').forEach((b) => b.classList.toggle('on', b.dataset.d === diffId));
  const key = fighterId + '|' + wid() + '|' + JSON.stringify(fighterId === 'custom' ? custom : '');
  if (false && key !== lb.key) {
    lb.key = key;
    if (lb.mesh) { lb.scene.remove(lb.mesh); lb.mesh.traverse((o) => o.geometry?.dispose?.()); }
    lb.mesh = makeRival({ ...f.look, kind: f.kind, extras: f.extras, weapon: w.model });
    lb.mesh.children[lb.mesh.children.length - 1].visible = false; lb.mesh.rotation.y = 0.4; lb.scene.add(lb.mesh);
  }
}
function lbTick() {
  cancelAnimationFrame(lb.raf); return; // the convict now stands in the real yard (see the menu camera)
  if (hud.menu.classList.contains('hidden') || !lb.rdr) return;
  if (lb.mesh) { lb.mesh.rotation.y = 0.4 + Math.sin(performance.now() / 2600) * 0.6; }
  lb.rdr.render(lb.scene, lb.cam);
  lb.raf = requestAnimationFrame(lbTick);
}
// ---------- CONVICT HUB: one screen for your convict (appearance, loadout, profile), a switcher and NEW CONVICT ----------
const hub = { on: false, sec: 'look', fresh: null };
function hubLoad(e) { // make a filed convict the active one
  Object.keys(custom).forEach((k) => delete custom[k]); Object.assign(custom, JSON.parse(JSON.stringify(e.c)));
  rosterSlot = e.id; saveCustom(); rosterStore();
  FIGHTERS.custom = customFighter(); fighterId = 'custom'; try { localStorage.setItem('dustline.fighter', 'custom'); } catch (x) { /* storage unavailable */ }
  setWeapon(e.w); if (NADES[e.n]) setNade(e.n); if (WEAPONS[e.s]?.side) setSidearm(e.s); if (MELEE[e.m]) setMelee(e.m);
}
function hubEnsure() { // the hub always works on one of your own filed convicts
  if (fighterId === 'custom' && roster.some((e) => e.id === rosterSlot)) return;
  if (fighterId === 'custom' && roster.length < ROSTER_MAX) { // an unsaved build: file it so nothing is lost
    const e = rosterNew(custom, wid()); roster.push(e); rosterSlot = e.id; rosterStore(); return;
  }
  const e = roster.find((x) => x.id === rosterSlot) || roster[0];
  if (e) hubLoad(e);
  else { const n = rosterNew(custom, wid()); roster.push(n); rosterSlot = n.id; rosterStore(); FIGHTERS.custom = customFighter(); setFighter('custom'); }
}
function hubSync() { // every edit lands on the selected convict right away
  if (hub.fresh || fighterId !== 'custom') return;
  const e = roster.find((x) => x.id === rosterSlot); if (!e) return;
  e.c = rosterNew(custom, e.w).c; e.w = wid(); e.t = Date.now(); rosterStore();
  if (hub.on) hubRender();
}
function hubRender() {
  $('hubCons').innerHTML = roster.map((e) => `<button type="button" class="hub-c ${e.id === rosterSlot ? 'on' : ''}" data-id="${e.id}" style="--k:${KIND_COLOR[e.c.kind]}" title="${e.c.name || 'NO-NAME'}"><img alt="" src="${rosterThumb(e)}"><span><b>${e.c.name || 'NO-NAME'}</b><small>${e.c.kind.toUpperCase()} · ${WEAPONS[e.w].name}</small></span></button>`).join('');
  $('hubCons').querySelectorAll('.hub-c').forEach((b) => b.onclick = () => {
    const e = roster.find((x) => x.id === b.dataset.id); if (!e || e.id === rosterSlot) return;
    uiSound('click'); hubLoad(e); hubOpen(hub.sec);
  });
  $('hubNew').disabled = roster.length >= ROSTER_MAX; $('hubNew').title = roster.length >= ROSTER_MAX ? 'Cellblock full: delete a convict first' : 'Create a new convict';
  $('hubCount').textContent = `${roster.length}/${ROSTER_MAX}`;
  document.querySelectorAll('#hub .hub-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.s === hub.sec));
}
function hubOpen(sec = hub.sec) {
  hub.sec = sec; hub.on = true; wakeAudio();
  document.body.classList.add('hub'); $('hub').classList.remove('hidden');
  hubEnsure();
  if (cr.open) closeCreator(); if (lo.open) closeLoadout(false); if (rs.open) closeRoster(); closeSlots();
  hud.menu.classList.add('hidden'); $('settings').classList.add('hidden');
  if (sec === 'look') openCreator();
  else if (sec === 'loadout') openSlots();
  else { openRoster(); renderProfile('c:' + rosterSlot, custom.name || 'NO-NAME'); }
  hubRender();
}
function hubClose() { closeSlots(); hub.on = false; document.body.classList.remove('hub'); $('hub').classList.add('hidden'); }
function hubAct(e, a) {
  if (!e) return;
  if (a === 'dup') {
    if (roster.length >= ROSTER_MAX) return; const d = rosterNew(e.c, e.w);
    d.c.name = (e.c.name || 'NO-NAME').slice(0, 11) + ' II'; d.c.inmate = String(1000 + Math.floor(Math.random() * 8999));
    roster.splice(roster.indexOf(e) + 1, 0, d); rosterStore(); uiSound('click'); hubLoad(d); hubOpen('profile'); rsFlash('DUPLICATE FILED'); return;
  }
  if (a === 'code') { const code = convictCode(e); $('rsCode').value = code; $('rsCode').select(); navigator.clipboard?.writeText(code).then(() => rsFlash('CONVICT CODE COPIED'), () => rsFlash('CODE READY // COPY IT BELOW')); uiSound('click'); return; }
  if (a === 'del') {
    if (roster.length < 2) return;
    if (rs.confirm !== e.id) { rs.confirm = e.id; uiSound('click'); renderProfile('c:' + e.id, e.c.name || 'NO-NAME'); clearTimeout(rs.ct); rs.ct = setTimeout(() => { rs.confirm = null; if (hub.on && hub.sec === 'profile') renderProfile('c:' + rosterSlot, custom.name || 'NO-NAME'); }, 3000); return; }
    const i = roster.indexOf(e); roster = roster.filter((x) => x !== e); rs.confirm = null; sfx('boom', 0.8); uiSound('static');
    hubLoad(roster[Math.max(0, i - 1)]); hubOpen('profile'); rsFlash('CONVICT DELETED');
  }
}
function hubNew() { // separate creation screen: the current convict is left untouched
  if (roster.length >= ROSTER_MAX) return;
  hub.fresh = { c: JSON.parse(JSON.stringify(custom)), slot: rosterSlot, w: weaponId, f: fighterId };
  if (cr.open) closeCreator(); if (lo.open) closeLoadout(false); if (rs.open) closeRoster();
  randomizeBuild(); custom.inmate = String(1000 + Math.floor(Math.random() * 8999));
  rosterSlot = null; fighterId = 'custom'; FIGHTERS.custom = customFighter(); applyLoadout();
  $('hub').classList.add('hidden'); document.body.classList.add('fresh'); cr.tab = 'build';
  $('crBack').textContent = '✕ CANCEL'; $('crNext').innerHTML = 'CREATE CONVICT <span>▶</span>';
  uiSound('scratch'); openCreator();
  setTimeout(() => { $('crName').focus(); $('crName').select(); }, 50);
}
function hubFreshEnd(keep, silent = false) {
  const fr = hub.fresh; if (!fr) return; hub.fresh = null;
  document.body.classList.remove('fresh'); $('crBack').textContent = '◀ BACK'; $('crNext').innerHTML = 'DONE <span>▶</span>';
  if (keep && roster.length < ROSTER_MAX) {
    fixCustom(); const e = rosterNew(custom, wid()); roster.push(e); rosterSlot = e.id; saveCustom(); rosterStore();
    uiSound('scratch'); wardenSay('rs_filed', { urgent: true });
  } else {
    Object.keys(custom).forEach((k) => delete custom[k]); Object.assign(custom, fr.c);
    rosterSlot = fr.slot; FIGHTERS.custom = customFighter(); fighterId = fr.f; saveCustom(); rosterStore(); setWeapon(fr.w);
    if (!silent) uiSound('click');
  }
  if (!silent) { closeCreator(); hubOpen('look'); }
}
// LOADOUT SLOTS: each slot holds one item of the selected convict's loadout
const sl = { open: false, slot: 'weapon', changed: {} };
const SLOT_DEFS = {
  weapon: { label: 'PRIMARY WEAPON', ids: () => GEAR_ORDER, cur: () => wid(), name: (id) => WEAPONS[id].name },
  nade: { label: 'THROWABLE', ids: () => NADE_ORDER, cur: () => nadeId, name: (id) => NADES[id].name },
  sight: { label: 'SIGHT', ids: () => SIGHT_ORDER, cur: () => sightOf(wid()), name: (id) => SIGHTS[id].name },
  side: { label: 'SIDEARM', ids: () => SIDE_ORDER, cur: () => sidearmId, name: (id) => WEAPONS[id].name },
  melee: { label: 'MELEE', ids: () => MELEE_ORDER, cur: () => meleeId, name: (id) => MELEE[id].name },
};
function openSlots() { sl.open = true; sl.changed = {}; $('slots').classList.remove('hidden'); renderSlots(); }
function closeSlots() { sl.open = false; $('slots').classList.add('hidden'); }
function slotEquip(slot, id) {
  const before = SLOT_DEFS[slot].cur(); if (before === id) return;
  if (slot === 'weapon') setWeapon(id); else if (slot === 'sight') { setSight(wid(), id); applyLoadout(); } else if (slot === 'side') setSidearm(id); else if (slot === 'melee') setMelee(id); else setNade(id);
  const e = fighterId === 'custom' && roster.find((x) => x.id === rosterSlot);
  if (e && slot !== 'sight') { if (slot === 'weapon') e.w = id; else if (slot === 'side') e.s = id; else if (slot === 'melee') e.m = id; else e.n = id; rosterStore(); }
  if (!sl.changed[slot]) sl.changed[slot] = before; if (sl.changed[slot] === id) delete sl.changed[slot];
  uiSound('click'); renderSlots(); if (hub.on) hubRender();
}
function meleeIcon(id) {
  const p = { pipe: '<rect x="10" y="10" width="4" height="16" transform="rotate(45 12 12)"/>', shiv: '<path d="M5 19l3-3 9-11 2 2-11 9-3 3z"/>', chain: '<path d="M4 18c4-1 3-5 7-6s3-5 7-6" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="3 2"/>', baton: '<rect x="10" y="3" width="4" height="15"/><rect x="9" y="3" width="6" height="4" fill="#2bf0ff"/>' }[id];
  return `<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor">${p}</svg>`;
}
function sightIcon(id) { // tiny reticle pictograms
  const p = { iron: '<path d="M4 16h5v-6h2v6h2v-6h2v6h5v2H4z"/>', dot: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.2"/>',
    holo: '<rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="1.2"/>',
    scope: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 3v7M12 14v7M3 12h7M14 12h7" stroke="currentColor" stroke-width="1.4"/>' }[id];
  return `<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor">${p}</svg>`;
}
function renderSlots() {
  const card = (slot) => {
    const d = SLOT_DEFS[slot], id = d.cur(), ch = sl.changed[slot];
    const icon = slot === 'weapon' || slot === 'side' ? svg(ICON[id]) : slot === 'sight' ? sightIcon(id) : slot === 'melee' ? meleeIcon(id) : `<i class="sl-dot" style="background:#${new THREE.Color(NADES[id].color).getHexString()}"></i>`;
    const sub = slot === 'weapon' || slot === 'side' ? `${WEAPONS[id].mag} ROUNDS · ${WEAPONS[id].reload} S RELOAD` : slot === 'sight' ? `ON ${WEAPONS[wid()].name}` : slot === 'melee' ? `${MELEE[id].dmg} DMG · ${MELEE[id].range} M` : NADES[id].desc;
    return `<button type="button" class="sl-slot ${sl.slot === slot ? 'on' : ''} ${ch ? 'changed' : ''}" data-slot="${slot}">
      <em>${d.label}</em><span class="sl-eq"><span class="sl-icon">${icon}</span><span><b>${d.name(id)}</b><small>${sub}</small></span></span>
      <span class="sl-state">${ch ? `CHANGED: ${d.name(ch)} → ${d.name(id)}` : 'EQUIPPED'}</span></button>`;
  };
  const d = SLOT_DEFS[sl.slot], cur = d.cur();
  $('slots').innerHTML = `<section class="sl-left"><h3>${custom.name || 'NO-NAME'} <span>// LOADOUT</span></h3><p class="sl-help">Pick a slot, then pick one item for it. The item goes straight into this convict's loadout.</p>${card('weapon')}${card('sight')}${card('side')}${card('melee')}${card('nade')}
      <button type="button" class="sl-done" id="slDone">DONE <span>▶</span></button></section>
    <section class="sl-right"><h4>CHOOSE ${d.label}</h4><div class="sl-grid">` +
    (sl.slot === 'side' ? SIDE_ORDER.map((id) => { const on = id === cur, W2 = WEAPONS[id];
      return `<button type="button" class="sl-opt ${on ? 'on' : ''}" data-id="${id}" style="--c:${CAT_COLOR[GEAR[id].cat]}"><span class="sl-icon">${svg(ICON[id])}</span><b>${W2.name}</b><small>MAG ${W2.mag} · RELOAD ${W2.reload} S · ${GEAR[id].proj[2]}</small><span class="sl-tag">${on ? '✓ HOLSTERED' : '+ HOLSTER'}</span></button>`; }) :
    sl.slot === 'melee' ? MELEE_ORDER.map((id) => { const on = id === cur, M = MELEE[id];
      return `<button type="button" class="sl-opt ${on ? 'on' : ''}" data-id="${id}" style="--c:#ffe03a"><span class="sl-icon">${meleeIcon(id)}</span><b>${M.name}</b><small>${M.desc} · ${M.dmg} DMG</small><span class="sl-tag">${on ? '✓ CARRIED' : '+ CARRY'}</span></button>`; }) :
    (sl.slot === 'sight' ? SIGHT_ORDER.map((id) => { const S = SIGHTS[id], on = id === cur, z = (70 / S.fov).toFixed(1);
      return `<button type="button" class="sl-opt ${on ? 'on' : ''}" data-id="${id}" style="--c:#7dfcff"><span class="sl-icon">${sightIcon(id)}</span><b>${S.name}</b><small>${S.desc} · ZOOM ${z}x</small><span class="sl-tag">${on ? '✓ MOUNTED' : '+ MOUNT'}</span></button>`; }) :
    (edOn() ? (sl.slot === 'weapon' ? edGear() : ED_ALL.n) : d.ids()).map((id) => {
      const key = (sl.slot === 'weapon' ? 'g:' : 'n:') + id;
      if (edOn() && edOff(key)) return `<button type="button" class="sl-opt ed-off" data-ed-restore="${key}"><b>↺ ${d.name(id)}</b><small>REMOVED · CLICK TO RESTORE</small></button>`;
      const on = id === cur, col = sl.slot === 'weapon' ? CAT_COLOR[GEAR[id].cat] : '#' + new THREE.Color(NADES[id].color).getHexString();
      const icon = sl.slot === 'weapon' ? svg(ICON[id]) : `<i class="sl-dot" style="background:${col}"></i>`;
      const sub = sl.slot === 'weapon' ? `${GEAR[id].cat} · MAG ${WEAPONS[id].mag} · RELOAD ${WEAPONS[id].reload} S` : NADES[id].desc;
      return `<button type="button" class="sl-opt ${on ? 'on' : ''}" data-id="${id}" style="--c:${col}"><span class="sl-icon">${icon}</span><b>${d.name(id)}</b><small>${sub}</small><span class="sl-tag">${on ? '✓ IN LOADOUT' : '+ ADD TO LOADOUT'}</span>${edOn() ? edX(key) : ''}</button>`;
    }))).join('') + `</div></section>`;
  $('slots').querySelectorAll('.sl-slot').forEach((b) => b.onclick = () => { sl.slot = b.dataset.slot; uiSound('click'); renderSlots(); });
  $('slots').querySelectorAll('.sl-opt:not(.ed-off)').forEach((b) => b.onclick = () => slotEquip(sl.slot, b.dataset.id));
  if (edOn()) edWire($('slots'));
  $('slDone').onclick = () => { uiSound('click'); lbOpen('lobby'); };
}
$('hubNew').onclick = hubNew;
$('openStats').onclick = () => { lbOpen('stats'); lbTab('settings'); };
$('stJson').onclick = () => mlogDownload('jsonl'); $('stCsv').onclick = () => mlogDownload('csv');
$('stBack').onclick = () => lbOpen('settings');

// Settings tabs (GENERAL / CONTROLS) + key bind editor
function stTab(t) {
  document.querySelectorAll('#stTabs [data-stab]').forEach((b) => b.classList.toggle('on', b.dataset.stab === t));
  document.querySelectorAll('#settings [data-pane]').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== t));
  if (t !== 'controls') kbCancel();
  if (t === 'controls') renderBinds();
}
document.querySelectorAll('#stTabs [data-stab]').forEach((b) => { b.onclick = () => stTab(b.dataset.stab); });
if (IS_TOUCH) $('stTabs').classList.add('hidden');
function ctlText() {
  const L = (a) => `<b>${bindLabel(a)}</b>`;
  $('ctlDesktop').innerHTML = `${L('fwd')} ${L('left')} ${L('back')} ${L('right')} move · <b>Mouse</b> aim · ${L('fire')} shoot · ${L('ads')} aim down sights<br>`
    + `${L('sprint')} sprint · ${L('crouch')} crouch (running: slide) · ${L('jump')} jump · ${L('reload')} reload · ${L('nade')} throw · ${L('stim')} stim · ${L('leanL')} / ${L('leanR')} lean · ${L('melee')} melee · ${L('primary')} / ${L('secondary')} or ${L('swap')} swap gun · ${L('view')} 1st/3rd person · ${L('board')} scoreboard · ${L('mute')} mute · <b>Esc</b> pause<br><i>Change keys in the CONTROLS tab.</i>`;
  document.querySelectorAll('[data-mute]').forEach((el) => { el.textContent = el.textContent.replace(/\(.*\)$/, '(' + keyName(binds.mute[0]) + ')'); });
}
function kbMsg(t, warn) { const m = $('kbMsg'); m.textContent = t || ''; m.classList.toggle('warn', !!warn); }
function renderBinds() {
  const list = $('kbList'); list.innerHTML = '';
  for (const [a, name] of BIND_DEFS) {
    const row = document.createElement('div'); row.className = 'kb-row';
    row.innerHTML = `<span>${name}</span>`;
    for (let i = 0; i < 2; i++) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'kb-key';
      const waiting = kb.wait && kb.wait.a === a && kb.wait.i === i;
      b.textContent = waiting ? 'PRESS A KEY…' : (binds[a][i] ? keyName(binds[a][i]) : '—');
      b.classList.toggle('wait', !!waiting); b.classList.toggle('empty', !binds[a][i] && !waiting);
      b.onclick = (ev) => { ev.stopPropagation(); kb.wait = { a, i }; kbMsg('Press a key or mouse button for ' + name + '. Esc cancels, Backspace clears.'); renderBinds(); };
      row.appendChild(b);
    }
    list.appendChild(row);
  }
  ctlText();
}
function kbCancel() { if (!kb.wait) return; kb.wait = null; renderBinds(); }
function kbSet(code) {
  const { a, i } = kb.wait; kb.wait = null;
  const name = BIND_DEFS.find((d) => d[0] === a)[1];
  if (code === null) { binds[a].splice(i, 1); kbMsg(name + ': slot cleared.'); }
  else {
    let note = '';
    for (const [o, oname] of BIND_DEFS) if (o !== a && binds[o].includes(code)) { binds[o] = binds[o].filter((c) => c !== code); note = ` ${keyName(code)} was on ${oname}, so ${oname} lost it${binds[o].length ? '' : ' and is now UNBOUND'}.`; }
    const cur = binds[a].filter((c) => c !== code);
    if (i < cur.length) cur[i] = code; else cur.push(code);
    binds[a] = cur.slice(0, 2);
    kbMsg(`${name} = ${bindLabel(a)}.${note}`, !!note);
  }
  for (const k in keys) keys[k] = false;
  saveBinds(); renderBinds(); updateHud();
}
const kbLive = () => { if (kb.wait && $('settings').classList.contains('hidden')) kb.wait = null; return !!kb.wait; };
addEventListener('keydown', (e) => {
  if (!kbLive()) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.code === 'Escape') { kbCancel(); kbMsg('Cancelled.'); return; }
  if (e.code === 'Backspace' || e.code === 'Delete') { kbSet(null); return; }
  kbSet(e.code);
}, true);
addEventListener('mousedown', (e) => {
  if (!kbLive()) return;
  if (e.target.closest && e.target.closest('#settings') == null && e.button === 0) { kbCancel(); kbMsg(''); return; }
  e.preventDefault(); e.stopImmediatePropagation(); kb.eat = true; setTimeout(() => { kb.eat = false; }, 400); kbSet('Mouse' + e.button);
}, true);
addEventListener('click', (e) => { if (kb.eat) { kb.eat = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true); // swallow the click that follows a mouse-button bind
$('kbReset').onclick = () => { for (const a in BIND_DEFAULT) binds[a] = BIND_DEFAULT[a].slice(); kb.wait = null; saveBinds(); renderBinds(); updateHud(); kbMsg('All keys reset to defaults.'); };
ctlText();

$('stClear').onclick = () => { if ($('stClear').dataset.c !== '1') { $('stClear').dataset.c = '1'; $('stClear').textContent = 'CONFIRM CLEAR?'; setTimeout(() => { $('stClear').dataset.c = ''; $('stClear').textContent = 'CLEAR LOG'; }, 3000); return; }
  try { localStorage.removeItem(MLOG_KEY); localStorage.removeItem(PICK_KEY); localStorage.removeItem(MAPVOTE_KEY); } catch (e) { /* storage unavailable */ } $('stClear').dataset.c = ''; $('stClear').textContent = 'CLEAR LOG'; renderStatsView(); };
document.querySelectorAll('#hub .hub-tabs button').forEach((b) => b.onclick = () => { uiSound('click'); hubOpen(b.dataset.s); lbTab(b.dataset.s === 'loadout' ? 'loadouts' : 'convict'); });
// one tab system: the bar is always on top, any tab jumps straight to any other, ✕ / Esc / BACK all return to the lobby
let lbCur = 'lobby';
function lbTab(t) { lbCur = t; document.querySelectorAll('#lbBar .lb-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t)); $('lbClose').hidden = t === 'lobby'; }
function lbCloseAll() {
  if (lo.browse) $('loadout').querySelector('.lo-head h2').innerHTML = 'DEAD AIR <span>//</span> PRISONER INTAKE';
  lo.browse = false; document.body.classList.remove('wbrowse');
  if (hub.fresh) hubFreshEnd(false, true);
  hubClose();
  if (cr.open) { saveCustom(); closeCreator(); }
  if (lo.open) closeLoadout(false);
  if (gl.open) glClose(false);
  if (rs.open) closeRoster();
  closeModes(); closeHS(); $('statsView').classList.add('hidden'); $('settings').classList.add('hidden');
}
function lbOpen(t) {
  if (match.state !== 'menu') return;
  uiSound('click'); wakeAudio(); lbCloseAll();
  if (t === 'weapons' || t === 'gunlab') { lo.browse = true; document.body.classList.add('wbrowse'); $('loadout').querySelector('.lo-head h2').innerHTML = 'GUN LAB <span>//</span> BUILD & TUNE'; openLoadout(); t = 'gunlab'; }
  else if (t === 'loadout' || t === 'loadouts') { hubOpen('loadout'); t = 'loadouts'; }
  else if (t === 'convict' || t === 'roster' || t === 'profile') { hubOpen(t === 'profile' ? t : 'look'); t = 'convict'; }
  else { showLobby(); if (t === 'settings') $('settings').classList.remove('hidden'); else if (t === 'scores') openHS(); else if (t === 'stats') { renderStatsView(); $('statsView').classList.remove('hidden'); } }
  lbTab(t);
}
function showLobby() {
  hubClose();
  ['creator', 'loadout'].forEach((id) => $(id).classList.add('hidden')); cr.open = false; lo.open = false;
  hud.menu.classList.remove('hidden'); lbTab('lobby'); lbRefresh();
}
document.querySelectorAll('#lbBar .lb-tabs button').forEach((b) => b.onclick = () => lbOpen(b.dataset.tab));
$('lbClose').onclick = () => lbOpen('lobby');
$('lbWpn').onclick = () => lbOpen('loadout');
$('lbModeBtn').onclick = () => { if ($('modePop').hidden) openModes(); else closeModes(); };
addEventListener('keydown', (e) => { if (e.code === 'Escape' && match.state === 'menu' && lbCur !== 'lobby' && !lo.open) { e.preventDefault(); lbOpen('lobby'); } });
$('playBot').onclick = () => {
  wakeAudio(); uiSound('scratch'); $('settings').classList.add('hidden');
  if (!warden.welcomed) { warden.welcomed = true; setTimeout(() => wardenSay('in_welcome', { urgent: true }), 900); }
  if (modeId === 'tourney') { tour.stage = 0; tour.beaten = []; tour.pts = 0; }
  lockPointer(); // while this click still counts as a user gesture
  channelSwitch(() => { cancelAnimationFrame(lb.raf); startMatch(diffId, modeId); }, true);
};
showLobby();

// ---------- PERFORMANCE: merge everything that never moves into one mesh per material ----------
// The yard is ~3,800 meshes; drawn one by one that is 2,000+ draw calls a frame. Static ones get baked together;
// the originals stay (on a hidden layer) so bullets and line-of-sight still hit them exactly as before.
const PERF = { merged: 0, calls: 0 };
const _snap = new Map();
const _matSnap = new Map();
const matState = (m) => `${m.color?.getHexString()}|${m.emissive?.getHexString()}|${m.emissiveIntensity}|${m.opacity}|${m.visible}|${m.map?.uuid}`;
const matSig = (m) => { const t = m.map; return [m.type, m.color?.getHexString(), m.emissive?.getHexString(), m.emissiveIntensity, m.transparent, m.opacity, m.side, m.depthWrite, m.blending, m.alphaTest, m.toneMapped, m.fog,
  m.gradientMap?.uuid, m.customProgramCacheKey?.(), t ? [t.source.uuid, t.repeat.x, t.repeat.y, t.offset.x, t.offset.y, t.rotation, t.wrapS, t.wrapT, t.center.x, t.center.y].join(',') : ''].join('|'); };
function snapStatic() { scene.updateMatrixWorld(true); scene.traverse((o) => { if (o.isMesh) { _snap.set(o, o.matrixWorld.clone()); if (!Array.isArray(o.material)) _matSnap.set(o.material, matState(o.material)); } }); }
function isDynamic(o) {
  for (let q = o; q; q = q.parent) if (q.userData.dynamic || q === camera || !q.visible) return true;
  return false;
}
function mergeStatic() {
  for (const r of Object.values(mapReg)) r.group.visible = true; // merge every map, each into its own group
  scene.updateMatrixWorld(true);
  const groups = new Map();
  const mapOf = (o) => { for (let q = o; q; q = q.parent) if (q.userData.mapId) return q.userData.mapId; return ''; };
  scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || o.layers.mask !== 1) return;
    const g = o.geometry, pos = g && g.attributes.position;
    if (!pos || pos.isInterleavedBufferAttribute || !g.attributes.normal || o.material.vertexColors || o.morphTargetInfluences) return;
    const was = _snap.get(o); if (!was || !was.equals(o.matrixWorld) || isDynamic(o)) return; // moved since load, or flagged
    const animated = _matSnap.get(o.material) !== matState(o.material); // material changed since load: keep it to itself
    const key = mapOf(o) + '#' + (animated ? o.material.uuid : matSig(o.material)) + (o.castShadow ? 'c' : '') + (o.receiveShadow ? 'r' : '');
    (groups.get(key) || groups.set(key, []).get(key)).push(o);
  });
  const nm = new THREE.Matrix3(), v = new THREE.Vector3();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    let nv = 0, ni = 0; const uv = list.every((o) => o.geometry.attributes.uv);
    for (const o of list) { nv += o.geometry.attributes.position.count; ni += o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count; }
    const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = uv ? new Float32Array(nv * 2) : null, I = new Uint32Array(ni);
    let vo = 0, io = 0;
    for (const o of list) {
      const g = o.geometry, pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv; nm.getNormalMatrix(o.matrixWorld);
      for (let i = 0; i < pa.count; i++) {
        v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld); P.set([v.x, v.y, v.z], (vo + i) * 3);
        v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize(); N.set([v.x, v.y, v.z], (vo + i) * 3);
        if (U) { U[(vo + i) * 2] = ua.getX(i); U[(vo + i) * 2 + 1] = ua.getY(i); }
      }
      if (g.index) for (let i = 0; i < g.index.count; i++) I[io++] = g.index.getX(i) + vo; else for (let i = 0; i < pa.count; i++) I[io++] = i + vo;
      vo += pa.count;
      o.layers.set(5); // stop drawing the original; raycasts still see it
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    if (U) geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
    geo.setIndex(new THREE.BufferAttribute(I, 1)); geo.computeBoundingSphere(); geo.computeBoundingBox();
    const m = new THREE.Mesh(geo, list[0].material); m.castShadow = list[0].castShadow; m.receiveShadow = list[0].receiveShadow;
    m.raycast = () => {}; m.matrixAutoUpdate = false; m.userData.merged = true; const mid = mapOf(list[0]); (mid ? mapReg[mid].group : scene).add(m);
    PERF.merged += list.length;
  }
  for (const [k, r] of Object.entries(mapReg)) r.group.visible = k === curMap;
}
// QUALITY: LOW / MEDIUM / HIGH (resolution, shadows, extra lights). Phones default to MEDIUM.
const QUALITY = { low: { pr: 0.75, shadows: false, lights: false }, medium: { pr: 1, shadows: true, lights: true }, high: { pr: 2, shadows: true, lights: true } };
let quality = 'high';
try { quality = localStorage.getItem('deadair.quality') || (IS_TOUCH ? 'medium' : 'high'); } catch (e) { /* storage unavailable */ }
const _extraLights = [];
function applyQuality(q) {
  quality = QUALITY[q] ? q : 'medium'; const Q = QUALITY[quality];
  renderer.setPixelRatio(Math.min(devicePixelRatio, Q.pr)); renderer.setSize(innerWidth, innerHeight, false);
  if (sun.castShadow !== Q.shadows) { sun.castShadow = Q.shadows; }
  if (!_extraLights.length) scene.traverse((o) => { if (o.isPointLight && o !== flash) _extraLights.push(o); });
  for (const l of _extraLights) l.visible = Q.lights;
  try { localStorage.setItem('deadair.quality', quality); } catch (e) { /* storage unavailable */ }
  const b = $('quality'); if (b) b.textContent = `GRAPHICS: ${quality.toUpperCase()}`;
}
$('quality').onclick = () => { applyQuality({ low: 'medium', medium: 'high', high: 'low' }[quality]); perfState.pr = null; uiSound('click'); };
// PERFORMANCE: dynamic resolution (drops render scale when the frame rate sags, raises it back when there is headroom),
// shadow map refreshed every 2nd frame (the world is static; only bodies move), optional FPS readout.
var perfState = { t: 0, n: 0, hi: 0, pr: null, fps: 0, auto: true, show: false, frame: 0 };
try { perfState.auto = localStorage.getItem('deadair.autores') !== 'off'; perfState.show = localStorage.getItem('deadair.fps') === 'on'; } catch (e) { /* storage unavailable */ }
renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
function perfFrame(dt) { // eslint-disable-line no-unused-vars
  if (!perfState) return; // tick() starts before this block has run
  perfState.frame++;
  { // LOBBY SHARPNESS: menus always render at the screen's full resolution; matches go back to the quality / auto-res level
    const inMenu = match.state === 'menu', want = inMenu ? Math.min(devicePixelRatio || 1, quality === 'low' ? 1.25 : 2) : (perfState.pr ?? Math.min(devicePixelRatio, QUALITY[quality].pr));
    if (inMenu !== perfState.menuSharp || Math.abs(renderer.getPixelRatio() - want) > 0.01 && inMenu) { perfState.menuSharp = inMenu; renderer.setPixelRatio(want); renderer.setSize(innerWidth, innerHeight, false); }
  }
  if (sun.castShadow && (perfState.frame % 2 === 0 || match.state === 'menu')) renderer.shadowMap.needsUpdate = true;
  const real = clock.elapsedTime; perfState.n++;
  if (perfState.t === 0) perfState.t = real;
  if (real - perfState.t < 1) return;
  perfState.fps = perfState.n / (real - perfState.t); perfState.t = real; perfState.n = 0;
  const el = $('fpsMeter'); if (el) { el.classList.toggle('hidden', !perfState.show); if (perfState.show) el.textContent = `${Math.round(perfState.fps)} FPS · ${Math.round(renderer.getPixelRatio() * 100)}%`; }
  if (!perfState.auto || match.state === 'menu' || document.hidden) return;
  const max = Math.min(devicePixelRatio, QUALITY[quality].pr), cur = perfState.pr ?? renderer.getPixelRatio();
  let next = cur;
  if (perfState.fps < 50 && cur > 0.6) { next = Math.max(0.6, cur - 0.15); perfState.hi = 0; }
  else if (perfState.fps > 58) { if (++perfState.hi >= 4 && cur < max) { next = Math.min(max, cur + 0.1); perfState.hi = 0; } }
  else perfState.hi = 0;
  if (Math.abs(next - cur) > 0.01) { perfState.pr = next; renderer.setPixelRatio(next); renderer.setSize(innerWidth, innerHeight, false); }
}
{
  const ar = $('autoRes'), fp = $('showFps');
  const show = () => { ar.textContent = 'AUTO RESOLUTION: ' + (perfState.auto ? 'ON' : 'OFF'); fp.textContent = 'FPS COUNTER: ' + (perfState.show ? 'ON' : 'OFF'); $('fpsMeter').classList.toggle('hidden', !perfState.show); };
  ar.onclick = () => { perfState.auto = !perfState.auto; if (!perfState.auto) { perfState.pr = null; applyQuality(quality); } try { localStorage.setItem('deadair.autores', perfState.auto ? 'on' : 'off'); } catch (e) { /* storage unavailable */ } uiSound('click'); show(); };
  fp.onclick = () => { perfState.show = !perfState.show; try { localStorage.setItem('deadair.fps', perfState.show ? 'on' : 'off'); } catch (e) { /* storage unavailable */ } uiSound('click'); show(); };
  show();
}
setTimeout(snapStatic, 300);
setTimeout(() => { mergeStatic(); applyQuality(quality); }, 1600);
window.__dustline.PERF = PERF;

// ---------- THROWABLES: salvaged grenades and smoke tins (G / Q, or NADE on phones) ----------
// Two per round (waves: +1 per convict dropped). Pick the type in LOADOUT. The rival carries its own and throws them too.
const NADES = {
  frag:    { name: 'SHIV FRAG', jp: '破片', desc: 'Tin-can frag. Bounces, 2 s fuse, big blast.', color: 0x8a8f5a, fuse: 2.0, bounce: 0.45 },
  whiteout:{ name: 'WHITEOUT', jp: '閃光', desc: 'One blinding white pop. Blinds anyone looking at it.', color: 0xe8e8f0, fuse: 1.4, bounce: 0.45 },
  shock:   { name: 'SPARK PLUG', jp: '電撃', desc: 'Shock charge. Stuns and slows everyone close by.', color: 0x2bf0ff, fuse: 1.6, bounce: 0.4 },
  molotov: { name: 'BOTTLE FIRE', jp: '火炎', desc: 'Breaks on impact. Fire pool blocks a lane for 5 s.', color: 0x9a5a2a, fuse: 0, bounce: 0 },
  smoke:   { name: 'SMOKE TIN', jp: '煙幕', desc: 'Thick smoke for 10 s. Nobody sees through it.', color: 0x8a7fb8, fuse: 1.2, bounce: 0.35 },
};
const NADE_ORDER = Object.keys(NADES), NADE_COUNT = 2, nades = [];
var nadesReady = true; // eslint-disable-line no-var -- read by updateHud before this point runs
let nadeId = 'frag';
try { if (NADES[localStorage.getItem('deadair.nade')]) nadeId = localStorage.getItem('deadair.nade'); } catch (e) { /* storage unavailable */ }
function setNade(id) { nadeId = NADES[id] ? id : 'frag'; try { localStorage.setItem('deadair.nade', nadeId); } catch (e) { /* storage unavailable */ } renderNadePick(); lbRefresh(); }
function renderNadePick() {
  if ($('loThrow')) $('loThrow').innerHTML = '<em>THROWABLES</em>' + NADE_ORDER.map((id) => `<span title="${NADES[id].desc}"><b>${NADES[id].name}</b> ${NADES[id].desc}</span>`).join('');
  const el = $('loNades'); if (!el) return;
  el.innerHTML = '<em>THROWABLE</em>' + NADE_ORDER.map((id) => `<button type="button" data-n="${id}" class="${id === nadeId ? 'on' : ''}" title="${NADES[id].desc}">${NADES[id].name}</button>`).join('');
  el.querySelectorAll('button').forEach((b) => b.onclick = () => { setNade(b.dataset.n); uiSound('click'); });
}
renderNadePick();
// ---------- EDITOR MODE (dev): hide customization options from the game; nothing is deleted, everything can be restored ----------
const ED_KEY = 'deadair.editor';
const ed = { on: false, hidden: new Set() };
try { const r = JSON.parse(localStorage.getItem(ED_KEY) || '{}'); ed.on = !!r.on; ed.hidden = new Set(Array.isArray(r.hidden) ? r.hidden : []); } catch (e) { /* storage unavailable */ }
const ED_ALL = { w: {}, m: {}, g: GEAR_ORDER.filter((id) => !id.startsWith('g_')), n: [...NADE_ORDER] };
for (const [s, w] of Object.entries(WARD)) ED_ALL.w[s] = [...w.opts];
for (const [s, m] of Object.entries(MODS)) ED_ALL.m[s] = [...m.opts];
const edGear = () => [...ED_ALL.g, ...guns.map((g) => g.id).filter((id) => WEAPONS[id])];
const edOff = (key) => ed.hidden.has(key);
function edStore() { try { localStorage.setItem(ED_KEY, JSON.stringify({ on: ed.on, hidden: [...ed.hidden] })); } catch (e) { /* storage unavailable */ } }
function edLabel(key) { // "HAIRSTYLE: TALL MOHAWK" etc.
  const [k, a, b] = key.split(':');
  if (k === 'w') { const o = (ED_ALL.w[a] || []).find((x) => x[0] === b); return [WARD[a]?.label || a, o ? o[1] : b]; }
  if (k === 'm') { const o = (ED_ALL.m[a] || []).find((x) => x[0] === b); return [MODS[a]?.label || a, o ? o[1] : b]; }
  if (k === 'g') return ['WEAPON', WEAPONS[a]?.name || a];
  if (k === 'n') return ['THROWABLE', NADES[a]?.name || a];
  return ['?', key];
}
function edCanHide(key) { // never leave a slot empty
  const [k, a, b] = key.split(':');
  if (k === 'w') return WARD[a].multi || WARD[a].opts.filter((o) => o[0] !== b).length >= 1;
  if (k === 'm') { const o = ED_ALL.m[a].find((x) => x[0] === b); return o[2].every((kind) => MODS[a].opts.some((x) => x[0] !== b && x[2].includes(kind))); }
  if (k === 'g') return GEAR_ORDER.filter((id) => id !== a).length >= 1;
  if (k === 'n') return NADE_ORDER.filter((id) => id !== a).length >= 1;
  return false;
}
function edApply() { // rebuild the visible option lists, then swap anything a convict was wearing that is now removed
  for (const s of Object.keys(ED_ALL.w)) WARD[s].opts = ED_ALL.w[s].filter((o) => !edOff(`w:${s}:${o[0]}`));
  for (const s of Object.keys(ED_ALL.m)) MODS[s].opts = ED_ALL.m[s].filter((o) => !edOff(`m:${s}:${o[0]}`));
  const g = edGear().filter((id) => !edOff('g:' + id)); GEAR_ORDER.length = 0; GEAR_ORDER.push(...g);
  const n = ED_ALL.n.filter((id) => !edOff('n:' + id)); NADE_ORDER.length = 0; NADE_ORDER.push(...n);
  let changed = false;
  const fixEntry = (c) => { const before = JSON.stringify(c); fixCustom(c); return before !== JSON.stringify(c); };
  for (const e of roster) {
    if (e.c && fixEntry(e.c)) changed = true;
    if (e.w && !GEAR_ORDER.includes(e.w)) { e.w = GEAR_ORDER[0]; changed = true; }
    if (e.n && !NADE_ORDER.includes(e.n)) { e.n = NADE_ORDER[0]; changed = true; }
  }
  if (changed) rosterStore();
  if (fixEntry(custom)) { FIGHTERS.custom = customFighter(); saveCustom(); if (fighterId === 'custom') applyLoadout(); }
  if (weaponId && !GEAR_ORDER.includes(weaponId) && !MODE().gungame) setWeapon(GEAR_ORDER[0]);
  if (!NADE_ORDER.includes(nadeId)) setNade(NADE_ORDER[0]);
}
function edSet(key, hide) {
  if (hide && !edCanHide(key)) { edMsg(`Can't remove ${edLabel(key)[1]}: it's the last option left.`); return; }
  if (hide) ed.hidden.add(key); else ed.hidden.delete(key);
  edStore(); edApply(); uiSound('click'); edRefresh();
  edMsg(hide ? `Removed ${edLabel(key)[1]}. Restore it any time.` : `Restored ${edLabel(key)[1]}.`);
}
function edMsg(t) { const el = $('edMsg'); if (el) el.textContent = t; }
function edRefresh() { // redraw whatever is open
  document.body.classList.toggle('editor', ed.on);
  $('edToggle').textContent = 'EDITOR MODE: ' + (ed.on ? 'ON' : 'OFF');
  const list = [...ed.hidden];
  $('edRemoved').classList.toggle('hidden', !ed.on && !list.length);
  $('edRemoved').innerHTML = `<h4>REMOVED ITEMS (${list.length})</h4>` + (list.length ? `<ul>${list.map((k) => { const [s, n] = edLabel(k); return `<li><span><small>${s}</small>${n}</span><button type="button" data-ed-restore="${k}">↺ RESTORE</button></li>`; }).join('')}</ul><button type="button" id="edAll">RESTORE ALL</button>` : `<p>Nothing removed yet. Turn on editor mode, then press ✕ on any option in the convict creator or the loadout picker.</p>`) + `<p id="edMsg"></p>`;
  $('edRemoved').querySelectorAll('[data-ed-restore]').forEach((b) => b.onclick = () => edSet(b.dataset.edRestore, false));
  if ($('edAll')) $('edAll').onclick = () => { ed.hidden.clear(); edStore(); edApply(); uiSound('click'); edRefresh(); edMsg('Everything restored.'); };
  if (cr.open) crRender();
  if (sl.open) renderSlots();
  if (lo.open) buildLoadoutList();
  renderNadePick(); lbRefresh();
}
function edWire(root) { // ✕ on a chip hides it, ↺ on a greyed chip restores it
  root.querySelectorAll('[data-ed-hide]').forEach((x) => x.onclick = (e) => { e.stopPropagation(); e.preventDefault(); edSet(x.dataset.edHide, true); });
  root.querySelectorAll('[data-ed-restore]').forEach((x) => x.onclick = (e) => { e.stopPropagation(); e.preventDefault(); edSet(x.dataset.edRestore, false); });
}
const edX = (key) => (ed.on ? `<span class="ed-x" data-ed-hide="${key}" title="Remove from the game">✕</span>` : '');
const edGhost = (key, label) => `<button type="button" class="cr-chip ed-off" data-ed-restore="${key}" title="Removed. Click to restore">↺ ${label}</button>`;
$('edToggle').onclick = () => { ed.on = !ed.on; edStore(); uiSound('click'); edRefresh(); };
addEventListener('keydown', (e) => { if (e.ctrlKey && e.shiftKey && e.code === 'KeyE') { e.preventDefault(); ed.on = !ed.on; edStore(); edRefresh(); } });
window.__edReady = true;
edApply(); edRefresh();
function nadeMesh(type) {
  const N = NADES[type], g = new THREE.Group();
  if (type === 'molotov') {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.22, 10), toon(N.color)); g.add(b);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 0.1, 8), toon(N.color)); neck.position.y = 0.15; g.add(neck);
    const rag = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 6), new THREE.MeshBasicMaterial({ color: 0xff8a1f })); rag.position.y = 0.25; g.add(rag);
  } else {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.2, 12), toon(N.color)); g.add(c); outline(c, 0.015);
    const tape = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.05, 12), toon(type === 'shock' ? 0x14101e : 0xffd400)); g.add(tape);
    const pin = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.012, 4, 10), toon(0xcfcfcf)); pin.position.y = 0.13; g.add(pin);
  }
  return g;
}
function launchNade(type, from, vel, byBot) {
  const m = nadeMesh(type); m.position.copy(from); scene.add(m);
  nades.push({ type, mesh: m, pos: from.clone(), vel, fuse: NADES[type].fuse || 4, byBot, spin: new THREE.Vector3(Math.random() * 8, Math.random() * 8, 0) });
  sfx('hop', 0.6);
}
const nadeVol = (p, r) => Math.max(0, 1 - camera.position.distanceTo(p) / r); // louder the closer it is to you
function throwNade() {
  if (RACE() || !canShoot() || player.hp <= 0 || !(player.nades > 0) || player.reload > 0 || match.state !== 'playing') return;
  player.nades--; updateHud(); if (match.mlog) match.mlog.nades[nadeId] = (match.mlog.nades[nadeId] || 0) + 1;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const from = new THREE.Vector3(player.pos.x, player.pos.y + player.eye - 0.1, player.pos.z).addScaledVector(dir, 0.5);
  const vel = dir.clone().multiplyScalar(17).add(new THREE.Vector3(0, 3.5, 0)).add(new THREE.Vector3(player.vel.x * 0.5, 0, player.vel.z * 0.5));
  if (nadeId !== 'molotov') sfx('pinPull', 1); launchNade(nadeId, from, vel, false); botHeard(player.pos);
  player.recoil = Math.max(player.recoil, 0.3);
}
function clearNades() { for (const n of nades) scene.remove(n.mesh); nades.length = 0; }
// ---------- STIM PACKS: carry 2 per round (waves / Drone Hunt: +1 per wave, max 3). H (or STIM on phones):
// a 0.5 s jab (walk speed, no shooting), then +50 HP over 2.5 s. The rival carries them too. ----------
function useStim() {
  if (match.state !== 'playing' || player.hp <= 0 || !(player.stims > 0) || player.stimJab > 0 || player.hp >= pMax() - 1) return;
  player.stims--; player.stimJab = STIM.jab; player.mouseDown = false; sfx('crank', 0.8); updateHud(); if (NET.on) netSend({ t: 'stim' });
  if (match.mlog) match.mlog.stims = (match.mlog.stims || 0) + 1;
}
function updateStims(dt) {
  if (match.state !== 'playing') { player.stimHeal = 0; bot.stimHeal = 0; return; }
  if (player.stimJab > 0 && (player.stimJab -= dt) <= 0) { player.stimHeal = STIM.over; boostRing(player.pos, 0x3aff7a); beatPop(`STIM +${STIM.heal}`); sfx('pon', 0.8); $('damage').style.boxShadow = 'inset 0 0 140px 30px rgba(40,255,120,.35)'; setTimeout(() => $('damage').style.boxShadow = 'inset 0 0 160px 40px rgba(40,255,120,0)', 220); }
  if (player.stimHeal > 0 && player.hp > 0) { const k = Math.min(dt, player.stimHeal); player.stimHeal -= k; player.hp = Math.min(pMax(), player.hp + STIM.heal * k / STIM.over); }
  // rival: jabs one when low and not under fire this instant
  if (!bot.dead && !MODE().drones && bot.stims > 0 && !(bot.stimHeal > 0) && bot.hp < MODE().hp * 0.38 && (bot.stimCd = (bot.stimCd || 0) - dt) <= 0) {
    bot.stims--; bot.stimHeal = STIM.over; bot.stimCd = 4; bot.stimJab = STIM.jab; boostRing(bot.pos, 0x3aff7a);
  }
  if (bot.stimHeal > 0 && !bot.dead) { const k = Math.min(dt, bot.stimHeal); bot.stimHeal -= k; bot.hp = Math.min(MODE().hp, bot.hp + STIM.heal * k / STIM.over); }
}
function updateNades(dt) {
  for (let i = nades.length - 1; i >= 0; i--) {
    const n = nades[i], N = NADES[n.type];
    n.vel.y -= 16 * dt;
    const step = n.vel.clone().multiplyScalar(dt), len = step.length();
    let impact = false;
    if (len > 1e-5) {
      _pr.set(n.pos, step.clone().normalize()); _pr.far = len + 0.1;
      const h = _pr.intersectObjects(solids, true)[0];
      if (h && h.face) {
        impact = true; nadeLanded(n); const nrm = h.face.normal.clone().transformDirection(h.object.matrixWorld);
        if (N.bounce) { const sp = n.vel.length(); n.vel.reflect(nrm).multiplyScalar(N.bounce); n.pos.copy(h.point).addScaledVector(nrm, 0.1); if (sp > 2.5) sfx('clang', 0.25); }
        else n.pos.copy(h.point).addScaledVector(nrm, 0.1);
      } else n.pos.add(step);
    }
    // direct hit on a body also counts as impact for the bottle
    if (!n.byBot && !bot.dead && Math.hypot(n.pos.x - bot.pos.x, n.pos.z - bot.pos.z) < 0.5 && n.pos.y > bot.pos.y && n.pos.y < bot.pos.y + 2) impact = true;
    if (!n.byBot && SW() && swarmNearest(n.pos, 0.25)) impact = true;
    if (n.byBot && Math.hypot(n.pos.x - player.pos.x, n.pos.z - player.pos.z) < 0.5 && n.pos.y > player.pos.y && n.pos.y < player.pos.y + 2) impact = true;
    const g = groundAt(n.pos.x, n.pos.z, n.pos.y + 0.05, 0.1, 0.3);
    if (n.pos.y < g + 0.09) { n.pos.y = g + 0.09; impact = true; nadeLanded(n); if (N.bounce) { if (n.vel.y < -1.2) sfx('clang', 0.2); n.vel.y = Math.abs(n.vel.y) * N.bounce; n.vel.x *= 0.7; n.vel.z *= 0.7; } }
    n.mesh.position.copy(n.pos); n.mesh.rotation.x += n.spin.x * dt; n.mesh.rotation.z += n.spin.y * dt;
    n.fuse -= dt;
    if ((N.fuse === 0 && impact) || (N.fuse > 0 && n.fuse <= 0) || n.pos.y < -5) { detonate(n); scene.remove(n.mesh); nades.splice(i, 1); }
  }
}
function nadeLanded(n) { // first touch down: a loud clunk you can't miss when it is near you (bounces after that just clang)
  if (n.landed || n.type === 'molotov') return; n.landed = true;
  const v = nadeVol(n.pos, 28); if (v > 0) sfx('nadeLand', 0.3 + 1.2 * v * v);
}
function hurtPlayer(dmg, from, big) {
  if (NET.proxy) { player.hp -= dmg; return; } // co-op: the enemy hit the friend
  if (player.hp <= 0 || match.state !== 'playing') return;
  dmg *= (F().kind === 'Robot' ? 0.85 : 1);
  const vestFull = dmg; dmg = vestSoak(player, dmg, null); if (dmg <= 0) { stats.bot.dmg += vestFull; hitDir(from, big); sfx('hurt', 0.4); return; } // ARMOR VEST soaks first
  player.hp -= dmg; player.hurtT = 0; hitDir(from, big); hurtFlash(big); sfx('hurt'); addShake(big ? 0.2 : 0.1);
  stats.bot.dmg += dmg;
  if (player.hp <= 0) { player.hp = 0; stats.bot.kills++; endRound(false); }
  updateHud();
}
function looksAt(eye, fwd, p) { const to = p.clone().sub(eye); const d = to.length(); return d < 16 && to.normalize().dot(fwd) > 0.3 && !blocked(eye, p); }
function detonate(n) {
  const p = n.pos.clone(), dir = new THREE.Vector3(0, 1, 0), pc = playerAimPoint();
  const pl = (r) => player.hp > 0 && pc.distanceTo(p) < r && !blocked(p.clone().setY(Math.max(p.y, 0.3)), pc);
  if (n.type === 'frag') {
    blastFx(p, 1); dustPuff(p, 10, 0.35); sfx('nadeBlast', Math.max(0.35, 1.3 - camera.position.distanceTo(p) / 45)); addShake(Math.max(0.08, 0.45 - camera.position.distanceTo(p) / 30));
    if (n.byBot) { if (pl(5.5)) hurtPlayer(90 * (1 - 0.6 * pc.distanceTo(p) / 5.5), p, true); }
    else { splash(p, 5.5, 90, dir); if (pl(5.5)) hurtPlayer(45 * (1 - 0.6 * pc.distanceTo(p) / 5.5), p, false); }
  } else if (n.type === 'whiteout') {
    starBurst(p.clone().setY(Math.max(0.6, p.y)), 0xffffff, 1.3); sfx('flash', 1.2);
    const bEye = botEye(), bFwd = new THREE.Vector3(Math.sin(bot.yaw), 0, Math.cos(bot.yaw));
    if (!bot.dead && (n.byBot ? false : looksAt(bEye, bFwd, p) || bEye.distanceTo(p) < 4)) { bot.blind = Math.max(bot.blind, 2.4); bot.seeTime = 0; hype(0.45, 'mint'); }
    const eye = camera.position.clone(), fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    if (player.hp > 0 && (looksAt(eye, fwd, p) || eye.distanceTo(p) < 3.5)) { // one white pop, then a slow fade (no strobing)
      const k = Math.min(1, 1.2 - eye.distanceTo(p) / 16), el = $('flashFx');
      el.style.transition = 'none'; el.style.opacity = 0.95 * k; requestAnimationFrame(() => { el.style.transition = `opacity ${(1.6 + 1.2 * k).toFixed(1)}s ease-in`; el.style.opacity = 0; });
    }
  } else if (n.type === 'shock') {
    boostRing(p, 0x2bf0ff); boostRing(p.clone().setY(p.y + 0.5), 0x2bf0ff); starBurst(p.clone().setY(Math.max(0.6, p.y)), 0x2bf0ff, 1.2); sfx('zap', 1.2);
    if (!n.byBot && SW()) swarmSplash(p, 4.5, 25, dir);
    if (!n.byBot && TM()) squadSplash(p, 4.5, 25, dir);
    if (!n.byBot && !bot.dead && botCenter().distanceTo(p) < 4.5 && !blocked(p.clone().setY(Math.max(p.y, 0.3)), botCenter())) { damageBot(25, false, botCenter(), dir); bot.stun = Math.max(bot.stun || 0, 1.3); bot.seeTime = 0; }
    if (pl(4.5)) { hurtPlayer(n.byBot ? 25 : 10, p, false); player.shockT = 1.5; }
  } else if (n.type === 'molotov') {
    sfx('splash', 1.2); starBurst(p.clone().setY(Math.max(0.4, p.y)), 0xff6a1a, 1.1);
    paintZone(p.x, p.z, 2.8, 0xff6a1a, 5, 0.75, 24); zones[zones.length - 1].byBot = n.byBot;
    for (let k = 0; k < 6; k++) paintBurst(p.clone().setY(0.3), 0xffb02a, 4, 3);
  } else if (n.type === 'smoke') {
    sfx('splash', 0.8); smokeCloud(p); const sm = smokes[smokes.length - 1]; sm.t = sm.max = 10; sm.R = 8; sm.c.y = 2; // smoke tin: twice the old 4 m cloud
  }
}
// The rival throws too: frag/fire at you when you hide, smoke when it's hurt and backing off, flash/shock before a push
function botMaybeThrow(dt, sees, dist) {
  if (coop()) return; // co-op: no enemy grenades (they would not show on the friend's screen)
  bot.nadeCd = (bot.nadeCd ?? 4) - dt;
  if (!(bot.nades > 0) || bot.nadeCd > 0 || bot.dead || bot.blind > 0 || bot.stun > 0 || match.state !== 'playing') return;
  const t = bot.nadeType || (bot.nadeType = oneOf(NADE_ORDER)), D = bot.diff;
  let at = null;
  if ((t === 'frag' || t === 'molotov') && !sees && bot.lastSeen && bot.unseenT > 1 && bot.unseenT < 6 && bot.lastSeen.distanceTo(bot.pos) > 7 && bot.lastSeen.distanceTo(bot.pos) < 24) at = bot.lastSeen.clone();
  if ((t === 'whiteout' || t === 'shock') && sees && dist > 6 && dist < 16 && (bot.mode === 'push' || Math.random() < 0.3)) at = player.pos.clone();
  if (t === 'smoke' && bot.hp < MAX_HP * 0.45 && sees && dist < 22) at = bot.pos.clone().lerp(player.pos, 0.35);
  if (!at || Math.random() > D.push * dt * 6) return;
  bot.nades--; bot.nadeCd = 7 + Math.random() * 4;
  const from = new THREE.Vector3(bot.pos.x, bot.baseY + 1.7, bot.pos.z);
  const dx = at.x - from.x, dz = at.z - from.z, dh = Math.hypot(dx, dz), T = Math.min(1.4, Math.max(0.5, dh / 14)), miss = (1 - D.track) * 2.5;
  const vel = new THREE.Vector3(dx / T + (Math.random() - 0.5) * miss, (at.y + 0.2 - from.y + 0.5 * 16 * T * T) / T, dz / T + (Math.random() - 0.5) * miss);
  const v = nadeVol(from, 35); if (t !== 'molotov' && v > 0) sfx('pinPull', 0.35 + 0.9 * v); // you hear the rival pull the pin, then it throws
  setTimeout(() => { if (match.state === 'playing' && !bot.dead) launchNade(t, new THREE.Vector3(bot.pos.x, bot.baseY + 1.7, bot.pos.z), vel, true); }, t === 'molotov' ? 0 : 380);
}
window.__nadeStep = (dt) => updateNades(dt);
lbRefresh();
window.__dustline.NET = NET;
{ // online: PLAY starts the online match (host) instead of a bot match
  const solo = $('playBot').onclick;
  $('playBot').onclick = (e) => {
    if (!NET.conn?.open) return solo(e);
    if (!NET_MODES.includes(modeId)) { uiSound('click'); netMsg('This mode does not work online yet.'); openNet(); return; }
    if (!NET.host) { uiSound('click'); return; }
    uiSound('scratch'); netBegin();
  };
}
