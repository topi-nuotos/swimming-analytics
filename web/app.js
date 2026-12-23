import { renderHeroChart, renderMiniChart } from './charts/trajectory.js';
import { renderSeuraLineChart, renderSeuraBarChart, renderSeuraAgeBarChart, renderSeuraCohortChart, renderClubOnCountryChart, renderDivergingBarChart } from './charts/clubCharts.js';
import { PALETTE, seriesDash, seriesSwatchStyle, destroyChartsIn } from './charts/theme.js';
import { renderKehityskaarChart, renderJakaumaChart, renderUimarimaara } from './charts/ageGroups.js';
import { renderHeader, renderSidebar, renderSubTabs, renderFilterBar, renderSwimmerRail, renderCompareDropdown, renderCompareSection } from './components.js';
import { renderDevIndexChart } from './charts/devIndex.js';
import { query, initDB, checkRealDataAvailable, isRealDataAvailable, isDevIndexAvailable } from './dbwasm/duck.js';
import { ptsCol, ptsColInfo, genderFilter, courseFilter, scmToLcmOffset, scmOffsetSql, ageGroupFilter, valueAddBasis, vaBasisCol, vaGenderClause, ageGroupCaseSql, valueAddSql, dupSiblingFilter, ageViewGenderClause, ageViewCourseClause, ageViewEventClause, ageViewPtsCol, jakaumaStep, queryCountryRef, queryCompareTrajectory, queryAllEventsForClub, queryClubCompetitionResults, queryClubSwimmers, queryCountryDistribution, queryClubYearlySwimmers, queryClubYearlyImprovers, queryClubYearlyPoints, queryClubYearlyRetention, queryAnalyysiYearlySwimmers, queryAnalyysiRetention, queryAnalyysiImprovers, queryAnalyysiPoints, queryAnalyysiAgeStructure, queryClubYearlyGenderSplit, queryClubCohortDistribution, queryClubDevelopmentIndex, querySwimmerEventDevIndex, queryClubEventDevIndex, queryClubValueAddByAgeGroup, queryClubValueAddByStroke, queryClubValueAddByDistance, queryAvailableBirthYears, queryKehityskaarData, queryJakaumaData, queryUimarimaara, querySwimmerPercentileTrajectory, querySwimmerDevelopmentIndex } from './dbwasm/queries.js';
import { FILTERS, UI_STATE, SEURA_STATE, DATA, AGE_VIEW, RUNTIME, getSelectedSwimmer, currentSeason, SEURA_MAX_CLUBS, saveSeuraPrefs } from './state.js';
import { renderInfoPage, populateRudolphYears, loadRudolphRefTable } from './views/infoPage.js';
import { renderViestikone, loadViestikoneData, handleViestikoneClick, handleViestikoneChange, handleViestikoneInput } from './views/viestikone.js';

// ── i18n ───────────────────────────────────────────────────────────────────

import { t } from './i18n.js';
import { initShell, applyRail, positionSubtabs, animatePageEnter } from './ui/shell.js';
import { formatSeconds, normalizeCourse, fmtRudolph, formatDate, seasonLabel } from './format.js';


// ── Filter state ───────────────────────────────────────────────────────────


// ── UI state ───────────────────────────────────────────────────────────────


let clubDropdownListenerAdded = false;
let swimDropdownListenerAdded = false;
let birthYearDropdownListenerAdded = false;
let ageByDropdownListenerAdded = false;

// ── Dynamic data ───────────────────────────────────────────────────────────


// ── Stroke/distance mappings ───────────────────────────────────────────────

import { DB_STROKE, DB_STROKE_KEY, STROKE_LABEL_KEY, STROKE_KEY_MAP, STROKE_DISTANCES, STROKES, AGE_GROUPS, AGE_PALETTE, JAKAUMA_STEP, validDistancesFor, validCoursesFor, snapDistance, TAB_ICONS } from './constants.js';

// ── Query helpers ──────────────────────────────────────────────────────────

// Returns the points column for non-time modes


// SQL snippet to filter by selected gender (DB stores 'Man' / 'Woman' in swimmer_gender)

// SQL snippet to filter by selected pool size (DB stores LCM / SCM)

// ── Utilities ──────────────────────────────────────────────────────────────

// Format seconds into swim time string

// Normalise DB course values (LCM/SCM) to display strings (50m/25m)

// SCM→LCM conversion offsets per event (seconds to ADD to a 25m time).
// Matches the official conversion table used in the backend (db/database.py).

// SQL expression for SCM→LCM offset, for use in queries spanning all events.
// courseCol/strokeCol/distanceCol are the SQL column references to use.

// Rudolph points always formatted to exactly one decimal place

// Format date — handles Arrow Date32 as JS Date objects, Int32 days-since-epoch, or strings

// ── DuckDB-WASM ────────────────────────────────────────────────────────────
// RUNTIME.dbReady / RUNTIME.warnBanner live on the shared RUNTIME object (state.js) so the
// extracted view modules can read them.


// ── Data loading ───────────────────────────────────────────────────────────

async function loadSwimmerList() {
  const rows = await query(`
    SELECT tempusopen_id AS id, first_name, last_name, birth_year, gender, club
    FROM 'swimmers.parquet'
    ORDER BY last_name, first_name
  `);
  DATA.swimmerList = rows.map(r => ({
    id:         Number(r.id),
    name:       `${r.first_name || ''} ${r.last_name || ''}`.trim(),
    birth_year: Number(r.birth_year),
    gender:     String(r.gender || ''),
    club:       String(r.club || ''),
  }));
  DATA.clubs = [...new Set(DATA.swimmerList.map(s => s.club).filter(Boolean))].sort();
}

async function loadCountryBand(stroke, distance) {
  let birthYearFilter = '';
  DATA.cohortModeLabel = '';

  if (FILTERS.birthYears.length > 0) {
    birthYearFilter = `AND birth_year IN (${FILTERS.birthYears.join(',')})`;
  } else if (FILTERS.xAxis === 'year' && FILTERS.swimmerBirthYear) {
    const countRows = await query(`
      SELECT COUNT(DISTINCT swimmer_id) AS cnt
      FROM 'results.parquet'
      WHERE birth_year = ${FILTERS.swimmerBirthYear}
        AND stroke = '${stroke}'
        AND distance = ${distance}
    `);
    const cnt = Number(countRows[0]?.cnt ?? 0);
    if (cnt >= 5) {
      birthYearFilter = `AND birth_year = ${FILTERS.swimmerBirthYear}`;
    } else {
      DATA.cohortModeLabel = FILTERS.lang === 'fi' ? '(koko maa)' : '(all)';
    }
  }

  try {
    DATA.countryRef = await queryCountryRef(stroke, distance, birthYearFilter);
  } catch (err) {
    console.error('[countryBand] query failed:', err);
    DATA.countryRef = [];
  }
}

async function loadTrajectory(swimmerId, stroke, distance) {
  const cf = courseFilter();

  let sql;
  const ageFrac = `(YEAR(event_date) - birth_year) + (dayofyear(event_date) - 1.0) / 365.25`;
  // Drop the statistics/contest dual-fetch duplicate so a swim is not plotted
  // twice; keeps the later-dated row. Same helper as queryCompareTrajectory.
  const dedup = dupSiblingFilter('r');

  if (FILTERS.yAxis === 'time') {
    const off = scmToLcmOffset(stroke, distance);
    sql = `
      SELECT
        ${ageFrac} AS age,
        -(time_seconds + CASE WHEN course = 'SCM' THEN ${off} ELSE 0 END) AS pts,
        course,
        CAST(event_date AS VARCHAR) AS event_date,
        competition_name
      FROM 'results.parquet' r
      WHERE swimmer_id = ${swimmerId}
        AND stroke = '${stroke}'
        AND distance = ${distance}
        AND time_seconds > 0
        ${cf} ${dedup}
      ORDER BY age
    `;
  } else {
    const col = ptsCol();
    sql = `
      SELECT
        ${ageFrac} AS age,
        ${col}     AS pts,
        course,
        CAST(event_date AS VARCHAR) AS event_date,
        competition_name
      FROM 'results.parquet' r
      WHERE swimmer_id = ${swimmerId}
        AND stroke = '${stroke}'
        AND distance = ${distance}
        AND ${col} IS NOT NULL
        ${cf} ${dedup}
      ORDER BY age
    `;
  }

  const rows = await query(sql);
  DATA.focusTrajectory = rows.map(r => ({
    age: Number(r.age), pts: Number(r.pts), course: String(r.course || ''),
    date: String(r.event_date || '').slice(0, 10),
    competition: r.competition_name || '',
    pool: normalizeCourse(r.course),
  }));
}

async function loadRaceLog(swimmerId, stroke, distance) {
  const cf = courseFilter();
  const orderBy = FILTERS.yAxis === 'time'    ? 'suil_points DESC NULLS LAST'
    : FILTERS.yAxis === 'rudolph' ? 'rudolph_points DESC NULLS LAST'
    : FILTERS.yAxis === 'suil'    ? 'suil_points DESC NULLS LAST'
    : 'aqua_points DESC NULLS LAST';
  // Drop the statistics/contest dual-fetch duplicate (same swim, two source
  // rows differing only by date/competition_id) so each race appears once,
  // keeping the later-dated row. Same helper as the trajectory queries.
  const dedup = dupSiblingFilter('r');
  const rows = await query(`
    SELECT
      CAST(event_date AS VARCHAR) AS event_date,
      competition_name,
      club,
      time_display,
      time_seconds,
      aqua_points,
      rudolph_points,
      suil_points,
      course
    FROM 'results.parquet' r
    WHERE swimmer_id = ${swimmerId}
      AND stroke = '${stroke}'
      AND distance = ${distance}
      AND time_seconds > 0
      ${cf} ${dedup}
    ORDER BY ${orderBy}
  `);

  DATA.raceLog = rows.map(r => ({
    date:        formatDate(r.event_date),
    dateRaw:     r.event_date || '',
    club:        r.club || '–',
    competition: r.competition_name || '–',
    pool:        normalizeCourse(r.course),
    time:        r.time_display || '-',
    timeSec:     Number(r.time_seconds || 0),
    rudolph:     r.rudolph_points,
    aquaPts:     Number(r.aqua_points  || 0),
    suilPts:     Number(r.suil_points  || 0),
  }));
}

async function loadBestEvents(swimmerId) {
  let rankCol, rankDir, whereClause;
  if (FILTERS.yAxis === 'rudolph') {
    rankCol = 'rudolph_points'; rankDir = 'DESC';
    whereClause = 'AND rudolph_points IS NOT NULL AND rudolph_points > 0';
  } else if (FILTERS.yAxis === 'suil') {
    rankCol = 'suil_points'; rankDir = 'DESC';
    whereClause = 'AND suil_points IS NOT NULL AND suil_points > 0';
  } else if (FILTERS.yAxis === 'time') {
    // Rank best events by Aqua points (comparable across events); the time is
    // what gets displayed, but ordering by raw seconds would just float the
    // shortest events to the top, which isn't "best".
    rankCol = 'aqua_points'; rankDir = 'DESC';
    whereClause = 'AND aqua_points IS NOT NULL AND aqua_points > 0';
  } else {
    rankCol = 'aqua_points'; rankDir = 'DESC';
    whereClause = 'AND aqua_points IS NOT NULL AND aqua_points > 0';
  }

  const rows = await query(`
    WITH ranked AS (
      SELECT stroke, distance, time_display, time_seconds, aqua_points, rudolph_points, suil_points,
        ROW_NUMBER() OVER (PARTITION BY stroke, distance ORDER BY ${rankCol} ${rankDir}) AS rn
      FROM 'results.parquet'
      WHERE swimmer_id = ${swimmerId}
        ${whereClause}
    )
    SELECT stroke, distance, time_display, aqua_points, rudolph_points, suil_points
    FROM ranked WHERE rn = 1
    ORDER BY ${rankCol} ${rankDir}
    LIMIT 5
  `);

  DATA.bestEvents = rows.map(r => ({
    event:      `${r.distance}m ${t(STROKE_LABEL_KEY[r.stroke]) || r.stroke}`,
    aquaPts:    Math.round(Number(r.aqua_points)),
    rudolphPts: Number(r.rudolph_points || 0),
    suilPts:    Number(r.suil_points || 0),
    time:       r.time_display || '-',
  }));
}

async function loadBirthYears() {
  const rows = await query(`
    SELECT DISTINCT birth_year
    FROM 'swimmers.parquet'
    WHERE birth_year IS NOT NULL
    ORDER BY birth_year DESC
  `);
  DATA.birthYears = rows.map(r => Number(r.birth_year)).filter(y => y > 1950 && y <= 2025);
}

async function loadCompareTrajectory(swimmerId, name, stroke, distance) {
  const cf = courseFilter();
  const ageFrac = `(YEAR(event_date) - birth_year) + (dayofyear(event_date) - 1.0) / 365.25`;

  let sql;
  if (FILTERS.yAxis === 'time') {
    const off = scmToLcmOffset(stroke, distance);
    sql = `
      SELECT
        ${ageFrac} AS age,
        -(time_seconds + CASE WHEN course = 'SCM' THEN ${off} ELSE 0 END) AS pts
      FROM 'results.parquet'
      WHERE swimmer_id = ${swimmerId}
        AND stroke = '${stroke}'
        AND distance = ${distance}
        AND time_seconds > 0
        ${cf}
      ORDER BY age
    `;
  } else {
    const col = ptsCol();
    sql = `
      SELECT
        ${ageFrac} AS age,
        ${col}     AS pts
      FROM 'results.parquet'
      WHERE swimmer_id = ${swimmerId}
        AND stroke = '${stroke}'
        AND distance = ${distance}
        AND ${col} IS NOT NULL
        ${cf}
      ORDER BY age
    `;
  }

  const rows = await query(sql);
  const swimmerInfo = DATA.swimmerList.find(s => s.id === swimmerId);
  DATA.compareInfo[swimmerId] = {
    name,
    birthYear: swimmerInfo?.birth_year || null,
    traj: rows.map(r => ({ age: Number(r.age), pts: Number(r.pts) })),
  };
}

async function loadAllData() {
  if (!RUNTIME.dbReady || !FILTERS.swimmerId) return;
  DATA.loading = true;
  renderMain();

  const stroke   = DB_STROKE[FILTERS.stroke];
  const distance = FILTERS.distance;
  const sid      = FILTERS.swimmerId;

  await Promise.all([
    loadTrajectory(sid, stroke, distance),
    loadRaceLog(sid, stroke, distance),
    loadBestEvents(sid),
    // Per-event gain-residual index for the selected stroke+distance — powers
    // BOTH the Kehitys-view stat KPI and the Ikäluokka KPI (event-specific).
    querySwimmerEventDevIndex(sid, stroke, distance)
      .then(r => { DATA.swimmerDevIndex = r; })
      .catch(() => { DATA.swimmerDevIndex = null; }),
    // Ikäluokka chart: per-event percentile trajectory (selected stroke+distance),
    // gated on the optional precomputed artifacts.
    ...(isDevIndexAvailable() ? [
      querySwimmerPercentileTrajectory(sid, stroke, distance)
        .then(r => { DATA.devIndexTraj = r; })
        .catch(() => { DATA.devIndexTraj = []; }),
    ] : []),
    loadCountryBand(stroke, distance).catch(err => console.error('[loadAllData] countryBand failed:', err)),
    ...FILTERS.compareSwimmers.map(cid => {
      const info = DATA.compareInfo[cid];
      const name = info?.name || DATA.swimmerList.find(s => s.id === cid)?.name || String(cid);
      return loadCompareTrajectory(cid, name, stroke, distance);
    }),
  ]);

  // Compute adaptive x-axis range from trajectory data + birth year anchor
  const birthYear = FILTERS.swimmerBirthYear || 2008;
  if (DATA.focusTrajectory.length > 0) {
    const ages       = DATA.focusTrajectory.map(d => d.age);
    const dataAgeMin = Math.min(...ages);
    const dataAgeMax = Math.max(...ages);
    DATA.xRange = {
      xMin: Math.min(8, dataAgeMin),
      xMax: Math.max(20, dataAgeMax),
    };
  } else {
    DATA.xRange = { xMin: 8, xMax: 20 };
  }

  DATA.loading = false;
  renderMain();
}

// Returns countryRef rows for an arbitrary stroke/distance (used by mini charts)

// Returns individual swims for a comparison swimmer filtered to stroke/distance

// ── Helpers ────────────────────────────────────────────────────────────────

function getCompareData() {
  return FILTERS.compareSwimmers.map(cid => DATA.compareInfo[cid]).filter(Boolean);
}

// ── Rinnakkaisvertailu queries ─────────────────────────────────────────────




async function loadKausiData() {
  if (!RUNTIME.dbReady) return;
  // New club/year/season → start from an unfiltered table.
  UI_STATE.kausiSearch = '';
  const searchInput = document.getElementById('kausi-swimmer-search');
  if (searchInput) searchInput.value = '';
  const club = FILTERS.selectedClub !== 'all' ? FILTERS.selectedClub : null;
  const container = document.getElementById('kausi-table-container');
  if (!club) {
    if (container) container.innerHTML = `<div class="rinnakkais-empty">${t('noClubSelected')}</div>`;
    updateKpis({ swimmerCount: '—', firstTime: '—', records: '—', eligible: 0 });
    return;
  }
  if (container) container.innerHTML = `<div class="rinnakkais-empty">${t('loading')}</div>`;
  try {
    DATA.kausiRows = await queryAllEventsForClub(club, FILTERS.year);
    DATA.kausiDevIndex = FILTERS.yAxis === 'kehitysindeksi'
      ? await queryClubEventDevIndex(club, FILTERS.year).catch(() => ({}))
      : {};
    refreshKausiTable();
  } catch (err) {
    console.error('[loadKausiData]', err);
    if (container) container.innerHTML = `<div class="rinnakkais-empty">${t('noResults')}</div>`;
  }
}

function refreshKausiTable() {
  const container = document.getElementById('kausi-table-container');
  if (!container) return;
  container.innerHTML = renderKausiTaulukko(DATA.kausiRows);

  // KPIs — counts are at swimmer+event level
  const rows = DATA.kausiRows;
  const swimmerCount  = new Set(rows.map(r => r.swimmer_id)).size;
  const swimmerEvents = rows.length;
  const firstTime     = rows.filter(r => r.prev_best_seconds == null).length;
  const eligible      = rows.length - firstTime;
  const records       = rows.filter(r => r.prev_best_seconds != null && r.curr_best_seconds < r.prev_best_seconds).length;
  updateKpis({ swimmerCount, swimmerEvents, firstTime, records, eligible });

  container.querySelectorAll('[data-kausi-sort]').forEach(th =>
    th.addEventListener('click', () => {
      const col = th.dataset.kausiSort;
      if (UI_STATE.kausiSort.col === col) {
        UI_STATE.kausiSort.dir = UI_STATE.kausiSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        UI_STATE.kausiSort = { col, dir: 'asc' };
      }
      refreshKausiTable();
    })
  );

  container.querySelectorAll('[data-nav-swimmer]').forEach(btn =>
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.navSwimmer);
      const s  = DATA.swimmerList.find(sw => sw.id === id);
      if (s) {
        FILTERS.swimmerId        = s.id;
        FILTERS.swimmerBirthYear = s.birth_year;
        FILTERS.stroke           = btn.dataset.navStroke;
        FILTERS.distance         = Number(btn.dataset.navDistance);
        FILTERS.swimmerSearch    = '';
        FILTERS.gender           = s.gender === 'Man' ? 'm' : 'f';
        FILTERS.activeTab        = 'C';
        DATA.compareInfo         = {};
        loadAllData();
      }
    })
  );
}

// ── Kilpailut (per-competition) view ───────────────────────────────────────

// Row-stat icons: a swimmer (freestyle stroke over a wave) for the swimmer
// count, and a starting block for the event/swim count. Inline SVG, inherit
// currentColor, matching the app's other hand-drawn icons.
const ICON_SWIMMER = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.8" cy="4.2" r="1.7"/><path d="M2.5 8.8 L6.2 7.3 L8.6 9 L13.5 6.9"/><path d="M1 12.3c1.1 0 1.6-.9 2.7-.9s1.6.9 2.7.9 1.6-.9 2.7-.9 1.6.9 2.7.9"/></svg>`;
const ICON_BLOCK = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 7 L11 5.3 L11 8 L2.5 8 Z"/><line x1="4.2" y1="8" x2="4.2" y2="13.5"/><line x1="9.4" y1="8" x2="9.4" y2="13.5"/><line x1="2.2" y1="13.5" x2="11.2" y2="13.5"/></svg>`;

// Re-render the filter bar in place (used by the Contest dropdown, which is
// part of the bar) without rebuilding the whole page or re-querying.
function refreshFilterBar() {
  const fb = document.querySelector('.filter-bar');
  if (fb) fb.outerHTML = renderFilterBar();
}

async function loadKilpailutData() {
  if (!RUNTIME.dbReady) return;
  const club = FILTERS.selectedClub !== 'all' ? FILTERS.selectedClub : null;
  const container = document.getElementById('kilpailut-list-container');
  if (!club) {
    DATA.kilpailutRows = [];
    DATA.kilpailutContestList = [];
    if (container) container.innerHTML = `<div class="rinnakkais-empty">${t('noClubSelected')}</div>`;
    updateKilpailutKpis({ swimmers: '—', contests: '—', swims: '—', records: '—', eligible: 0 });
    return;
  }
  if (container) container.innerHTML = `<div class="rinnakkais-empty">${t('loading')}</div>`;
  try {
    DATA.kilpailutRows = await queryClubCompetitionResults(club, FILTERS.year);
    // Contest filter options come from the full loaded set (unfiltered), most
    // recent first — matching the row order returned by the query.
    const seen = new Map();
    for (const r of DATA.kilpailutRows) {
      if (!seen.has(r.contest_key)) {
        seen.set(r.contest_key, { id: r.contest_key, competitionId: r.competition_id, name: r.competition_name, date: r.curr_date });
      }
    }
    DATA.kilpailutContestList = [...seen.values()];
    // Drop any stale contest selections no longer present in the new set.
    const validIds = new Set(DATA.kilpailutContestList.map(c => c.id));
    UI_STATE.kilpailutContests = UI_STATE.kilpailutContests.filter(id => validIds.has(id));
    refreshKilpailutList();
    // The Contest filter dropdown is rendered by the filter bar; re-render the
    // filter bar now that its options are known.
    refreshFilterBar();
  } catch (err) {
    console.error('[loadKilpailutData]', err);
    if (container) container.innerHTML = `<div class="rinnakkais-empty">${t('noResults')}</div>`;
  }
}

// One swim's previous record for the active window (2-year vs all-time).
function kilPrevFor(r) {
  return UI_STATE.recordWindow === 'all'
    ? { sec: r.preva_seconds, disp: r.preva_display, course: r.preva_course, date: r.preva_date }
    : { sec: r.prev2_seconds, disp: r.prev2_display, course: r.prev2_course, date: r.prev2_date };
}

// Pool-length-aware comparison of a swim against its previous record. Returns
// the delta seconds (positive = faster now), whether it is a record, and
// whether a cross-course conversion was applied.
function kilCompare(r, prev) {
  if (r.curr_seconds == null || prev.sec == null || !isFinite(r.curr_seconds) || !isFinite(prev.sec)) {
    return { diff: null, isRecord: false, converted: false };
  }
  let currNorm = r.curr_seconds, prevNorm = prev.sec, converted = false;
  if (r.curr_course !== prev.course) {
    const off = scmToLcmOffset(r.stroke, r.distance);
    currNorm = r.curr_course === 'SCM' ? r.curr_seconds + off : r.curr_seconds;
    prevNorm = prev.course === 'SCM' ? prev.sec + off : prev.sec;
    converted = true;
  }
  const diff = prevNorm - currNorm;
  return { diff, isRecord: diff > 0.005, converted };
}

function refreshKilpailutList() {
  const container = document.getElementById('kilpailut-list-container');
  if (!container) return;
  const club = FILTERS.selectedClub !== 'all' ? FILTERS.selectedClub : null;
  if (!club) {
    container.innerHTML = `<div class="rinnakkais-empty">${t('noClubSelected')}</div>`;
    updateKilpailutKpis({ swimmers: '—', contests: '—', swims: '—', records: '—', eligible: 0 });
    return;
  }
  const sel = UI_STATE.kilpailutContests;
  const rows = sel.length > 0
    ? DATA.kilpailutRows.filter(r => sel.includes(r.contest_key))
    : DATA.kilpailutRows;

  container.innerHTML = renderKilpailutList(rows);

  // KPIs. Records respect the active window; new-swimmer / first-time-event are
  // all-time facts (a swimmer's first-ever season, an event's first-ever swim)
  // and so are independent of the 2-year vs all-time toggle.
  const swimmers = new Set(rows.map(r => r.swimmer_id)).size;
  const newSwimmers = new Set(rows.filter(r => r.is_new_swimmer).map(r => r.swimmer_id)).size;
  const contests = new Set(rows.map(r => r.contest_key)).size;
  const firstEvents = rows.reduce((n, r) => n + (r.preva_seconds == null ? 1 : 0), 0);
  const records  = rows.reduce((n, r) => n + (kilCompare(r, kilPrevFor(r)).isRecord ? 1 : 0), 0);
  // Record % denominator is only swims that had a previous time in the active
  // window (an existing baseline to beat), not every swim.
  const eligible = rows.reduce((n, r) => n + (kilPrevFor(r).sec != null ? 1 : 0), 0);
  updateKilpailutKpis({ swimmers, newSwimmers, contests, swims: rows.length, firstEvents, records, eligible });
}

function updateKilpailutKpis({ swimmers, newSwimmers, contests, swims, firstEvents, records, eligible }) {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('kpi-swimmer-count',   swimmers);
  set('kpi-new-swimmers',    newSwimmers ?? '—');
  set('kpi-kilpailut-count', contests);
  set('kpi-total-swims',     swims);
  set('kpi-first-events',    firstEvents ?? '—');
  set('kpi-records',         records);
  set('kpi-record-pct',      eligible > 0 ? Math.round(records / eligible * 100) + '%' : '—');
}

function renderKilpailutList(rows) {
  if (!rows || rows.length === 0) {
    return `<div class="rinnakkais-empty">${t('noResults')}</div>`;
  }
  const swimmerMap = new Map(DATA.swimmerList.map(s => [s.id, s]));
  const strokeLabel = stroke => { const key = STROKE_LABEL_KEY[stroke]; return key ? t(key) : stroke; };
  const fmtDate = d => {
    if (!d) return '';
    const parts = String(d).split('T')[0].split('-');
    if (parts.length !== 3) return String(d);
    return `${Number(parts[2])}.${Number(parts[1])}.${parts[0]}`;
  };
  const timeCell = (disp, sec, course) => {
    const timeStr = disp || (sec != null ? formatSeconds(sec) : null);
    if (!timeStr) return '—';
    const poolStr = course ? normalizeCourse(course) : '';
    return `<span class="kausi-cell"><span class="time-val">${timeStr}</span>${poolStr ? `<span class="pool-badge">${poolStr}</span>` : ''}</span>`;
  };
  const prevCell = (p) => {
    if (p.sec == null) return '—';
    const timeStr = p.disp || formatSeconds(p.sec);
    const poolStr = p.course ? normalizeCourse(p.course) : '';
    const dateStr = p.date ? fmtDate(p.date) : '';
    return `<span class="kausi-cell"><span class="time-val">${timeStr}</span>${poolStr ? `<span class="pool-badge">${poolStr}</span>` : ''}${dateStr ? `<span class="prev-date">${dateStr}</span>` : ''}</span>`;
  };
  const deltaCell = (cmp) => {
    if (cmp.diff == null) return '—';
    const s = Math.abs(cmp.diff).toFixed(2);
    let html;
    if (cmp.diff > 0.005) html = `<span class="diff-pos">−${s}s</span>`;
    else if (cmp.diff < -0.005) html = `<span class="diff-neg">+${s}s</span>`;
    else html = `0.00s`;
    if (cmp.converted) html += ` <span class="conv" title="${t('convertedTitle')}">${t('convertedLabel')}</span>`;
    if (cmp.isRecord)  html += ` <span class="rec-star" title="${t('recordStarTitle')}">★</span>`;
    return html;
  };

  // Group by contest identity (contest_key), preserving the query's
  // most-recent-first order. contest_key is the competition_id when one exists,
  // else a name/date-derived key, so meets that were never contest-scraped stay
  // separate instead of collapsing under a shared null id.
  const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const groups = new Map();
  rows.forEach(r => {
    if (!groups.has(r.contest_key)) {
      groups.set(r.contest_key, { id: r.contest_key, name: r.competition_name, rows: [] });
    }
    groups.get(r.contest_key).rows.push(r);
  });

  const expanded = new Set(UI_STATE.kilpailutExpanded);
  const noteHtml = `<div class="kilpailut-winnote">${UI_STATE.recordWindow === 'all' ? t('recWindowNoteAll') : t('recWindowNote2y')}</div>`;

  const blocks = [...groups.values()].map(g => {
    // Contest date = earliest swim date in the group; pool = predominant course.
    const dates = g.rows.map(r => r.curr_date).filter(Boolean).sort();
    const contestDate = dates.length ? fmtDate(dates[0]) : '';
    const courseCount = {};
    g.rows.forEach(r => { if (r.curr_course) courseCount[r.curr_course] = (courseCount[r.curr_course] || 0) + 1; });
    const topCourse = Object.keys(courseCount).sort((a, b) => courseCount[b] - courseCount[a])[0];
    const poolBadge = topCourse ? normalizeCourse(topCourse) : '';
    const swimmerN = new Set(g.rows.map(r => r.swimmer_id)).size;
    const eventN = g.rows.length;
    const recN = g.rows.reduce((n, r) => n + (kilCompare(r, kilPrevFor(r)).isRecord ? 1 : 0), 0);
    // Record % counts only swims that had a previous time in the active window;
    // first-time swims (no baseline) can't be records and are excluded.
    const eligN = g.rows.reduce((n, r) => n + (kilPrevFor(r).sec != null ? 1 : 0), 0);
    const pct = eligN ? Math.round(recN / eligN * 100) : 0;
    const barCls = pct >= 60 ? 'rec-bar-hi' : pct >= 40 ? 'rec-bar-mid' : 'rec-bar-lo';
    const isOpen = expanded.has(g.id);

    // Rows ordered swimmer → event within the contest.
    const sorted = g.rows.slice().sort((a, b) => {
      const na = swimmerMap.get(a.swimmer_id)?.name || '';
      const nb = swimmerMap.get(b.swimmer_id)?.name || '';
      return na.localeCompare(nb) || a.distance - b.distance || a.stroke.localeCompare(b.stroke);
    });

    const body = isOpen ? `
      <div class="contest-body">
        <table class="kilpailut-table">
          <thead><tr>
            <th>${t('kilpailutColSwimmer')}</th>
            <th>${t('kilpailutColEvent')}</th>
            <th>${t('kilpailutColTime')}</th>
            <th>${t('kilpailutColPrev')}</th>
            <th>${t('kilpailutColDelta')}</th>
          </tr></thead>
          <tbody>${sorted.map(r => {
            const sw = swimmerMap.get(r.swimmer_id);
            const name = sw ? sw.name : String(r.swimmer_id);
            const prev = kilPrevFor(r);
            const cmp = kilCompare(r, prev);
            return `<tr>
              <td class="sw-cell">${name} <span class="sw-born">${r.birth_year}</span></td>
              <td>${r.distance}m ${strokeLabel(r.stroke)}</td>
              <td>${timeCell(r.curr_display, r.curr_seconds, r.curr_course)}</td>
              <td>${prevCell(prev)}</td>
              <td class="kausi-delta">${deltaCell(cmp)}</td>
            </tr>`;
          }).join('')}</tbody>
        </table>
      </div>` : '';

    return `<div class="contest${isOpen ? ' open' : ''}">
      <button class="contest-head" data-contest-toggle="${escAttr(g.id)}" aria-expanded="${isOpen}">
        <span class="chev" aria-hidden="true">▶</span>
        <span class="c-date">${contestDate}</span>
        <span class="c-name">${g.name}</span>
        <span class="c-pool">${poolBadge ? `<span class="pool-badge">${poolBadge}</span>` : ''}</span>
        <span class="contest-stats">
          <span class="cstat" title="${swimmerN} ${t('kilpailutSwimmers')}" aria-label="${swimmerN} ${t('kilpailutSwimmers')}">${ICON_SWIMMER}<span class="cstat-v">${swimmerN}</span></span>
          <span class="cstat" title="${eventN} ${t('kilpailutEvents')}" aria-label="${eventN} ${t('kilpailutEvents')}">${ICON_BLOCK}<span class="cstat-v">${eventN}</span></span>
        </span>
        <span class="rec-pct" title="${t('recordPctTitle')}">
          <span class="rec-bar ${barCls}"><span style="width:${pct}%"></span></span>
          <span class="rec-val">${pct} %</span>
        </span>
      </button>
      ${body}
    </div>`;
  }).join('');

  return `<div class="kilpailut-list">${noteHtml}${blocks}</div>`;
}

async function loadRinnakkaisData() {
  if (!RUNTIME.dbReady) return;
  const club = FILTERS.selectedClub !== 'all' ? FILTERS.selectedClub : null;

  if (UI_STATE.rinnakkaisView === 'kausitulokset') {
    await loadKausiData();
    return;
  }

  if (UI_STATE.rinnakkaisView === 'kilpailut') {
    await loadKilpailutData();
    return;
  }

  if (UI_STATE.rinnakkaisView === 'analyysi') {
    await loadSeuraAnalyysiData();
    return;
  }

  // Update season note whenever called (year may have changed without full re-render)
  const seasonNote = t('seasonNoteC').replace('{YEAR}', seasonLabel(FILTERS.year));
  const csn = document.getElementById('country-season-note');
  if (csn) csn.textContent = seasonNote;

  if (!club) {
    const cc = document.getElementById('country-chart-container');
    if (cc) cc.innerHTML = `<div class="rinnakkais-empty">${t('noClubSelected')}</div>`;
    return;
  }

  try {
    const [countryResult, clubResult] = await Promise.all([
      queryCountryDistribution(FILTERS),
      queryClubSwimmers(FILTERS),
    ]);

    const countryMeta = document.getElementById('country-chart-meta');
    if (countryMeta) countryMeta.textContent = `${countryResult.swimmerCount} ${t('kpiSwimmers').toLowerCase()}`;

    const useTime = FILTERS.yAxis === 'time';
    const useYear = FILTERS.xAxis === 'year';

    // X domain: fixed age range 10–24; for year mode derive from data
    let xMin, xMax;
    if (useYear) {
      const allX = countryResult.rows.map(d => d.x);
      xMin = allX.length > 0 ? Math.min(...allX) : 2015;
      xMax = allX.length > 0 ? Math.max(...allX) : 2025;
    } else {
      xMin = 8;
      xMax = 24;
    }

    // Y domain: country band extended to include swimmer dot positions
    const allY = [...countryResult.rows]
      .flatMap(d => [d.low, d.median, d.high])
      .filter(v => isFinite(v) && v !== 0);
    clubResult.rows.forEach(r => {
      if (isFinite(r.curr_pts)) allY.push(r.curr_pts);
      if (r.prev_pts != null && isFinite(r.prev_pts)) allY.push(r.prev_pts);
    });

    let yMin, yMax;
    if (allY.length === 0) {
      yMin = useTime ? -300 : 0; yMax = useTime ? -20 : 900;
    } else {
      const rawMin = Math.min(...allY), rawMax = Math.max(...allY);
      const range = rawMax - rawMin || Math.abs(rawMax) * 0.2 || 1;
      const pad = range * 0.1;
      yMin = useTime ? rawMin - pad : Math.max(0, rawMin - pad);
      yMax = rawMax + pad;
    }
    const domain = { xMin, xMax, yMin, yMax };

    // Filter rows to visible x range (age mode: 10–24; year mode: all)
    const filteredRows = useYear
      ? clubResult.rows
      : clubResult.rows.filter(r => r.curr_age >= xMin && r.curr_age <= xMax);

    const swimmerDots = filteredRows.map(r => ({
      currX:   useYear ? r.curr_year : r.curr_age,
      currPts: r.curr_pts,
      prevX:   r.prev_pts != null ? (useYear ? r.prev_year : r.prev_age) : null,
      prevPts: r.prev_pts,
    })).filter(d => isFinite(d.currX) && isFinite(d.currPts));

    const cc = document.getElementById('country-chart-container');
    if (cc) renderClubOnCountryChart(cc, countryResult.rows, swimmerDots, domain, FILTERS);

    DATA.rinnakkaisRows = filteredRows;
    refreshRinnakkaisTable();

    // KPIs based on visible (filtered) rows
    const swimmerCount = filteredRows.length;
    const firstTime    = filteredRows.filter(r => r.prev_pts == null).length;
    const records      = filteredRows.filter(r => r.prev_pts != null && r.curr_pts > r.prev_pts).length;
    const eligible     = swimmerCount - firstTime;
    updateKpis({ swimmerCount, firstTime, records, eligible });

  } catch (err) {
    console.error('[loadRinnakkaisData]', err);
  }
}

// ── Seuravertailu queries ──────────────────────────────────────────────────

// Builds a SQL fragment that restricts rows to the selected age groups.
// Age = (year_of_event - birth_year). Pass the year expression and birth_year column.





// ── Seura-analyysi queries (single-club) ──────────────────────────────────








async function loadCohortData() {
  const clubs = SEURA_STATE.selectedClubs;
  const yr    = SEURA_STATE.year;
  const key   = `${clubs.join('|')}_${yr}_${SEURA_STATE.gender}`;
  if (DATA.clubCohort[key]) return key;
  const spinner = document.getElementById('seura-cohort-spinner');
  if (spinner) spinner.style.display = 'block';
  try {
    DATA.clubCohort[key] = await queryClubCohortDistribution(clubs, yr, SEURA_STATE.gender);
  } finally {
    if (spinner) spinner.style.display = 'none';
  }
  return key;
}

function syncSeuraSelectionFromFilter() {
  if (FILTERS.selectedClub === 'all') return;
  const club = FILTERS.selectedClub;
  if (!DATA.clubYearly.some(r => r.club === club)) return;
  if (!SEURA_STATE.selectedClubs.includes(club)) {
    SEURA_STATE.selectedClubs = [club, ...SEURA_STATE.selectedClubs].slice(0, SEURA_MAX_CLUBS);
    saveSeuraPrefs();
  }
}

// ── Kehitysindeksi (coaching value-add / Development Index) ──────────────────

// Basis points system for value-add: follows the global points toggle, default SUiL.

// Shared value-add SQL. dim ∈ 'none'|'stroke'|'distance' adds grain to the
// national reference cell; outSelect/outGroup decide the result rows.

// Tab A: Kehitysindeksi per club per season → club → { yr → {index, n} }.

// Tab B: value-add by age group for one club (all categories, no-data preserved).

// Tab B: value-add by stroke for one club.

// Tab B: value-add by distance for one club.

async function loadSeuraAnalyysiData() {
  const club = FILTERS.selectedClub;
  if (!club || club === 'all') {
    updateKpis({ swimmerCount: '—', firstTime: '—', records: '—', eligible: 0 });
    return;
  }
  try {
    const [yearly, retention, improvers, points, ageStruct, vaAge, vaStroke, vaDistance] = await Promise.all([
      queryAnalyysiYearlySwimmers(club),
      queryAnalyysiRetention(club),
      queryAnalyysiImprovers(club),
      queryAnalyysiPoints(club),
      queryAnalyysiAgeStructure(club, FILTERS.year),
      queryClubValueAddByAgeGroup(club, FILTERS.gender, FILTERS.year).catch(e => { console.error('[vaAge]', e); return []; }),
      queryClubValueAddByStroke(club, FILTERS.gender, FILTERS.year).catch(e => { console.error('[vaStroke]', e); return []; }),
      queryClubValueAddByDistance(club, FILTERS.gender, FILTERS.year).catch(e => { console.error('[vaDistance]', e); return []; }),
    ]);
    DATA.analyysiYearly    = yearly;
    DATA.analyysiRetention = retention;
    DATA.analyysiImprovers = improvers;
    DATA.analyysiPoints    = points;
    DATA.analyysiAge       = ageStruct;
    DATA.analyysiVaAge      = vaAge;
    DATA.analyysiVaStroke   = vaStroke;
    DATA.analyysiVaDistance = vaDistance;
    DATA.analyysiClub      = club;
    renderAnalyysiCharts();
  } catch (err) {
    console.error('[loadSeuraAnalyysiData]', err);
  }
}

async function loadSeuravertailuData() {
  if (!RUNTIME.dbReady) return;
  const seuraLoadingEl = document.getElementById('seura-loading');
  if (seuraLoadingEl) { seuraLoadingEl.style.display = 'block'; seuraLoadingEl.setAttribute('aria-busy', 'true'); }

  try {
    const [yearly, improvers, points, retention, gender, devIndex] = await Promise.all([
      queryClubYearlySwimmers(SEURA_STATE.gender, SEURA_STATE.ageGroups),
      queryClubYearlyImprovers(SEURA_STATE.gender, SEURA_STATE.ageGroups),
      queryClubYearlyPoints(SEURA_STATE.gender, SEURA_STATE.ageGroups),
      queryClubYearlyRetention(SEURA_STATE.gender, SEURA_STATE.ageGroups),
      queryClubYearlyGenderSplit(SEURA_STATE.ageGroups),
      queryClubDevelopmentIndex(SEURA_STATE.gender, SEURA_STATE.ageGroups)
        .catch(err => { console.error('[loadSeuravertailuData] devIndex failed:', err); return { clubs: {}, national: {} }; }),
    ]);
    DATA.clubYearly    = yearly;
    DATA.clubImprovers = improvers;
    DATA.clubPoints    = points;
    DATA.clubRetention = retention;
    DATA.clubGender    = gender;
    DATA.clubDevIndex  = devIndex.clubs;
    DATA.nationalDevIndex = devIndex.national;
    DATA.clubCohort    = {};
    SEURA_STATE.availableYears = [...new Set(yearly.map(r => r.yr))].filter(y => y >= 2010).sort((a, b) => b - a);
    // Default to the last COMPLETED season: the one in progress has partial
    // numbers, and comparing it with a full previous season looks like a drop.
    // A season the user already picked is kept across filter reloads.
    const lastDone = currentSeason() - 1;
    const avail = SEURA_STATE.availableYears;
    SEURA_STATE.year = avail.includes(SEURA_STATE.year) ? SEURA_STATE.year
      : avail.includes(lastDone) ? lastDone
      : (avail[0] ?? lastDone);
    const yearSelectEl = document.getElementById('seura-year-select');
    if (yearSelectEl) yearSelectEl.innerHTML = seuraYearOptions();
    updateSeuraSeasonNote();
    SEURA_STATE.loaded = true;
    syncSeuraSelectionFromFilter();
  } catch (err) {
    console.error('[loadSeuravertailuData]', err);
  } finally {
    if (seuraLoadingEl) { seuraLoadingEl.style.display = 'none'; seuraLoadingEl.setAttribute('aria-busy', 'false'); }
  }

  renderSeuraClubList();
  renderSeuraCharts();
}

function updateKpis({ swimmerCount, swimmerEvents, firstTime, records, eligible }) {
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set('kpi-swimmer-count',  swimmerCount);
  set('kpi-swimmer-events', swimmerEvents ?? '');
  set('kpi-first-time',     firstTime);
  set('kpi-records',        records);
  set('kpi-record-pct',     eligible > 0 ? Math.round(records / eligible * 100) + '%' : '—');
}

// ── Kausitulokset table ────────────────────────────────────────────────────

function renderKausiTaulukko(rows) {
  if (!rows || rows.length === 0) {
    return `<div class="rinnakkais-empty">${t('noResults')}</div>`;
  }

  const swimmerMap = new Map(DATA.swimmerList.map(s => [s.id, s]));
  const isDevIndex = FILTERS.yAxis === 'kehitysindeksi';
  const useTime   = FILTERS.yAxis === 'time';
  const isRudolph = FILTERS.yAxis === 'rudolph';
  const isSuil    = FILTERS.yAxis === 'suil';
  const lang      = FILTERS.lang;

  // Kehitysindeksi cell — the swimmer's season-over-season development for this
  // event vs the national average (0 = national pace). Replaces the delta column.
  const fmtDevIndex = (sid, stroke, distance) => {
    const v = DATA.kausiDevIndex?.[`${sid}_${stroke}_${distance}`];
    if (!v || !isFinite(v.index)) return '—';
    const s = Math.abs(v.index).toFixed(1);
    if (v.index > 0.005)  return `<span class="diff-pos">+${s}</span>`;
    if (v.index < -0.005) return `<span class="diff-neg">−${s}</span>`;
    return `0.00`;
  };

  const strokeLabel = stroke => {
    const key = STROKE_LABEL_KEY[stroke];
    return key ? t(key) : stroke;
  };

  const fmtDate = d => {
    if (!d) return '';
    const parts = String(d).split('T')[0].split('-');
    if (parts.length !== 3) return String(d);
    return `${Number(parts[2])}.${Number(parts[1])}.${parts[0]}`;
  };

  // Time mode: time → pool → date
  // Points mode: pts → pool → time (small) → date
  const fmtCell = (timeDisplay, timeSec, course, date, aquaPts, rudolphPts, suilPts) => {
    const timeStr = timeDisplay || (timeSec != null ? formatSeconds(timeSec) : null);
    if (!timeStr) return '—';
    const poolStr = course ? normalizeCourse(course) : '';
    const dateStr = date ? fmtDate(date) : '';
    let ptsStr = '';
    // Kehitysindeksi mode shows the raw best time in the year/previous columns
    // (the dev-index value goes in the last column), like time mode.
    if (!useTime && !isDevIndex) {
      if (isRudolph && rudolphPts != null && isFinite(rudolphPts)) ptsStr = Number(rudolphPts).toFixed(1) + ' rp';
      else if (isSuil && suilPts != null && isFinite(suilPts)) ptsStr = Number(suilPts).toFixed(1) + ' sp';
      else if (!isRudolph && !isSuil && aquaPts != null && isFinite(aquaPts)) ptsStr = Math.round(Number(aquaPts)) + ' pts';
    }
    if (ptsStr) {
      return `<span class="kausi-cell">`
        + `<span class="pts-val">${ptsStr}</span>`
        + (poolStr ? `<span class="pool-badge">${poolStr}</span>` : '')
        + (timeStr ? `<span class="table-sub">${timeStr}</span>` : '')
        + (dateStr ? `<span class="table-sub">${dateStr}</span>` : '')
        + `</span>`;
    }
    return `<span class="kausi-cell">`
      + `<span class="time-val">${timeStr}</span>`
      + (poolStr ? `<span class="pool-badge">${poolStr}</span>` : '')
      + (dateStr ? `<span class="table-sub">${dateStr}</span>` : '')
      + `</span>`;
  };

  const fmtDelta = (currSec, prevSec, currCourse, prevCourse, stroke, distance, currAqua, prevAqua, currRudolph, prevRudolph, currSuil, prevSuil) => {
    if (isRudolph) {
      if (currRudolph == null || prevRudolph == null || !isFinite(currRudolph) || !isFinite(prevRudolph)) return '—';
      const diff = currRudolph - prevRudolph;
      const s = Math.abs(diff).toFixed(1);
      if (diff > 0.05) return `<span class="diff-pos">+${s} rp</span>`;
      if (diff < -0.05) return `<span class="diff-neg">−${s} rp</span>`;
      return `0.0 rp`;
    }
    if (isSuil) {
      if (currSuil == null || prevSuil == null || !isFinite(currSuil) || !isFinite(prevSuil)) return '—';
      const diff = currSuil - prevSuil;
      const s = Math.abs(diff).toFixed(1);
      if (diff > 0.05) return `<span class="diff-pos">+${s} sp</span>`;
      if (diff < -0.05) return `<span class="diff-neg">−${s} sp</span>`;
      return `0.0 sp`;
    }
    if (!useTime) {
      if (currAqua == null || prevAqua == null || !isFinite(currAqua) || !isFinite(prevAqua)) return '—';
      const diff = Math.round(currAqua) - Math.round(prevAqua);
      if (diff > 0) return `<span class="diff-pos">+${diff} pts</span>`;
      if (diff < 0) return `<span class="diff-neg">−${Math.abs(diff)} pts</span>`;
      return `0 pts`;
    }
    if (currSec == null || prevSec == null || !isFinite(currSec) || !isFinite(prevSec)) return '—';
    let diff;
    if (currCourse === prevCourse) {
      diff = prevSec - currSec;
    } else {
      const off      = scmToLcmOffset(stroke, distance);
      const currNorm = currCourse === 'SCM' ? currSec + off : currSec;
      const prevNorm = prevCourse === 'SCM' ? prevSec + off : prevSec;
      diff = prevNorm - currNorm;
    }
    const s = Math.abs(diff).toFixed(2);
    if (diff > 0.005) return `<span class="diff-pos">−${s}s</span>`;
    if (diff < -0.005) return `<span class="diff-neg">+${s}s</span>`;
    return `0.00s`;
  };

  const bySwimmer = new Map();
  rows.forEach(r => {
    if (!bySwimmer.has(r.swimmer_id)) {
      bySwimmer.set(r.swimmer_id, { swimmer_id: r.swimmer_id, birth_year: r.birth_year, events: [] });
    }
    bySwimmer.get(r.swimmer_id).events.push(r);
  });

  // Swimmer name search — filters the displayed groups (KPIs stay club-wide).
  const q = UI_STATE.kausiSearch.trim().toLowerCase();
  const matchedSwimmers = q
    ? [...bySwimmer.values()].filter(sw => (swimmerMap.get(sw.swimmer_id)?.name || '').toLowerCase().includes(q))
    : [...bySwimmer.values()];

  const { col: sortCol, dir: sortDir } = UI_STATE.kausiSort;
  const groups = matchedSwimmers.sort((a, b) => {
    if (sortCol === 'name') {
      const an = swimmerMap.get(a.swimmer_id)?.name ?? '';
      const bn = swimmerMap.get(b.swimmer_id)?.name ?? '';
      return sortDir === 'asc' ? an.localeCompare(bn) : bn.localeCompare(an);
    }
    if (a.birth_year !== b.birth_year) return sortDir === 'asc' ? a.birth_year - b.birth_year : b.birth_year - a.birth_year;
    const an = swimmerMap.get(a.swimmer_id)?.name ?? '';
    const bn = swimmerMap.get(b.swimmer_id)?.name ?? '';
    return an.localeCompare(bn);
  });

  const hName  = lang === 'fi' ? 'Uimari'            : 'Swimmer';
  const hBorn  = lang === 'fi' ? 'Synt.'             : 'Born';
  const hEvent = lang === 'fi' ? 'Laji' : 'Event';
  const hCurr  = seasonLabel(FILTERS.year);
  const hPrev  = lang === 'fi' ? 'Edellinen paras'   : 'Previous best';
  const hDelta = isDevIndex ? t('yDevIndex') : (lang === 'fi' ? 'Muutos' : 'Change');

  const icon = col => {
    if (sortCol !== col) return '<span class="sort-icon">⇅</span>';
    return `<span class="sort-icon active">${sortDir === 'asc' ? '▲' : '▼'}</span>`;
  };

  // Table rows are grouped by stroke (conventional order), then distance —
  // independent of the filter ordering.
  const STROKE_ORDER = ['free', 'back', 'breast', 'fly', 'im'];
  const strokeRank = s => {
    const i = STROKE_ORDER.indexOf(DB_STROKE_KEY[s] || s);
    return i < 0 ? STROKE_ORDER.length : i;
  };

  const bodyRows = groups.map(sw => {
    const name = swimmerMap.get(sw.swimmer_id)?.name || String(sw.swimmer_id);
    const swimmerRow = `<tr class="kausi-swimmer-row">
      <td class="kausi-col-name"><span class="kausi-swimmer-name">${name}</span></td>
      <td class="kausi-col-born">${sw.birth_year}</td>
      <td></td><td></td><td></td><td></td><td></td>
    </tr>`;
    const eventRows = sw.events
      .sort((a, b) => strokeRank(a.stroke) - strokeRank(b.stroke) || a.distance - b.distance)
      .map(e => {
        const label     = `${e.distance}m ${strokeLabel(e.stroke)}`;
        const currCell  = fmtCell(e.curr_best_display, e.curr_best_seconds, e.curr_course, e.curr_date, e.curr_aqua_pts, e.curr_rudolph_pts, e.curr_suil_pts);
        const prevCell  = (e.prev_best_display || e.prev_best_seconds != null)
          ? fmtCell(e.prev_best_display, e.prev_best_seconds, e.prev_course, e.prev_date, e.prev_aqua_pts, e.prev_rudolph_pts, e.prev_suil_pts)
          : '—';
        const delta     = isDevIndex
          ? fmtDevIndex(sw.swimmer_id, e.stroke, e.distance)
          : fmtDelta(e.curr_best_seconds, e.prev_best_seconds, e.curr_course, e.prev_course, e.stroke, e.distance, e.curr_aqua_pts, e.prev_aqua_pts, e.curr_rudolph_pts, e.prev_rudolph_pts, e.curr_suil_pts, e.prev_suil_pts);
        const strokeKey = DB_STROKE_KEY[e.stroke] || e.stroke;
        return `<tr class="kausi-event-row">
          <td></td><td></td>
          <td class="kausi-event-name">${label}</td>
          <td class="kausi-time">${currCell}</td>
          <td class="kausi-time">${prevCell}</td>
          <td class="kausi-delta">${delta}</td>
          <td class="kausi-nav-cell"><button class="kausi-nav-btn" data-nav-swimmer="${sw.swimmer_id}" data-nav-stroke="${strokeKey}" data-nav-distance="${e.distance}">→</button></td>
        </tr>`;
      }).join('');
    return swimmerRow + eventRows;
  }).join('');

  const noMatch = !bodyRows && q
    ? `<tr><td colspan="7" style="padding:16px;text-align:center;color:var(--muted);font-size:13px">${t('noResults')}</td></tr>`
    : '';

  return `<div class="rinnakkais-table-wrap">
    <table class="rinnakkais-table kausi-table">
      <thead><tr>
        <th class="kausi-col-name" data-kausi-sort="name">${hName}${icon('name')}</th>
        <th class="kausi-col-born" data-kausi-sort="birth_year">${hBorn}${icon('birth_year')}</th>
        <th>${hEvent}</th>
        <th>${hCurr}</th>
        <th>${hPrev}</th>
        <th>${hDelta}</th>
        <th></th>
      </tr></thead>
      <tbody>${bodyRows || noMatch}</tbody>
    </table>
  </div>`;
}

// ── Rinnakkaisvertailu swimmer table ──────────────────────────────────────

function refreshRinnakkaisTable() {
  const tableEl = document.getElementById('rinnakkais-table-container');
  if (!tableEl) return;
  tableEl.innerHTML = renderRinnakkaisTable(DATA.rinnakkaisRows, FILTERS);

  tableEl.querySelectorAll('[data-goto-swimmer]').forEach(el =>
    el.addEventListener('click', () => {
      const id = Number(el.dataset.gotoSwimmer);
      const s  = DATA.swimmerList.find(sw => sw.id === id);
      if (s) {
        FILTERS.swimmerId        = s.id;
        FILTERS.swimmerBirthYear = s.birth_year;
        FILTERS.swimmerSearch    = '';
        FILTERS.activeTab        = 'C';
        DATA.compareInfo         = {};
        loadAllData();
      }
    })
  );

  tableEl.querySelectorAll('[data-rinnakkais-sort]').forEach(th =>
    th.addEventListener('click', () => {
      const col = th.dataset.rinnakkaisSort;
      if (UI_STATE.rinnakkaisSort.col === col) {
        UI_STATE.rinnakkaisSort.dir = UI_STATE.rinnakkaisSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        // Time columns: default asc (fastest / most-improved first)
        UI_STATE.rinnakkaisSort = { col, dir: col === 'name' ? 'asc' : 'desc' };
      }
      refreshRinnakkaisTable();
    })
  );
}

function renderRinnakkaisTable(rows, filters) {
  if (!rows || rows.length === 0) return '';
  const useTime   = filters.yAxis === 'time';
  const isRudolph = filters.yAxis === 'rudolph';
  const isSuil    = filters.yAxis === 'suil';
  const lang      = filters.lang;
  const { col: sortCol, dir: sortDir } = UI_STATE.rinnakkaisSort;

  const fmtDate = d => {
    if (!d) return '';
    const parts = String(d).split('T')[0].split('-');
    if (parts.length !== 3) return String(d);
    return `${Number(parts[2])}.${Number(parts[1])}.${parts[0]}`;
  };

  // Time mode: time → pool → date
  // Points mode: pts → pool → time (small) → date
  const fmtVal = (timeDisplay, rawPts, date, course, pts) => {
    const timeStr = timeDisplay || (rawPts != null && isFinite(rawPts) ? formatSeconds(-rawPts) : null);
    if (!timeStr && pts == null) return '—';
    const poolStr = course ? normalizeCourse(course) : '';
    const dateStr = date ? `(${fmtDate(date)})` : '';
    let ptsStr = '';
    if (!useTime && pts != null && isFinite(Number(pts))) {
      const p = Number(pts);
      ptsStr = isRudolph ? p.toFixed(1) + ' rp' : isSuil ? p.toFixed(1) + ' sp' : Math.round(p) + ' pts';
    }
    if (ptsStr) {
      return `<span class="time-row">`
        + `<span class="pts-val">${ptsStr}</span>`
        + (poolStr ? `<span class="pool-badge">${poolStr}</span>` : '')
        + (timeStr ? `<span class="table-sub">${timeStr}</span>` : '')
        + (dateStr ? `<span class="table-sub">${dateStr}</span>` : '')
        + `</span>`;
    }
    return `<span class="time-row">`
      + `<span class="time-val">${timeStr || '—'}</span>`
      + (poolStr ? `<span class="pool-badge">${poolStr}</span>` : '')
      + (dateStr ? `<span class="table-sub">${dateStr}</span>` : '')
      + `</span>`;
  };

  // Diff uses the selected axis: time diff for time mode, points diff otherwise
  const getDiff = r => {
    if (useTime) {
      if (r.curr_raw == null || r.prev_raw == null) return null;
      // curr_raw / prev_raw are stored as negatives of time_seconds
      const currTime = -r.curr_raw;
      const prevTime = -r.prev_raw;
      if (r.curr_course === r.prev_course) {
        return currTime - prevTime;
      }
      const off = scmToLcmOffset(filters.stroke, filters.distance);
      const currNorm = r.curr_course === 'SCM' ? currTime + off : currTime;
      const prevNorm = r.prev_course === 'SCM' ? prevTime + off : prevTime;
      return currNorm - prevNorm;
    }
    return (r.prev_pts != null && r.curr_pts != null) ? r.curr_pts - r.prev_pts : null;
  };

  const fmtDiff = r => {
    const diff = getDiff(r);
    if (diff == null || !isFinite(diff)) return '—';
    if (useTime) {
      const s = Math.abs(diff).toFixed(2);
      return diff > 0 ? `−${s}s` : `+${s}s`;
    }
    if (isRudolph || isSuil) {
      const p = Math.abs(diff).toFixed(1);
      return diff > 0 ? `+${p}` : `−${p}`;
    }
    const p = Math.round(Math.abs(diff));
    return diff > 0 ? `+${p}` : `−${p}`;
  };

  const swimmerMap = new Map(DATA.swimmerList.map(s => [s.id, s]));
  const sorted = [...rows].sort((a, b) => {
    if (sortCol === 'name') {
      const an = swimmerMap.get(a.swimmer_id)?.name ?? '';
      const bn = swimmerMap.get(b.swimmer_id)?.name ?? '';
      return sortDir === 'asc' ? an.localeCompare(bn) : bn.localeCompare(an);
    }
    let av, bv;
    if      (sortCol === 'birth_year') { av = a.birth_year; bv = b.birth_year; }
    else if (sortCol === 'curr') {
      av = useTime ? a.curr_raw : a.curr_pts;
      bv = useTime ? b.curr_raw : b.curr_pts;
    }
    else if (sortCol === 'prev') {
      av = useTime ? (a.prev_raw ?? null) : (a.prev_pts ?? null);
      bv = useTime ? (b.prev_raw ?? null) : (b.prev_pts ?? null);
    }
    else { av = getDiff(a); bv = getDiff(b); }
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    return sortDir === 'asc' ? av - bv : bv - av;
  });

  const icon = col => {
    if (sortCol !== col) return '<span class="sort-icon">⇅</span>';
    return `<span class="sort-icon active">${sortDir === 'asc' ? '▲' : '▼'}</span>`;
  };

  const hSwimmer   = lang === 'fi' ? 'Uimari'               : 'Swimmer';
  const hBirthYear = lang === 'fi' ? 'Synt.'                : 'Born';
  const hCurr      = lang === 'fi' ? `Vuosi ${filters.year}` : `Year ${filters.year}`;
  const hPrev      = lang === 'fi' ? 'Edellinen paras'      : 'Previous best';
  const hDiff      = lang === 'fi' ? 'Muutos'               : 'Change';

  const bodyRows = sorted.map(r => {
    const name  = swimmerMap.get(r.swimmer_id)?.name || String(r.swimmer_id);
    const diff  = getDiff(r);
    const cls   = diff == null ? '' : diff > 0 ? 'diff-pos' : diff < 0 ? 'diff-neg' : '';
    return `<tr>
      <td><button class="swimmer-link" data-goto-swimmer="${r.swimmer_id}">${name}</button></td>
      <td>${r.birth_year}</td>
      <td>${fmtVal(r.curr_time_display, r.curr_raw, r.curr_date, r.curr_course, r.curr_pts)}</td>
      <td>${r.prev_raw != null || r.prev_time_display ? fmtVal(r.prev_time_display, r.prev_raw, r.prev_date, r.prev_course, r.prev_pts) : '—'}</td>
      <td class="${cls}">${fmtDiff(r)}</td>
    </tr>`;
  }).join('');

  return `<div class="rinnakkais-table-wrap">
    <table class="rinnakkais-table">
      <thead><tr>
        <th data-rinnakkais-sort="name">${hSwimmer}${icon('name')}</th>
        <th data-rinnakkais-sort="birth_year">${hBirthYear}${icon('birth_year')}</th>
        <th data-rinnakkais-sort="curr">${hCurr}${icon('curr')}</th>
        <th data-rinnakkais-sort="prev">${hPrev}${icon('prev')}</th>
        <th data-rinnakkais-sort="diff">${hDiff}${icon('diff')}</th>
      </tr></thead>
      <tbody>${bodyRows}</tbody>
    </table>
  </div>`;
}

// ── Rinnakkaisvertailu page body ───────────────────────────────────────────

function renderRinnakkaisVertailu() {
  const club = FILTERS.selectedClub !== 'all' ? FILTERS.selectedClub : null;
  const seasonNote = t('seasonNoteC').replace('{YEAR}', seasonLabel(FILTERS.year));
  const isTabB = FILTERS.activeTab === 'B';
  const isTabE = FILTERS.activeTab === 'E';

  // Seura-analyysi (B) sub-views: each maps to one section of the old stacked
  // page. Only the active sub-view's charts are rendered; renderAnalyysiCharts
  // targets fixed ids and no-ops on the canvases that aren't present.
  const bViews = [
    { key: 'yleiskatsaus',   label: FILTERS.lang === 'fi' ? 'Aktiivisuus' : 'Activity' },
    { key: 'ikarakenne',     label: FILTERS.lang === 'fi' ? 'Ikärakenne'  : 'Age structure' },
    { key: 'kehitysindeksi', label: t('yDevIndex') },
  ];
  const bView = bViews.some(v => v.key === UI_STATE.subView.B) ? UI_STATE.subView.B : 'yleiskatsaus';
  const chartBlk = (titleKey, id, h, span) =>
    `<div class="seura-chart-block${span ? ' seura-chart-span2' : ''}">
       <div class="seura-chart-title">${t(titleKey)}</div>
       <div id="${id}" class="seura-chart-canvas"${h ? ` data-chart-height="${h}"` : ''}></div>
     </div>`;
  const analyysiSection = {
    yleiskatsaus: `<div class="seura-charts-grid">${chartBlk('analyysiAktiiviset', 'analyysi-aktiiviset', 180)}${chartBlk('analyysiNettomuutos', 'analyysi-nettomuutos', 180)}${chartBlk('analyysiPalaavat', 'analyysi-palaavat', 180)}${chartBlk('analyysiUudet', 'analyysi-uudet', 180)}</div>`,
    ikarakenne:   `<div class="seura-charts-grid">${chartBlk('analyysiIkarakenne', 'analyysi-ikarakenne', 200, true)}</div>`,
    kehitysindeksi: `<div class="seura-charts-grid">${chartBlk('analyysiKehitys', 'analyysi-kehitys', 180)}${chartBlk('analyysiSuil', 'analyysi-suil', 180)}${chartBlk('vaByAge', 'analyysi-va-age')}${chartBlk('vaByStroke', 'analyysi-va-stroke')}${chartBlk('vaByDistance', 'analyysi-va-distance')}</div>`,
  };

  const kilpailutView = isTabE && UI_STATE.rinnakkaisView === 'kilpailut';
  const kausiFit = (isTabE && UI_STATE.rinnakkaisView === 'kausitulokset') || kilpailutView;
  const analyysiFit = isTabB;
  return `<div class="page-wrap${kausiFit ? ' kausi-fit' : ''}${analyysiFit ? ' analyysi-fit' : ''}">
    ${renderFilterBar()}
    ${isTabE ? renderSubTabs(
      [
        { key: 'kausitulokset', label: t('rinViewKausi') },
        { key: 'kilpailut',     label: t('rinViewKilpailut') },
        { key: 'chart',         label: t('rinViewChart') },
      ],
      UI_STATE.rinnakkaisView,
      'data-rinview',
    ) : ''}
    ${isTabB ? renderSubTabs(bViews, bView, 'data-subview') : ''}
    <div class="rinnakkaisvertailu-grid">
      <div class="card tunnusluvut-card">
        <h2>${t('statsBox')}</h2>
        <div class="rinnakkais-kpi-list">
          ${kilpailutView ? `
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiSwimmers')}</div>
            <div class="v" id="kpi-swimmer-count">—</div>
          </div>
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiNewSwimmers')}</div>
            <div class="v" id="kpi-new-swimmers">—</div>
          </div>
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiKilpailut')}</div>
            <div class="v" id="kpi-kilpailut-count">—</div>
          </div>
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiTotalSwims')}</div>
            <div class="v" id="kpi-total-swims">—</div>
          </div>
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiFirstEvents')}</div>
            <div class="v" id="kpi-first-events">—</div>
          </div>
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiRecords')}</div>
            <div class="v" id="kpi-records">—</div>
          </div>
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiRecordPct')}</div>
            <div class="v" id="kpi-record-pct">—</div>
          </div>
          ` : `
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiSwimmers')}</div>
            <div class="v" id="kpi-swimmer-count">—</div>
          </div>
          ${UI_STATE.rinnakkaisView === 'kausitulokset' ? `
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiSwimmerEvents')}</div>
            <div class="v" id="kpi-swimmer-events">—</div>
          </div>` : ''}
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiFirstTime')}</div>
            <div class="v" id="kpi-first-time">—</div>
          </div>
          ${UI_STATE.rinnakkaisView !== 'analyysi' ? `
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiRecords')}</div>
            <div class="v" id="kpi-records">—</div>
          </div>
          <div class="rinnakkais-kpi">
            <div class="k">${t('kpiRecordPct')}</div>
            <div class="v" id="kpi-record-pct">—</div>
          </div>` : ''}
          `}
        </div>
      </div>
      <div class="rinnakkais-main">
        ${kilpailutView ? `
          <div class="card kilpailut-card" style="padding:0">
            <div class="list-toolbar">
              <span class="lt-title">${t('kilpailutTitle')}</span>
              <div class="lt-right">
                <span class="filter-label" id="recwin-label">${t('recWindowLabel')}</span>
                <div class="seg" role="group" aria-labelledby="recwin-label">
                  <button class="${UI_STATE.recordWindow === 'two' ? 'active' : ''}" data-recwin="two">${t('recWindow2y')}</button>
                  <button class="${UI_STATE.recordWindow === 'all' ? 'active' : ''}" data-recwin="all">${t('recWindowAll')}</button>
                </div>
              </div>
            </div>
            <div id="kilpailut-list-container">
              <div class="rinnakkais-empty">${club ? t('loading') : t('noClubSelected')}</div>
            </div>
          </div>
        ` : UI_STATE.rinnakkaisView === 'kausitulokset' ? `
          <div class="card" style="padding:0 14px 14px">
            ${club ? `<div class="kausi-search-wrap">
              <input id="kausi-swimmer-search" class="seura-search-input" type="text"
                aria-label="${t('kausiSearchPlaceholder')}"
                placeholder="${t('kausiSearchPlaceholder')}" value="${UI_STATE.kausiSearch.replace(/"/g, '&quot;')}" autocomplete="off">
            </div>` : ''}
            <div id="kausi-table-container">
              <div class="rinnakkais-empty">${club ? t('loading') : t('noClubSelected')}</div>
            </div>
          </div>
        ` : UI_STATE.rinnakkaisView === 'analyysi' ? `
          <div class="card" style="padding:16px 16px 20px">
            ${!club ? `<div class="rinnakkais-empty">${t('noClubSelected')}</div>` : analyysiSection[bView]}
          </div>
        ` : `
          <div class="card chart-card">
            <div class="chart-head">
              <div class="chart-head-left">
                <h2>${t('countryDistLabel')}</h2>
                <div class="chart-meta" id="country-chart-meta">${club ? t('loading') : t('noClubSelected')}</div>
                <div class="chart-meta" id="country-season-note">${seasonNote}</div>
              </div>
            </div>
            <div id="country-chart-container">
              <div class="rinnakkais-empty">${club ? t('loading') : t('noClubSelected')}</div>
            </div>
            <div class="chart-legend">
              <div class="legend-item">
                <svg width="22" height="10"><line x1="0" y1="5" x2="22" y2="5" stroke="var(--muted)" stroke-width="2" stroke-dasharray="4,3"/></svg>
                <span>${t('legendCountryMed')}</span>
              </div>
              <div class="legend-item">
                <svg width="22" height="10"><rect width="22" height="10" fill="var(--band)"/></svg>
                <span>${t('legendCountryBand')}</span>
              </div>
              <div class="legend-item">
                <svg width="14" height="14"><circle cx="7" cy="7" r="5" fill="var(--accent)" opacity="0.85"/></svg>
                <span>${t('legendCurrBest')}</span>
              </div>
              <div class="legend-item">
                <svg width="14" height="14"><circle cx="7" cy="7" r="4" fill="none" stroke="var(--muted)" stroke-width="1.5"/></svg>
                <span>${t('legendPrevBest')}</span>
              </div>
            </div>
          </div>
          <div class="card" style="margin-top:14px;padding:0 14px 14px">
            <div id="rinnakkais-table-container"></div>
          </div>
        `}
      </div>
    </div>
  </div>`;
}

// ── Seuravertailu render helpers ───────────────────────────────────────────

// ── Seuravertailu helpers ─────────────────────────────────────────────────

const escAttr = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// ⓘ marker with a tooltip explaining a metric (title + aria-label, focusable).
function helpMark(key) {
  const txt = escAttr(t(key));
  return `<span class="help-mark" tabindex="0" role="img" title="${txt}" aria-label="${txt}">ⓘ</span>`;
}

function seuraYearOptions() {
  const cur = currentSeason();
  return SEURA_STATE.availableYears.map(y =>
    `<option value="${y}"${SEURA_STATE.year === y ? ' selected' : ''}>${seasonLabel(y)}${y === cur ? ` (${t('seuraInProgress')})` : ''}</option>`
  ).join('');
}

function updateSeuraSeasonNote() {
  const el = document.getElementById('seura-season-note');
  if (el) el.style.display = SEURA_STATE.year === currentSeason() ? 'block' : 'none';
}

function seuraLatestByClub(arr) {
  const map = new Map();
  for (const row of arr) {
    const existing = map.get(row.club);
    if (!existing || row.yr > existing.yr) map.set(row.club, row);
  }
  return map;
}

function renderClubListTable() {
  if (!DATA.clubYearly.length) {
    return `<div style="color:var(--muted);padding:20px;text-align:center;font-size:13px">${t('loading')}</div>`;
  }
  const yr = SEURA_STATE.year;
  const isPerf = SEURA_STATE.chartView === 'performance';  // "Kehitys" view hides Muutos
  const swimByClub = new Map(DATA.clubYearly.filter(r => r.yr === yr).map(r => [r.club, r.swimmers]));
  const prevByClub = new Map(DATA.clubYearly.filter(r => r.yr === yr - 1).map(r => [r.club, r.swimmers]));
  const impByClub  = new Map(DATA.clubImprovers.filter(r => r.yr === yr).map(r => [r.club, r.pct]));
  const ptsByClub  = new Map(DATA.clubPoints.filter(r => r.yr === yr).map(r => [r.club, r]));
  const retByClub  = new Map(DATA.clubRetention.filter(r => r.yr === yr).map(r => [r.club, r.retention_pct]));
  const q = SEURA_STATE.clubSearch.trim().toLowerCase();
  const adv = SEURA_STATE.showAdvanced;
  const clubs = [...new Set(DATA.clubYearly.map(r => r.club))]
    .filter(c => !q || c.toLowerCase().includes(q));
  let rows = clubs.map(club => {
    const pts = ptsByClub.get(club);
    return {
      club,
      swimmers:    swimByClub.get(club) ?? 0,
      muutos:      prevByClub.has(club) ? (swimByClub.get(club) ?? 0) - prevByClub.get(club) : null,
      pct:         impByClub.has(club) ? impByClub.get(club) : null,
      avg_aqua:    pts?.avg_aqua    ?? null,
      avg_rudolph: pts?.avg_rudolph ?? null,
      avg_suil:    pts?.avg_suil    ?? null,
      retention:   retByClub.has(club) ? retByClub.get(club) : null,
      devIndex:    DATA.clubDevIndex?.[club]?.[yr]?.index ?? null,
    };
  }).filter(r => r.swimmers > 0);

  const { col, dir } = SEURA_STATE.sort;
  const pinnedClub = FILTERS.selectedClub !== 'all' ? FILTERS.selectedClub : null;
  rows.sort((a, b) => {
    if (pinnedClub) {
      if (a.club === pinnedClub) return -1;
      if (b.club === pinnedClub) return  1;
    }
    const nullLast = (v, d) => v == null ? (d === 'asc' ? Infinity : -Infinity) : v;
    const val = r => col === 'club'       ? r.club
      : col === 'muutos'      ? nullLast(r.muutos,      dir)
      : col === 'pct'         ? nullLast(r.pct,         dir)
      : col === 'avg_aqua'    ? nullLast(r.avg_aqua,    dir)
      : col === 'avg_rudolph' ? nullLast(r.avg_rudolph, dir)
      : col === 'avg_suil'    ? nullLast(r.avg_suil,    dir)
      : col === 'retention'   ? nullLast(r.retention,   dir)
      : col === 'devIndex'    ? nullLast(r.devIndex,    dir)
      : r.swimmers;
    const av = val(a), bv = val(b);
    if (typeof av === 'string') return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
    return dir === 'asc' ? av - bv : bv - av;
  });
  const icon = c => c === col
    ? `<span class="sort-icon">${dir === 'asc' ? '↑' : '↓'}</span>`
    : `<span class="sort-icon sort-icon--off">↕</span>`;
  const fmt = v => v != null ? v.toFixed(1) : '–';
  const bodyRows = rows.map(r => {
    const selIdx = SEURA_STATE.selectedClubs.indexOf(r.club);
    const sel = selIdx >= 0;
    const color = sel ? PALETTE[selIdx % PALETTE.length] : null;
    // Selection shows as the club's series swatch (matches its chart line).
    const swatch = `<span class="row-swatch${sel ? ' on' : ''}" aria-hidden="true"${color ? ` style="background:${color};border-color:${color}"` : ''}></span>`;
    return `<tr class="seura-club-row${sel ? ' seura-club-row--selected' : ''}"
               data-seura-club="${r.club.replace(/"/g, '&quot;')}">
      <td class="seura-club-name"><span class="club-cell">${swatch}${r.club}</span></td>
      <td class="seura-club-num">${r.swimmers.toLocaleString()}</td>
      ${!isPerf ? `<td class="seura-club-num">${r.muutos != null ? (r.muutos > 0 ? '+' : '') + r.muutos.toLocaleString() : '–'}</td>` : ''}
      <td class="seura-club-num">${r.retention != null ? r.retention.toFixed(1) + ' %' : '–'}</td>
      <td class="seura-club-num">${r.pct != null ? r.pct.toFixed(1) + ' %' : '–'}</td>
      ${adv ? `<td class="seura-club-num">${fmt(r.avg_suil)}</td>
      <td class="seura-club-num">${fmt(r.avg_rudolph)}</td>` : ''}
      <td class="seura-club-num">${r.devIndex != null ? (r.devIndex > 0 ? '+' : '') + r.devIndex.toFixed(1) : '–'}</td>
    </tr>`;
  }).join('');
  const nCols = 2 + (isPerf ? 0 : 1) + 2 + (adv ? 2 : 0) + 1;
  const noMatch = !bodyRows && q
    ? `<tr><td colspan="${nCols}" style="padding:16px;text-align:center;color:var(--muted);font-size:13px">–</td></tr>`
    : '';

  return `
    <div class="seura-search-wrap">
      <input id="seura-club-search" class="seura-search-input" type="text"
        aria-label="${t('seuraSearchPlaceholder')}"
        placeholder="${t('seuraSearchPlaceholder')}" value="${SEURA_STATE.clubSearch.replace(/"/g, '&quot;')}" autocomplete="off">
    </div>
    <table class="seura-table">
      <thead><tr>
        <th class="seura-th" data-seura-sort="club">${t('seuraClub')}${icon('club')}</th>
        <th class="seura-th seura-th--num" data-seura-sort="swimmers">${t('seuraSwimmers')}${helpMark('helpSwimmers')}${icon('swimmers')}</th>
        ${!isPerf ? `<th class="seura-th seura-th--num" data-seura-sort="muutos">${t('seuraChange')}${helpMark('helpChange')}${icon('muutos')}</th>` : ''}
        <th class="seura-th seura-th--num" data-seura-sort="retention">${t('seuraRetention')}${helpMark('helpRetention')}${icon('retention')}</th>
        <th class="seura-th seura-th--num" data-seura-sort="pct">${t('improvedPct')}${helpMark('helpImproved')}${icon('pct')}</th>
        ${adv ? `<th class="seura-th seura-th--num" data-seura-sort="avg_suil">SUiL Δ${helpMark('helpSuil')}${icon('avg_suil')}</th>
        <th class="seura-th seura-th--num" data-seura-sort="avg_rudolph">Rudolph Δ${helpMark('helpRudolph')}${icon('avg_rudolph')}</th>` : ''}
        <th class="seura-th seura-th--num" data-seura-sort="devIndex"><span class="seura-th-wraplabel">${t('vaColLabel')}</span>${helpMark('helpDevIndex')}${icon('devIndex')}</th>
      </tr></thead>
      <tbody>${bodyRows || noMatch}</tbody>
    </table>`;
}

function attachSeuraRowEvents() { /* seura row/sort/search/deselect handled by event delegation */ }

function maybeClearGlobalClub(club) {
  if (FILTERS.selectedClub === club) {
    FILTERS.selectedClub = 'all';
    FILTERS.swimmerId = null;
    FILTERS.swimmerBirthYear = null;
    FILTERS.swimmerSearch = '';
    FILTERS.gender = 'all';
    DATA.compareInfo = {};
    const btnEl = document.getElementById('club-picker-btn');
    if (btnEl) { btnEl.innerHTML = `${t('noClubSelected')}<span aria-hidden="true"> ▾</span>`; btnEl.classList.remove('active'); }
  }
}

function renderSeuraClubList() {
  const el = document.getElementById('seura-club-list');
  if (el) { el.innerHTML = renderClubListTable(); attachSeuraRowEvents(); }
}

// Re-render only the comparison chips + search box (Uimari-fokus rail), leaving
// swimmer info, best events, actions and the charts in place.
function refreshCompareSection() {
  const el = document.getElementById('compare-section');
  if (el) el.innerHTML = renderCompareSection();
}


function renderAnalyysiCharts() {
  const yearly = DATA.analyysiYearly;
  const yearData = yearly.find(r => r.yr === FILTERS.year);
  updateKpis({ swimmerCount: yearData ? yearData.swimmers : '—', firstTime: yearData ? yearData.new_swimmers : '—', records: '—', eligible: 0 });

  const hl = FILTERS.year;

  renderSeuraLineChart('analyysi-aktiiviset',
    [{ points: yearly.map(r => ({ yr: r.yr, y: r.swimmers })) }], '', null, hl);

  const nettoPoints = yearly
    .map((r, i) => i === 0 ? null : { yr: r.yr, y: r.swimmers - yearly[i - 1].swimmers })
    .filter(Boolean);
  renderSeuraBarChart('analyysi-nettomuutos', nettoPoints, '', hl);

  renderSeuraLineChart('analyysi-palaavat',
    [{ points: DATA.analyysiRetention.filter(r => r.retention_pct != null).map(r => ({ yr: r.yr, y: r.retention_pct })) }],
    '%', null, hl);

  renderSeuraLineChart('analyysi-uudet',
    [{ points: yearly.map(r => ({ yr: r.yr, y: r.new_swimmers })) }], '', null, hl);

  renderSeuraAgeBarChart('analyysi-ikarakenne', DATA.analyysiAge, FILTERS.year);

  renderSeuraLineChart('analyysi-kehitys',
    [{ points: DATA.analyysiImprovers.filter(r => r.pct != null).map(r => ({ yr: r.yr, y: r.pct })) }],
    '%', null, hl);

  renderSeuraBarChart('analyysi-suil',
    DATA.analyysiPoints.filter(r => r.avg_suil != null).map(r => ({ yr: r.yr, y: r.avg_suil })), '', hl);

  const vaNoData = t('vaNoData');
  renderDivergingBarChart('analyysi-va-age',      DATA.analyysiVaAge,      { noDataLabel: vaNoData });
  renderDivergingBarChart('analyysi-va-stroke',   DATA.analyysiVaStroke,   { noDataLabel: vaNoData });
  renderDivergingBarChart('analyysi-va-distance', DATA.analyysiVaDistance, { noDataLabel: vaNoData });
}

function renderSeuraCharts() {
  const selected = SEURA_STATE.selectedClubs;

  // Keep the legend in sync on every partial update
  const legendEl = document.querySelector('.seura-legend');
  if (legendEl) {
    legendEl.innerHTML = selected.map((club, i) =>
      `<span class="seura-legend-item">
        <span class="seura-legend-dot" style="${seriesSwatchStyle(i)}" aria-hidden="true"></span>${club}<button class="seura-legend-remove" data-deselect-club="${club}" title="Remove">×</button>
      </span>`
    ).join('');
  }

  const prompt   = document.getElementById('seura-chart-prompt');
  const viewH    = document.getElementById('seura-view-health');
  const viewP    = document.getElementById('seura-view-performance');
  const isHealth = SEURA_STATE.chartView === 'health';

  if (selected.length < 1) {
    if (prompt) prompt.style.display = 'flex';
    if (viewH)  viewH.style.display  = 'none';
    if (viewP)  viewP.style.display  = 'none';
    const card = document.querySelector('.seura-club-list-card');
    if (card) card.style.maxHeight = '';
    return;
  }
  if (prompt) prompt.style.display = 'none';
  if (viewH)  viewH.style.display  = isHealth ? 'grid' : 'none';
  if (viewP)  viewP.style.display  = isHealth ? 'none' : 'grid';

  if (isHealth) {
    const swimSeries = selected.map(club => ({
      club,
      points: DATA.clubYearly.filter(r => r.club === club).map(r => ({ yr: r.yr, y: r.swimmers })),
    }));
    renderSeuraLineChart('seura-swimmers-chart', swimSeries, '', null, SEURA_STATE.year);

    const retentionSeries = selected.map(club => ({
      club,
      points: DATA.clubRetention.filter(r => r.club === club && r.retention_pct != null).map(r => ({ yr: r.yr, y: r.retention_pct })),
    }));
    renderSeuraLineChart('seura-retention-chart', retentionSeries, '%', null, SEURA_STATE.year);

    loadCohortData().then(key => renderSeuraCohortChart(
      document.getElementById('seura-cohort-chart'),
      DATA.clubCohort[key] ?? [], SEURA_STATE.selectedClubs, AGE_GROUPS, FILTERS.lang));

    const genderSeries = selected.map(club => ({
      club,
      points: DATA.clubGender.filter(r => r.club === club && r.women_pct != null).map(r => ({ yr: r.yr, y: r.women_pct })),
    }));
    renderSeuraLineChart('seura-gender-chart', genderSeries, '%', null, SEURA_STATE.year);
  } else {
    const devSeries = selected.map(club => ({
      club,
      points: Object.entries(DATA.clubDevIndex[club] || {})
        .map(([yr, v]) => ({ yr: Number(yr), y: v.index }))
        .filter(p => p.yr >= 2010)
        .sort((a, b) => a.yr - b.yr),
    }));
    // National mean, only for the seasons the selected clubs have an index in.
    const devYears = [...new Set(devSeries.flatMap(s => s.points.map(p => p.yr)))].sort((a, b) => a - b);
    devSeries.push({
      club: t('vaNationalAvg'), reference: true,
      points: devYears.map(yr => ({ yr, y: DATA.nationalDevIndex[yr] })),
    });
    renderSeuraLineChart('seura-devindex-chart', devSeries, '', null, SEURA_STATE.year);

    const impSeries = selected.map(club => ({
      club,
      points: DATA.clubImprovers.filter(r => r.club === club && r.pct != null).map(r => ({ yr: r.yr, y: r.pct })),
    }));
    renderSeuraLineChart('seura-improvers-chart', impSeries, '%', null, SEURA_STATE.year);
    if (!SEURA_STATE.showAdvanced) return syncSeuraCardHeight();

    const aquaSeries = selected.map(club => ({
      club,
      points: DATA.clubPoints.filter(r => r.club === club && r.avg_aqua != null).map(r => ({ yr: r.yr, y: r.avg_aqua })),
    }));
    renderSeuraLineChart('seura-aqua-chart', aquaSeries, '', null, SEURA_STATE.year);

    const rudolphSeries = selected.map(club => ({
      club,
      points: DATA.clubPoints.filter(r => r.club === club && r.avg_rudolph != null).map(r => ({ yr: r.yr, y: r.avg_rudolph })),
    }));
    renderSeuraLineChart('seura-rudolph-chart', rudolphSeries, '', null, SEURA_STATE.year);

    const suilSeries = selected.map(club => ({
      club,
      points: DATA.clubPoints.filter(r => r.club === club && r.avg_suil != null).map(r => ({ yr: r.yr, y: r.avg_suil })),
    }));
    renderSeuraLineChart('seura-suil-chart', suilSeries, '', null, SEURA_STATE.year);
  }

  syncSeuraCardHeight();
}

// Sync table card height to chart area so both columns end at the same point
function syncSeuraCardHeight() {
  requestAnimationFrame(() => {
    const chartArea = document.querySelector('.seura-chart-area');
    const card = document.querySelector('.seura-club-list-card');
    if (chartArea && card) card.style.maxHeight = chartArea.offsetHeight + 'px';
  });
}




// ── Seuravertailu page body ────────────────────────────────────────────────

function renderSeuravertailu() {
  const sel = SEURA_STATE.selectedClubs;
  const legend = sel.map((club, i) => {
    const removeLabel = FILTERS.lang === 'fi'
      ? `Poista ${club} vertailusta`
      : `Remove ${club} from comparison`;
    return `<span class="seura-legend-item">
      <span class="seura-legend-dot" style="${seriesSwatchStyle(i)}" aria-hidden="true"></span>${club}<button class="seura-legend-remove" data-deselect-club="${club}" aria-label="${removeLabel}">×</button>
    </span>`;
  }).join('');

  const skeletonRows = Array.from({length: 6}, () =>
    `<div class="seura-skeleton-row"></div>`
  ).join('');
  const clubListHtml = SEURA_STATE.loaded ? renderClubListTable()
    : `<div style="padding:12px">${skeletonRows}</div>`;

  const emptyStateHtml = `
    <div class="seura-empty-state">
      <div class="seura-empty-icon">⚖</div>
      <div class="seura-empty-title">${t('seuraEmptyTitle')}</div>
      <div class="seura-empty-desc">${FILTERS.lang === 'fi' ? 'Näet seuran rakenteen ja kehityksen vuosittain' : 'See the club\'s structure and yearly development'}</div>
    </div>`;

  // Ikäryhmä is a multi-select dropdown (empty selection = all age groups).
  const ageLabel = SEURA_STATE.ageGroups.length === 0
    ? t('all')
    : AGE_GROUPS.filter(g => SEURA_STATE.ageGroups.includes(g.key))
        .map(g => FILTERS.lang === 'fi' ? g.fi : g.en).join(', ');

  return `<div class="page-wrap seura-page seura-fit" id="main-content">
    ${renderSubTabs(
      [
        { key: 'table',       label: FILTERS.lang === 'fi' ? 'Taulukko' : 'Table' },
        { key: 'health',      label: t('seuraViewHealth') },
        { key: 'performance', label: t('seuraViewPerf') },
      ],
      SEURA_STATE.chartView,
      'data-seura-view',
    )}
    <div class="seura-controls">
      <div class="filter-group">
        <span class="filter-label">${t('filterYear')}</span>
        <select id="seura-year-select" class="year-select">
          ${seuraYearOptions()}
        </select>
      </div>
      <label class="seura-adv-toggle">
        <input type="checkbox" id="seura-advanced"${SEURA_STATE.showAdvanced ? ' checked' : ''}>
        ${t('seuraAdvanced')}
      </label>
      <div class="filter-group">
        <span class="filter-label">${t('filterAgeGroup')}</span>
        <span style="position:relative;display:inline-flex">
        <button class="club-select-btn${SEURA_STATE.ageGroups.length > 0 ? ' active' : ''}" id="seura-age-picker-btn"
          aria-expanded="${UI_STATE.seuraAgeDropdownOpen}" aria-haspopup="listbox" style="min-width:200px">${ageLabel}<span aria-hidden="true"> ▾</span></button>
        <div id="seura-age-dropdown" role="listbox" aria-label="${t('filterAgeGroup')}" aria-multiselectable="true" style="display:${UI_STATE.seuraAgeDropdownOpen ? 'block' : 'none'};min-width:160px;max-height:280px" class="dropdown-panel">
          ${SEURA_STATE.ageGroups.length > 0 ? `<button class="compare-option" data-seura-age-clear="1" style="display:block;width:100%;text-align:left;background:none;border:none;border-bottom:1px solid var(--line-soft);color:var(--muted);font-size:11px;padding:5px 10px;cursor:pointer">${FILTERS.lang === 'fi' ? 'Tyhjennä valinta' : 'Clear selection'}</button>` : ''}
          ${AGE_GROUPS.map(g => {
            const on = SEURA_STATE.ageGroups.includes(g.key);
            const dot = `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${on ? 'var(--accent)' : 'var(--line)'};flex-shrink:0"></span>`;
            return `<button class="compare-option${on ? ' active' : ''}" data-seura-age="${g.key}" role="option" aria-selected="${on}" style="display:flex;width:100%;text-align:left;background:none;border:none;align-items:center;gap:8px;font-family:inherit">${dot}${FILTERS.lang === 'fi' ? g.fi : g.en}</button>`;
          }).join('')}
        </div>
        </span>
      </div>
      <div class="seura-legend">${legend}</div>
    </div>
    <div id="seura-season-note" class="seura-season-note" role="note" style="display:${SEURA_STATE.year === currentSeason() ? 'block' : 'none'}">${t('seuraInProgressNote')}</div>
    <div id="seura-loading" role="status" aria-live="polite" aria-atomic="true" style="display:none;color:var(--muted);padding:6px 0;font-size:13px">${t('loading')}</div>
    ${SEURA_STATE.chartView === 'table' ? `
      <div class="card seura-club-list-card seura-fill">
        <div id="seura-club-list">${clubListHtml}</div>
      </div>
    ` : `
      <div class="seura-chart-area seura-fill">
        <div id="seura-chart-prompt" style="display:${sel.length >= 1 ? 'none' : 'flex'}">
          ${emptyStateHtml}
        </div>

        <!-- View 1: Club structure -->
        <div class="seura-charts-grid" id="seura-view-health" style="display:${sel.length >= 1 && SEURA_STATE.chartView === 'health' ? 'grid' : 'none'}">
          <div class="seura-chart-block">
            <div class="seura-chart-title">${t('seuraYearlySwimmers')}${helpMark('helpSwimmers')}</div>
            <div id="seura-swimmers-chart" class="seura-chart-canvas" data-chart-height="200"></div>
          </div>
          <div class="seura-chart-block">
            <div class="seura-chart-title">${t('seuraYearlyRetention')}${helpMark('helpRetention')}</div>
            <div id="seura-retention-chart" class="seura-chart-canvas" data-chart-height="200"></div>
          </div>
          <div class="seura-chart-block">
            <div class="seura-chart-title">${t('seuraCohortTitle')}${helpMark('helpAgeStructure')}</div>
            <div id="seura-cohort-spinner" style="display:none;color:var(--muted);font-size:13px;padding:8px 0">${t('loading')}</div>
            <div id="seura-cohort-chart" style="min-height:160px"></div>
          </div>
          <div class="seura-chart-block">
            <div class="seura-chart-title">${t('seuraYearlyGender')}${helpMark('helpGender')}</div>
            <div id="seura-gender-chart" class="seura-chart-canvas" data-chart-height="200"></div>
          </div>
        </div>

        <!-- View 2: Development -->
        <div class="seura-charts-grid" id="seura-view-performance" style="display:${sel.length >= 1 && SEURA_STATE.chartView === 'performance' ? 'grid' : 'none'}">
          <div class="seura-chart-block">
            <div class="seura-chart-title">${t('vaIndexTitle')}${helpMark('helpDevIndex')}</div>
            <div class="chart-ref-legend"><span class="seura-legend-item"><span class="seura-legend-dot" aria-hidden="true"></span>${t('vaNationalAvg')}</span></div>
            <div id="seura-devindex-chart" class="seura-chart-canvas" data-chart-height="200"></div>
          </div>
          <div class="seura-chart-block">
            <div class="seura-chart-title">${t('seuraYearlyImprovers')}${helpMark('helpImproved')}</div>
            <div id="seura-improvers-chart" class="seura-chart-canvas" data-chart-height="200"></div>
          </div>
          ${SEURA_STATE.showAdvanced ? `<div class="seura-chart-block">
            <div class="seura-chart-title">${t('seuraYearlyAqua')}${helpMark('helpAqua')}</div>
            <div id="seura-aqua-chart" class="seura-chart-canvas" data-chart-height="200"></div>
          </div>
          <div class="seura-chart-block">
            <div class="seura-chart-title">${t('seuraYearlyRudolph')}${helpMark('helpRudolph')}</div>
            <div id="seura-rudolph-chart" class="seura-chart-canvas" data-chart-height="200"></div>
          </div>
          <div class="seura-chart-block seura-chart-span2">
            <div class="seura-chart-title">${t('seuraYearlySuil')}${helpMark('helpSuil')}</div>
            <div id="seura-suil-chart" class="seura-chart-canvas" data-chart-height="200"></div>
          </div>` : ''}
        </div>

      </div>
    `}
  </div>`;
}


// ── Render: header ─────────────────────────────────────────────────────────


// ── Render: tab nav ────────────────────────────────────────────────────────



// ── Render: filter bar ─────────────────────────────────────────────────────


// ── Render: swimmer rail ───────────────────────────────────────────────────


// ── Render: KPI row ────────────────────────────────────────────────────────

function renderKPIRow() {
  const traj    = DATA.focusTrajectory;
  const country = DATA.countryRef;
  const yAxis   = FILTERS.yAxis;

  // Best pts: MAX of trajectory (works for all modes — in time mode pts is negative seconds,
  // so MAX = least negative = fastest time)
  const bestPts   = traj.length ? Math.max(...traj.map(d => d.pts)) : null;
  const lastAge   = traj.length ? traj[traj.length - 1].age : null;
  // Country-band rows are keyed by integer age bins exposed as bin+0.5, while the
  // trajectory age is fractional — an exact float compare never matches (that's
  // why this KPI used to be perpetually "–"). Match on the integer bin, falling
  // back to the nearest band row.
  let ageRef = null;
  if (lastAge != null && country.length) {
    const bin = Math.floor(lastAge);
    ageRef = country.find(r => Math.floor(r.age) === bin)
      || country.reduce((best, r) => (best == null || Math.abs(r.age - lastAge) < Math.abs(best.age - lastAge)) ? r : best, null);
  }

  // Stat 1 — best result
  let bestVal, bestSub;
  if (bestPts === null) {
    bestVal = '–'; bestSub = '';
  } else if (yAxis === 'time') {
    bestVal = formatSeconds(-bestPts); bestSub = '';
  } else if (yAxis === 'rudolph') {
    bestVal = fmtRudolph(bestPts); bestSub = 'rp';
  } else if (yAxis === 'suil') {
    bestVal = Number(bestPts).toFixed(1); bestSub = 'sp';
  } else {
    bestVal = bestPts; bestSub = 'pts';
  }

  // Stat 2 — country rank estimate (percentile within band at last age)
  let rankVal = '–', rankSub = '';
  if (bestPts !== null && ageRef) {
    const range = Math.abs(ageRef.high - ageRef.low);
    if (range > 0) {
      const pct = 100 * (bestPts - ageRef.low) / range;
      const clamped = Math.max(1, Math.min(99, Math.round(pct)));
      rankVal = `Top ${100 - clamped} %`;
      rankSub = FILTERS.lang === 'fi' ? 'maa' : 'country';
    }
  }

  // Stat 3 — career progress (first vs last point in trajectory)
  let progressVal = '–', progressSub = '', progressTrend = null;
  if (traj.length >= 2) {
    const diff = traj[traj.length - 1].pts - traj[0].pts;
    // diff > 0 is an improvement on every axis (time is stored as negative seconds)
    progressTrend = diff > 0 ? 'up' : diff < 0 ? 'down' : null;
    if (yAxis === 'time') {
      progressVal = (diff > 0 ? '−' : '+') + formatSeconds(Math.abs(diff));
    } else if (yAxis === 'rudolph') {
      progressVal = (diff >= 0 ? '+' : '') + Number(diff).toFixed(1) + ' rp';
    } else if (yAxis === 'suil') {
      progressVal = (diff >= 0 ? '+' : '') + Number(diff).toFixed(1) + ' sp';
    } else {
      progressVal = (diff >= 0 ? '+' : '') + Math.round(diff) + ' pts';
    }
    progressSub = FILTERS.lang === 'fi' ? 'uran aikana' : 'career';
  }

  // Stat 4 — latest development index (Kehitysindeksi) for the current event
  let devVal = '–', devSub = '', devTrend = null;
  const dev = DATA.swimmerDevIndex;
  if (dev && isFinite(dev.index)) {
    devVal = (dev.index > 0 ? '+' : '') + dev.index.toFixed(1);
    devSub = String(dev.year);
    devTrend = dev.index > 0 ? 'up' : dev.index < 0 ? 'down' : null;
  }

  const kpis = [
    { label: t('stat1'), value: bestVal,     sub: bestSub     },
    { label: t('stat2'), value: rankVal,     sub: rankSub     },
    { label: t('stat3'), value: progressVal, sub: progressSub, trend: progressTrend },
    { label: t('stat4'), value: devVal,      sub: devSub,      trend: devTrend },
  ];

  // Signed KPIs carry their sub-label inside an up/down pill.
  const pill = k => `<span class="kpi-pill kpi-pill--${k.trend}"><span aria-hidden="true">${k.trend === 'up' ? '↑' : '↓'}</span>${k.sub ? ` ${k.sub}` : ''}</span>`;
  return `
    <div class="kpi-row">
      ${kpis.map(k => `
        <div class="card kpi-card">
          <div class="kpi-k">${k.label}</div>
          <div class="kpi-v-row">
            <span class="kpi-v num">${k.value}</span>
            ${k.trend ? pill(k) : k.sub ? `<span class="kpi-v-sub">${k.sub}</span>` : ''}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

// ── Render: hero chart section ─────────────────────────────────────────────

function renderHeroSection() {
  const strokeLabel  = t(STROKE_KEY_MAP[FILTERS.stroke]);
  const compareData  = getCompareData();
  const compareNames = compareData.map(c => c.name).join(', ');
  const xLabel       = FILTERS.xAxis === 'age' ? t('age') : t('year');
  const yLabel       = FILTERS.yAxis === 'points'  ? t('points')
                     : FILTERS.yAxis === 'rudolph' ? t('yRudolph')
                     : FILTERS.yAxis === 'suil'    ? t('ySuil')
                     : t('timeAxis');
  const compareMeta  = compareNames ? ` · vs ${compareNames}` : '';

  const legendItems = [
    `<span class="legend-item"><span class="legend-swatch band"></span>${t('legendBand')}</span>`,
    `<span class="legend-item">
       <svg width="20" height="10"><line x1="0" y1="5" x2="20" y2="5" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 3"/></svg>
       ${t('legendCountry')}${DATA.cohortModeLabel ? ' ' + DATA.cohortModeLabel : ''}
     </span>`,
    `<span class="legend-item">
       <svg width="20" height="10"><line x1="0" y1="5" x2="20" y2="5" stroke="var(--accent)" stroke-width="2.5"/></svg>
       ${t('legendPinned')}
     </span>`,
    ...compareData.map((c, i) =>
      `<span class="legend-item">
         <svg width="20" height="10"><line x1="0" y1="5" x2="20" y2="5" stroke="${PALETTE[(i + 1) % PALETTE.length]}" stroke-width="2" stroke-dasharray="${seriesDash((i + 1) % PALETTE.length).join(' ')}"/></svg>
         ${c.name}
       </span>`
    ),
  ];

  return `
    <div class="card">
      <div class="chart-head">
        <div class="chart-head-left">
          <h2>Career trajectory · ${FILTERS.distance}m ${strokeLabel}</h2>
          <div class="chart-meta">${t('seasonNote')}</div>
        </div>
        <div class="chart-head-right">${xLabel} · ${yLabel}${compareMeta}</div>
      </div>
      ${DATA.loading ? `
        <div class="loading-screen"><div class="spinner"></div>${t('loading')}</div>
      ` : `
        <div class="chart-body" id="hero-chart-container"></div>
        <div class="legend-row">${legendItems.join('')}</div>
      `}
    </div>
  `;
}

// ── Render: Kehitys ikäluokassa (percentile development) section ───────────

// Own Tab C sub-page (Ikäluokka). The sub-tab only exists when the optional
// dev-index artifacts registered; a swimmer without scored observations (e.g.
// masters, outside the 9–20 baseline) gets an explanatory empty state — never
// zeros or empty axes. A null index with data present shows the trajectory +
// a "not enough data" KPI.
function renderDevIndexSection() {
  if (DATA.loading) {
    return `<div class="card"><div class="loading-screen"><div class="spinner"></div>${t('loading')}</div></div>`;
  }
  if (DATA.devIndexTraj.length === 0) {
    return `
      <div class="card">
        <div class="focus-empty-state">
          <div class="focus-empty-inner">
            <div class="focus-empty-title">${t('devIdxNoSwimmer')}</div>
            <div class="focus-empty-desc">${t('devIdxNoSwimmerDesc')}</div>
          </div>
        </div>
      </div>`;
  }
  // Everything here is for the selected event (stroke + distance). Headline
  // index = the per-event gain-residual (Aqua points vs the curve's expectation).
  // Current position = the latest rolling-12-month percentile in that event.
  const g = DATA.swimmerDevIndex;
  const hasIndex = g && g.index != null && isFinite(g.index);
  const idxVal = hasIndex
    ? `<span class="kpi-v" style="color:var(${g.index >= 0 ? '--ok' : '--warn'})">${(g.index >= 0 ? '+' : '') + Math.round(g.index)}</span> <span class="kpi-v-sub">${t('devIdxUnit')}</span>`
    : `<span class="kpi-v" style="font-size:15px">${t('devIdxNoData')}</span>`;
  // Current position as a PLACEMENT (top X%): 100 − percentile, so lower = better.
  const currentPct = DATA.devIndexTraj.length ? DATA.devIndexTraj[DATA.devIndexTraj.length - 1].pct_12m : null;
  const curVal = currentPct != null && isFinite(currentPct)
    ? `<span class="kpi-v">${Math.round(100 - currentPct)}.</span> <span class="kpi-v-sub">/ 100</span>`
    : '<span class="kpi-v">–</span>';
  const eventLabel = `${FILTERS.distance}m ${t(STROKE_KEY_MAP[FILTERS.stroke])}`;

  const legendItems = [
    `<span class="legend-item"><span class="legend-swatch band"></span>${t('devIdxDots')}</span>`,
    `<span class="legend-item">
       <svg width="20" height="10"><line x1="0" y1="5" x2="20" y2="5" stroke="var(--accent)" stroke-width="2.5"/></svg>
       ${t('devIdxLine')}
     </span>`,
    `<span class="legend-item">
       <svg width="20" height="10"><line x1="0" y1="5" x2="20" y2="5" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 3"/></svg>
       ${t('devIdxMedian')}
     </span>`,
  ];

  return `
    <div class="card">
      <div class="chart-head">
        <div class="chart-head-left">
          <h2>${t('devIdxTitle')} · ${eventLabel}</h2>
          <div class="chart-meta">${t('devIdxMeta')}</div>
        </div>
        <div class="chart-head-right" style="display:flex;gap:28px;align-items:flex-start;white-space:nowrap">
          <div style="text-align:right">
            <div class="kpi-k">${t('devIdxKpi')}</div>
            <div>${idxVal}</div>
            ${hasIndex ? `<div class="kpi-k" style="font-weight:400">${seasonLabel(g.year)}</div>` : ''}
          </div>
          <div style="text-align:right">
            <div class="kpi-k">${t('devIdxCurrent')}</div>
            <div>${curVal}</div>
          </div>
        </div>
      </div>
      <div class="chart-body" id="dev-index-chart-container"></div>
      <div class="legend-row">${legendItems.join('')}</div>
    </div>
  `;
}

// ── Render: breakdown section ──────────────────────────────────────────────

function renderBreakdownSection() {
  const strokeLabel = t(STROKE_KEY_MAP[FILTERS.stroke]);
  const modeLabel   = FILTERS.breakdown === 'distance'
    ? `${strokeLabel} (${t('breakdownDistances')})`
    : `(${t('breakdownStrokes')} ${FILTERS.distance}m)`;

  const cards = FILTERS.breakdown === 'distance'
    ? (STROKE_DISTANCES[FILTERS.stroke] ?? [100]).map(dist => ({
        label:     `${dist}m`,
        footLabel: strokeLabel,
        stroke:    FILTERS.stroke,
        dist,
      }))
    : STROKES.map(s => ({
        label:     t(STROKE_KEY_MAP[s]),
        footLabel: `${FILTERS.distance}m`,   // use selected distance, not always 100m
        stroke:    s,
        dist:      FILTERS.distance,
      }));

  return `
    <div>
      <div class="breakdown-head">
        <h3>${t('breakdown')} · ${modeLabel}</h3>
        <div class="seg">
          <button class="${FILTERS.breakdown === 'distance' ? 'active' : ''}" data-breakdown="distance">${t('breakdownDistances')}</button>
          <button class="${FILTERS.breakdown === 'stroke'   ? 'active' : ''}" data-breakdown="stroke">${t('breakdownStrokes')} (${FILTERS.distance}m)</button>
        </div>
      </div>
      <div class="breakdown-cards">
        ${cards.map((c, idx) => `
          <div class="card breakdown-card">
            <div class="breakdown-card-head">
              <span>${c.label}</span>
              <span class="breakdown-pts">–</span>
            </div>
            <div class="mini-chart-wrap" id="mini-chart-${idx}" style="width:100%;height:100px;overflow:hidden"></div>
            <div class="breakdown-card-foot">
              <span>${c.footLabel}</span>
              <span>–</span>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

// ── Render: race log ───────────────────────────────────────────────────────

function sortedRaceLog() {
  const { col, dir } = UI_STATE.tableSort;
  const d = dir === 'asc' ? 1 : -1;
  return DATA.raceLog.slice().sort((a, b) => {
    let av, bv;
    if (col === 'date')  { av = a.dateRaw;    bv = b.dateRaw; }
    else if (col === 'club')        { av = a.club;        bv = b.club; }
    else if (col === 'competition') { av = a.competition; bv = b.competition; }
    else if (col === 'pool')        { av = a.pool;        bv = b.pool; }
    else if (col === 'time')        { av = a.timeSec;     bv = b.timeSec; }
    else { // pts
      av = FILTERS.yAxis === 'suil' ? a.suilPts : FILTERS.yAxis === 'points' ? a.aquaPts : (a.rudolph || 0);
      bv = FILTERS.yAxis === 'suil' ? b.suilPts : FILTERS.yAxis === 'points' ? b.aquaPts : (b.rudolph || 0);
    }
    if (av < bv) return -d;
    if (av > bv) return  d;
    return 0;
  });
}

function renderRaceLog() {
  const strokeLabel = t(STROKE_KEY_MAP[FILTERS.stroke]);
  const swimmer     = getSelectedSwimmer();

  return `
    <div class="card">
      <div class="chart-head">
        <div class="chart-head-left">
          <h2>${t('careerTable')}</h2>
          <div class="chart-meta">${FILTERS.distance}m ${strokeLabel}${swimmer ? ' · ' + swimmer.name : ''}</div>
        </div>
      </div>
      ${DATA.raceLog.length > 0 ? (() => {
        const { col, dir } = UI_STATE.tableSort;
        const ind = c => c === col ? (dir === 'asc' ? ' ↑' : ' ↓') : '';
        const th  = (c, label) => `<th data-sort-col="${c}" style="cursor:pointer;user-select:none">${label}${ind(c)}</th>`;
        const ptsLabel = FILTERS.yAxis === 'suil' ? t('ySuil') : FILTERS.yAxis === 'points' ? t('points') : t('rudolphPts');
        const rows = sortedRaceLog();
        return `
        <div class="racelog-scroll">
        <table class="cohort-table">
          <thead>
            <tr>
              ${th('date', t('date'))}
              ${th('club', t('club'))}
              ${th('competition', t('competition'))}
              ${th('pool', t('pool'))}
              ${th('time', t('time'))}
              ${th('pts', ptsLabel)}
            </tr>
          </thead>
          <tbody>
            ${rows.map(r => `
              <tr>
                <td class="muted">${r.date}</td>
                <td class="muted">${r.club}</td>
                <td class="muted">${r.competition}</td>
                <td class="muted">${r.pool}</td>
                <td class="num">${r.time}</td>
                <td class="num bold">${FILTERS.yAxis === 'suil' ? r.suilPts.toFixed(1) : FILTERS.yAxis === 'points' ? r.aquaPts : fmtRudolph(r.rudolph)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        </div>`;
      })() : `<div class="swimmer-meta" style="padding:8px 0">${swimmer ? t('noData') : t('selectSwimmer')}</div>`}
    </div>
  `;
}


// ── Ikäryhmävertailu (Tab F) — query helpers ────────────────────────────────


// ── Ikäryhmävertailu — queries (cohort_results.parquet) ─────────────────────





async function loadIkaryhmaData() {
  if (AGE_VIEW.availableBirthYears === null) {
    try { AGE_VIEW.availableBirthYears = await queryAvailableBirthYears(); }
    catch { AGE_VIEW.availableBirthYears = []; }
    renderMain();
    return;
  }
  if (AGE_VIEW.birthYears.length === 0) return;
  // Fetch only what's missing, per chart. Kehityskaaret and Uimarimäärä depend
  // on gender/course/event/y-axis (cleared on those changes) but NOT on the
  // Jakauma age, so changing "Ikä" must not refetch or blank them — only the
  // age-keyed jakauma entry is fetched. Filter changes clear the whole cache.
  const age = AGE_VIEW.distAge;
  const needK = AGE_VIEW.birthYears.filter(by => !AGE_VIEW.cache[`kehitys_${by}`]);
  const needU = AGE_VIEW.birthYears.filter(by => !AGE_VIEW.cache[`uimarit_${by}`]);
  const needJ = AGE_VIEW.birthYears.filter(by => !AGE_VIEW.cache[`jakauma_${by}_${age}`]);
  try {
    await Promise.all([
      ...needK.map(async by => { AGE_VIEW.cache[`kehitys_${by}`] = await queryKehityskaarData(by); }),
      ...needU.map(async by => { AGE_VIEW.cache[`uimarit_${by}`] = await queryUimarimaara(by); }),
      ...needJ.map(async by => { AGE_VIEW.cache[`jakauma_${by}_${age}`] = await queryJakaumaData(by, age); }),
    ]);
    renderIkaryhmaCharts();
  } catch (e) { console.error('[loadIkaryhmaData]', e); }
}

// ── Ikäryhmävertailu — render ────────────────────────────────────────────────

function renderIkaryhmaCharts() {
  const u = document.getElementById('age-chart-uimarit');
  const j = document.getElementById('age-chart-jakauma');
  const k = document.getElementById('age-chart-kehitys');
  if (!u || !j || !k) return;
  const series = [...AGE_VIEW.birthYears].sort((a, b) => a - b).map((by, i) => ({
    birthYear: by,
    color: AGE_PALETTE[i % AGE_PALETTE.length],
    kehitys: AGE_VIEW.cache[`kehitys_${by}`] ?? [],
    jakauma: AGE_VIEW.cache[`jakauma_${by}_${AGE_VIEW.distAge}`] ?? { rows: [], totalSwimmers: 0 },
    uimarit: AGE_VIEW.cache[`uimarit_${by}`] ?? [],
  }));
  renderKehityskaarChart(k, series, AGE_VIEW.yAxis, FILTERS.lang, AGE_VIEW.distAge);
  renderJakaumaChart(j, series, AGE_VIEW.distAge, AGE_VIEW.yAxis, AGE_VIEW.distance, FILTERS.lang);
  renderUimarimaara(u, series, AGE_VIEW.gender, AGE_VIEW.distAge, FILTERS.lang);
}

function renderAgeFilterPanel() {
  const strokes = [
    { key: 'free', label: t('strokeFree') }, { key: 'back', label: t('strokeBack') },
    { key: 'breast', label: t('strokeBreast') }, { key: 'fly', label: t('strokeFly') },
    { key: 'im', label: t('strokeIM') },
  ];
  const hasEvent = AGE_VIEW.stroke !== 'all' && AGE_VIEW.distance !== null;
  const validDists = AGE_VIEW.stroke !== 'all' ? validDistancesFor(AGE_VIEW.stroke) : [];
  const byYears = AGE_VIEW.availableBirthYears ?? [];
  const warn = AGE_VIEW.birthYears.length > 6;
  const sortedSelected = [...AGE_VIEW.birthYears].sort((a, b) => a - b);
  const byLabel = AGE_VIEW.birthYears.length === 0
    ? (FILTERS.lang === 'fi' ? 'Valitse syntymävuosi' : 'Select birth year')
    : sortedSelected.join(', ');

  return `
  <div class="filter-bar">
    <div class="filter-row">
      <div class="filter-group">
        <span class="filter-label">${t('ageFilterBirthYear')}</span>
        <span style="position:relative;display:inline-flex">
        <button class="club-select-btn${AGE_VIEW.birthYears.length > 0 ? ' active' : ''}" id="age-by-picker-btn"
          aria-expanded="${UI_STATE.ageByDropdownOpen}" aria-haspopup="listbox" style="min-width:200px">${byLabel}<span aria-hidden="true"> ▾</span></button>
        ${UI_STATE.ageByDropdownOpen ? `
        <div id="age-by-dropdown" role="listbox" style="min-width:160px;max-height:280px" class="dropdown-panel">
          ${AGE_VIEW.birthYears.length > 0 ? `<button class="compare-option" id="age-by-clear-btn" style="display:block;width:100%;text-align:left;background:none;border:none;border-bottom:1px solid var(--line-soft);color:var(--muted);font-size:11px;padding:5px 10px;cursor:pointer">${FILTERS.lang === 'fi' ? 'Tyhjennä valinta' : 'Clear selection'}</button>` : ''}
          ${byYears.map(y => {
            const sel = AGE_VIEW.birthYears.includes(y);
            const colorIdx = sortedSelected.indexOf(y);
            const dot = `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${sel ? AGE_PALETTE[colorIdx % AGE_PALETTE.length] : 'var(--line)'};flex-shrink:0"></span>`;
            return `<button class="compare-option${sel ? ' active' : ''}" data-age-by="${y}" style="display:flex;width:100%;text-align:left;background:none;border:none;align-items:center;gap:8px;font-family:inherit">${dot}${y}</button>`;
          }).join('')}
        </div>` : ''}
        </span>
        ${warn ? `<div class="age-warn-chip">${t('ageWarning')}</div>` : ''}
      </div>
      <div class="filter-group">
        <span class="filter-label">${t('ageFilterGender')}</span>
        <div class="seg">
          <button class="${AGE_VIEW.gender === 'all' ? 'active' : ''}" data-age-gender="all">${t('genderAll')}</button>
          <button class="${AGE_VIEW.gender === 'f' ? 'active' : ''}" data-age-gender="f">${t('genderWomen')}</button>
          <button class="${AGE_VIEW.gender === 'm' ? 'active' : ''}" data-age-gender="m">${t('genderMen')}</button>
        </div>
      </div>
      <div class="filter-group">
        <span class="filter-label">${t('ageFilterYAxis')}</span>
        <div class="seg">
          <button class="${AGE_VIEW.yAxis === 'aqua' ? 'active' : ''}" data-age-yaxis="aqua">AQUA</button>
          <button class="${AGE_VIEW.yAxis === 'rudolph' ? 'active' : ''}" data-age-yaxis="rudolph">Rudolph</button>
          <button class="${AGE_VIEW.yAxis === 'suil' ? 'active' : ''}" data-age-yaxis="suil">SUiL</button>
          <button class="${AGE_VIEW.yAxis === 'time' ? 'active' : ''}" data-age-yaxis="time" ${!hasEvent ? 'disabled aria-disabled="true"' : ''}>${t('timeAxis')}</button>
        </div>
      </div>
    </div>
    <div class="filter-row">
      <div class="filter-group">
        <span class="filter-label">${t('ageFilterCourse')}</span>
        <div class="seg">
          <button class="${AGE_VIEW.course === 'all' ? 'active' : ''}" data-age-course="all">${t('all')}</button>
          <button class="${AGE_VIEW.course === '50m' ? 'active' : ''}" data-age-course="50m">50m</button>
          <button class="${AGE_VIEW.course === '25m' ? 'active' : ''}" data-age-course="25m">25m</button>
        </div>
      </div>
      <div class="filter-group">
        <span class="filter-label">${t('filterStroke')}</span>
        ${strokes.map(s => `<button class="chip${AGE_VIEW.stroke === s.key ? ' active' : ''}" data-age-stroke="${s.key}">${s.label}</button>`).join('')}
      </div>
      ${AGE_VIEW.stroke !== 'all' ? `
      <div class="filter-group">
        <span class="filter-label">${t('filterDistance')}</span>
        ${validDists.map(d => `<button class="chip${AGE_VIEW.distance === d ? ' active' : ''}" data-age-dist="${d}">${d}m</button>`).join('')}
      </div>` : ''}
    </div>
  </div>`;
}

function renderIkaryhmaVertailu() {
  const empty = AGE_VIEW.birthYears.length === 0;
  const ageOpts = Array.from({ length: 23 }, (_, i) => i + 8); // 8..30
  const chartBlock = (titleKey, id, extraHeader = '', legendHtml = '') => `
    <div class="card">
      <div class="chart-head"><div class="chart-head-left"><h2>${t(titleKey)}</h2></div>${extraHeader}</div>
      ${empty ? `<div class="focus-empty-state"><div class="focus-empty-inner"><div class="focus-empty-icon">📊</div><div class="focus-empty-title">${t('ageEmptyState')}</div></div></div>`
              : `<div class="chart-body" id="${id}"></div>${legendHtml}`}
    </div>`;

  const agePicker = `<div class="chart-head-right">${t('agePickerAge')}:
    <select id="age-dist-age-select" style="margin-left:6px;padding:2px 6px;border:1px solid var(--line);border-radius:var(--radius-sm);font-family:inherit;font-size:12px">
      ${ageOpts.map(a => `<option value="${a}"${AGE_VIEW.distAge === a ? ' selected' : ''}>${a}</option>`).join('')}
    </select></div>`;

  // Cohort legend (birth year → colour) and, when both genders are shown,
  // a gender legend explaining the full/light shade encoding.
  const sortedBy = [...AGE_VIEW.birthYears].sort((a, b) => a - b);
  const cohortLegend = empty ? '' : `<div class="age-legend">${
    sortedBy.map((by, i) => `<span class="age-legend-item"><span class="age-legend-swatch" style="background:${AGE_PALETTE[i % AGE_PALETTE.length]}"></span>${by}</span>`).join('')
  }</div>`;
  const genderLegend = (empty || AGE_VIEW.gender !== 'all') ? '' : `<div class="age-legend">
    <span class="age-legend-item"><span class="age-legend-swatch" style="background:var(--series-women)"></span>${t('ageLegendNaiset')} (${FILTERS.lang === 'fi' ? 'tumma sävy' : 'darker'})</span>
    <span class="age-legend-item"><span class="age-legend-swatch" style="background:var(--series-men)"></span>${t('ageLegendMiehet')} (${FILTERS.lang === 'fi' ? 'vaalea sävy' : 'lighter'})</span>
  </div>`;
  const uimaritLegend = cohortLegend + genderLegend;

  return `
    <div class="page-wrap ikaryhma-page" id="main-content">
      ${renderAgeFilterPanel()}
      <div class="age-charts-top">
        ${chartBlock('ageChartKehityskaaret', 'age-chart-kehitys', '', cohortLegend)}
        ${chartBlock('ageChartJakauma', 'age-chart-jakauma', empty ? '' : agePicker, cohortLegend)}
      </div>
      ${chartBlock('ageChartUimarimaara', 'age-chart-uimarit', '', uimaritLegend)}
    </div>`;
}

// ── Main render ────────────────────────────────────────────────────────────

// Build the active tab's page HTML (everything below the filter bar).
function buildPageHtml() {
  if (FILTERS.activeTab === 'INFO') return renderInfoPage();
  if (FILTERS.activeTab === 'V')    return renderViestikone();
  if (FILTERS.activeTab === 'F')    return renderIkaryhmaVertailu();
  if (FILTERS.activeTab === 'B' || FILTERS.activeTab === 'E') return renderRinnakkaisVertailu();
  if (FILTERS.activeTab === 'A')    return renderSeuravertailu();
  const cViews = [
    { key: 'kehitys',  label: FILTERS.lang === 'fi' ? 'Kehitys'  : 'Development' },
    // Ikäluokka (percentile development) lives on its own sub-page; the tab
    // only exists when the optional dev-index artifacts registered.
    ...(isDevIndexAvailable() ? [{ key: 'ikaluokka', label: t('devIdxTabLabel') }] : []),
    { key: 'tulokset', label: FILTERS.lang === 'fi' ? 'Tulokset' : 'Results' },
  ];
  const cView = cViews.some(v => v.key === UI_STATE.subView.C) ? UI_STATE.subView.C : 'kehitys';
  const cFitClass = FILTERS.swimmerId ? ` uimari-fit${cView === 'tulokset' ? ' uimari-fit--table' : ''}` : '';
  return `<div class="page-wrap${cFitClass}" id="main-content">
      ${renderFilterBar()}
      ${FILTERS.swimmerId ? renderSubTabs(cViews, cView, 'data-subview') : ''}
      <div class="page-grid">
        ${renderSwimmerRail(RUNTIME.dbReady)}
        <div class="main-pane">
          ${FILTERS.swimmerId ? `
            ${cView === 'tulokset'
              ? renderRaceLog()
              : cView === 'ikaluokka'
                ? renderDevIndexSection()
                : `${renderHeroSection()}${renderBreakdownSection()}`}
          ` : `
            <div class="focus-empty-state">
              <div class="focus-empty-inner">
                <div class="focus-empty-icon">\u{1F3CA}</div>
                <div class="focus-empty-title">
                  ${FILTERS.lang === 'fi' ? 'Hae uimari sivun yläosasta' : 'Search for a swimmer at the top'}
                </div>
                <div class="focus-empty-desc">
                  ${FILTERS.lang === 'fi' ? 'Kirjoita nimi hakukenttään löytääksesi uimarin' : 'Type a name in the search box to find a swimmer'}
                </div>
              </div>
            </div>
          `}
        </div>
      </div>
    </div>`;
}

// Shell = header + tab nav. Rebuilt only when shell-affecting state changes
// (tab, language, selected club/swimmer) — never on within-page interactions.
function renderShell() {
  const sidebar = document.getElementById('app-sidebar');
  if (sidebar) sidebar.innerHTML = renderSidebar();
  const strip = document.getElementById('app-topstrip');
  if (strip) strip.innerHTML = renderHeader();
}

// Main = filter bar + page content. Rebuilt on page interactions; leaves the
// shell (and its open dropdowns) untouched. Also kicks off per-tab data loads.
function renderMain() {
  const main = document.getElementById('app-main');
  if (!main) return;
  const warnHtml = RUNTIME.warnBanner ? `<div class="warning-banner" role="status" aria-live="polite">${
    FILTERS.lang === 'fi'
      ? 'Reaaliaikainen data ei saatavilla — näytetään esimerkkidata'
      : 'Live data unavailable — showing sample data'
  }</div>` : '';
  // Tear down charts in the region before wiping it, so their instances don't
  // leak as detached zombies each time the main region is rebuilt. The filter
  // toolbar is now rendered inside each page body, beneath the page header.
  destroyChartsIn(main);
  main.innerHTML = warnHtml + buildPageHtml();

  // Page-enter motion (skipped in hidden tabs and under reduced motion).
  animatePageEnter(main);
  positionSubtabs(main);

  writeHash();
  if (FILTERS.activeTab === 'INFO') {
    // static page
  } else if (FILTERS.activeTab === 'V') {
    if (RUNTIME.dbReady) loadViestikoneData();
  } else if (FILTERS.activeTab === 'F') {
    if (RUNTIME.dbReady) loadIkaryhmaData();
  } else if (FILTERS.activeTab === 'B' || FILTERS.activeTab === 'E') {
    if (RUNTIME.dbReady) loadRinnakkaisData();
  } else if (FILTERS.activeTab === 'A') {
    if (RUNTIME.dbReady) {
      if (!SEURA_STATE.loaded) {
        loadSeuravertailuData();
      } else {
        syncSeuraSelectionFromFilter();
        renderSeuraClubList();
        renderSeuraCharts();
      }
    }
  } else if (!DATA.loading) {
    renderCharts();
  }
}

// Full render — shell + main. Used at init and for shell-affecting changes.
function render() {
  const app = document.getElementById('app');
  if (!document.querySelector('.app-shell')) {
    app.innerHTML = `
      <div class="app-shell">
        <aside id="app-sidebar" class="app-sidebar"></aside>
        <div class="app-maincol">
          <div id="app-topstrip"></div>
          <main id="app-main"></main>
        </div>
      </div>`;
  }
  renderShell();
  applyRail();
  renderMain();
  attachEvents();
}

function renderCharts() {
  const swimmer     = getSelectedSwimmer();
  const compareData = getCompareData();
  const birthYear   = swimmer?.birth_year ?? FILTERS.swimmerBirthYear ?? 2008;

  // Compute adaptive x-axis bounds to pass to chart renderers
  let xMin, xMax;
  const { xMin: ageMin, xMax: ageMax } = DATA.xRange;
  if (FILTERS.xAxis === 'year') {
    const focusYears = DATA.focusTrajectory.map(d => birthYear + d.age);
    const compareYears = compareData.flatMap(c => {
      const cBy = c.birthYear || birthYear;
      return (c.traj || []).map(d => cBy + d.age);
    });
    const allYears = [...focusYears, ...compareYears];
    xMin = allYears.length > 0
      ? Math.min(birthYear + 8, Math.min(...allYears))
      : birthYear + 8;
    xMax = allYears.length > 0
      ? Math.max(birthYear + 20, Math.max(...allYears))
      : birthYear + 20;
  } else {
    xMin = ageMin;
    xMax = ageMax;
  }

  const heroEl = document.getElementById('hero-chart-container');
  if (heroEl) {
    const strokeLabel = t(STROKE_KEY_MAP[FILTERS.stroke]);
    const filtersWithBirth = {
      ...FILTERS, swimmerBirthYear: birthYear, focusName: swimmer?.name,
      eventLabel: `${FILTERS.distance}m ${strokeLabel}`,
      tipLabels: { date: t('date'), competition: t('competition'), pool: t('pool') },
    };
    renderHeroChart(heroEl, DATA.focusTrajectory, compareData, filtersWithBirth, DATA.countryRef, xMin, xMax);
  }

  const devIdxEl = document.getElementById('dev-index-chart-container');
  if (devIdxEl && DATA.devIndexTraj.length > 0) {
    renderDevIndexChart(devIdxEl, DATA.devIndexTraj, {
      dots: t('devIdxDots'), line: t('devIdxLine'),
      median: t('devIdxMedian'), yAxis: t('devIdxYAxis'),
    });
  }

  // Breakdown cards — each queries its own stroke/distance trajectory independently
  const cards = FILTERS.breakdown === 'distance'
    ? (STROKE_DISTANCES[FILTERS.stroke] ?? [100]).map(dist => ({ stroke: FILTERS.stroke, dist }))
    : STROKES.map(s => ({ stroke: s, dist: FILTERS.distance }));

  const cf  = courseFilter();
  const col = ptsCol();
  const sid = FILTERS.swimmerId;
  const filtersForMini = { ...FILTERS, swimmerBirthYear: birthYear };

  cards.forEach(({ stroke, dist }, idx) => {
    const el = document.getElementById(`mini-chart-${idx}`);
    if (!el) return;

    // Show loading indicator while query runs
    el.innerHTML = '<span style="font-size:10px;color:var(--muted)">…</span>';

    if (!RUNTIME.dbReady || !sid) {
      renderMiniChart(el, [], [], [], FILTERS.yAxis, xMin, xMax, filtersForMini);
      return;
    }

    const dbStroke = DB_STROKE[stroke];
    let sql, scatterSql;
    if (FILTERS.yAxis === 'time') {
      sql = `
        SELECT (YEAR(event_date) - birth_year) AS age, -MIN(time_seconds) AS pts
        FROM 'results.parquet'
        WHERE swimmer_id = ${sid} AND stroke = '${dbStroke}' AND distance = ${dist}
          AND time_seconds > 0 ${cf}
        GROUP BY age ORDER BY age
      `;
      scatterSql = `
        SELECT (YEAR(event_date) - birth_year) AS age, -time_seconds AS pts, course
        FROM 'results.parquet'
        WHERE swimmer_id = ${sid} AND stroke = '${dbStroke}' AND distance = ${dist}
          AND time_seconds > 0 ${cf}
        ORDER BY age
      `;
    } else {
      sql = `
        SELECT (YEAR(event_date) - birth_year) AS age, MAX(${col}) AS pts
        FROM 'results.parquet'
        WHERE swimmer_id = ${sid} AND stroke = '${dbStroke}' AND distance = ${dist}
          AND ${col} IS NOT NULL ${cf}
        GROUP BY age ORDER BY age
      `;
      scatterSql = `
        SELECT (YEAR(event_date) - birth_year) AS age, ${col} AS pts, course
        FROM 'results.parquet'
        WHERE swimmer_id = ${sid} AND stroke = '${dbStroke}' AND distance = ${dist}
          AND ${col} IS NOT NULL ${cf}
        ORDER BY age
      `;
    }

    Promise.all([
      query(sql),
      query(scatterSql),
      queryCountryRef(dbStroke, dist),
      ...FILTERS.compareSwimmers.map(cid =>
        queryCompareTrajectory(cid, dbStroke, dist).then(traj => {
          const info = DATA.compareInfo[cid];
          return { name: info?.name || String(cid), birthYear: info?.birthYear || null, traj };
        })
      ),
    ]).then(([focusRows, scatterRows, cardCountryRef, ...cardCompareData]) => {
      const cardEl = document.getElementById(`mini-chart-${idx}`);
      if (!cardEl) return;

      // Hide card if swimmer has no results for this event
      const cardParent = cardEl.closest('.breakdown-card');
      if (cardParent) cardParent.style.display = focusRows.length === 0 ? 'none' : '';

      const cardTraj = focusRows.map(r => ({ age: Number(r.age), pts: Number(r.pts) }));
      const cardScatter = scatterRows.map(r => ({ age: Number(r.age), pts: Number(r.pts), course: String(r.course || '') }));
      renderMiniChart(cardEl, cardTraj, cardCompareData, cardCountryRef, FILTERS.yAxis, xMin, xMax, filtersForMini, cardScatter);
    }).catch(() => {
      const cardEl = document.getElementById(`mini-chart-${idx}`);
      if (cardEl) renderMiniChart(cardEl, [], [], [], FILTERS.yAxis, xMin, xMax, filtersForMini);
    });
  });
}

// ── Event wiring ───────────────────────────────────────────────────────────

let _delegatedEventsAttached = false;

// Event delegation: one set of listeners on `document`, attached once. They
// survive innerHTML rebuilds, so render() never re-binds — and there are no
// duplicate listeners. Handlers dispatch via e.target.closest(...).
function attachEvents() {
  if (_delegatedEventsAttached) return;
  _delegatedEventsAttached = true;
  initShell();
  const isBE = () => FILTERS.activeTab === 'B' || FILTERS.activeTab === 'E';
  const isKilpailut = () => FILTERS.activeTab === 'E' && UI_STATE.rinnakkaisView === 'kilpailut';
  // On the Kilpailut view, filter changes should re-run the query and refresh the
  // filter bar in place (for the dropdown's selected state) — not rebuild the whole
  // page via renderMain(), which flickers the KPI card, sub-tabs, and list.
  const applyFilterChange = () => {
    if (isKilpailut()) { refreshFilterBar(); loadKilpailutData(); }
    else if (isBE()) renderMain();
    else loadAllData();
  };
  // Pure filter-bar UI toggles (opening/closing a dropdown) that change no data:
  // on Kilpailut refresh only the bar, elsewhere keep the existing renderMain path.
  const refreshFilterUi = () => { if (isKilpailut()) refreshFilterBar(); else renderMain(); };
  const refocus = id => { const el = document.getElementById(id); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } };

  document.addEventListener('click', e => {
    const closest = sel => e.target.closest(sel);
    let el;

    if (FILTERS.activeTab === 'V' && handleViestikoneClick(e)) return;
    if (closest('#rudolph-ref-btn')) { loadRudolphRefTable(); return; }
    if (closest('#rud-ref-panel summary')) {
      const panel = document.getElementById('rud-ref-panel');
      requestAnimationFrame(() => { if (panel && panel.open) populateRudolphYears(); });
    }
    if (closest('[data-toggle-advanced-filters]')) { FILTERS.showAdvancedFilters = !FILTERS.showAdvancedFilters; renderMain(); return; }

    if ((el = closest('[data-tab]'))) {
      FILTERS.activeTab = el.dataset.tab;
      if (el.dataset.tab === 'B') { FILTERS.swimmerId = null; FILTERS.swimmerBirthYear = null; FILTERS.swimmerSearch = ''; FILTERS.gender = 'all'; DATA.compareInfo = {}; UI_STATE.rinnakkaisView = 'analyysi'; }
      if (el.dataset.tab === 'E' && UI_STATE.rinnakkaisView === 'analyysi') UI_STATE.rinnakkaisView = 'kausitulokset';
      // Kehitysindeksi y-axis only exists on the Kausitulokset view.
      if (el.dataset.tab !== 'E' && FILTERS.yAxis === 'kehitysindeksi') FILTERS.yAxis = 'points';
      render(); return;
    }
    if ((el = closest('[data-seura-view]'))) {
      SEURA_STATE.chartView = el.dataset.seuraView;
      renderMain(); return;
    }
    if (closest('#seura-age-picker-btn')) { UI_STATE.seuraAgeDropdownOpen = !UI_STATE.seuraAgeDropdownOpen; renderMain(); return; }
    if (closest('[data-seura-age-clear]')) {
      SEURA_STATE.ageGroups = []; SEURA_STATE.loaded = false;
      UI_STATE.seuraAgeDropdownOpen = true; renderMain(); return;
    }
    if ((el = closest('[data-seura-age]'))) {
      const key = el.dataset.seuraAge; const i = SEURA_STATE.ageGroups.indexOf(key);
      if (i >= 0) SEURA_STATE.ageGroups.splice(i, 1); else SEURA_STATE.ageGroups.push(key);
      SEURA_STATE.loaded = false; UI_STATE.seuraAgeDropdownOpen = true; renderMain(); return;
    }
    if (closest('.help-mark')) return;   // ⓘ shows a tooltip; don't sort
    if ((el = closest('[data-seura-sort]'))) {
      const col = el.dataset.seuraSort;
      if (SEURA_STATE.sort.col === col) SEURA_STATE.sort.dir = SEURA_STATE.sort.dir === 'asc' ? 'desc' : 'asc';
      else SEURA_STATE.sort = { col, dir: col === 'club' ? 'asc' : 'desc' };
      renderSeuraClubList(); return;
    }
    if ((el = closest('[data-seura-club]'))) {
      const club = el.dataset.seuraClub; const i = SEURA_STATE.selectedClubs.indexOf(club);
      if (i >= 0) { SEURA_STATE.selectedClubs.splice(i, 1); maybeClearGlobalClub(club); }
      else if (SEURA_STATE.selectedClubs.length < SEURA_MAX_CLUBS) SEURA_STATE.selectedClubs.push(club);
      saveSeuraPrefs(); renderSeuraClubList(); renderSeuraCharts(); return;
    }
    if ((el = closest('[data-deselect-club]'))) {
      const club = el.dataset.deselectClub; const i = SEURA_STATE.selectedClubs.indexOf(club);
      if (i >= 0) SEURA_STATE.selectedClubs.splice(i, 1); maybeClearGlobalClub(club);
      saveSeuraPrefs(); renderSeuraClubList(); renderSeuraCharts(); return;
    }
    if ((el = closest('[data-rinview]'))) {
      UI_STATE.rinnakkaisView = el.dataset.rinview;
      if (el.dataset.rinview !== 'kausitulokset' && FILTERS.yAxis === 'kehitysindeksi') FILTERS.yAxis = 'points';
      renderMain(); return;
    }
    // Kilpailut: record-window toggle + expand/collapse re-render from cached
    // rows (no re-query); the Contest filter re-renders the bar + list only.
    if ((el = closest('[data-recwin]'))) {
      UI_STATE.recordWindow = el.dataset.recwin;
      document.querySelectorAll('[data-recwin]').forEach(b => b.classList.toggle('active', b.dataset.recwin === UI_STATE.recordWindow));
      refreshKilpailutList(); return;
    }
    if ((el = closest('[data-contest-toggle]'))) {
      const id = el.dataset.contestToggle;
      const i = UI_STATE.kilpailutExpanded.indexOf(id);
      if (i >= 0) UI_STATE.kilpailutExpanded.splice(i, 1); else UI_STATE.kilpailutExpanded.push(id);
      refreshKilpailutList(); return;
    }
    if (closest('#kilpailut-picker-btn')) { UI_STATE.kilpailutDropdownOpen = !UI_STATE.kilpailutDropdownOpen; refreshFilterBar(); return; }
    if ((el = closest('[data-contest]'))) {
      const id = el.dataset.contest;
      const i = UI_STATE.kilpailutContests.indexOf(id);
      if (i >= 0) UI_STATE.kilpailutContests.splice(i, 1); else UI_STATE.kilpailutContests.push(id);
      UI_STATE.kilpailutDropdownOpen = true; refreshFilterBar(); refreshKilpailutList(); return;
    }
    if (closest('[data-contest-clear]')) { UI_STATE.kilpailutContests = []; UI_STATE.kilpailutDropdownOpen = true; refreshFilterBar(); refreshKilpailutList(); return; }
    if ((el = closest('[data-subview]'))) {
      UI_STATE.subView[FILTERS.activeTab] = el.dataset.subview;
      renderMain(); return;
    }
    if ((el = closest('[data-lang]'))) { FILTERS.lang = el.dataset.lang; render(); return; }
    if (closest('#data-source-toggle')) {
      const cur = localStorage.getItem('aqua_data_source') === 'real' ? 'real' : 'mock';
      localStorage.setItem('aqua_data_source', cur === 'real' ? 'mock' : 'real');
      location.href = location.pathname; return;
    }
    if ((el = closest('[data-sort-col]'))) {
      const c = el.dataset.sortCol;
      if (UI_STATE.tableSort.col === c) UI_STATE.tableSort.dir = UI_STATE.tableSort.dir === 'asc' ? 'desc' : 'asc';
      else UI_STATE.tableSort = { col: c, dir: c === 'time' ? 'asc' : 'desc' };
      renderMain(); return;
    }
    if (closest('#club-picker-btn')) { UI_STATE.clubDropdownOpen = !UI_STATE.clubDropdownOpen; if (!UI_STATE.clubDropdownOpen) UI_STATE.clubSearch = ''; renderShell(); return; }
    if (closest('#club-search-input')) return;
    if ((el = closest('[data-club]'))) {
      FILTERS.selectedClub = el.dataset.club; FILTERS.swimmerId = null; FILTERS.swimmerBirthYear = null; FILTERS.swimmerSearch = ''; FILTERS.gender = 'all'; DATA.compareInfo = {};
      UI_STATE.clubDropdownOpen = false; UI_STATE.clubSearch = ''; render(); return;
    }
    if (closest('#swim-picker-btn')) {
      UI_STATE.swimDropdownOpen = !UI_STATE.swimDropdownOpen; if (!UI_STATE.swimDropdownOpen) UI_STATE.swimSearch = '';
      renderShell(); if (UI_STATE.swimDropdownOpen) { const i = document.getElementById('header-swimmer-search'); if (i) i.focus(); } return;
    }
    if (closest('#header-swimmer-search')) return;
    if ((el = closest('[data-pick-swimmer]'))) {
      const id = Number(el.dataset.pickSwimmer); const s = DATA.swimmerList.find(sw => sw.id === id);
      if (s) { FILTERS.swimmerId = s.id; FILTERS.swimmerBirthYear = s.birth_year; FILTERS.swimmerSearch = ''; FILTERS.gender = s.gender === 'Man' ? 'm' : 'f'; UI_STATE.swimDropdownOpen = false; UI_STATE.swimSearch = ''; DATA.compareInfo = {}; renderShell(); loadAllData(); }
      return;
    }
    if ((el = closest('[data-stroke]'))) {
      FILTERS.stroke = el.dataset.stroke; FILTERS.distance = snapDistance(FILTERS.stroke, FILTERS.distance);
      if (FILTERS.course === '50m' && !validCoursesFor(FILTERS.stroke, FILTERS.distance).includes('50m')) FILTERS.course = 'all';
      isBE() ? renderMain() : loadAllData(); return;
    }
    if ((el = closest('[data-distance]'))) { FILTERS.distance = Number(el.dataset.distance); isBE() ? renderMain() : loadAllData(); return; }
    if ((el = closest('[data-gender]'))) { FILTERS.gender = el.dataset.gender; isBE() ? renderMain() : loadAllData(); return; }
    if ((el = closest('[data-course]'))) { FILTERS.course = el.dataset.course; isBE() ? renderMain() : loadAllData(); return; }
    if ((el = closest('[data-xaxis]'))) { FILTERS.xAxis = el.dataset.xaxis; renderMain(); return; }
    if ((el = closest('[data-yaxis]'))) { FILTERS.yAxis = el.dataset.yaxis; isBE() ? renderMain() : loadAllData(); return; }
    if ((el = closest('[data-breakdown]'))) { FILTERS.breakdown = el.dataset.breakdown; renderMain(); return; }
    if (closest('#by-picker-btn')) { UI_STATE.birthYearDropdownOpen = !UI_STATE.birthYearDropdownOpen; refreshFilterUi(); return; }
    if ((el = closest('[data-birthyear]'))) { const y = Number(el.dataset.birthyear); const i = FILTERS.birthYears.indexOf(y); if (i >= 0) FILTERS.birthYears.splice(i, 1); else FILTERS.birthYears.push(y); UI_STATE.birthYearDropdownOpen = true; applyFilterChange(); return; }
    if (closest('[data-by-clear]')) { FILTERS.birthYears = []; UI_STATE.birthYearDropdownOpen = true; applyFilterChange(); return; }
    if ((el = closest('[data-add-compare]'))) {
      const id = Number(el.dataset.addCompare); const name = el.dataset.compareName;
      if (!FILTERS.compareSwimmers.includes(id) && FILTERS.compareSwimmers.length < 5) {
        FILTERS.compareSwimmers.push(id); FILTERS.compareSearch = '';
        refreshCompareSection();  // clears the search box, no chip yet (trajectory pending)
        // Load the trajectory, then animate the new line in + show its chip —
        // without tearing down the page or the existing chart.
        loadCompareTrajectory(id, name, DB_STROKE[FILTERS.stroke], FILTERS.distance)
          .then(() => { renderCharts(); refreshCompareSection(); });
      }
      return;
    }
    if ((el = closest('[data-remove-compare]'))) { const id = Number(el.dataset.removeCompare); FILTERS.compareSwimmers = FILTERS.compareSwimmers.filter(c => c !== id); renderCharts(); refreshCompareSection(); return; }

    if (closest('#age-by-picker-btn')) { UI_STATE.ageByDropdownOpen = !UI_STATE.ageByDropdownOpen; renderMain(); return; }
    if (closest('#age-by-clear-btn')) { AGE_VIEW.birthYears = []; AGE_VIEW.cache = {}; renderMain(); return; }
    if ((el = closest('[data-age-by]'))) { const y = Number(el.dataset.ageBy); const i = AGE_VIEW.birthYears.indexOf(y); if (i >= 0) { if (AGE_VIEW.birthYears.length > 1) AGE_VIEW.birthYears.splice(i, 1); } else AGE_VIEW.birthYears.push(y); renderMain(); return; }
    if ((el = closest('[data-age-gender]'))) { AGE_VIEW.gender = el.dataset.ageGender; AGE_VIEW.cache = {}; renderMain(); return; }
    if ((el = closest('[data-age-yaxis]'))) { if (el.hasAttribute('disabled')) return; AGE_VIEW.yAxis = el.dataset.ageYaxis; AGE_VIEW.cache = {}; renderMain(); return; }
    if ((el = closest('[data-age-course]'))) { AGE_VIEW.course = el.dataset.ageCourse; AGE_VIEW.cache = {}; renderMain(); return; }
    if ((el = closest('[data-age-stroke]'))) {
      const s = el.dataset.ageStroke;
      if (AGE_VIEW.stroke === s) { AGE_VIEW.stroke = 'all'; AGE_VIEW.distance = null; if (AGE_VIEW.yAxis === 'time') AGE_VIEW.yAxis = 'aqua'; }
      else { AGE_VIEW.stroke = s; AGE_VIEW.distance = validDistancesFor(s).includes(AGE_VIEW.distance) ? AGE_VIEW.distance : validDistancesFor(s)[0]; }
      AGE_VIEW.cache = {}; renderMain(); return;
    }
    if ((el = closest('[data-age-dist]'))) { AGE_VIEW.distance = Number(el.dataset.ageDist); AGE_VIEW.cache = {}; renderMain(); return; }

    // Outside-click closers (only reached when no specific target matched)
    if (UI_STATE.clubDropdownOpen && !closest('#club-dropdown')) { UI_STATE.clubDropdownOpen = false; UI_STATE.clubSearch = ''; renderShell(); return; }
    if (UI_STATE.swimDropdownOpen && !closest('#swim-dropdown')) { UI_STATE.swimDropdownOpen = false; UI_STATE.swimSearch = ''; renderShell(); return; }
    if (UI_STATE.birthYearDropdownOpen && !closest('#by-dropdown')) { UI_STATE.birthYearDropdownOpen = false; refreshFilterUi(); return; }
    if (UI_STATE.kilpailutDropdownOpen && !closest('#kilpailut-dropdown') && !closest('#kilpailut-picker-btn')) { UI_STATE.kilpailutDropdownOpen = false; refreshFilterBar(); return; }
    if (UI_STATE.ageByDropdownOpen && !closest('#age-by-dropdown')) { UI_STATE.ageByDropdownOpen = false; renderMain(); return; }
    if (UI_STATE.seuraAgeDropdownOpen && !closest('#seura-age-dropdown')) { UI_STATE.seuraAgeDropdownOpen = false; renderMain(); return; }
  });

  document.addEventListener('input', e => {
    if (FILTERS.activeTab === 'V' && handleViestikoneInput(e)) return;
    const id = e.target.id;
    if (id === 'club-search-input')     { UI_STATE.clubSearch = e.target.value; renderShell(); refocus('club-search-input'); }
    else if (id === 'header-swimmer-search') { UI_STATE.swimSearch = e.target.value; renderShell(); refocus('header-swimmer-search'); }
    else if (id === 'compare-search')   { FILTERS.compareSearch = e.target.value; const cr = document.getElementById('compare-results'); if (cr) cr.innerHTML = renderCompareDropdown(); }
    else if (id === 'seura-club-search') { SEURA_STATE.clubSearch = e.target.value; renderSeuraClubList(); refocus('seura-club-search'); }
    else if (id === 'kausi-swimmer-search') { UI_STATE.kausiSearch = e.target.value; refreshKausiTable(); }
  });

  document.addEventListener('change', e => {
    if (FILTERS.activeTab === 'V' && handleViestikoneChange(e)) return;
    const id = e.target.id;
    if (id === 'seura-year-select')      { SEURA_STATE.year = Number(e.target.value); updateSeuraSeasonNote(); renderSeuraClubList(); renderSeuraCharts(); }
    if (id === 'seura-advanced')         { SEURA_STATE.showAdvanced = e.target.checked; saveSeuraPrefs(); renderMain(); }
    else if (id === 'filter-year-select') { FILTERS.year = Number(e.target.value); if (RUNTIME.dbReady && isBE()) loadRinnakkaisData(); }
    else if (id === 'age-dist-age-select') { AGE_VIEW.distAge = Number(e.target.value); loadIkaryhmaData(); }
    else if (e.target.dataset && e.target.dataset.filterSelect) {
      // Filter-bar dropdowns (stroke, distance, Y-axis, gender, course, X-axis).
      const v = e.target.value;
      switch (e.target.dataset.filterSelect) {
        case 'stroke':
          FILTERS.stroke = v; FILTERS.distance = snapDistance(FILTERS.stroke, FILTERS.distance);
          if (FILTERS.course === '50m' && !validCoursesFor(FILTERS.stroke, FILTERS.distance).includes('50m')) FILTERS.course = 'all';
          break;
        case 'distance':
          FILTERS.distance = Number(v);
          if (FILTERS.course === '50m' && !validCoursesFor(FILTERS.stroke, FILTERS.distance).includes('50m')) FILTERS.course = 'all';
          break;
        case 'gender': FILTERS.gender = v; break;
        case 'course': FILTERS.course = v; break;
        case 'yaxis':  FILTERS.yAxis = v; break;
        case 'xaxis':  FILTERS.xAxis = v; renderMain(); return;
        default: return;
      }
      isBE() ? renderMain() : loadAllData();
    }
  });
}

// ── Init ───────────────────────────────────────────────────────────────────

// ── URL hash state ─────────────────────────────────────────────────────────

function writeHash() {
  const params = new URLSearchParams({ tab: FILTERS.activeTab });
  if (FILTERS.year !== currentSeason()) params.set('year', String(FILTERS.year));
  if (FILTERS.activeTab !== 'INFO' && FILTERS.selectedClub !== 'all') {
    params.set('club', FILTERS.selectedClub);
  }
  if (FILTERS.activeTab === 'C' && FILTERS.swimmerId) {
    params.set('swimmer', String(FILTERS.swimmerId));
  }
  if (FILTERS.activeTab === 'A' && SEURA_STATE.selectedClubs.length > 0) {
    params.set('clubs', SEURA_STATE.selectedClubs.join(','));
  }
  // Sub-view (V2 sub-tabs): only the non-default view is encoded, to keep
  // hashes clean. Kausitulokset defaults to the 'kausitulokset' table view;
  // Seura-analyysi defaults to 'yleiskatsaus'.
  if (FILTERS.activeTab === 'E' && UI_STATE.rinnakkaisView !== 'kausitulokset') {
    params.set('view', UI_STATE.rinnakkaisView);
  }
  if (FILTERS.activeTab === 'B' && UI_STATE.subView.B !== 'yleiskatsaus') {
    params.set('view', UI_STATE.subView.B);
  }
  if (FILTERS.activeTab === 'C' && UI_STATE.subView.C !== 'kehitys') {
    params.set('view', UI_STATE.subView.C);
  }
  window.location.replace('#' + params.toString());
  // Viestikone roster/team edits are intentionally session-ephemeral — only the
  // tab and club round-trip through the hash.
}

function readHash() {
  const hash = window.location.hash.slice(1);
  if (!hash) return;
  const params = new URLSearchParams(hash);
  const tab = params.get('tab');
  if (tab && ['A', 'B', 'C', 'E', 'F', 'V', 'INFO'].includes(tab)) FILTERS.activeTab = tab;
  const year = params.get('year');
  if (year) FILTERS.year = Number(year);
  const club = params.get('club');
  if (club) FILTERS.selectedClub = club;
  const swimmer = params.get('swimmer');
  if (swimmer) FILTERS.swimmerId = Number(swimmer);
  const clubs = params.get('clubs');
  if (clubs) SEURA_STATE.selectedClubs = clubs.split(',').filter(Boolean);
  const view = params.get('view');
  if (view && FILTERS.activeTab === 'E' && ['kausitulokset', 'kilpailut', 'chart'].includes(view)) {
    UI_STATE.rinnakkaisView = view;
  }
  if (view && FILTERS.activeTab === 'B' && ['yleiskatsaus', 'ikarakenne', 'kehitysindeksi'].includes(view)) {
    UI_STATE.subView.B = view;
  }
  if (view && FILTERS.activeTab === 'C' && ['kehitys', 'ikaluokka', 'tulokset'].includes(view)) {
    UI_STATE.subView.C = view;
  }
}

async function init() {
  readHash();
  await checkRealDataAvailable();
  render();
  try {
    await initDB();
    RUNTIME.dbReady = true;
    await Promise.all([loadSwimmerList(), loadBirthYears()]);
    if (FILTERS.swimmerId) {
      const s = DATA.swimmerList.find(sw => sw.id === FILTERS.swimmerId);
      if (s) {
        FILTERS.swimmerBirthYear = s.birth_year;
        FILTERS.gender = s.gender === 'Man' ? 'm' : 'f';
        loadAllData();
        return;
      }
    }
    render();
  } catch (err) {
    console.warn('DuckDB-WASM failed:', err);
    RUNTIME.warnBanner = true;
    render();
  }
}

init();
