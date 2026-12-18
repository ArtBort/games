// ---------- SELF-LEARNING BOTS ----------
// Each rival gets "DNA": multipliers on its tactics (cover, push, flank, peek, range...).
// Aim, reaction and speed are never touched, so bots get smarter, not aimbot-y, and Easy stays easy.
// After every round the DNA is scored; every generation the best DNA is kept and the rest are
// replaced by mutated children of the winners. A frozen default DNA (G0) still plays 1 round in 6
// so "learned vs default" can be compared against the same player.
// Pure logic, no game imports: game.js feeds it numbers (see blDiff / blRoundEnd there).

export const GENES = { // name: [min, max, plain-words label when higher, when lower]
  cover:     [0.6, 1.6, 'takes cover more', 'takes cover less'],
  push:      [0.5, 1.8, 'pushes you more', 'pushes you less'],
  flank:     [0.5, 1.8, 'flanks more', 'flanks less'],
  dodge:     [0.6, 1.5, 'dodges more', 'dodges less'],
  expose:    [0.5, 1.8, 'stays out in the open longer', 'ducks back to cover sooner'],
  range:     [0.6, 1.6, 'fights from further away', 'fights up close'],
  strafeMin: [0.6, 1.6, 'strafes in longer runs', 'changes direction faster'],
  peekSpeed: [0.6, 1.6, 'peeks faster', 'peeks slower'],
  hold:      [0.5, 1.8, 'holds angles longer', 'holds angles shorter'],
  lean:      [0.5, 1.6, 'leans round corners more', 'leans less'],
  slide:     [0.5, 1.8, 'slides more', 'slides less'],
};
export const SQUAD_GENES = { // TDM / CTF / FLAG RUSH enemy squads: one DNA for the whole team, scored per match
  keep:   [0.6, 1.6, 'fights from further away', 'fights up close'],
  strafe: [0.5, 1.8, 'strafes in longer runs', 'changes direction faster'],
  chase:  [0.4, 1.8, 'closes in harder', 'holds its ground'],
  hunt:   [0.4, 2.0, 'hunts you down longer', 'gives up the chase sooner'],
  intel:  [0.4, 2.0, 'shares your position longer', 'acts on its own'],
  attack: [0.5, 1.6, 'sends more attackers', 'keeps more defenders'],
  post:   [0.5, 1.8, 'defends further out', 'defends close to the flag'],
};
export const POP = 6, TRIALS = 2, CONTROL_EVERY = 6, WINDOW = 60, HIST_MAX = 200;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = (v) => Math.round(v * 100) / 100;

export function fitness(r) { // 0..1: half for the round win, a quarter each for damage dealt and damage avoided
  const dealt = r.pHp0 > 0 ? clamp((r.pHp0 - r.pHp) / r.pHp0, 0, 1) : 0;
  const taken = r.bHp0 > 0 ? clamp((r.bHp0 - r.bHp) / r.bHp0, 0, 1) : 1;
  return { f: 0.5 * (r.botWon ? 1 : 0) + 0.25 * dealt + 0.25 * (1 - taken), dealt, taken };
}

export function createLearner({ genes = GENES, load = () => null, save = () => {}, rng = Math.random, pop = POP, trials = TRIALS, controlEvery = CONTROL_EVERY, start = null, fixed = null } = {}) {
  // pop/trials/controlEvery: population size, rounds per member before a new generation, default-DNA round spacing (0 = never)
  // start: genes the first generation grows from (e.g. bot-vs-bot trained DNA) · fixed: [{id, g}] played in turn, never evolved (evaluation)
  const gauss = () => { let u = 0, v = 0; while (!u) u = rng(); while (!v) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const GENES_ = genes, GENE_IDS = Object.keys(GENES_);
  const base = () => Object.fromEntries(GENE_IDS.map((k) => [k, 1]));
  const mutate = (g, sigma) => { const o = {}; for (const k of GENE_IDS) { const [a, b] = GENES_[k]; o[k] = r2(clamp(g[k] * Math.exp(gauss() * sigma), a, b)); } return o; };
  const cross = (a, b) => Object.fromEntries(GENE_IDS.map((k) => [k, rng() < 0.5 ? a[k] : b[k]]));
  const fresh = () => {
    const s = { v: 1, on: true, gen: 1, next: 1, rounds: 0, pop: [], ctl: { id: 'G0', g: base(), n: 0, sum: 0, w: 0 }, recent: [], hist: [], best: null };
    if (fixed) { s.pop = fixed.map((f) => ({ id: f.id, g: { ...base(), ...f.g }, n: 0, sum: 0, w: 0, born: 1 })); return s; }
    const g0 = start ? { ...base(), ...start } : base();
    s.pop.push(member(s, g0)); // gen 1 starts from the default (or trained) DNA plus variations
    while (s.pop.length < pop) s.pop.push(member(s, mutate(g0, start ? 0.12 : 0.25)));
    return s;
  };
  const member = (s, g) => ({ id: 'D' + (s.next++), g, n: 0, sum: 0, w: 0, born: s.gen });
  let S = null;
  try { const o = fixed ? null : load(); if (o && o.v === 1 && Array.isArray(o.pop) && o.pop.length) S = o; } catch (e) { /* corrupt: start over */ }
  if (!S) S = fresh();
  for (const m of [...S.pop, S.ctl]) for (const k of GENE_IDS) if (!(m.g[k] > 0)) m.g[k] = 1; // new genes added later default to 1
  const persist = () => { try { save(S); } catch (e) { /* storage full or unavailable */ } };
  const mean = (m) => (m.n ? m.sum / m.n : 0);
  const cache = new Map();
  let cur = null;

  function choose() { // the default DNA every CONTROL_EVERY rounds, otherwise the least-tested member
    if (fixed) return S.pop[S.rounds % S.pop.length];
    if (controlEvery && (S.rounds + 1) % controlEvery === 0) return S.ctl;
    let lo = Infinity, pick = []; for (const m of S.pop) { if (m.n < lo) { lo = m.n; pick = [m]; } else if (m.n === lo) pick.push(m); }
    return pick[(rng() * pick.length) | 0];
  }
  function evolve() {
    const ranked = [...S.pop].sort((a, b) => mean(b) - mean(a)), elite = ranked.slice(0, Math.max(1, Math.floor(S.pop.length / 2)));
    const n = S.pop.reduce((t, m) => t + m.n, 0), w = S.pop.reduce((t, m) => t + m.w, 0);
    const win = S.recent.filter((x) => !x.c), ctl = S.recent.filter((x) => x.c);
    const avg = (a, k) => (a.length ? a.reduce((t, x) => t + x[k], 0) / a.length : null);
    S.hist.push({ gen: S.gen, n, botWinRate: n ? r2(w / n) : 0, fit: r2(S.pop.reduce((t, m) => t + m.sum, 0) / Math.max(1, n)), best: r2(mean(ranked[0])),
      learnedFit: avg(win, 'f') == null ? null : r2(avg(win, 'f')), defaultFit: avg(ctl, 'f') == null ? null : r2(avg(ctl, 'f')), bestId: ranked[0].id, bestGenes: { ...ranked[0].g } });
    while (S.hist.length > HIST_MAX) S.hist.shift();
    S.best = { id: ranked[0].id, g: { ...ranked[0].g }, fit: r2(mean(ranked[0])), gen: S.gen };
    S.gen++;
    // elites stay but count for half, so a lucky streak has to hold up again
    const kids = []; for (let i = elite.length; i < S.pop.length; i++) { const a = elite[(rng() * elite.length) | 0], b = elite[(rng() * elite.length) | 0]; kids.push(member(S, mutate(cross(a.g, b.g), 0.12))); }
    for (const m of elite) { m.n /= 2; m.sum /= 2; m.w /= 2; }
    S.pop = [...elite, ...kids]; cache.clear();
  }

  return {
    GENES: GENES_, POP, TRIALS,
    get genes() { return cur ? cur.m.g : null; }, // the DNA of the round/match in play
    get enabled() { return S.on; }, set enabled(v) { S.on = !!v; persist(); },
    get cur() { return cur; }, get state() { return S; },
    begin(ctx) { const m = choose(); cur = { m, pHp0: ctx.pHp, bHp0: ctx.bHp, t0: ctx.t, diff: ctx.diff || 'normal', style: ctx.style || '' }; return cur; },
    abort() { cur = null; },
    apply(D) { // a copy of the DIFF row (with style baked in) with this DNA's multipliers; aim knobs untouched
      if (!cur || !D) return D; const g = cur.m.g, key = cur.m.id;
      let byD = cache.get(D); if (!byD) cache.set(D, (byD = {}));
      if (byD[key]) return byD[key];
      const St = D.style || {};
      const st = { ...St, peekSpeed: (St.peekSpeed ?? 0.7) * g.peekSpeed, hold: (St.hold ?? 1) * g.hold, lean: clamp((St.lean ?? 0.7) * g.lean, 0, 1), slide: (St.slide ?? 1) * g.slide };
      if (St.range) st.range = [St.range[0] * g.range, St.range[1] * g.range];
      return (byD[key] = { ...D, style: st, cover: clamp(D.cover * g.cover, 0, 1.05), push: clamp(D.push * g.push, 0, 1), flank: clamp(D.flank * g.flank, 0, 1), dodge: clamp(D.dodge * g.dodge, 0, 1),
        expose: D.expose * g.expose, range: D.range * g.range, strafeMin: D.strafeMin * g.strafeMin, dna: key });
    },
    end(r) { // r: { botWon, pHp, bHp, t }; returns the round record
      if (!cur) return null; const c = cur; cur = null;
      const sc = fitness({ ...r, pHp0: c.pHp0, bHp0: c.bHp0 }), m = c.m;
      m.n++; m.sum += sc.f; if (r.botWon) m.w++;
      S.rounds++;
      const rec = { id: m.id, c: m === S.ctl, f: r2(sc.f), w: r.botWon ? 1 : 0, dealt: r2(sc.dealt), t: r2(Math.max(0, (r.t - c.t0))), diff: c.diff, gen: S.gen };
      S.recent.push(rec); while (S.recent.length > WINDOW) S.recent.shift();
      let evolved = false;
      if (!fixed && S.pop.every((x) => x.n >= trials)) { evolve(); evolved = true; }
      persist(); return { ...rec, evolved };
    },
    reset() { S = { ...fresh(), on: S.on }; cache.clear(); cur = null; persist(); },
    summary() { // numbers for the Bot Progress panel
      const L = S.recent.filter((x) => !x.c), C = S.recent.filter((x) => x.c);
      const rate = (a) => (a.length ? a.reduce((t, x) => t + x.w, 0) / a.length : null), fit = (a) => (a.length ? a.reduce((t, x) => t + x.f, 0) / a.length : null);
      const champ = S.best || { id: S.pop[0].id, g: S.pop[0].g, fit: null, gen: S.gen };
      const traits = GENE_IDS.map((k) => [k, champ.g[k]]).filter(([, v]) => Math.abs(v - 1) >= 0.15).sort((a, b) => Math.abs(b[1] - 1) - Math.abs(a[1] - 1))
        .slice(0, 4).map(([k, v]) => GENES_[k][v > 1 ? 2 : 3]);
      const left = S.pop.reduce((t, m) => t + Math.ceil(Math.max(0, trials - m.n)), 0);
      return { on: S.on, gen: S.gen, rounds: S.rounds, learned: { n: L.length, winRate: rate(L), fit: fit(L) }, def: { n: C.length, winRate: rate(C), fit: fit(C) },
        champ, traits, hist: S.hist, nextGenIn: left };
    },
    seed(g, tag) { // put trained DNA into the population once per training run (replaces the weakest member)
      if (!g || S.seeded === tag) return false;
      const worst = [...S.pop].sort((a, b) => mean(a) - mean(b))[0], m = member(S, { ...base(), ...g });
      S.pop[S.pop.indexOf(worst)] = m; S.seeded = tag; cache.clear(); persist(); return true;
    },
    members() { return S.pop.map((m) => ({ id: m.id, g: { ...m.g }, n: m.n, fit: m.n ? m.sum / m.n : null, winRate: m.n ? m.w / m.n : null })); },
    info() { return { gen: S.gen, rounds: S.rounds, on: S.on }; },
  };
}
