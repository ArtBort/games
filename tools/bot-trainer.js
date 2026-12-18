// BOT-VS-BOT TRAINING (runs inside the game page opened with ?train; driven by tools/train-bots.cjs).
// The rival bot (normal game AI + DNA) fights a scripted "sparring" convict that plays the player's side
// through the real controls: touch stick for movement, yaw/pitch for aim, the fire button.
// Sparring styles differ (rusher / mid-range / long-range / camper) and their aim is human-ish
// (reaction delay, wobble, tracking lag), so bots learn tactics that work on more than one kind of player.
import { createLearner } from '../js/botlearn.js?v=parkour1';

const G = window.__dustline, { THREE } = G;
const STYLES = {
  rusher: { range: 5, react: 0.3, spread: 0.05, turn: 7, strafe: [0.3, 0.8], retreatHp: 0, hunt: 1 },
  mid:    { range: 12, react: 0.28, spread: 0.04, turn: 8, strafe: [0.4, 1.1], retreatHp: 0.35, hunt: 0.8 },
  long:   { range: 20, react: 0.25, spread: 0.03, turn: 9, strafe: [0.6, 1.4], retreatHp: 0.5, hunt: 0.5 },
  camper: { range: 16, react: 0.22, spread: 0.035, turn: 9, strafe: [1.0, 2.0], retreatHp: 0.6, hunt: 0.15 },
};
const STYLE_IDS = Object.keys(STYLES);
const DT = 1 / 20, ROUND_MAX = 95; // seconds of sim per round, at most (the round clock is 90 s)
const pick = (a) => a[(Math.random() * a.length) | 0];
const _e = new THREE.Vector3(), _c = new THREE.Vector3();

function newPilot(style) { return { S: STYLES[style], style, seenT: 0, ex: 0, ey: 0, errT: 0, strafe: 1, strafeT: 0, goal: null, goalT: 0, stuckT: 0, last: G.player.pos.clone() }; }
function steer(p, dir) { // world direction -> stick input relative to where the pilot is facing
  const y = G.player.yaw, fx = -Math.sin(y), fz = -Math.cos(y), rx = Math.cos(y), rz = -Math.sin(y);
  G.touch.my = Math.max(-1, Math.min(1, dir.x * fx + dir.z * fz)); G.touch.mx = Math.max(-1, Math.min(1, dir.x * rx + dir.z * rz));
}
function pilotStep(p, dt) {
  const P = G.player, B = G.bot, S = p.S;
  if (P.hp <= 0 || G.match.state !== 'playing') { P.mouseDown = false; G.touch.mx = G.touch.my = 0; return; }
  _e.set(P.pos.x, P.pos.y + P.eye, P.pos.z); _c.set(B.pos.x, (B.pos.y || 0) + 1.25, B.pos.z);
  const vis = !B.dead && B.hp > 0 && !G.blocked(_e, _c);
  p.seenT = vis ? p.seenT + dt : 0;
  if (vis) (p.lastSeen = p.lastSeen || new THREE.Vector3()).copy(_c); // when it can't see the rival it aims where it last saw it
  const tgt = vis || !p.lastSeen ? _c : p.lastSeen;
  const dx = tgt.x - _e.x, dy = tgt.y - _e.y, dz = tgt.z - _e.z, d = Math.hypot(dx, dz);
  // aim: wobble that re-rolls every ~0.35 s, bigger while the rival moves fast
  p.errT -= dt; if (p.errT <= 0) { const sp = Math.hypot(B.vel?.x || 0, B.vel?.z || 0), k = S.spread * (1 + sp * 0.12); p.ex = (Math.random() - 0.5) * 2 * k; p.ey = (Math.random() - 0.5) * k; p.errT = 0.25 + Math.random() * 0.2; }
  {
    const wantY = Math.atan2(-dx, -dz) + p.ex, wantP = Math.atan2(dy, d) + p.ey;
    let dY = wantY - P.yaw; dY = Math.atan2(Math.sin(dY), Math.cos(dY));
    P.yaw += dY * Math.min(1, dt * S.turn); P.pitch += (wantP - P.pitch) * Math.min(1, dt * S.turn);
    const off = Math.abs(dY);
    P.mouseDown = vis && p.seenT > S.react && off < 0.08 + 0.6 / Math.max(2, d);
  }
  // move
  const toB = new THREE.Vector3(dx, 0, dz).normalize(), side = new THREE.Vector3(-toB.z, 0, toB.x);
  p.strafeT -= dt; if (p.strafeT <= 0) { p.strafe = Math.random() < 0.5 ? -1 : 1; p.strafeT = S.strafe[0] + Math.random() * (S.strafe[1] - S.strafe[0]); }
  const low = P.hp < 150 * S.retreatHp;
  if (vis) {
    const wantR = low ? S.range + 8 : S.range, push = Math.max(-1, Math.min(1, (d - wantR) / 4));
    steer(p, toB.clone().multiplyScalar(push).addScaledVector(side, p.strafe * 0.8)); p.goal = null;
  } else if (Math.random() < S.hunt * dt * 3 || p.goal) { // go looking: walk to a spot that can see the rival
    p.goalT -= dt;
    if (!p.goal || p.goalT <= 0 || p.goal.distanceTo(P.pos) < 1.2) {
      let best = null, bs = Infinity;
      for (let i = 0; i < 40; i++) { const w = pick(G.waypoints), dd = w.distanceTo(P.pos); if (dd > 25) continue; const sc = dd + (G.seesFrom(w, _c) ? 0 : 30); if (sc < bs) { bs = sc; best = w; } }
      p.goal = best; p.goalT = 4;
    }
    if (p.goal) steer(p, new THREE.Vector3(p.goal.x - P.pos.x, 0, p.goal.z - P.pos.z).normalize());
  } else steer(p, side.clone().multiplyScalar(p.strafe * 0.3));
  // unstick: barely moved for a second -> sidestep the other way
  p.stuckT = P.pos.distanceTo(p.last) < 0.05 ? p.stuckT + dt : 0; p.last.copy(P.pos);
  if (p.stuckT > 1) { p.strafe = -p.strafe; p.goal = null; p.stuckT = 0; }
}

// Play one round with the current learner; returns the round record from learner.end (via blRoundEnd)
function playRound(diff) {
  const M = G.match;
  if (M.state === 'menu' || M.state === 'matchEnd') { G.setWeapon(pick(G.GEAR_ORDER)); G.startMatch(diff, 'duel'); }
  if (M.state === 'countdown') M.timer = 0;
  if (M.state === 'roundEnd') { M.timer = 0; G.step(DT); }
  const p = newPilot(pick(STYLE_IDS)); let t = 0;
  const y0 = G.match.you, b0 = G.match.bot;
  while (t < ROUND_MAX) {
    if (M.state === 'countdown') M.timer = 0;
    pilotStep(p, DT); G.step(DT); t += DT;
    if (G.match.you !== y0 || G.match.bot !== b0) break;
  }
  G.player.mouseDown = false; G.touch.mx = G.touch.my = 0;
  window.gc?.(); // free the old rival's body now (canvas textures pile up between lazy GCs and crash the page)
  return { style: p.style, botWon: G.match.bot !== b0, t };
}

// Evolve DNA for `rounds` rounds. Returns the learner (members + history).
export function train({ rounds = 300, pop = 8, trials = 4, start = null, state = null, diffs = ['normal', 'hard'], log = () => {} } = {}) {
  const L = createLearner({ pop, trials, controlEvery: 0, start, load: () => state }); // state: resume a run (the page is reloaded between chunks to free memory)
  const old = G.useLearner(L); const t0 = performance.now();
  for (let i = 0; i < rounds; i++) {
    const r = playRound(pick(diffs));
    if ((i + 1) % 10 === 0) log(`round ${i + 1}/${rounds} gen ${L.state.gen} ${((performance.now() - t0) / 1000 / (i + 1)).toFixed(2)} s/round last ${r.style} ${r.botWon ? 'bot' : 'sparring'} won`);
  }
  G.useLearner(old);
  return { summary: L.summary(), members: L.members(), state: L.state };
}
// Head-to-head: each DNA plays the same number of rounds, in turn. Returns per-DNA win rate and score.
export function evaluate(list, { rounds = 120, diffs = ['normal', 'hard'], log = () => {} } = {}) {
  const L = createLearner({ fixed: list, load: () => null }); const old = G.useLearner(L); // members() gives per-DNA totals
  for (let i = 0; i < rounds; i++) { playRound(pick(diffs)); if ((i + 1) % 20 === 0) log(`eval ${i + 1}/${rounds}`); }
  G.useLearner(old); return L.members();
}
export const SPARRING = Object.keys(STYLES);
