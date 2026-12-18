// DEAD AIR audio: every sound in the game is synthesized here with the Web Audio API (no sample files, except the Warden's voice clips).
//
//   AudioContext -> master -> destination
//                    ├─ music bus  (synthwave loop)
//                    ├─ sfx bus    (guns, movement, impacts, UI)
//                    └─ voice bus  (Warden lines, follows the SFX level)
//
// Volumes: VOL below sets the defaults (0..1). Players change them in SETTINGS or the pause menu (sliders),
// saved in localStorage 'deadair.audio'. M toggles mute anywhere outside text fields.
export const VOL = { music: 0.6, sfx: 0.8 };
const MIX = { music: 0.13, sfx: 1.0, voice: 1.0 }; // fixed trims: music is kept low so even 100% stays background; raise music here if it is too quiet overall
// Music slider is in decibels (how loudness is heard): each 10% step ≈ 3.4 dB, 5% = barely audible, 0 = off. MUSIC_RANGE = dB between 100% and 0+.
const MUSIC_RANGE = 34;
const curve = (v) => (v <= 0 ? 0 : Math.pow(10, -MUSIC_RANGE * (1 - v) / 20));
const DUCK = 0.4; // music level while the Warden talks

let tap = null, ctx = null, master, musicBus, sfxBus, voiceBus, verb, muted = false;
try { const s = JSON.parse(localStorage.getItem('deadair.audio') || '{}'); if (s.music != null) VOL.music = s.music; if (s.sfx != null) VOL.sfx = s.sfx; muted = !!s.muted; } catch (e) { /* storage unavailable */ }
const STATS = { steps: 0, jumps: 0, lands: 0, slides: 0, slideStart: 0, slideLen: 0, shots: [], bars: 0, song: '', songs: [] };
window.__deadairAudio = { SONGS: () => SONGS, skipSong: () => { M.next += 0.5; nextSong(); }, rms: () => { if (!tap) return 0; const d = new Float32Array(tap.fftSize); tap.getFloatTimeDomainData(d); let x = 0; for (const v of d) x += v * v; return Math.sqrt(x / d.length); }, VOL, STATS, setVolume: (k, v) => setVolume(k, v), toggleMute: () => toggleMute(), isMuted: () => muted, ctx: () => ctx, gains: () => ctx && { master: master.gain.value, music: musicBus.gain.value, sfx: sfxBus.gain.value, voice: voiceBus.gain.value } }; // debug/test hook
const save = () => { try { localStorage.setItem('deadair.audio', JSON.stringify({ music: VOL.music, sfx: VOL.sfx, muted })); } catch (e) { /* storage unavailable */ } };

// Create (or wake) the context. Browsers only allow this after a user gesture, so it is called from clicks/keys.
export function initAudio() {
  if (!ctx) {
    try { ctx = new AudioContext(); } catch (e) { return null; }
    master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -10; comp.ratio.value = 4; // glue + stop stacked shots from clipping
    master.connect(comp).connect(ctx.destination);
    tap = ctx.createAnalyser(); tap.fftSize = 2048; comp.connect(tap); // test hook: output level meter
    musicBus = ctx.createGain(); sfxBus = ctx.createGain(); voiceBus = ctx.createGain();
    musicBus.connect(master); sfxBus.connect(master); voiceBus.connect(master);
    verb = makeVerb(2.2); verb.connect(musicBus);
    applyVolumes(true);
    startMusic();
  }
  ctx.resume?.();
  return ctx;
}
export const audioCtx = () => ctx;
export const voiceOut = () => voiceBus;

function applyVolumes(now = false) {
  if (!ctx) return;
  const t = ctx.currentTime, k = now ? 0.001 : 0.05;
  master.gain.setTargetAtTime(muted ? 0 : 1, t, k);
  musicBus.gain.setTargetAtTime(curve(VOL.music) * MIX.music * (duckT > t ? DUCK : 1), t, now ? 0.001 : 0.25);
  sfxBus.gain.setTargetAtTime(VOL.sfx * MIX.sfx, t, k);
  voiceBus.gain.setTargetAtTime(Math.max(0.25, VOL.sfx) * MIX.voice, t, k); // voice stays audible even with SFX turned low
}
export function setVolume(kind, v) { VOL[kind] = Math.max(0, Math.min(1, v)); save(); applyVolumes(); syncUi(); }
export function setMuted(m) { muted = m; save(); applyVolumes(); syncUi(); }
export const isMuted = () => muted;
export function toggleMute() { setMuted(!muted); toast(muted ? 'SOUND MUTED  [M]' : 'SOUND ON  [M]'); }
let duckT = 0;
export function duckMusic(sec) { if (!ctx) return; duckT = ctx.currentTime + sec; applyVolumes(); setTimeout(() => applyVolumes(), sec * 1000 + 50); }

// ---------- UI: sliders with data-vol="music|sfx", buttons with data-mute ----------
function syncUi() {
  document.querySelectorAll('[data-vol]').forEach((el) => { el.value = Math.round(VOL[el.dataset.vol] * 100); const o = el.parentElement.querySelector('output'); if (o) o.textContent = el.value + '%'; });
  document.querySelectorAll('[data-mute]').forEach((el) => { el.textContent = 'SOUND: ' + (muted ? 'MUTED' : 'ON') + ' (' + muteKey() + ')'; });
}
function muteKey() { const c = window.__deadairBinds?.mute?.[0]; return !c ? '—' : c.replace(/^Key|^Digit/, '').replace(/^Mouse(\d)/, 'MOUSE $1').toUpperCase(); }
function bindUi() {
  document.querySelectorAll('[data-vol]').forEach((el) => { el.addEventListener('input', () => { initAudio(); setVolume(el.dataset.vol, el.value / 100); }); el.addEventListener('change', () => { if (el.dataset.vol === 'sfx') sfx('rifle', 0.6); }); }); // SFX slider plays a test shot on release
  document.querySelectorAll('[data-mute]').forEach((el) => el.addEventListener('click', () => { initAudio(); setMuted(!muted); }));
  syncUi();
}
let toastEl = null, toastT = 0;
function toast(txt) {
  if (!toastEl) { toastEl = document.createElement('div'); toastEl.style.cssText = 'position:fixed;left:50%;top:14%;transform:translateX(-50%);z-index:9999;padding:6px 14px;background:#0b0912e0;color:#ffe03a;font:600 15px "Chakra Petch",sans-serif;letter-spacing:.12em;border:2px solid #ffe03a;pointer-events:none'; document.body.appendChild(toastEl); }
  toastEl.textContent = txt; toastEl.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => { toastEl.style.display = 'none'; }, 1200);
}
addEventListener('keydown', (e) => {
  if (!(window.__deadairBinds?.mute || ['KeyM']).includes(e.code) || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const a = document.activeElement; if (a && (a.tagName === 'INPUT' && a.type !== 'range' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return;
  initAudio(); toggleMute();
});
for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, () => initAudio(), { once: true, capture: true }); // first gesture unlocks sound + starts the music
if (document.readyState === 'loading') addEventListener('DOMContentLoaded', bindUi); else bindUi();

// ---------- Building blocks ----------
let pv = 1; // pitch multiplier for the sound being played (random per gunshot)
const noiseCache = {};
function noiseBuf(len) { // shared white-noise buffers (cheap: no per-shot allocation of long buffers)
  const k = Math.ceil(len * 10); if (noiseCache[k]) return noiseCache[k];
  const n = Math.max(1, Math.floor(ctx.sampleRate * k / 10)), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return (noiseCache[k] = b);
}
// Noise through a sweeping filter with a power-curve decay.
function noiseBurst(t, len, pow, ftype, f0, f1, gain, q = 1, out = sfxBus) {
  const buf = ctx.createBuffer(1, Math.max(1, ctx.sampleRate * len), ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, pow);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = ftype; f.Q.value = q; f.frequency.setValueAtTime(f0 * pv, t); f.frequency.exponentialRampToValueAtTime(f1 * pv, t + len);
  const g = ctx.createGain(); g.gain.value = gain; src.connect(f).connect(g).connect(out); src.start(t);
}
// One oscillator with a pitch sweep and a fast decay.
function tone(t, type, f0, f1, len, gain, delay = 0, out = sfxBus) {
  const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type;
  o.frequency.setValueAtTime(f0 * pv, t + delay); o.frequency.exponentialRampToValueAtTime(f1 * pv, t + delay + len);
  g.gain.setValueAtTime(0.0001, t); g.gain.setValueAtTime(gain, t + delay); g.gain.exponentialRampToValueAtTime(0.0008, t + delay + len);
  o.connect(g).connect(out); o.start(t + delay); o.stop(t + delay + len + 0.02);
}
function makeVerb(sec) { // generated impulse response: decaying stereo noise
  const n = ctx.sampleRate * sec, b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6); }
  const v = ctx.createConvolver(); v.buffer = b; return v;
}
const rnd = (a, b) => a + Math.random() * (b - a);

// ---------- Sound effects ----------
// Gunshots get a random pitch (±7%) and a shared "punch" layer (sub kick + transient click) so every shot hits hard.
const GUNS = new Set(['shot', 'rifle', 'smg', 'plasma', 'slug', 'rail', 'orb', 'glob', 'flak', 'zap']);
const PUNCH = { shot: 1, rifle: 1, smg: 0.7, plasma: 0.6, slug: 1.4, rail: 1.2, orb: 0.8, glob: 0.6, flak: 1.3, zap: 0.4 };
function punch(t, v) {
  tone(t, 'sine', 155, 42, 0.11, 0.42 * v); // chest thump
  noiseBurst(t, 0.018, 1, 'highpass', 2500, 2500, 0.5 * v); // hard click at the very front
}
const WSFX = {
  slide: (t, v) => { noiseBurst(t, 0.45, 1.2, 'bandpass', 900, 300, 0.22 * v, 0.8); }, // grit scrape (bots; the player's slide uses the slide loop)
  hop: (t, v) => { noiseBurst(t, 0.08, 3, 'lowpass', 1200, 300, 0.18 * v); tone(t, 'sine', 140, 70, 0.08, 0.1 * v); }, // boot push-off
  rifle: (t, v) => { noiseBurst(t, 0.12, 3, 'lowpass', 3200, 500, 0.5 * v); tone(t, 'square', 160, 60, 0.07, 0.12 * v); tone(t, 'sine', 90, 40, 0.1, 0.18 * v); }, // punchy rifle crack
  smg: (t, v) => { noiseBurst(t, 0.07, 3, 'bandpass', 2600, 900, 0.4 * v, 1.2); tone(t, 'square', 240, 110, 0.04, 0.08 * v); }, // fast rattle
  plasma: (t, v) => { tone(t, 'sawtooth', 900, 240, 0.11, 0.07 * v); tone(t, 'sine', 1800, 500, 0.08, 0.06 * v); noiseBurst(t, 0.05, 2, 'highpass', 3000, 6000, 0.08 * v); }, // energy spit
  slug: (t, v) => { noiseBurst(t, 0.55, 2.5, 'lowpass', 1400, 120, 0.7 * v); tone(t, 'sine', 90, 32, 0.5, 0.45 * v); tone(t, 'square', 260, 80, 0.06, 0.08 * v); }, // cannon thump + body
  crank: (t, v) => { for (const [d, f] of [[0, 1300], [0.07, 900], [0.16, 1600]]) tone(t, 'square', f, f * 0.7, 0.04, 0.05 * v, d); noiseBurst(t + 0.16, 0.08, 1, 'highpass', 2000, 3000, 0.12 * v); }, // ratchet + breech slam
  rail: (t, v) => { noiseBurst(t, 0.16, 4, 'highpass', 5000, 1500, 0.5 * v); tone(t, 'sawtooth', 3400, 420, 0.28, 0.09 * v); tone(t, 'sine', 160, 50, 0.22, 0.25 * v); }, // supersonic crack + zip
  railCharge: (t, v) => { tone(t, 'sine', 420, 2600, 0.3, 0.07 * v); tone(t, 'triangle', 210, 1300, 0.3, 0.04 * v); }, // coil whine
  orb: (t, v) => { tone(t, 'square', 180, 640, 0.16, 0.08 * v); tone(t, 'sine', 90, 260, 0.18, 0.2 * v); noiseBurst(t, 0.1, 2, 'bandpass', 900, 2400, 0.12 * v, 3); }, // plasma thwoop
  orbPop: (t, v) => { tone(t, 'sine', 520, 90, 0.2, 0.16 * v); noiseBurst(t, 0.14, 3, 'bandpass', 2600, 600, 0.25 * v, 2); },
  glob: (t, v) => { noiseBurst(t, 0.22, 1.5, 'bandpass', 2400, 500, 0.35 * v, 2); tone(t, 'triangle', 340, 110, 0.2, 0.12 * v); }, // pressurized pfft
  splat: (t, v) => { noiseBurst(t, 0.3, 2, 'lowpass', 1800, 300, 0.35 * v); tone(t, 'sine', 220, 70, 0.2, 0.14 * v); noiseBurst(t + 0.05, 0.6, 1, 'highpass', 3000, 5000, 0.05 * v); }, // wet slap + hiss
  flak: (t, v) => { noiseBurst(t, 0.3, 3, 'lowpass', 4200, 400, 0.75 * v); tone(t, 'sine', 120, 45, 0.2, 0.3 * v); for (let i = 0; i < 4; i++) tone(t, 'square', 2400 + i * 500, 1600, 0.03, 0.02 * v, 0.03 + i * 0.025); }, // blast + rattling shrapnel
  zap: (t, v) => { const f = 90 + Math.random() * 40; tone(t, 'sawtooth', f, f * 1.1, 0.1, 0.05 * v); noiseBurst(t, 0.08, 1, 'bandpass', 3000 + Math.random() * 2000, 2000, 0.07 * v, 4); }, // live-wire buzz
  vent: (t, v) => { noiseBurst(t, 0.9, 1, 'highpass', 4000, 1200, 0.18 * v); tone(t, 'sine', 900, 300, 0.4, 0.05 * v); }, // steam vent
  shot: (t, v) => { noiseBurst(t, 0.18, 3, 'lowpass', 2600, 700, 0.4 * v); tone(t, 'square', 180, 70, 0.05, 0.08 * v); }, // generic gun (rival, frag)
  boom: (t, v) => { tone(t, 'sine', 120, 40, 0.3, 0.25 * v); },
  splash: (t, v) => { tone(t, 'triangle', 520, 140, 0.3, 0.25 * v); },
  clang: (t, v) => { for (const [f, a, d] of [[1870, 0.09, 0.28], [2630, 0.06, 0.2], [4210, 0.04, 0.12], [620, 0.08, 0.1]]) tone(t, f === 620 ? 'square' : 'sine', f * rnd(0.97, 1.03), f * rnd(0.97, 1.03) * 0.999, d, a * v); }, // metallic ring + click
  disc: (t, v) => { tone(t, 'sawtooth', 300, 1400, 0.12, 0.07 * v); },
  flash: (t, v) => { tone(t, 'sine', 900, 3200, 0.12, 0.07 * v); },
  pon: (t, v) => { tone(t, 'sine', 700, 350, 0.12, 0.07 * v); },
  // GRENADES: pin pull (scrape + ring ping + spoon flick), landing clunk (heavy can hits the floor and rattles), and a full blast
  pinPull: (t, v) => { noiseBurst(t, 0.07, 1.5, 'highpass', 3500, 6000, 0.35 * v); tone(t, 'sine', 3300, 3250, 0.32, 0.15 * v, 0.05); tone(t, 'sine', 4900, 4850, 0.22, 0.08 * v, 0.05); tone(t, 'triangle', 1700, 900, 0.09, 0.2 * v, 0.16); noiseBurst(t + 0.16, 0.05, 2, 'bandpass', 2400, 1400, 0.26 * v, 3); },
  nadeLand: (t, v) => { tone(t, 'sine', 240, 85, 0.16, 0.5 * v); noiseBurst(t, 0.1, 2.5, 'lowpass', 2200, 300, 0.55 * v); for (const [d, f] of [[0, 1450], [0.07, 1900], [0.15, 1300], [0.24, 1700]]) tone(t, 'square', f * rnd(0.95, 1.05), f * 0.8, 0.04, 0.05 * v * (1 - d * 2), d); },
  nadeBlast: (t, v) => {
    tone(t, 'sine', 95, 26, 1.1, 0.95 * v); tone(t, 'sine', 160, 45, 0.35, 0.5 * v); // sub thump
    noiseBurst(t, 0.3, 2.2, 'lowpass', 7000, 350, 1.0 * v); // crack
    noiseBurst(t, 1.8, 1.6, 'lowpass', 700, 70, 0.6 * v); // rumble tail
    for (let i = 0; i < 7; i++) noiseBurst(t + 0.18 + Math.random() * 0.7, 0.03, 1, 'highpass', 2500 + Math.random() * 3000, 2000, 0.05 * v); // debris pattering down
  },
  vestOn: (t, v) => { noiseBurst(t, 0.18, 1, 'bandpass', 1800, 900, 0.18 * v, 1.5); tone(t, 'sine', 520, 1040, 0.12, 0.06 * v, 0.05); }, // velcro rip + rising ping (armor vest on)
  vestHit: (t, v) => { tone(t, 'sine', 2600 * rnd(0.95, 1.05), 1900, 0.06, 0.04 * v); noiseBurst(t, 0.03, 1, 'highpass', 4000, 4000, 0.06 * v); }, // light tick on the shield
  vestBreak: (t, v) => { noiseBurst(t, 0.25, 2, 'highpass', 5000, 2500, 0.22 * v); for (const [f, d] of [[3100, 0], [2300, 0.03], [3900, 0.06], [1700, 0.1]]) tone(t, 'sine', f * rnd(0.97, 1.03), f * 0.8, 0.14, 0.05 * v, d); }, // glassy crack (armor vest broken)
};
const BLIP = { hit: [900, 'square'], head: [1400, 'sine'], magout: [420, 'square'], magin: [760, 'square'], rack: [1500, 'square'] };
export function sfx(type, vol = 1) {
  if (!ctx) return;
  const t = ctx.currentTime;
  if (GUNS.has(type)) { pv = rnd(0.93, 1.07); punch(t, (PUNCH[type] || 1) * vol); STATS.shots.push(+pv.toFixed(3)); }
  STATS.sfx = (STATS.sfx || []).slice(-40); STATS.sfx.push(type); // test hook: recent sound names
  if (WSFX[type]) WSFX[type](t, vol);
  else { const [f, w] = BLIP[type] || [220, 'sine']; tone(t, w, f, f * 0.999, 0.08, 0.08 * vol); } // short UI-ish blips (hit, reload steps, hurt)
  pv = 1;
}

// ---------- Player movement sounds ----------
// Footsteps: called every frame with horizontal speed; a step plays every stride (stride grows with speed, so running = faster cadence).
let stepDist = 0, stepFoot = 0;
export function footsteps(dt, speed, grounded) {
  if (!ctx) return;
  if (!grounded || speed < 1.2) { stepDist = Math.min(stepDist, 0.6); return; } // first step lands quickly after you start moving
  stepDist += speed * dt;
  const stride = 1.6 + speed * 0.17; // walk 5.6 m/s ≈ 2.2 steps/s, sprint 8.4 m/s ≈ 2.8 steps/s
  if (stepDist < stride) return;
  stepDist -= stride; stepFoot ^= 1; STATS.steps++;
  const t = ctx.currentTime, run = Math.min(1, speed / 8.4), v = 0.55 + run * 0.45;
  pv = rnd(0.88, 1.12) * (stepFoot ? 1 : 0.94); // random pitch + slight left/right difference
  tone(t, 'sine', 120, 55, 0.07, 0.17 * v); // heel thud (kept a little under other players' steps so theirs cut through)
  noiseBurst(t, 0.06 + run * 0.03, 2.5, 'bandpass', 1500, 600, 0.12 * v, 1.4); // grit under the sole
  pv = 1;
}
// Other players' footsteps (rivals, squad bots, your online mate), placed in 3D so you can tell where they are.
// x/y/z = the step's position relative to the camera, in camera space (x right, y up, -z ahead), in meters.
// HRTF panning gives left/right/behind; volume falls off linearly to silence at STEP_HEAR; far and behind steps sound duller.
export const STEP_HEAR = 30; // meters: beyond this you hear nothing
const STEP_MIX = { enemy: 1.0, ally: 0.45 }; // enemies loud and clear, teammates softer
export function stepAt(x, y, z, speed, enemy = true) {
  if (!ctx) return;
  const d = Math.hypot(x, y, z); if (d > STEP_HEAR) return;
  const t = ctx.currentTime, run = Math.min(1, speed / 8.4), v = 0.7 + run * 0.5;
  const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'linear'; p.refDistance = 2; p.maxDistance = STEP_HEAR; p.rolloffFactor = 1;
  if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = (9000 - 5500 * d / STEP_HEAR) * (z > 0 ? 0.6 : 1); // behind you = muffled, a clear front/back cue
  const g = ctx.createGain(); g.gain.value = enemy ? STEP_MIX.enemy : STEP_MIX.ally;
  g.connect(lp).connect(p).connect(sfxBus);
  pv = rnd(0.86, 1.1);
  tone(t, 'sine', 105, 48, 0.09, 0.5 * v, 0, g); // heavy heel thud
  noiseBurst(t, 0.07 + run * 0.03, 2.5, 'bandpass', 1700, 650, 0.42 * v, 1.3, g); // grit
  noiseBurst(t, 0.025, 1, 'highpass', 3800, 3000, 0.2 * v, 1, g); // sharp sole scuff: the high end is what the ear uses to place a sound
  pv = 1; STATS.osteps = (STATS.osteps || 0) + 1; STATS.lastStep = [+x.toFixed(1), +y.toFixed(1), +z.toFixed(1), enemy];
  setTimeout(() => { try { g.disconnect(); p.disconnect(); } catch (e) { /* already gone */ } }, 500);
}
// Jump: short airy whoosh on takeoff.
export function jumpSound(vol = 1) {
  if (!ctx) return; const t = ctx.currentTime; pv = rnd(0.94, 1.06); STATS.jumps++;
  noiseBurst(t, 0.22, 1.6, 'bandpass', 500, 2200, 0.28 * vol, 1.1); // rising whoosh
  tone(t, 'sine', 150, 80, 0.06, 0.12 * vol); // push-off
  pv = 1;
}
// Landing: soft thud, heavier from higher falls (impact = downward speed in m/s).
export function landSound(impact) {
  if (!ctx) return; const t = ctx.currentTime, v = Math.min(1.3, 0.35 + impact / 14); pv = rnd(0.92, 1.06); STATS.lands++;
  tone(t, 'sine', 110, 40, 0.14, 0.4 * v);
  noiseBurst(t, 0.1, 2.5, 'lowpass', 900, 200, 0.25 * v);
  pv = 1;
}
// Slide: looping scrape that lasts exactly as long as the slide. Call every frame with on/off and the current speed.
let slideSrc = null, slideGain = null, slideF = null, slideSeen = 0;
export function slideLoop(on, speed = 0) {
  if (!ctx) return;
  slideSeen = performance.now();
  const t = ctx.currentTime;
  if (on && !slideSrc) {
    slideSrc = ctx.createBufferSource(); slideSrc.buffer = noiseBuf(1); slideSrc.loop = true;
    slideF = ctx.createBiquadFilter(); slideF.type = 'bandpass'; slideF.Q.value = 0.9;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 180;
    slideGain = ctx.createGain(); slideGain.gain.setValueAtTime(0.0001, t); slideGain.gain.exponentialRampToValueAtTime(0.3, t + 0.03);
    slideSrc.connect(hp).connect(slideF).connect(slideGain).connect(sfxBus); slideSrc.start(t, Math.random());
    noiseBurst(t, 0.12, 2, 'lowpass', 1400, 400, 0.22); // initial drop onto the ground
    STATS.slides++; STATS.slideStart = t;
  }
  if (slideSrc) {
    if (on) { // pitch + level follow speed: scrape dulls as you slow down
      const k = Math.min(1, speed / 11.5);
      slideF.frequency.setTargetAtTime(380 + 900 * k, t, 0.05);
      slideGain.gain.setTargetAtTime(0.08 + 0.24 * k, t, 0.05);
    } else {
      const s = slideSrc; slideGain.gain.setTargetAtTime(0.0001, t, 0.04); s.stop(t + 0.25); STATS.slideLen = t - STATS.slideStart;
      slideSrc = null;
    }
  }
}

// ---------- UI sounds (menus) ----------
export function uiSound(type) {
  if (!initAudio()) return;
  const t = ctx.currentTime;
  if (type === 'scratch') { // vinyl scratch: band-passed noise with a fast pitch swoop
    const len = 0.22, buf = ctx.createBuffer(1, ctx.sampleRate * len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.sin((i / d.length) * Math.PI);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(3200, t + 0.08); f.frequency.exponentialRampToValueAtTime(400, t + 0.2);
    const g = ctx.createGain(); g.gain.value = 0.5;
    src.connect(f).connect(g).connect(sfxBus); src.start(t);
  } else if (type === 'static') noiseBurst(t, 0.35, 1, 'highpass', 1400, 1400, 0.18); // CRT static burst
  else for (const [dt, fr] of [[0, 1800], [0.045, 900]]) tone(t, 'square', fr, fr * 0.999, 0.03, 0.06, dt); // cassette click
}

// ---------- Music: 3 synthwave songs, played in random order (bass, arpeggio, pads, drum machine) ----------
// A step sequencer on a look-ahead clock: notes are scheduled ~0.2 s ahead on the audio clock, so playback never drifts or gaps.
// Each song = 8 bars of 16th steps, repeated `passes` times (~2 min), then a short breath and the next random song (never the same twice in a row).
// Chords: [bass root, [pad notes]] as MIDI numbers. Drum patterns: 16-bit masks, one bit per 16th (left = beat 1).
// To add a song, copy one entry. All music goes through the music bus, so the MUSIC slider controls it.
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const SONGS = [
  { name: 'NIGHT SHIFT', bpm: 96, passes: 6, // A minor, the original loop: pulsing bass, bouncing arp
    chords: [[45, [57, 60, 64]], [41, [57, 60, 65]], [48, [55, 60, 64]], [43, [55, 59, 62]], [45, [57, 60, 64]], [41, [57, 60, 65]], [38, [57, 62, 65]], [40, [56, 59, 64]]],
    arp: [0, 1, 2, 1, 0, 2, 1, 2], arpEvery: 1, arpWave: 'square', arpLift: 12, bass: 'pulse', padCut: 1100,
    kick: 0b1000100010001000, snare: 0b0000100000001000, hat: 0b1010101010101010, ohat: 0b0010000000100000 },
  { name: 'CONCRETE TIDE', bpm: 82, passes: 5, // D minor, slow half-time: long bass notes, sparse triangle arp, wide pads
    chords: [[38, [57, 62, 65]], [34, [58, 62, 65]], [43, [58, 62, 67]], [45, [57, 61, 64]], [38, [57, 62, 65]], [34, [58, 62, 65]], [41, [57, 60, 65]], [45, [55, 61, 64]]],
    arp: [0, 2, 1, 2], arpEvery: 2, arpWave: 'triangle', arpLift: 12, bass: 'half', padCut: 900,
    kick: 0b1000000000100000, snare: 0b0000000010000000, hat: 0b1000100010001000, ohat: 0b0000000000000010 },
  { name: 'NEON PURSUIT', bpm: 112, passes: 7, // E minor, driving: 16th-note bass, four-on-the-floor, fast saw arp
    chords: [[40, [55, 59, 64]], [36, [55, 60, 64]], [38, [54, 57, 62]], [35, [54, 59, 62]], [40, [55, 59, 64]], [36, [55, 60, 64]], [33, [57, 60, 64]], [35, [54, 59, 63]]],
    arp: [0, 1, 2, 3, 2, 1, 0, 1], arpEvery: 1, arpWave: 'sawtooth', arpLift: 12, bass: 'drive', padCut: 1300,
    kick: 0b1000100010001000, snare: 0b0000100000001000, hat: 0b0010001000100010, ohat: 0b0000000000000000, hat16: true },
];
const M = { next: 0, step: 0, timer: 0, delay: null, song: null, pass: 0, order: [], rest: 0 };
let STEP = 60 / SONGS[0].bpm / 4; // length of one 16th note for the current song
function nextSong() { // random order: shuffle all songs, never start a new round with the song that just played
  if (!M.order.length) { M.order = SONGS.map((_, i) => i).sort(() => Math.random() - 0.5); if (M.song && SONGS[M.order[0]] === M.song && M.order.length > 1) M.order.push(M.order.shift()); }
  M.song = SONGS[M.order.shift()]; M.pass = 0; M.step = 0;
  STEP = 60 / M.song.bpm / 4;
  if (M.delay) M.delay.delayTime.setValueAtTime(STEP * 3, ctx.currentTime); // dotted-8th echo follows the tempo
  STATS.song = M.song.name; STATS.songs.push(M.song.name);
}
function startMusic() {
  const d = ctx.createDelay(1); d.delayTime.value = STEP * 3;
  const fb = ctx.createGain(); fb.gain.value = 0.35; const dl = ctx.createBiquadFilter(); dl.type = 'lowpass'; dl.frequency.value = 2200;
  d.connect(dl).connect(fb).connect(d); dl.connect(musicBus); M.delay = d;
  nextSong(); M.next = ctx.currentTime + 0.1;
  M.timer = setInterval(schedule, 40);
}
function schedule() {
  if (slideSrc && performance.now() - slideSeen > 250) slideLoop(false); // game stopped updating the player mid-slide (left the match): never leave the scrape running
  if (!ctx || ctx.state !== 'running') { M.next = ctx ? ctx.currentTime + 0.1 : 0; return; }
  if (M.next < ctx.currentTime - 0.5) M.next = ctx.currentTime + 0.05; // tab was asleep: rejoin the clock instead of a burst of notes
  while (M.next < ctx.currentTime + 0.2) {
    playStep(M.step, M.next); M.next += STEP; M.step++;
    if (M.step >= 16 * M.song.chords.length) { // end of a pass
      M.step = 0;
      if (++M.pass >= M.song.passes) { M.next += 1.8; nextSong(); } // short breath (reverb tail rings out), then the next song
    }
  }
}
function playStep(s, t) {
  const S = M.song, bar = Math.floor(s / 16), i = s % 16, bit = 1 << (15 - i), [root, pad] = S.chords[bar];
  const intro = M.pass === 0 && bar < 2; // first 2 bars of a song: pads + bass only, so songs ease in
  if (i === 0) { padChord(t, pad, STEP * 16, S.padCut); STATS.bars++; }
  if (S.bass === 'pulse' && i % 2 === 0) bass(t, root + (i % 4 === 2 ? 12 : 0), STEP * 1.8); // pulsing 8ths, octave bounce
  if (S.bass === 'half' && (i === 0 || i === 10)) bass(t, root, STEP * (i ? 5 : 9), 700); // long held notes
  if (S.bass === 'drive') bass(t, root + (i % 8 === 6 ? 12 : 0), STEP * 0.9, 1800); // galloping 16ths
  if (intro) return;
  if (i % S.arpEvery === 0) { const k = S.arp[(i / S.arpEvery) % S.arp.length]; arp(t, (k < pad.length ? pad[k] : pad[0] + 12) + S.arpLift + (i >= 8 && bar % 2 ? 12 : 0), STEP * S.arpEvery * 0.9, S.arpWave); }
  if (S.kick & bit) kick(t);
  if (S.snare & bit) snare(t);
  if (S.hat & bit) hat(t, 0.05, 0.05);
  if (S.hat16 && !(S.hat & bit)) hat(t, 0.03, 0.022);
  if (S.ohat & bit) hat(t, 0.18, 0.03);
  if (i === 15 && bar % 4 === 3) { snare(t, 0.5); snare(t + STEP / 2, 0.7); } // little fill into the next phrase
}
function voice(t, type, freq, len, peak, att, cutoff, out, det = 0) {
  const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq; o.detune.value = det;
  f.type = 'lowpass'; f.frequency.value = cutoff;
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + att); g.gain.setTargetAtTime(0.0001, t + len, len * 0.25 + 0.02);
  o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + len * 2 + 0.2);
  return f;
}
function bass(t, n, len, cut = 1400) { // retro synth bass: saw + sub with a plucky filter
  const f = voice(t, 'sawtooth', mtof(n), len, 0.2, 0.005, cut, musicBus);
  f.frequency.setValueAtTime(cut, t); f.frequency.exponentialRampToValueAtTime(220, t + len); f.Q.value = 6;
  voice(t, 'sine', mtof(n - 12), len, 0.16, 0.005, 400, musicBus);
}
function arp(t, n, len, wave = 'square') { // bright arp into the echo
  const f = voice(t, wave, mtof(n), len, wave === 'triangle' ? 0.07 : wave === 'sawtooth' ? 0.032 : 0.045, 0.004, 3000, musicBus);
  const g2 = ctx.createGain(); g2.gain.value = 0.6; f.connect(g2).connect(M.delay);
}
function padChord(t, notes, len, cut = 1100) { // warm detuned-saw pad with slow attack, into the reverb
  for (const n of notes) for (const det of [-9, 9]) {
    const f = voice(t, 'sawtooth', mtof(n), len, 0.022, len * 0.3, cut, musicBus, det);
    const g2 = ctx.createGain(); g2.gain.value = 0.7; f.connect(g2).connect(verb);
  }
}
function kick(t) {
  const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine';
  o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
  g.gain.setValueAtTime(0.55, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  o.connect(g).connect(musicBus); o.start(t); o.stop(t + 0.4);
}
function snare(t, v = 1) { // gated-reverb style 80s snare: noise + body tone, sent to the reverb
  const src = ctx.createBufferSource(); src.buffer = noiseBuf(1);
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.6;
  const g = ctx.createGain(); g.gain.setValueAtTime(0.28 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
  src.connect(f).connect(g); g.connect(musicBus); g.connect(verb); src.start(t, Math.random() * 0.5); src.stop(t + 0.25);
  const o = ctx.createOscillator(), og = ctx.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(160, t + 0.08);
  og.gain.setValueAtTime(0.18 * v, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.1); o.connect(og).connect(musicBus); o.start(t); o.stop(t + 0.12);
}
function hat(t, len, v) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf(1);
  const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7500;
  const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
  src.connect(f).connect(g).connect(musicBus); src.start(t, Math.random() * 0.5); src.stop(t + len + 0.02);
}
