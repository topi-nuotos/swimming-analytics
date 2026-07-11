// ── Viestikone relay optimizer ───────────────────────────────────────────────
// Pure lineup optimisation over rows from queryRelayCandidates(). No app
// imports — runs in the browser and under plain `node` for the unit tests.
// The SCM↔LCM offset table lives in dbwasm/queries.js (scmToLcmOffset); it is
// passed in as `offset(stroke, distance)` so this module stays free of the
// DuckDB layer.

export const RELAY_DEFS = {
  fr50:   { legs: ['freestyle', 'freestyle', 'freestyle', 'freestyle'],      distance: 50,  medley: false },
  fr100:  { legs: ['freestyle', 'freestyle', 'freestyle', 'freestyle'],      distance: 100, medley: false },
  med50:  { legs: ['backstroke', 'breaststroke', 'butterfly', 'freestyle'],  distance: 50,  medley: true  },
  med100: { legs: ['backstroke', 'breaststroke', 'butterfly', 'freestyle'],  distance: 100, medley: true  },
};

// Fixed v1 conversion factors for the "arvio" candidates estimated from the
// other distance of the same stroke. Follow-up: derive per stroke/age/gender
// from national data instead.
export const EST_50_FROM_100 = 0.44;
export const EST_100_FROM_50 = 2.30;

// Per-leg candidate pruning bounds the enumeration (applied after roster, age
// and ban filters, so bans cannot exhaust a leg while eligible swimmers remain).
export const PRUNE_PER_LEG    = 10;
export const PRUNE_PER_GENDER = 7;   // per gender for Sekaviesti (mixed) relays
export const VARIANT_COUNT    = 3;
export const MAX_TEAMS        = 10;

// Build the swimmer pool from query rows. Picks, per swimmer and event, the
// best candidate across both courses after normalising to the target pool,
// and derives estimate candidates for missing distances.
//   rows: queryRelayCandidates() output
//   opts: { basis: 'season'|'all', targetCourse: '25m'|'50m', offset: fn }
// Returns [{ id, name, born, gender: 'M'|'W', times: {key: cand}, est: {key: cand} }]
// where key = `${stroke}_${distance}` and cand = { sec, raw, date, course,
// converted, est, src }. `sec` is always in the target course's terms.
export function buildSwimmers(rows, { basis, targetCourse, offset }) {
  const by = new Map();
  for (const r of rows) {
    const raw  = basis === 'season' ? r.season_seconds : r.all_seconds;
    const date = basis === 'season' ? r.season_date    : r.all_date;
    if (raw == null || !(raw > 0)) continue;
    const off  = offset(r.stroke, r.distance);
    const sec  = raw + (r.course === 'SCM' ? off : 0) - (targetCourse === '25m' ? off : 0);
    let sw = by.get(r.id);
    if (!sw) { sw = { id: r.id, name: r.name, born: r.birth_year, gender: r.gender === 'Man' ? 'M' : 'W', times: {}, est: {} }; by.set(r.id, sw); }
    const course = r.course === 'SCM' ? '25m' : '50m';
    const cand = { sec, raw, date, course, converted: course !== targetCourse, est: false, src: null };
    const prev = sw.times[`${r.stroke}_${r.distance}`];
    if (!prev || cand.sec < prev.sec) sw.times[`${r.stroke}_${r.distance}`] = cand;
  }
  for (const sw of by.values()) {
    for (const stroke of ['freestyle', 'backstroke', 'breaststroke', 'butterfly']) {
      for (const [dist, other, factor] of [[50, 100, EST_50_FROM_100], [100, 50, EST_100_FROM_50]]) {
        const key = `${stroke}_${dist}`, okey = `${stroke}_${other}`;
        if (!sw.times[key] && sw.times[okey]) {
          const s = sw.times[okey];
          sw.est[key] = { sec: s.sec * factor, raw: null, date: s.date, course: s.course,
                          converted: s.converted, est: true, src: { distance: other, sec: s.sec, date: s.date, course: s.course } };
        }
      }
    }
  }
  return [...by.values()];
}

// Top-K lineups for one team from `pool`. Only real (non-estimate) times are
// considered — estimates enter a lineup solely through a manual swap.
// Returns [{ sw: [swimmer×4], legs: [cand×4], total }] sorted by total.
// Free relays are deduplicated by swimmer set (three variants = three
// different quartets); medley variants may re-assign the same quartet.
export function lineups(pool, def, series, K = VARIANT_COUNT) {
  const legKeys = def.legs.map(st => `${st}_${def.distance}`);
  const cl = legKeys.map(key => {
    const all = pool.filter(p => p.times[key]).map(p => ({ p, c: p.times[key] })).sort((a, b) => a.c.sec - b.c.sec);
    if (series === 'X') {
      return all.filter(x => x.p.gender === 'M').slice(0, PRUNE_PER_GENDER)
        .concat(all.filter(x => x.p.gender === 'W').slice(0, PRUNE_PER_GENDER));
    }
    return all.slice(0, PRUNE_PER_LEG);
  });
  const best = new Map();
  for (const A of cl[0]) for (const B of cl[1]) {
    if (B.p === A.p) continue;
    for (const C of cl[2]) {
      if (C.p === A.p || C.p === B.p) continue;
      for (const D of cl[3]) {
        if (D.p === A.p || D.p === B.p || D.p === C.p) continue;
        const q = [A, B, C, D];
        if (series === 'X' && q.filter(x => x.p.gender === 'M').length !== 2) continue;
        const ids = q.map(x => x.p.id);
        const sig = def.medley ? ids.join('|') : [...ids].sort((a, b) => a - b).join('|');
        const total = A.c.sec + B.c.sec + C.c.sec + D.c.sec;
        const cur = best.get(sig);
        if (!cur || total < cur.total) best.set(sig, { sw: q.map(x => x.p), legs: q.map(x => x.c), total });
      }
    }
  }
  const out = [...best.values()].sort((a, b) => a.total - b.total);
  if (!def.medley) {
    for (const L of out) {
      const z = L.sw.map((s, i) => ({ s, c: L.legs[i] })).sort((a, b) => a.c.sec - b.c.sec);
      L.sw = z.map(x => x.s); L.legs = z.map(x => x.c);
    }
  }
  return out.slice(0, K);
}

// Build all teams in priority order (A → …). Higher teams consume their
// selected lineup's swimmers before lower teams choose, so a swimmer appears
// in at most one team and a higher team's age class takes precedence.
//   swimmers: buildSwimmers() output already restricted to the participant
//             roster and series gender(s)
//   cfg: { def, series, ageYear, teamCount,
//          teams: [{ maxAge, ban:Set<id>, sel, ovr:{legIdx→swimmerId} }] }
// Returns per team: { ls, sel, chosen:{sw, legs, total, hasEst, ovCount}, pool }
// or { empty: true, pool } when the team cannot be formed.
export function buildTeams(swimmers, cfg) {
  const { def, series, ageYear, teamCount } = cfg;
  let pool = swimmers;
  const teams = [];
  for (let t = 0; t < teamCount; t++) {
    const tc = cfg.teams[t] || {};
    const av = pool.filter(p =>
      !(tc.ban && tc.ban.has(p.id)) &&
      (tc.maxAge == null || (ageYear - p.born) <= tc.maxAge));
    const ls = lineups(av, def, series);
    if (!ls.length) { teams.push({ empty: true, pool: av }); continue; }
    const sel = Math.min(tc.sel || 0, ls.length - 1);
    const chosen = { sw: [...ls[sel].sw], legs: [...ls[sel].legs], total: 0, hasEst: false, ovCount: 0 };
    for (const [li, sid] of Object.entries(tc.ovr || {})) {
      const i = Number(li);
      if (!(i >= 0 && i < 4)) continue;
      const cand = av.find(p => p.id === sid);
      if (!cand) continue;
      if (chosen.sw.some((s, j) => j !== i && s.id === sid)) continue;
      const key = `${def.legs[i]}_${def.distance}`;
      const c = cand.times[key] || cand.est[key];
      if (!c) continue;
      chosen.sw[i] = cand; chosen.legs[i] = c; chosen.ovCount++;
    }
    chosen.total  = chosen.legs.reduce((a, c) => a + c.sec, 0);
    chosen.hasEst = chosen.legs.some(c => c.est);
    teams.push({ ls, sel, chosen, pool: av });
    const used = new Set(chosen.sw.map(s => s.id));
    pool = pool.filter(p => !used.has(p.id));
  }
  return teams;
}

// Replacement candidates for one leg of a team's chosen lineup: swimmers
// available to that team (post age/ban/higher-team filters), not already in
// the lineup, same gender as the outgoing swimmer for mixed relays. Real
// times first (fastest → slowest), then estimates, both flagged.
export function swapCandidates(team, legIdx, def, series, limit = 6) {
  if (team.empty) return [];
  const key = `${def.legs[legIdx]}_${def.distance}`;
  const out = team.chosen.sw[legIdx];
  const av = team.pool.filter(p =>
    !team.chosen.sw.some(s => s.id === p.id) &&
    (series !== 'X' || p.gender === out.gender));
  const real = av.filter(p => p.times[key]).map(p => ({ p, c: p.times[key] })).sort((a, b) => a.c.sec - b.c.sec).slice(0, limit - 1);
  const est  = av.filter(p => !p.times[key] && p.est[key]).map(p => ({ p, c: p.est[key] })).sort((a, b) => a.c.sec - b.c.sec).slice(0, Math.max(1, limit - real.length));
  return real.concat(est);
}
