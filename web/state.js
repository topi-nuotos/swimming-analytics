// ── Application state ─────────────────────────────────────────────────────────
// Mutable singletons shared across modules. Objects are mutated in place,
// never reassigned, so importing modules see the same live state.

// Clubs run on a season (1 Aug → 31 Jul) keyed by its start year. The current
// season's start year is this calendar year from August on, else last year.
export function currentSeason() {
  const d = new Date();
  return d.getMonth() + 1 >= 8 ? d.getFullYear() : d.getFullYear() - 1;
}

export const FILTERS = {
  stroke:   'free',
  distance: 50,
  gender:   'all',
  course:   'all',
  xAxis:    'age',
  yAxis:    'time',
  breakdown: 'distance',
  lang:     'fi',
  swimmerId:        null,
  swimmerBirthYear: null,
  swimmerSearch:    '',
  selectedClub:     'all',
  compareSwimmers:  [],
  compareSearch:    '',
  birthYears:       [],
  activeTab:        'A',
  year:             currentSeason(),
  showAdvancedFilters: false,
};


export const UI_STATE = { railCollapsed: (() => { try { return localStorage.getItem('aqua_rail_collapsed') === '1'; } catch { return false; } })(), clubDropdownOpen: false, clubSearch: '', swimDropdownOpen: false, swimSearch: '', birthYearDropdownOpen: false, ageByDropdownOpen: false, seuraAgeDropdownOpen: false, tableSort: { col: 'date', dir: 'desc' }, rinnakkaisSort: { col: 'diff', dir: 'desc' }, kausiSort: { col: 'birth_year', dir: 'asc' }, kausiSearch: '', rinnakkaisView: 'analyysi', subView: { B: 'yleiskatsaus', C: 'kehitys' },
  // Kilpailut view (Tab E sub-view): expanded competitions, the Contest filter
  // selection + its dropdown, and the record window (2-year default vs all-time).
  kilpailutExpanded: [], kilpailutContests: [], kilpailutDropdownOpen: false, recordWindow: 'two' };


// ── Viestikone (Tab V) state ────────────────────────────────────────────────
// Relay builder. `subView` picks Osallistujat vs Joukkueet. `roster` is the
// set of participant swimmer ids (null = "all", the default before the roster
// is touched). Per-team arrays hold the age-group cutoff, selected variant,
// leg overrides (swaps) and per-team bans. All optimisation runs client-side
// in web/relay.js from the cached candidate rows in DATA.relayRows, so only a
// club change re-queries.
export const VIESTI_STATE = {
  subView:   'osallistujat',   // 'osallistujat' | 'joukkueet'
  relay:     'med50',          // key into RELAY_DEFS
  course:    '25m',            // target pool: '25m' | '50m'
  series:    'M',              // 'M' | 'W' | 'X' (mixed)
  basis:     'season',         // 'season' | 'all'
  teamCount: 2,                // 1..10
  roster:    null,             // Set<id> of participants, null = all
  rosterSearch: '',
  activeOnly: true,            // only active swimmers (Tempus Open status; fallback: raced this season)
  showAge:   false,            // show each team's combined age (sum of leg ages)
  expanded:  new Set(),        // age-group keys expanded on Osallistujat (empty = all collapsed)
  teams:     [],               // [{ maxAge, sel, ovr:{legIdx→id}, ban:Set<id> }]
  swap:      null,             // { t, l } open swap picker, or null
  loadedClub: null,            // club the cached DATA.relayRows belong to
};

// Fresh per-team config array of length n (age=all, optimum selected, no edits).
export function makeViestiTeams(n) {
  return Array.from({ length: n }, () => ({ maxAge: null, sel: 0, ovr: {}, ban: new Set() }));
}


// ── Ikäryhmävertailu (Tab F) state ──────────────────────────────────────────
export const AGE_VIEW = {
  birthYears:          [],      // selected birth years
  gender:              'all',   // 'all' | 'f' | 'm'
  stroke:              'all',   // 'all' | free | back | breast | fly | im
  distance:            null,    // number | null
  course:              'all',   // 'all' | '50m' | '25m'
  yAxis:               'aqua',  // 'aqua' | 'rudolph' | 'suil' | 'time'
  distAge:             15,      // age used by the Jakauma chart
  availableBirthYears: null,    // null = not yet loaded
  cache:               {},      // keyed kehitys_/jakauma_/uimarit_<birthYear>
};


// Tab A preferences remembered between visits (see saveSeuraPrefs).
const SEURA_PREF_KEYS = { group: 'aqua_seura_group', advanced: 'aqua_seura_advanced' };
function readPref(key, fallback) {
  try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
  catch { return fallback; }
}
export const SEURA_MAX_CLUBS = 5;   // = PALETTE length in charts/theme.js

export const SEURA_STATE = {
  // Saved rival group; a `clubs=` URL hash overrides it in readHash().
  selectedClubs: (() => {
    const g = readPref(SEURA_PREF_KEYS.group, []);
    return Array.isArray(g) ? g.filter(c => typeof c === 'string').slice(0, SEURA_MAX_CLUBS) : [];
  })(),
  showAdvanced: readPref(SEURA_PREF_KEYS.advanced, false) === true,  // SUiL/Rudolph/Aqua Δ columns + charts
  gender: 'all',
  ageGroups: [],   // empty = all age groups; otherwise array of AGE_GROUPS keys
  sort: { col: 'swimmers', dir: 'desc' },
  chartView: 'table',
  loaded: false,
  clubSearch: '',
  year: currentSeason() - 1,   // last completed season (set again on load)
  availableYears: [],
};

// Persist the selected clubs and the advanced toggle.
export function saveSeuraPrefs() {
  try {
    localStorage.setItem(SEURA_PREF_KEYS.group, JSON.stringify(SEURA_STATE.selectedClubs));
    localStorage.setItem(SEURA_PREF_KEYS.advanced, JSON.stringify(SEURA_STATE.showAdvanced));
  } catch { /* storage unavailable (private mode): keep in-memory state only */ }
}


export const DATA = {
  swimmerList:     [],   // [{id, name, birth_year, gender, club}]
  clubs:           [],   // distinct club names
  focusTrajectory: [],   // [{age, pts}]  pts meaning depends on yAxis
  raceLog:         [],   // [{date, competition, pool, time, rudolph}]
  bestEvents:      [],   // [{event, aquaPts, rudolphPts, time}]
  countryRef:      [],   // [{age, low, median, high}]  same units as focusTrajectory
  compareInfo:     {},   // id → {name, traj:[{age,pts}]}
  rinnakkaisRows:  [],   // cached filtered rows for the Rinnakkaisvertailu table
  kausiRows:       [],   // cached rows for the Kausitulokset all-events table
  kausiDevIndex:   {},   // Kausitulokset Kehitysindeksi: `${sid}_${stroke}_${dist}` → {index, n}
  kilpailutRows:   [],   // cached rows for the Kilpailut per-competition view
  kilpailutContestList: [], // [{id, name, date, course}] competitions in the loaded set
  relayRows:       [],   // cached queryRelayCandidates() rows for the selected club
  swimmerDevIndex: null, // Tab C: latest dev index for the focus swimmer's current event {year, index, n}
  devIndexTraj:    [],   // Tab C Ikäluokka page: [{period_end, pct_q, pct_12m}] PER-EVENT percentile trajectory for the selected stroke+distance (chart + current position). The KPI index reuses DATA.swimmerDevIndex (per-event gain-residual).
  clubYearly:      [],   // [{club, yr, swimmers}]
  clubImprovers:   [],   // [{club, yr, improvers, swimmers, pct}]
  clubPoints:      [],   // [{club, yr, avg_aqua, avg_rudolph, avg_suil}]
  clubRetention:   [],   // [{club, yr, retention_pct}]
  clubGender:      [],   // [{club, yr, women_pct}]
  clubCohort:      {},   // cache: key → [{club, age_group, cnt}]
  clubDevIndex:    {},   // Kehitysindeksi: club → {yr → {index, n}}
  nationalDevIndex: {},  // Kehitysindeksi, mean of all clubs: yr → index
  analyysiVaAge:      [],  // [{key, label, value, n, noData}] value-add by age group
  analyysiVaStroke:   [],  // [{key, label, value, n, noData}] value-add by stroke
  analyysiVaDistance: [],  // [{key, label, value, n, noData}] value-add by distance
  analyysiYearly:    [],  // [{yr, swimmers, new_swimmers}]
  analyysiRetention: [],  // [{yr, retention_pct}]
  analyysiImprovers: [],  // [{yr, pct}]
  analyysiPoints:    [],  // [{yr, avg_suil}]
  analyysiAge:       { current: [], prev: [] },  // age structure for selected + prior year
  analyysiClub:      '',
  loading:         false,
  birthYears:      [],              // available birth years for the filter
  xRange:          { xMin: 8, xMax: 20 },  // computed from trajectory + birth year
  cohortModeLabel: '',              // '' or '(koko maa)' when year-mode falls back
};


// Runtime flags shared across app.js and the view modules. Mutated in place
// (RUNTIME.dbReady = true) so every importer sees the live value.
export const RUNTIME = { dbReady: false, warnBanner: false };


// Currently selected swimmer (derived from FILTERS + DATA)
export function getSelectedSwimmer() {
  return DATA.swimmerList.find(s => s.id === FILTERS.swimmerId) || null;
}
