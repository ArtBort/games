// DUSTLINE — 1v1 arena shooter prototype (vs bot).
import * as THREE from '../vendor/three.module.min.js';

// ---------- Config ----------
const ARENA = 22;              // half-size of the square arena
const WALL_H = 4.5;
const PLAYER_R = 0.4;
const EYE_STAND = 1.6, EYE_CROUCH = 1.05;
const MAG = 30, RELOAD_TIME = 2.0, FIRE_GAP = 0.105;
const DMG_BODY = 24, DMG_HEAD = 80;
const WINS_NEEDED = 2;
const DIFF = {
  easy:   { react: 0.75, hit: 0.22, gap: 0.16, speed: 3.2 },
  normal: { react: 0.45, hit: 0.34, gap: 0.13, speed: 3.8 },
  hard:   { react: 0.25, hit: 0.48, gap: 0.11, speed: 4.4 },
};
const BOT_DMG = 13;

// ---------- Renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb9c4c9);
scene.fog = new THREE.Fog(0xb9c4c9, 40, 110);

const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 300);
camera.rotation.order = 'YXZ';
scene.add(camera);

scene.add(new THREE.HemisphereLight(0xdfe8ee, 0x7b6a50, 1.6));
const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
sun.position.set(18, 30, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 80 });
sun.shadow.bias = -0.0005;
scene.add(sun);

// ---------- Procedural textures ----------
function noiseTexture(base, vary, size = 256, streaks = false) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  const img = g.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * vary;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  if (streaks) {
    g.globalAlpha = 0.08;
    for (let i = 0; i < 40; i++) { g.fillStyle = Math.random() < 0.5 ? '#000' : '#fff'; g.fillRect(Math.random() * size, 0, 1 + Math.random() * 3, size); }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const tex = {
  ground: noiseTexture('#8a7a5e', 40),
  concrete: noiseTexture('#9a9a94', 26),
  wood: noiseTexture('#8b6a3e', 30, 128, true),
  metal: noiseTexture('#bbb', 20, 128, true),
};
tex.ground.repeat.set(24, 24);

// ---------- Arena ----------
const solids = [];      // meshes bullets collide with
const colliders = [];   // AABBs for movement {minX,maxX,minZ,maxZ,h}

const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ map: tex.ground, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
scene.add(ground); solids.push(ground);

function addBox(x, z, w, d, h, kind) {
  let mat;
  if (kind === 'container') {
    const colors = [0x7a3b2a, 0x4d5a3a, 0x2f4a5e];
    const t = tex.metal.clone(); t.needsUpdate = true; t.repeat.set(Math.max(w, d) / 2, 1);
    mat = new THREE.MeshStandardMaterial({ map: t, color: colors[(Math.abs(x * 7 + z * 3) | 0) % 3], roughness: 0.75, metalness: 0 });
  } else if (kind === 'crate') {
    mat = new THREE.MeshStandardMaterial({ map: tex.wood, roughness: 0.9 });
  } else {
    const t = tex.concrete.clone(); t.needsUpdate = true; t.repeat.set(Math.max(w, d) / 3, h / 3);
    mat = new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 });
  }
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, h / 2, z);
  m.castShadow = m.receiveShadow = true;
  scene.add(m); solids.push(m);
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

const SPAWNS = [{ x: 0, z: -19, yaw: Math.PI }, { x: 0, z: 19, yaw: 0 }];

// Distant scenery (just for atmosphere)
for (let i = 0; i < 26; i++) {
  const a = (i / 26) * Math.PI * 2, r = 55 + Math.random() * 25;
  const h = 6 + Math.random() * 10;
  const hill = new THREE.Mesh(new THREE.ConeGeometry(8 + Math.random() * 8, h, 6), new THREE.MeshStandardMaterial({ color: 0x6f7357, roughness: 1, flatShading: true }));
  hill.position.set(Math.cos(a) * r, h / 2 - 0.5, Math.sin(a) * r);
  scene.add(hill);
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
  return ray.intersectObjects(solids, false).length > 0;
}

// ---------- Audio (synthesized) ----------
let actx = null;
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
    o.type = type === 'hit' ? 'square' : 'sine';
    o.frequency.value = type === 'hit' ? 900 : type === 'head' ? 1400 : 220;
    g.gain.setValueAtTime(0.08 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.1);
  }
}

// ---------- Bot model ----------
function makeSoldier(color) {
  const g = new THREE.Group();
  const uniform = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
  const gear = new THREE.MeshStandardMaterial({ color: 0x2e2e28, roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc39a78, roughness: 0.8 });
  const part = (geo, mat, x, y, z, tag) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.userData.part = tag; g.add(m); return m;
  };
  part(new THREE.BoxGeometry(0.22, 0.85, 0.24), uniform, -0.14, 0.43, 0, 'body');
  part(new THREE.BoxGeometry(0.22, 0.85, 0.24), uniform, 0.14, 0.43, 0, 'body');
  part(new THREE.BoxGeometry(0.56, 0.62, 0.32), uniform, 0, 1.17, 0, 'body');
  part(new THREE.BoxGeometry(0.6, 0.45, 0.38), gear, 0, 1.2, 0, 'body'); // vest
  part(new THREE.BoxGeometry(0.15, 0.6, 0.15), uniform, -0.36, 1.15, 0.12, 'body');
  part(new THREE.BoxGeometry(0.15, 0.6, 0.15), uniform, 0.36, 1.15, 0.12, 'body');
  part(new THREE.BoxGeometry(0.26, 0.28, 0.27), skin, 0, 1.64, 0, 'head');
  part(new THREE.BoxGeometry(0.32, 0.14, 0.33), gear, 0, 1.8, 0, 'head'); // helmet
  const gun = part(new THREE.BoxGeometry(0.08, 0.12, 0.8), gear, 0.12, 1.3, 0.45, 'body');
  gun.userData.part = 'body';
  return g;
}

// ---------- Player weapon view model ----------
const viewGun = new THREE.Group();
{
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a3a32, roughness: 0.6, metalness: 0 });
  const tan = new THREE.MeshStandardMaterial({ color: 0x8c7650, roughness: 0.8 });
  const add = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); viewGun.add(b); };
  add(0.07, 0.09, 0.55, dark, 0, 0, -0.2);      // receiver
  add(0.03, 0.03, 0.35, dark, 0, 0.01, -0.62);  // barrel
  add(0.06, 0.08, 0.22, tan, 0, -0.02, 0.15);   // stock
  add(0.05, 0.16, 0.06, dark, 0, -0.11, -0.12); // magazine
  add(0.04, 0.1, 0.05, tan, 0, -0.08, 0.02);    // grip
  add(0.03, 0.04, 0.1, dark, 0, 0.07, -0.18);   // sight
}
const HIP = new THREE.Vector3(0.17, -0.16, -0.3), ADS = new THREE.Vector3(0, -0.082, -0.25);
viewGun.position.copy(HIP);
viewGun.scale.setScalar(0.7);
camera.add(viewGun);
const flash = new THREE.PointLight(0xffc070, 0, 6);
flash.position.set(0, 0.02, -0.95); viewGun.add(flash);
const flashMesh = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), new THREE.MeshBasicMaterial({ color: 0xffd080 }));
flashMesh.position.copy(flash.position); flashMesh.visible = false; viewGun.add(flashMesh);

// ---------- Effects ----------
const fx = [];
function tracer(a, b, color = 0xffe0a0) {
  const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }));
  scene.add(line); fx.push({ obj: line, life: 0.06, max: 0.06 });
}
function impact(p, color = 0x333333) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 5, 5), new THREE.MeshBasicMaterial({ color, transparent: true }));
  m.position.copy(p); scene.add(m); fx.push({ obj: m, life: 0.5, max: 0.5 });
}
function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i]; f.life -= dt; f.obj.material.opacity = Math.max(0, f.life / f.max);
    if (f.life <= 0) { scene.remove(f.obj); f.obj.geometry.dispose(); f.obj.material.dispose(); fx.splice(i, 1); }
  }
}

// ---------- HUD ----------
const $ = (id) => document.getElementById(id);
const hud = { menu: $('menu'), hud: $('hud'), pause: $('pause'), banner: $('banner') };
let hitTimer = 0;
function showHit(head) { $('hitmarker').className = head ? 'head' : ''; $('hitmarker').style.opacity = 1; hitTimer = 0.12; }
function hurtFlash() { $('damage').style.boxShadow = 'inset 0 0 160px 40px rgba(200,0,0,.55)'; setTimeout(() => $('damage').style.boxShadow = 'inset 0 0 160px 40px rgba(200,0,0,0)', 120); }
function banner(text, sub = '') { hud.banner.innerHTML = text ? `${text}${sub ? `<small>${sub}</small>` : ''}` : ''; }
function updateHud() {
  $('hpFill').style.width = Math.max(0, player.hp) + '%';
  $('hpFill').style.background = player.hp > 35 ? '#e8e8e8' : '#ff5a4a';
  $('enemyFill').style.width = Math.max(0, bot.hp) + '%';
  $('ammoCount').textContent = player.ammo;
  $('sYou').textContent = match.you; $('sBot').textContent = match.bot;
  $('roundLbl').textContent = 'ROUND ' + match.round;
  $('reloading').classList.toggle('hidden', !(player.reload > 0));
}

// ---------- Game state ----------
const keys = {};
const player = { pos: new THREE.Vector3(), vy: 0, yaw: 0, pitch: 0, hp: 100, ammo: MAG, reload: 0, cd: 0, ads: false, crouch: false, eye: EYE_STAND, vel: new THREE.Vector3(), mouseDown: false, recoil: 0 };
const botMesh = makeSoldier(0x5d6447);
scene.add(botMesh);
const bot = { pos: botMesh.position, hp: 100, yaw: 0, target: null, seeTime: 0, cd: 0, burst: 0, strafe: 1, strafeT: 0, stuckT: 0, lastPos: new THREE.Vector3(), lastSeen: null, diff: DIFF.normal, dead: false };
const match = { you: 0, bot: 0, round: 1, state: 'menu', timer: 0 };

const waypoints = [];
for (let x = -ARENA + 1.5; x <= ARENA - 1.5; x += 2) for (let z = -ARENA + 1.5; z <= ARENA - 1.5; z += 2) {
  const p = new THREE.Vector3(x, 0, z), q = p.clone(); resolveCircle(q, 0.9);
  if (q.distanceToSquared(p) < 1e-6) waypoints.push(p);
}

function resetRound() {
  const flip = match.round % 2 === 0; // swap sides each round
  const ps = SPAWNS[flip ? 1 : 0], bs = SPAWNS[flip ? 0 : 1];
  Object.assign(player, { hp: 100, ammo: MAG, reload: 0, cd: 0, vy: 0, yaw: ps.yaw, pitch: 0, recoil: 0 });
  player.pos.set(ps.x, 0, ps.z); player.vel.set(0, 0, 0);
  bot.hp = 100; bot.dead = false; bot.pos.set(bs.x, 0, bs.z); bot.yaw = bs.yaw === 0 ? Math.PI : 0;
  bot.target = null; bot.seeTime = 0; bot.cd = 0.5; bot.lastSeen = null;
  botMesh.rotation.set(0, bot.yaw, 0); botMesh.visible = true;
  match.state = 'countdown'; match.timer = 3;
  updateHud();
}
function startMatch(diff) {
  bot.diff = DIFF[diff] || DIFF.normal;
  match.you = 0; match.bot = 0; match.round = 1;
  hud.menu.classList.add('hidden'); hud.hud.classList.remove('hidden');
  if (!actx) { try { actx = new AudioContext(); } catch (e) { /* no audio */ } }
  resetRound(); lockPointer();
}
function endRound(playerWon) {
  if (playerWon) match.you++; else match.bot++;
  updateHud();
  if (match.you >= WINS_NEEDED || match.bot >= WINS_NEEDED) {
    match.state = 'matchEnd'; match.timer = 5;
    banner(match.you > match.bot ? 'VICTORY' : 'DEFEAT', `${match.you} – ${match.bot} · back to menu in 5s`);
  } else {
    match.state = 'roundEnd'; match.timer = 3;
    banner(playerWon ? 'ROUND WON' : 'ROUND LOST', `${match.you} – ${match.bot}`);
  }
}

// ---------- Input ----------
function lockPointer() { renderer.domElement.requestPointerLock?.(); }
$('playBot').onclick = () => startMatch($('difficulty').value);
hud.pause.onclick = () => { hud.pause.classList.add('hidden'); lockPointer(); };
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (!locked && match.state !== 'menu') hud.pause.classList.remove('hidden');
});
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyR') startReload();
  if (e.code === 'KeyC') player.crouch = !player.crouch;
  if (e.code === 'Space' && player.pos.y <= 0.001 && match.state === 'playing') player.vy = 5;
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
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
addEventListener('mouseup', (e) => { if (e.button === 0) player.mouseDown = false; if (e.button === 2) player.ads = false; });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

function startReload() { if (player.reload <= 0 && player.ammo < MAG && match.state === 'playing') player.reload = RELOAD_TIME; }

// ---------- Player ----------
const tmpV = new THREE.Vector3();
function playerShoot() {
  player.ammo--; player.cd = FIRE_GAP;
  sfx('shot');
  flash.intensity = 4; flashMesh.visible = true; setTimeout(() => { flash.intensity = 0; flashMesh.visible = false; }, 40);
  const moving = player.vel.length() > 0.5;
  const spread = (player.ads ? 0.002 : 0.012) + (moving ? 0.015 : 0) + (player.pos.y > 0.01 ? 0.04 : 0) + player.recoil * 0.02;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  dir.x += (Math.random() - 0.5) * spread; dir.y += (Math.random() - 0.5) * spread; dir.z += (Math.random() - 0.5) * spread;
  dir.normalize();
  ray.set(camera.position, dir); ray.far = 200;
  const hits = ray.intersectObjects([...solids, ...(bot.dead ? [] : botMesh.children)], false);
  const muzzle = flash.getWorldPosition(tmpV).clone();
  const end = hits.length ? hits[0].point : camera.position.clone().addScaledVector(dir, 200);
  tracer(muzzle, end);
  if (hits.length) {
    const h = hits[0];
    if (h.object.userData.part) {
      const head = h.object.userData.part === 'head';
      bot.hp -= head ? DMG_HEAD : DMG_BODY;
      showHit(head); sfx(head ? 'head' : 'hit');
      impact(h.point, 0x8a1010);
      bot.lastSeen = player.pos.clone(); bot.seeTime = Math.max(bot.seeTime, bot.diff.react * 0.6); // getting shot alerts the bot
      if (bot.hp <= 0) killBot();
    } else impact(h.point);
  }
  // recoil
  player.pitch += 0.012 + Math.random() * 0.006; player.yaw += (Math.random() - 0.5) * 0.008;
  player.recoil = Math.min(1, player.recoil + 0.15);
  if (player.ammo <= 0) startReload();
}
function killBot() {
  bot.dead = true; bot.hp = 0;
  botMesh.rotation.x = -Math.PI / 2; botMesh.position.y = 0.2;
  endRound(true);
}
function updatePlayer(dt) {
  const canMove = match.state === 'playing' || match.state === 'roundEnd';
  const fwd = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  const side = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  const sprint = keys.ShiftLeft && fwd > 0 && !player.ads && !player.crouch;
  if (sprint) player.crouch = false;
  const speed = player.crouch ? 2.2 : player.ads ? 3 : sprint ? 6.6 : 4.5;
  const wish = new THREE.Vector3(
    -Math.sin(player.yaw) * fwd + Math.cos(player.yaw) * side, 0,
    -Math.cos(player.yaw) * fwd - Math.sin(player.yaw) * side);
  if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(speed);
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

  // weapon sway / ADS
  const bob = player.vel.length() > 0.5 && player.pos.y === 0 ? Math.sin(performance.now() / (sprint ? 90 : 130)) * 0.012 : 0;
  const target = (player.ads ? ADS : HIP).clone(); target.y += bob; target.z += player.cd > 0.05 ? 0.03 : 0;
  viewGun.position.lerp(target, Math.min(1, dt * 14));
  camera.fov += ((player.ads ? 50 : 75) - camera.fov) * Math.min(1, dt * 14); camera.updateProjectionMatrix();
  $('crosshair').style.opacity = player.ads ? 0 : 1;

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
  if (bot.dead || match.state !== 'playing') return;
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
  const vol = Math.max(0.15, 1 - dist / 50);
  sfx('shot', vol);
  const end = aim.clone();
  if (!hit) end.add(new THREE.Vector3((Math.random() - 0.5) * 1.5, (Math.random() - 0.3) * 1.2, (Math.random() - 0.5) * 1.5));
  tracer(muzzle, end, 0xffb070);
  if (hit) {
    player.hp -= BOT_DMG * (Math.random() < 0.12 ? 2.5 : 1);
    hurtFlash(); sfx('hurt');
    if (player.hp <= 0) { player.hp = 0; endRound(false); }
    updateHud();
  }
}

// ---------- Main loop ----------
const clock = new THREE.Clock();
function tick() {
  const dt = Math.min(0.05, clock.getDelta());
  if (match.state !== 'menu') {
    if (match.state === 'countdown') {
      match.timer -= dt;
      banner(match.timer > 0 ? String(Math.ceil(match.timer)) : '', `ROUND ${match.round}`);
      if (match.timer <= 0) { match.state = 'playing'; banner(''); }
    } else if (match.state === 'roundEnd') {
      match.timer -= dt;
      if (match.timer <= 0) { match.round++; banner(''); resetRound(); }
    } else if (match.state === 'matchEnd') {
      match.timer -= dt;
      if (match.timer <= 0) {
        match.state = 'menu'; banner('');
        hud.hud.classList.add('hidden'); hud.pause.classList.add('hidden'); hud.menu.classList.remove('hidden');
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
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
resetRound(); match.state = 'menu';
tick();

// Debug/test hook
window.__dustline = { player, bot, match, startMatch };
