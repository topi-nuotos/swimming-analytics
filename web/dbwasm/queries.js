// ── Data layer: DuckDB-WASM SQL queries + SQL-building helpers ────────────────
// Pure query functions (take params, return rows) and the SQL fragment helpers
// they share. No DOM, no rendering. Extracted from app.js (group 6).

import { query, isNeon } from './duck.js';
import { FILTERS, SEURA_STATE, AGE_VIEW, DATA } from '../state.js';
import { DB_STROKE, STROKE_LABEL_KEY, AGE_GROUPS, JAKAUMA_STEP } from '../constants.js';
import { t } from '../i18n.js';

// Development-index thresholds (Kehitysindeksi). The time dimension is handled
// by the fitted nonlinear development curve (dev_curve.parquet / build_dev_curve.py),
// not discrete elapsed-time bands — see devPairsCte / curveResidualSql below.
export const VA_MIN_CLUB_N = 5;   // min qualifying swimmer-seasons for a club index
export const VA_MIN_CELL_N = 3;   // min qualifying swimmer-seasons for a decomposition bucket
export const VA_TOP_EVENTS = 3;   // per swimmer-season, score only their N strongest events

export function ptsCol() {
  if (FILTERS.yAxis === 'rudolph') return 'rudolph_points';
  if (FILTERS.yAxis === 'suil')    return 'suil_points';
  return 'aqua_points';
}

export function ptsColInfo() {
  const col = ptsCol();
  const isRudolph = col === 'rudolph_points';
  // All point systems are treated the same: a swim that scored no points
  // (NULL/0) is excluded, not counted as 0. Counting Rudolph zeros would drag
  // down the cohort percentiles/averages and add a spurious 0-point bucket.
  return {
    col,
    isRudolph,
    colExpr:   col,
    colFilter: `AND ${col} IS NOT NULL AND ${col} > 0`,
  };
}

export function genderFilter() {
  if (FILTERS.gender === 'f') return "AND swimmer_gender = 'Woman'";
  if (FILTERS.gender === 'm') return "AND swimmer_gender = 'Man'";
  return '';
}

export function courseFilter() {
  if (FILTERS.course === '50m') return "AND course = 'LCM'";
  if (FILTERS.course === '25m') return "AND course = 'SCM'";
  return '';
}

// ── Season calendar ─────────────────────────────────────────────────────────
// Clubs run on a season (1 Aug → 31 Jul), not the calendar year. A season is
// keyed by its START year: Aug–Dec → that year, Jan–Jul → the previous year.
// `yr` columns and the `year` params throughout this module are season start
// years once these helpers replace the old YEAR(event_date) groupings.
export const NOW_YEAR = new Date().getFullYear();

export function seasonExpr(d = 'event_date') {
  return `(CASE WHEN month(${d}) >= 8 THEN year(${d}) ELSE year(${d}) - 1 END)`;
}

// Season age YEAR: the season-end (spring) year, capped at the current calendar
// year so the ongoing (underway) season uses the swimmer's current age. Feed
// this to ageGroupFilter/ageGroupCaseSql in place of the old YEAR(event_date).
export function seasonAgeYearExpr(d = 'event_date') {
  return `LEAST(${seasonExpr(d)} + 1, ${NOW_YEAR})`;
}

// Season age as an integer (season-end year − birth_year, capped).
export function seasonAgeExpr(d = 'event_date', birth = 'birth_year') {
  return `(${seasonAgeYearExpr(d)} - ${birth})`;
}

export function scmToLcmOffset(stroke, distance) {
  const T = {
    freestyle:    { 50: 0.80, 100: 1.80, 200: 4.40, 400: 9.10, 800: 18.60, 1500: 31.50 },
    backstroke:   { 50: 1.50, 100: 3.30, 200: 7.10 },
    breaststroke: { 50: 1.00, 100: 3.10, 200: 6.60 },
    butterfly:    { 50: 0.60, 100: 1.60, 200: 5.40 },
    medley:       { 200: 5.80, 400: 12.80 },
  };
  return T[stroke]?.[distance] ?? 0;
}

export function scmOffsetSql(courseCol = 'course', strokeCol = 'stroke', distanceCol = 'distance') {
  return `CASE WHEN ${courseCol} != 'SCM' THEN 0
    WHEN ${strokeCol} = 'freestyle'    AND ${distanceCol} = 50   THEN 0.80
    WHEN ${strokeCol} = 'freestyle'    AND ${distanceCol} = 100  THEN 1.80
    WHEN ${strokeCol} = 'freestyle'    AND ${distanceCol} = 200  THEN 4.40
    WHEN ${strokeCol} = 'freestyle'    AND ${distanceCol} = 400  THEN 9.10
    WHEN ${strokeCol} = 'freestyle'    AND ${distanceCol} = 800  THEN 18.60
    WHEN ${strokeCol} = 'freestyle'    AND ${distanceCol} = 1500 THEN 31.50
    WHEN ${strokeCol} = 'backstroke'   AND ${distanceCol} = 50   THEN 1.50
    WHEN ${strokeCol} = 'backstroke'   AND ${distanceCol} = 100  THEN 3.30
    WHEN ${strokeCol} = 'backstroke'   AND ${distanceCol} = 200  THEN 7.10
    WHEN ${strokeCol} = 'breaststroke' AND ${distanceCol} = 50   THEN 1.00
    WHEN ${strokeCol} = 'breaststroke' AND ${distanceCol} = 100  THEN 3.10
    WHEN ${strokeCol} = 'breaststroke' AND ${distanceCol} = 200  THEN 6.60
    WHEN ${strokeCol} = 'butterfly'    AND ${distanceCol} = 50   THEN 0.60
    WHEN ${strokeCol} = 'butterfly'    AND ${distanceCol} = 100  THEN 1.60
    WHEN ${strokeCol} = 'butterfly'    AND ${distanceCol} = 200  THEN 5.40
    WHEN ${strokeCol} = 'medley'       AND ${distanceCol} = 200  THEN 5.80
    WHEN ${strokeCol} = 'medley'       AND ${distanceCol} = 400  THEN 12.80
    ELSE 0 END`;
}

// National percentile band (p10/p50/p90 of each swimmer's best per age bin).
// `birthYearFilter` overrides the default FILTERS.birthYears clause (Uimari-fokus
// narrows to the focused swimmer's cohort). percentile_cont … WITHIN GROUP is the
// SQL-standard form both DuckDB and Postgres (Neon) accept.
export async function queryCountryRef(dbStroke, dist, birthYearFilter = null) {
  const cf = courseFilter();
  const gf = genderFilter();
  if (birthYearFilter === null) {
    birthYearFilter = FILTERS.birthYears.length > 0
      ? `AND birth_year IN (${FILTERS.birthYears.join(',')})`
      : '';
  }
  let sql;
  if (FILTERS.yAxis === 'time') {
    const off = scmToLcmOffset(dbStroke, dist);
    sql = `
      WITH swimmer_best AS (
        SELECT swimmer_id,
          (YEAR(event_date) - birth_year) AS bin,
          MIN(time_seconds + CASE WHEN course = 'SCM' THEN ${off} ELSE 0 END) AS best_time
        FROM 'results.parquet'
        WHERE stroke = '${dbStroke}' AND distance = ${dist}
          AND time_seconds > 0 ${cf} ${gf} ${birthYearFilter}
        GROUP BY swimmer_id, bin
      ),
      binned AS (
        SELECT bin, COUNT(*) AS cnt,
          -percentile_cont(0.9) WITHIN GROUP (ORDER BY best_time) AS low,
          -percentile_cont(0.5) WITHIN GROUP (ORDER BY best_time) AS median,
          -percentile_cont(0.1) WITHIN GROUP (ORDER BY best_time) AS high
        FROM swimmer_best GROUP BY bin
      )
      SELECT bin + 0.5 AS age, low, median, high
      FROM binned WHERE bin BETWEEN 5 AND 30 AND cnt >= 5
      ORDER BY bin
    `;
  } else {
    const { colExpr, colFilter } = ptsColInfo();
    sql = `
      WITH swimmer_best AS (
        SELECT swimmer_id,
          (YEAR(event_date) - birth_year) AS bin,
          MAX(${colExpr}) AS best_pts
        FROM 'results.parquet'
        WHERE stroke = '${dbStroke}' AND distance = ${dist}
          AND time_seconds > 0
          ${colFilter}
          ${cf} ${gf} ${birthYearFilter}
        GROUP BY swimmer_id, bin
      ),
      binned AS (
        SELECT bin, COUNT(*) AS cnt,
          percentile_cont(0.1) WITHIN GROUP (ORDER BY best_pts) AS low,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY best_pts) AS median,
          percentile_cont(0.9) WITHIN GROUP (ORDER BY best_pts) AS high
        FROM swimmer_best GROUP BY bin
      )
      SELECT bin + 0.5 AS age, low, median, high
      FROM binned WHERE bin BETWEEN 5 AND 30 AND cnt >= 5
      ORDER BY bin
    `;
  }
  const rows = await query(sql);
  return rows.map(r => ({ age: Number(r.age), low: Number(r.low), median: Number(r.median), high: Number(r.high) }));
}

export async function queryCompareTrajectory(swimmerId, dbStroke, dist) {
  const cf = courseFilter();
  const ageFrac = `(YEAR(event_date) - birth_year) + (dayofyear(event_date) - 1.0) / 365.25`;
  // Every swim is plotted as its own point, so the statistics/contest dual-fetch
  // duplicate (same time, dates a few days apart, one row with a competition_id
  // and one without) would show up as two overlapping points. Drop the redundant
  // sibling, keeping the later-dated row (per user: show the later swim), and on
  // an equal date keep the one carrying a competition_id. See dupSiblingFilter.
  const dedup = dupSiblingFilter('r');
  let sql;
  if (FILTERS.yAxis === 'time') {
    const off = scmToLcmOffset(dbStroke, dist);
    sql = `
      SELECT ${ageFrac} AS age,
        -(time_seconds + CASE WHEN course = 'SCM' THEN ${off} ELSE 0 END) AS pts
      FROM 'results.parquet' r
      WHERE swimmer_id = ${swimmerId} AND stroke = '${dbStroke}' AND distance = ${dist}
        AND time_seconds > 0 ${cf} ${dedup}
      ORDER BY age
    `;
  } else {
    const col = ptsCol();
    sql = `
      SELECT ${ageFrac} AS age, ${col} AS pts
      FROM 'results.parquet' r
      WHERE swimmer_id = ${swimmerId} AND stroke = '${dbStroke}' AND distance = ${dist}
        AND ${col} IS NOT NULL ${cf} ${dedup}
      ORDER BY age
    `;
  }
  const rows = await query(sql);
  return rows.map(r => ({ age: Number(r.age), pts: Number(r.pts) }));
}

export async function queryAllEventsForClub(club, year) {
  if (!club || club === 'all') return [];
  const clubEsc = club.replace(/'/g, "''");
  const cf = courseFilter();
  const gf = genderFilter();
  const byf = FILTERS.birthYears.length > 0
    ? `AND birth_year IN (${FILTERS.birthYears.join(',')})`
    : '';
  const normExpr     = `time_seconds + ${scmOffsetSql()}`;
  const normExprR    = `r.time_seconds + ${scmOffsetSql('r.course', 'r.stroke', 'r.distance')}`;
  const rows = await query(`
    WITH curr AS (
      SELECT swimmer_id, birth_year, stroke, distance,
        arg_min(time_seconds, ${normExpr}) AS curr_best_seconds,
        arg_min(time_display, ${normExpr}) AS curr_best_display,
        arg_min(course, ${normExpr}) AS curr_course,
        arg_min(CAST(event_date AS VARCHAR), ${normExpr}) AS curr_date,
        arg_min(aqua_points, ${normExpr}) AS curr_aqua_pts,
        arg_min(COALESCE(rudolph_points, 0), ${normExpr}) AS curr_rudolph_pts,
        arg_min(suil_points, ${normExpr}) AS curr_suil_pts
      FROM 'results.parquet'
      WHERE club = '${clubEsc}'
        AND ${seasonExpr()} = ${year}
        AND time_seconds > 0 ${cf} ${gf} ${byf}
      GROUP BY swimmer_id, birth_year, stroke, distance
    ),
    prev AS (
      SELECT r.swimmer_id, r.stroke, r.distance,
        arg_min(r.time_seconds, ${normExprR}) AS prev_best_seconds,
        arg_min(r.time_display, ${normExprR}) AS prev_best_display,
        arg_min(r.course, ${normExprR}) AS prev_course,
        arg_min(CAST(r.event_date AS VARCHAR), ${normExprR}) AS prev_date,
        arg_min(r.aqua_points, ${normExprR}) AS prev_aqua_pts,
        arg_min(COALESCE(r.rudolph_points, 0), ${normExprR}) AS prev_rudolph_pts,
        arg_min(r.suil_points, ${normExprR}) AS prev_suil_pts
      FROM 'results.parquet' r
      INNER JOIN curr c ON r.swimmer_id = c.swimmer_id
        AND r.stroke = c.stroke AND r.distance = c.distance
      WHERE ${seasonExpr('r.event_date')} < ${year}
        AND r.time_seconds > 0 ${cf} ${gf}
      GROUP BY r.swimmer_id, r.stroke, r.distance
    )
    SELECT c.swimmer_id, c.birth_year, c.stroke, c.distance,
      c.curr_best_seconds, c.curr_best_display, c.curr_course, c.curr_date,
      c.curr_aqua_pts, c.curr_rudolph_pts, c.curr_suil_pts,
      p.prev_best_seconds, p.prev_best_display, p.prev_course, p.prev_date,
      p.prev_aqua_pts, p.prev_rudolph_pts, p.prev_suil_pts
    FROM curr c
    LEFT JOIN prev p ON c.swimmer_id = p.swimmer_id
      AND c.stroke = p.stroke AND c.distance = p.distance
    ORDER BY c.birth_year, c.swimmer_id, c.distance, c.stroke
  `);
  return rows.map(r => ({
    swimmer_id:        Number(r.swimmer_id),
    birth_year:        Number(r.birth_year),
    stroke:            String(r.stroke),
    distance:          Number(r.distance),
    curr_best_seconds: Number(r.curr_best_seconds),
    curr_best_display: r.curr_best_display  || null,
    curr_course:       r.curr_course        || null,
    curr_date:         r.curr_date          || null,
    curr_aqua_pts:     r.curr_aqua_pts      != null ? Number(r.curr_aqua_pts)    : null,
    curr_rudolph_pts:  r.curr_rudolph_pts   != null ? Number(r.curr_rudolph_pts) : null,
    curr_suil_pts:     r.curr_suil_pts      != null ? Number(r.curr_suil_pts)    : null,
    prev_best_seconds: r.prev_best_seconds  != null ? Number(r.prev_best_seconds) : null,
    prev_best_display: r.prev_best_display  || null,
    prev_course:       r.prev_course        || null,
    prev_date:         r.prev_date          || null,
    prev_aqua_pts:     r.prev_aqua_pts      != null ? Number(r.prev_aqua_pts)    : null,
    prev_rudolph_pts:  r.prev_rudolph_pts   != null ? Number(r.prev_rudolph_pts) : null,
    prev_suil_pts:     r.prev_suil_pts      != null ? Number(r.prev_suil_pts)    : null,
  }));
}

// ── Kilpailut (per-competition) view ─────────────────────────────────────────
// Every swim the club's swimmers made during the season, grouped later by
// competition. For each swim we return the swimmer's previous record for that
// event under two windows — all-time and the rolling two years before the
// competition — so the UI toggle recomputes without a re-query. The previous
// record excludes swims from the same competition (a meet spanning several days
// must not count its own earlier heats as a "previous" record). Times are
// normalised across pool lengths (SCM→LCM) exactly as the Kausitulokset view.
//
// Tempus data is scraped from two pages that can each contribute a row for the
// same swim: the statistics page (actual swim date, no competition_id) and the
// contest page (the meet's first day, with competition_id). The `resolved` CTE
// below collapses such a pair into a single identity — later date wins, and
// competition_id carries over from whichever side has it — so the swim shows
// up once and always links to its contest regardless of which fetch found it.
//
// Grouping is keyed by `contest_key`, NOT the raw competition_id: swims that
// were never contest-scraped have a NULL id, and grouping those by id alone
// would merge unrelated meets into one mislabeled bucket. The key falls back to
// the competition name (then the date) so distinct never-linked meets stay
// separate; a real competition_id still rides along whenever one exists so the
// group can link out to its contest.
const DUP_WINDOW_DAYS = 7; // max day gap between the two fetches' dates for the same swim

// Approximation of the entry/registration deadline (ilmoittautumispäivä), which
// the eligibility rule measures the two-year qualifying window from. The data
// has no registration date, so we anchor it this many days before the contest.
const KILPAILUT_ENTRY_LEAD_DAYS = 14;

// A NOT EXISTS predicate that drops the redundant half of a statistics/contest
// dual-fetch pair for queries that emit raw per-swim rows (rather than an
// aggregate that would collapse the duplicate anyway). `alias` is the outer
// row's table alias. A row is dropped when an opposite-source sibling exists
// (same swimmer/stroke/distance/time/points, dates within DUP_WINDOW_DAYS, one
// with a competition_id and one without) that we prefer to keep: the later-dated
// row, or on an equal date the one carrying a competition_id.
export function dupSiblingFilter(alias) {
  const a = alias;
  return `AND NOT EXISTS (
      SELECT 1 FROM 'results.parquet' dup
      WHERE dup.swimmer_id = ${a}.swimmer_id AND dup.stroke = ${a}.stroke AND dup.distance = ${a}.distance
        AND dup.time_display = ${a}.time_display AND dup.aqua_points IS NOT DISTINCT FROM ${a}.aqua_points
        AND (dup.competition_id IS NULL) != (${a}.competition_id IS NULL)
        AND ABS(date_diff('day', dup.event_date, ${a}.event_date)) <= ${DUP_WINDOW_DAYS}
        AND (dup.event_date > ${a}.event_date
             OR (dup.event_date = ${a}.event_date AND ${a}.competition_id IS NULL))
    )`;
}

export async function queryClubCompetitionResults(club, year) {
  if (!club || club === 'all') return [];
  const clubEsc = club.replace(/'/g, "''");
  const cf  = courseFilter();
  const gf  = genderFilter();
  const byf = FILTERS.birthYears.length > 0 ? `AND birth_year IN (${FILTERS.birthYears.join(',')})` : '';
  // LCM-normalised time, computed ONCE in club_hist and carried through as
  // norm_t (repeating the long SCM-offset CASE in every arg_min pushed the SQL
  // past the API proxy's 20 kB limit).
  const norm  = 'norm_t';
  const normR = 'r.norm_t';
  const sibJoin = `
        ON sib.swimmer_id = a.swimmer_id AND sib.stroke = a.stroke AND sib.distance = a.distance
       AND sib.time_display = a.time_display AND sib.aqua_points IS NOT DISTINCT FROM a.aqua_points
       AND ABS(date_diff('day', sib.event_date, a.event_date)) <= ${DUP_WINDOW_DAYS}`;
  // Portable dedup (no DuckDB QUALIFY): compute the row number in an inner
  // SELECT and keep rank 1 in the wrapping SELECT. `${cols}` is the outer column
  // list for the branch (identical names across both UNION branches).
  const rnCol = `ROW_NUMBER() OVER (PARTITION BY a.id ORDER BY ABS(date_diff('day', sib.event_date, a.event_date))) AS _rn`;
  const resolvedCols = `swimmer_id, birth_year, swimmer_gender, club, stroke, distance,
        time_seconds, norm_t, time_display, course, id, resolved_competition_id,
        resolved_competition_name, contest_key, resolved_event_date`;
  // Previous best before each contest, all-time (prev*) and within the 2-year
  // entry window (prev2*), from ONE grouped LEFT JOIN of curr onto resolved. (Two
  // separate prev CTEs re-joined on 4 keys made Postgres nested-loop them, since
  // it estimates curr at ~1 row: thousands × thousands → statement timeout.)
  const lead = `INTERVAL '${KILPAILUT_ENTRY_LEAD_DAYS} days'`;
  const in2y = `r.resolved_event_date < c.comp_date - ${lead}
        AND r.resolved_event_date >= c.comp_date - ${lead} - INTERVAL '2 years'`;
  const prevAgg = (pfx, filter) => {
    const f = filter ? ` FILTER (WHERE ${filter})` : '';
    return `arg_min(r.time_seconds, ${normR})${f} AS ${pfx}_seconds,
      arg_min(r.time_display, ${normR})${f} AS ${pfx}_display,
      arg_min(r.course, ${normR})${f}       AS ${pfx}_course,
      arg_min(CAST(r.resolved_event_date AS VARCHAR), ${normR})${f} AS ${pfx}_date`;
  };
  const rows = await query(`
    WITH club_swimmers AS (
      SELECT DISTINCT swimmer_id FROM 'results.parquet'
      WHERE club = '${clubEsc}' AND ${seasonExpr()} = ${year} AND time_seconds > 0 ${cf} ${gf} ${byf}
    ),
    club_hist AS (
      SELECT *, time_seconds + ${scmOffsetSql()} AS norm_t FROM 'results.parquet'
      WHERE swimmer_id IN (SELECT swimmer_id FROM club_swimmers) AND time_seconds > 0 ${cf} ${gf}
    ),
    with_id AS (SELECT * FROM club_hist WHERE competition_id IS NOT NULL),
    no_id   AS (SELECT * FROM club_hist WHERE competition_id IS NULL),
    resolved AS (
      SELECT ${resolvedCols} FROM (
        SELECT a.swimmer_id, a.birth_year, a.swimmer_gender, a.club, a.stroke, a.distance,
          a.time_seconds, a.norm_t, a.time_display, a.course, a.id,
          a.competition_id AS resolved_competition_id,
          a.competition_name AS resolved_competition_name,
          CAST(a.competition_id AS VARCHAR) AS contest_key,
          GREATEST(a.event_date, COALESCE(sib.event_date, a.event_date)) AS resolved_event_date,
          ${rnCol}
        FROM with_id a
        LEFT JOIN no_id sib ${sibJoin}
      ) w1 WHERE _rn = 1

      UNION ALL

      SELECT ${resolvedCols} FROM (
        SELECT a.swimmer_id, a.birth_year, a.swimmer_gender, a.club, a.stroke, a.distance,
          a.time_seconds, a.norm_t, a.time_display, a.course, a.id,
          sib.competition_id AS resolved_competition_id,
          COALESCE(sib.competition_name, a.competition_name) AS resolved_competition_name,
          COALESCE(
            CAST(sib.competition_id AS VARCHAR),
            CASE WHEN COALESCE(sib.competition_name, a.competition_name) IS NOT NULL
                 THEN 'name:' || COALESCE(sib.competition_name, a.competition_name) END,
            'date:' || CAST(GREATEST(a.event_date, COALESCE(sib.event_date, a.event_date)) AS VARCHAR)
          ) AS contest_key,
          GREATEST(a.event_date, COALESCE(sib.event_date, a.event_date)) AS resolved_event_date,
          ${rnCol}
        FROM no_id a
        LEFT JOIN with_id sib ${sibJoin}
      ) w2 WHERE _rn = 1
    ),
    curr AS (
      SELECT swimmer_id, birth_year, swimmer_gender, contest_key,
        any_value(resolved_competition_id)   AS competition_id,
        any_value(resolved_competition_name) AS competition_name,
        stroke, distance,
        arg_min(time_seconds, ${norm}) AS curr_seconds,
        arg_min(time_display, ${norm}) AS curr_display,
        arg_min(course, ${norm})       AS curr_course,
        arg_min(resolved_event_date, ${norm})   AS comp_date,
        arg_min(CAST(resolved_event_date AS VARCHAR), ${norm}) AS curr_date
      FROM resolved
      WHERE club = '${clubEsc}'
        AND ${seasonExpr('resolved_event_date')} = ${year} ${byf}
      GROUP BY swimmer_id, birth_year, swimmer_gender, contest_key, stroke, distance
    ),
    -- First season each swimmer ever competed in (across their full history), so
    -- a swimmer whose first season is the selected one is a first-time swimmer.
    swimmer_first AS (
      SELECT swimmer_id, MIN(${seasonExpr('resolved_event_date')}) AS first_season
      FROM resolved GROUP BY swimmer_id
    )
    SELECT c.swimmer_id, c.birth_year, c.swimmer_gender, c.contest_key, c.competition_id, c.competition_name,
      c.stroke, c.distance, c.curr_seconds, c.curr_display, c.curr_course, c.curr_date,
      (sf.first_season = ${year}) AS is_new_swimmer,
      ${prevAgg('preva', '')},
      ${prevAgg('prev2', in2y)}
    FROM curr c
    LEFT JOIN swimmer_first sf ON c.swimmer_id = sf.swimmer_id
    LEFT JOIN resolved r ON r.swimmer_id = c.swimmer_id
      AND r.stroke = c.stroke AND r.distance = c.distance
      AND r.contest_key != c.contest_key
      AND NOT (r.resolved_competition_name = c.competition_name
               AND ABS(date_diff('day', r.resolved_event_date, c.comp_date)) <= ${DUP_WINDOW_DAYS})
      AND r.resolved_event_date < c.comp_date
    GROUP BY c.swimmer_id, c.birth_year, c.swimmer_gender, c.contest_key, c.competition_id, c.competition_name,
      c.stroke, c.distance, c.curr_seconds, c.curr_display, c.curr_course, c.curr_date, c.comp_date, sf.first_season
    ORDER BY c.comp_date DESC, c.swimmer_id, c.distance, c.stroke
  `);
  return rows.map(r => ({
    swimmer_id:      Number(r.swimmer_id),
    birth_year:      Number(r.birth_year),
    swimmer_gender:  String(r.swimmer_gender),
    contest_key:     String(r.contest_key),
    competition_id:  r.competition_id != null ? Number(r.competition_id) : null,
    competition_name: r.competition_name || '',
    stroke:          String(r.stroke),
    distance:        Number(r.distance),
    curr_seconds:    Number(r.curr_seconds),
    curr_display:    r.curr_display || null,
    curr_course:     r.curr_course  || null,
    curr_date:       r.curr_date    || null,
    is_new_swimmer:  !!r.is_new_swimmer,
    preva_seconds:   r.preva_seconds != null ? Number(r.preva_seconds) : null,
    preva_display:   r.preva_display || null,
    preva_course:    r.preva_course  || null,
    preva_date:      r.preva_date    || null,
    prev2_seconds:   r.prev2_seconds != null ? Number(r.prev2_seconds) : null,
    prev2_display:   r.prev2_display || null,
    prev2_course:    r.prev2_course  || null,
    prev2_date:      r.prev2_date    || null,
  }));
}

export async function queryClubSwimmers(filters) {
  const { stroke, distance, yAxis, year, selectedClub } = filters;
  if (!selectedClub || selectedClub === 'all') return { rows: [], swimmerCount: 0, improvedCount: 0 };

  const dbStroke = DB_STROKE[stroke] || stroke;
  const cf = courseFilter();
  const gf = genderFilter();
  const clubEsc = selectedClub.replace(/'/g, "''");

  const offset      = scmToLcmOffset(dbStroke, distance);
  const normExpr    = `CASE WHEN course = 'SCM' THEN time_seconds + ${offset} ELSE time_seconds END`;
  const normExprR   = `CASE WHEN r.course = 'SCM' THEN r.time_seconds + ${offset} ELSE r.time_seconds END`;
  const ageYr       = Math.min(year + 1, NOW_YEAR);   // season-end (spring) age year, capped if underway

  let sql;
  if (yAxis === 'time') {
    sql = `
      WITH club_ranked AS (
        SELECT swimmer_id, birth_year, event_date, course, time_seconds, time_display,
          ${normExpr} AS norm_time,
          ROW_NUMBER() OVER (PARTITION BY swimmer_id ORDER BY ${normExpr} ASC) AS rn
        FROM 'results.parquet'
        WHERE stroke = '${dbStroke}' AND distance = ${distance}
          AND ${seasonExpr()} = ${year}
          AND club = '${clubEsc}'
          AND time_seconds > 0 ${cf} ${gf}
      ),
      club_curr AS (
        SELECT swimmer_id, birth_year, event_date AS curr_date,
               time_seconds AS curr_best, norm_time AS curr_norm, course AS curr_course,
               time_display AS curr_time_display
        FROM club_ranked WHERE rn = 1
      ),
      prev_ranked AS (
        SELECT r.swimmer_id, r.birth_year, r.event_date, r.course, r.time_seconds, r.time_display,
          ${normExprR} AS norm_time,
          ROW_NUMBER() OVER (PARTITION BY r.swimmer_id ORDER BY ${normExprR} ASC) AS rn
        FROM 'results.parquet' r
        INNER JOIN club_curr c ON r.swimmer_id = c.swimmer_id
        WHERE r.stroke = '${dbStroke}' AND r.distance = ${distance}
          AND ${seasonExpr('r.event_date')} < ${year}
          AND r.time_seconds > 0 ${cf} ${gf}
      )
      SELECT
        cc.swimmer_id,
        cc.birth_year,
        CAST(${ageYr} - cc.birth_year AS INTEGER) AS curr_age,
        ${year} AS curr_year,
        -cc.curr_norm AS curr_pts,
        -cc.curr_best AS curr_raw,
        CAST(cc.curr_date AS VARCHAR) AS curr_date,
        cc.curr_course,
        cc.curr_time_display,
        CAST(${seasonAgeExpr('pr.event_date', 'cc.birth_year')} AS INTEGER) AS prev_age,
        ${seasonExpr('pr.event_date')} AS prev_year,
        -pr.norm_time AS prev_pts,
        -pr.time_seconds AS prev_raw,
        CAST(pr.event_date AS VARCHAR) AS prev_date,
        pr.course AS prev_course,
        pr.time_display AS prev_time_display
      FROM club_curr cc
      LEFT JOIN prev_ranked pr ON cc.swimmer_id = pr.swimmer_id AND pr.rn = 1
    `;
  } else {
    const { col, colExpr, colFilter } = ptsColInfo();
    sql = `
      WITH club_ranked AS (
        SELECT swimmer_id, birth_year, event_date, course, time_seconds, time_display,
          ${colExpr} AS col_val,
          ROW_NUMBER() OVER (PARTITION BY swimmer_id ORDER BY ${colExpr} DESC) AS rn
        FROM 'results.parquet'
        WHERE stroke = '${dbStroke}' AND distance = ${distance}
          AND ${seasonExpr()} = ${year}
          AND club = '${clubEsc}'
          AND time_seconds > 0 ${colFilter}
          ${cf} ${gf}
      ),
      club_curr AS (
        SELECT swimmer_id, birth_year, event_date AS curr_date, col_val AS curr_best,
               course AS curr_course, time_seconds AS curr_time_seconds,
               time_display AS curr_time_display
        FROM club_ranked WHERE rn = 1
      ),
      prev_ranked AS (
        SELECT r.swimmer_id, r.birth_year, r.event_date, r.course, r.time_seconds, r.time_display,
               r.${col} AS pts,
          ROW_NUMBER() OVER (PARTITION BY r.swimmer_id ORDER BY r.${col} DESC) AS rn
        FROM 'results.parquet' r
        INNER JOIN club_curr c ON r.swimmer_id = c.swimmer_id
        WHERE r.stroke = '${dbStroke}' AND r.distance = ${distance}
          AND ${seasonExpr('r.event_date')} < ${year}
          AND r.time_seconds > 0 ${colFilter}
          ${cf} ${gf}
      )
      SELECT
        cc.swimmer_id,
        cc.birth_year,
        CAST(${ageYr} - cc.birth_year AS INTEGER) AS curr_age,
        ${year} AS curr_year,
        cc.curr_best AS curr_pts,
        -cc.curr_time_seconds AS curr_raw,
        CAST(cc.curr_date AS VARCHAR) AS curr_date,
        cc.curr_course,
        cc.curr_time_display,
        CAST(${seasonAgeExpr('pr.event_date', 'cc.birth_year')} AS INTEGER) AS prev_age,
        ${seasonExpr('pr.event_date')} AS prev_year,
        pr.pts AS prev_pts,
        -pr.time_seconds AS prev_raw,
        CAST(pr.event_date AS VARCHAR) AS prev_date,
        pr.course AS prev_course,
        pr.time_display AS prev_time_display
      FROM club_curr cc
      LEFT JOIN prev_ranked pr ON cc.swimmer_id = pr.swimmer_id AND pr.rn = 1
    `;
  }

  const rows = await query(sql);
  const mapped = rows.map(r => ({
    swimmer_id:       Number(r.swimmer_id),
    birth_year:       Number(r.birth_year),
    curr_age:         Number(r.curr_age),
    curr_year:        Number(r.curr_year),
    curr_pts:         Number(r.curr_pts),
    curr_raw:         r.curr_raw  != null ? Number(r.curr_raw)  : null,
    curr_date:        r.curr_date  ? String(r.curr_date)  : null,
    curr_course:      r.curr_course ? String(r.curr_course) : null,
    curr_time_display: r.curr_time_display ? String(r.curr_time_display) : null,
    prev_age:         r.prev_age   != null ? Number(r.prev_age)   : null,
    prev_year:        r.prev_year  != null ? Number(r.prev_year)  : null,
    prev_pts:         r.prev_pts   != null ? Number(r.prev_pts)   : null,
    prev_raw:         r.prev_raw   != null ? Number(r.prev_raw)   : null,
    prev_date:        r.prev_date  ? String(r.prev_date)  : null,
    prev_course:      r.prev_course ? String(r.prev_course) : null,
    prev_time_display: r.prev_time_display ? String(r.prev_time_display) : null,
  }));

  const swimmerCount  = mapped.length;
  const improvedCount = mapped.filter(r => r.prev_pts != null && r.curr_pts > r.prev_pts).length;

  return { rows: mapped, swimmerCount, improvedCount };
}

export async function queryCountryDistribution(filters) {
  const { stroke, distance, xAxis, yAxis, year } = filters;
  const dbStroke = DB_STROKE[stroke] || stroke;
  const cf = courseFilter();
  const gf = genderFilter();
  const yearFilter = xAxis === 'age' ? `AND ${seasonExpr()} = ${year}` : '';
  const binExpr = xAxis === 'year'
    ? seasonExpr()
    : `CAST(${seasonAgeExpr()} AS INTEGER)`;
  const binFilter = xAxis === 'year' ? 'WHERE b.bin BETWEEN 2015 AND 2026 AND b.cnt >= 5' : 'WHERE b.bin BETWEEN 8 AND 24 AND b.cnt >= 5';

  const cOffset = scmToLcmOffset(dbStroke, distance);
  const cNormExpr = `CASE WHEN course = 'SCM' THEN time_seconds + ${cOffset} ELSE time_seconds END`;

  let sql;
  if (yAxis === 'time') {
    sql = `
      WITH swimmer_best AS (
        SELECT swimmer_id, ${binExpr} AS bin,
          MIN(${cNormExpr}) AS best_time
        FROM 'results.parquet'
        WHERE stroke = '${dbStroke}' AND distance = ${distance} AND time_seconds > 0
          ${cf} ${gf} ${yearFilter}
        GROUP BY swimmer_id, bin
      ),
      binned AS (
        SELECT bin, COUNT(*) AS cnt,
          -percentile_cont(0.9) WITHIN GROUP (ORDER BY best_time) AS low,
          -percentile_cont(0.5) WITHIN GROUP (ORDER BY best_time) AS median,
          -percentile_cont(0.1) WITHIN GROUP (ORDER BY best_time) AS high
        FROM swimmer_best GROUP BY bin
      ),
      total AS (SELECT COUNT(DISTINCT swimmer_id) AS total_cnt FROM swimmer_best)
      SELECT b.bin AS x, b.low, b.median, b.high, b.cnt, t.total_cnt
      FROM binned b, total t
      ${binFilter} ORDER BY b.bin`;
  } else {
    const { col, colExpr, colFilter } = ptsColInfo();
    sql = `
      WITH swimmer_best AS (
        SELECT swimmer_id, ${binExpr} AS bin, MAX(${colExpr}) AS best_pts
        FROM 'results.parquet'
        WHERE stroke = '${dbStroke}' AND distance = ${distance} AND time_seconds > 0
          ${colFilter} ${cf} ${gf} ${yearFilter}
        GROUP BY swimmer_id, bin
      ),
      binned AS (
        SELECT bin, COUNT(*) AS cnt,
          percentile_cont(0.1) WITHIN GROUP (ORDER BY best_pts) AS low,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY best_pts) AS median,
          percentile_cont(0.9) WITHIN GROUP (ORDER BY best_pts) AS high
        FROM swimmer_best GROUP BY bin
      ),
      total AS (SELECT COUNT(DISTINCT swimmer_id) AS total_cnt FROM swimmer_best)
      SELECT b.bin AS x, b.low, b.median, b.high, b.cnt, t.total_cnt
      FROM binned b, total t
      ${binFilter} ORDER BY b.bin`;
  }

  const rows = await query(sql);
  return {
    rows: rows.map(r => ({ x: Number(r.x), low: Number(r.low), median: Number(r.median), high: Number(r.high), cnt: Number(r.cnt) })),
    swimmerCount: rows.length > 0 ? Number(rows[0].total_cnt) : 0,
  };
}

export function ageGroupFilter(yearExpr, birthCol, keys) {
  if (!keys || !keys.length) return '';
  const clauses = keys.map(key => {
    const g = AGE_GROUPS.find(a => a.key === key);
    if (!g) return null;
    if (g.minAge === null) return `(${yearExpr} - ${birthCol}) <= ${g.maxAge}`;
    if (g.maxAge === null) return `(${yearExpr} - ${birthCol}) >= ${g.minAge}`;
    return `(${yearExpr} - ${birthCol}) BETWEEN ${g.minAge} AND ${g.maxAge}`;
  }).filter(Boolean);
  return clauses.length ? `AND (${clauses.join(' OR ')})` : '';
}

// ── Seuravertailu on Neon ────────────────────────────────────────────────────
// The six club-comparison metrics are too slow to compute live on Neon, so on
// that backend they read the precomputed `sv_club_year_metrics` table (built by
// db/build_seuravertailu_precompute.py) at grain (club, yr, gender, age_group)
// with additive components. These helpers turn the app's gender / age-group
// filters into predicates over that table; ratios are formed from the summed
// components, matching the DuckDB path.
function svGenderClause(gender) {
  return gender === 'women' ? "AND gender = 'Woman'"
       : gender === 'men'   ? "AND gender = 'Man'" : '';
}
function svAgeClause(ageGroupKeys) {
  if (!ageGroupKeys || !ageGroupKeys.length) return '';
  return `AND ag IN (${ageGroupKeys.map(k => `'${k}'`).join(', ')})`;
}

export async function queryClubYearlySwimmers(gender, ageGroupKeys) {
  if (isNeon()) {
    const rows = await query(`
      SELECT club, yr, SUM(n_swimmers) AS swimmers
      FROM sv_club_year_metrics
      WHERE TRUE ${svGenderClause(gender)} ${svAgeClause(ageGroupKeys)}
      GROUP BY club, yr HAVING SUM(n_swimmers) > 0
      ORDER BY club, yr`);
    return rows.map(r => ({ club: String(r.club), yr: Number(r.yr), swimmers: Number(r.swimmers) }));
  }
  const gf = gender === 'women' ? "AND swimmer_gender = 'Woman'"
           : gender === 'men'   ? "AND swimmer_gender = 'Man'"
           : '';
  const af = ageGroupFilter(seasonAgeYearExpr(), 'birth_year', ageGroupKeys);
  const rows = await query(`
    SELECT club, ${seasonExpr()} AS yr, COUNT(DISTINCT swimmer_id) AS swimmers
    FROM 'results.parquet'
    WHERE club IS NOT NULL AND club != '' ${gf} ${af}
    GROUP BY club, yr
    ORDER BY club, yr
  `);
  return rows.map(r => ({ club: String(r.club), yr: Number(r.yr), swimmers: Number(r.swimmers) }));
}

export async function queryClubYearlyImprovers(gender, ageGroupKeys) {
  if (isNeon()) {
    const rows = await query(`
      SELECT club, yr, SUM(imp_eligible) AS swimmers, SUM(imp_improvers) AS improvers,
        ROUND(100.0 * SUM(imp_improvers) / NULLIF(SUM(imp_eligible), 0), 1) AS pct
      FROM sv_club_year_metrics
      WHERE TRUE ${svGenderClause(gender)} ${svAgeClause(ageGroupKeys)}
      GROUP BY club, yr HAVING SUM(imp_eligible) > 0
      ORDER BY club, yr`);
    return rows.map(r => ({
      club: String(r.club), yr: Number(r.yr),
      swimmers: Number(r.swimmers), improvers: Number(r.improvers),
      pct: r.pct != null ? Number(r.pct) : null,
    }));
  }
  const gf = gender === 'women' ? "AND swimmer_gender = 'Woman'"
           : gender === 'men'   ? "AND swimmer_gender = 'Man'"
           : '';
  const af = ageGroupFilter(seasonAgeYearExpr(), 'birth_year', ageGroupKeys);
  const rows = await query(`
    WITH norm AS (
      SELECT swimmer_id, club, ${seasonExpr()} AS yr, stroke, distance,
        MIN(time_seconds + ${scmOffsetSql()}) AS norm_best
      FROM 'results.parquet'
      WHERE time_seconds IS NOT NULL AND time_seconds > 0
        AND club IS NOT NULL AND club != ''
        AND distance IN (50, 100, 200, 400, 800, 1500)
        ${gf} ${af}
      GROUP BY swimmer_id, club, yr, stroke, distance
    ),
    cumulative AS (
      SELECT swimmer_id, club, yr, stroke, distance, norm_best,
        MIN(norm_best) OVER (
          PARTITION BY swimmer_id, stroke, distance
          ORDER BY yr
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ) AS prior_pb
      FROM norm
    ),
    improvements AS (
      SELECT club, yr,
        COUNT(DISTINCT CASE WHEN prior_pb IS NOT NULL THEN swimmer_id END) AS swimmers,
        COUNT(DISTINCT CASE WHEN prior_pb IS NOT NULL AND norm_best < prior_pb THEN swimmer_id END) AS improvers
      FROM cumulative
      GROUP BY club, yr
    )
    SELECT club, yr, swimmers, improvers,
      ROUND(100.0 * improvers / NULLIF(swimmers, 0), 1) AS pct
    FROM improvements
    WHERE swimmers > 0
    ORDER BY club, yr
  `);
  return rows.map(r => ({
    club:     String(r.club),
    yr:       Number(r.yr),
    swimmers: Number(r.swimmers),
    improvers: Number(r.improvers),
    pct:      r.pct != null ? Number(r.pct) : null,
  }));
}

export async function queryClubYearlyPoints(gender, ageGroupKeys) {
  if (isNeon()) {
    const rows = await query(`
      SELECT club, yr,
        ROUND(SUM(pts_sum_aqua)    / NULLIF(SUM(pts_cnt_aqua),    0), 2) AS avg_aqua,
        ROUND(SUM(pts_sum_rudolph) / NULLIF(SUM(pts_cnt_rudolph), 0), 2) AS avg_rudolph,
        ROUND(SUM(pts_sum_suil)    / NULLIF(SUM(pts_cnt_suil),    0), 2) AS avg_suil
      FROM sv_club_year_metrics
      WHERE TRUE ${svGenderClause(gender)} ${svAgeClause(ageGroupKeys)}
      GROUP BY club, yr ORDER BY club, yr`);
    return rows.map(r => ({
      club: String(r.club), yr: Number(r.yr),
      avg_aqua:    r.avg_aqua    != null ? Number(r.avg_aqua)    : null,
      avg_rudolph: r.avg_rudolph != null ? Number(r.avg_rudolph) : null,
      avg_suil:    r.avg_suil    != null ? Number(r.avg_suil)    : null,
    }));
  }
  const gf = gender === 'women' ? "AND swimmer_gender = 'Woman'"
           : gender === 'men'   ? "AND swimmer_gender = 'Man'"
           : '';
  const af = ageGroupFilter(seasonAgeYearExpr(), 'birth_year', ageGroupKeys);
  // Average delta per swimmer×event: (best points this year) − (all-time best before this year)
  // Only counts swimmer×event combinations that have a prior-year record.
  const rows = await query(`
    WITH yearly_best AS (
      SELECT swimmer_id, club, ${seasonExpr()} AS yr, stroke, distance,
        MAX(aqua_points)    AS best_aqua,
        MAX(rudolph_points) AS best_rudolph,
        MAX(suil_points)    AS best_suil
      FROM 'results.parquet'
      WHERE club IS NOT NULL AND club != ''
        AND aqua_points IS NOT NULL AND aqua_points > 0
        ${gf} ${af}
      GROUP BY swimmer_id, club, yr, stroke, distance
    ),
    with_prior AS (
      SELECT swimmer_id, club, yr, stroke, distance,
        best_aqua, best_rudolph, best_suil,
        MAX(best_aqua) OVER (
          PARTITION BY swimmer_id, stroke, distance
          ORDER BY yr ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ) AS prior_aqua,
        MAX(best_rudolph) OVER (
          PARTITION BY swimmer_id, stroke, distance
          ORDER BY yr ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ) AS prior_rudolph,
        MAX(best_suil) OVER (
          PARTITION BY swimmer_id, stroke, distance
          ORDER BY yr ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ) AS prior_suil
      FROM yearly_best
    )
    SELECT club, yr,
      ROUND(AVG(CASE WHEN prior_aqua    IS NOT NULL                    THEN best_aqua    - prior_aqua    END), 2) AS avg_aqua,
      ROUND(AVG(CASE WHEN prior_rudolph IS NOT NULL AND prior_rudolph > 0 THEN best_rudolph - prior_rudolph END), 2) AS avg_rudolph,
      ROUND(AVG(CASE WHEN prior_suil    IS NOT NULL AND prior_suil    > 0 THEN best_suil    - prior_suil    END), 2) AS avg_suil
    FROM with_prior
    GROUP BY club, yr
    ORDER BY club, yr
  `);
  return rows.map(r => ({
    club:        String(r.club),
    yr:          Number(r.yr),
    avg_aqua:    r.avg_aqua    != null ? Number(r.avg_aqua)    : null,
    avg_rudolph: r.avg_rudolph != null ? Number(r.avg_rudolph) : null,
    avg_suil:    r.avg_suil    != null ? Number(r.avg_suil)    : null,
  }));
}

export async function queryClubYearlyRetention(gender, ageGroupKeys) {
  if (isNeon()) {
    const rows = await query(`
      SELECT club, yr,
        ROUND(100.0 * SUM(ret_returning) / NULLIF(SUM(ret_base), 0), 1) AS retention_pct
      FROM sv_club_year_metrics
      WHERE TRUE ${svGenderClause(gender)} ${svAgeClause(ageGroupKeys)}
      GROUP BY club, yr HAVING SUM(ret_base) > 0
      ORDER BY club, yr`);
    return rows.map(r => ({
      club: String(r.club), yr: Number(r.yr),
      retention_pct: r.retention_pct != null ? Number(r.retention_pct) : null,
    }));
  }
  const gf = gender === 'women' ? "AND swimmer_gender = 'Woman'"
           : gender === 'men'   ? "AND swimmer_gender = 'Man'"
           : '';
  const af = ageGroupFilter(seasonAgeYearExpr(), 'birth_year', ageGroupKeys);
  const rows = await query(`
    WITH yearly AS (
      SELECT club, ${seasonExpr()} AS yr, swimmer_id
      FROM 'results.parquet'
      WHERE club IS NOT NULL AND club != '' ${gf} ${af}
      GROUP BY club, yr, swimmer_id
    ),
    retention AS (
      SELECT curr.club, curr.yr,
        COUNT(DISTINCT curr.swimmer_id) AS swimmers_this_year,
        COUNT(DISTINCT CASE WHEN prev.swimmer_id IS NOT NULL THEN curr.swimmer_id END) AS returned
      FROM yearly curr
      LEFT JOIN yearly prev
        ON curr.club = prev.club AND curr.swimmer_id = prev.swimmer_id AND curr.yr = prev.yr + 1
      GROUP BY curr.club, curr.yr
    )
    SELECT club, yr,
      ROUND(100.0 * returned / NULLIF(swimmers_this_year, 0), 1) AS retention_pct
    FROM retention
    WHERE swimmers_this_year > 0
    ORDER BY club, yr
  `);
  return rows.map(r => ({
    club:          String(r.club),
    yr:            Number(r.yr),
    retention_pct: r.retention_pct != null ? Number(r.retention_pct) : null,
  }));
}

export async function queryAnalyysiYearlySwimmers(club) {
  const c = club.replace(/'/g, "''");
  const rows = await query(`
    WITH yearly AS (
      SELECT ${seasonExpr()} AS yr, swimmer_id
      FROM 'results.parquet'
      WHERE club = '${c}'
      GROUP BY yr, swimmer_id
    ),
    first_yr AS (
      SELECT swimmer_id, MIN(yr) AS debut_yr FROM yearly GROUP BY swimmer_id
    )
    SELECT y.yr,
      COUNT(DISTINCT y.swimmer_id) AS swimmers,
      COUNT(DISTINCT CASE WHEN f.debut_yr = y.yr THEN y.swimmer_id END) AS new_swimmers
    FROM yearly y
    JOIN first_yr f ON y.swimmer_id = f.swimmer_id
    GROUP BY y.yr ORDER BY y.yr
  `);
  return rows.map(r => ({ yr: Number(r.yr), swimmers: Number(r.swimmers), new_swimmers: Number(r.new_swimmers) }));
}

export async function queryAnalyysiRetention(club) {
  const c = club.replace(/'/g, "''");
  const rows = await query(`
    WITH yearly AS (
      SELECT ${seasonExpr()} AS yr, swimmer_id
      FROM 'results.parquet'
      WHERE club = '${c}'
      GROUP BY yr, swimmer_id
    ),
    ret AS (
      SELECT curr.yr,
        COUNT(DISTINCT curr.swimmer_id) AS total,
        COUNT(DISTINCT CASE WHEN prev.swimmer_id IS NOT NULL THEN curr.swimmer_id END) AS returned
      FROM yearly curr
      LEFT JOIN yearly prev ON curr.swimmer_id = prev.swimmer_id AND curr.yr = prev.yr + 1
      GROUP BY curr.yr
    )
    SELECT yr, ROUND(100.0 * returned / NULLIF(total, 0), 1) AS retention_pct
    FROM ret WHERE total > 0 ORDER BY yr
  `);
  return rows.map(r => ({ yr: Number(r.yr), retention_pct: r.retention_pct != null ? Number(r.retention_pct) : null }));
}

export async function queryAnalyysiImprovers(club) {
  const c = club.replace(/'/g, "''");
  const rows = await query(`
    WITH norm AS (
      SELECT swimmer_id, ${seasonExpr()} AS yr, stroke, distance,
        MIN(time_seconds + ${scmOffsetSql()}) AS norm_best
      FROM 'results.parquet'
      WHERE club = '${c}' AND time_seconds IS NOT NULL AND time_seconds > 0
        AND distance IN (50, 100, 200, 400, 800, 1500)
      GROUP BY swimmer_id, yr, stroke, distance
    ),
    cumul AS (
      SELECT swimmer_id, yr, stroke, distance, norm_best,
        MIN(norm_best) OVER (
          PARTITION BY swimmer_id, stroke, distance
          ORDER BY yr ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ) AS prior_pb
      FROM norm
    ),
    agg AS (
      SELECT yr,
        COUNT(DISTINCT CASE WHEN prior_pb IS NOT NULL THEN swimmer_id END) AS swimmers,
        COUNT(DISTINCT CASE WHEN prior_pb IS NOT NULL AND norm_best < prior_pb THEN swimmer_id END) AS improvers
      FROM cumul GROUP BY yr
    )
    SELECT yr, ROUND(100.0 * improvers / NULLIF(swimmers, 0), 1) AS pct
    FROM agg WHERE swimmers > 0 ORDER BY yr
  `);
  return rows.map(r => ({ yr: Number(r.yr), pct: r.pct != null ? Number(r.pct) : null }));
}

export async function queryAnalyysiPoints(club) {
  const c = club.replace(/'/g, "''");
  const rows = await query(`
    WITH yearly_best AS (
      SELECT swimmer_id, ${seasonExpr()} AS yr, stroke, distance,
        MAX(suil_points) AS best_suil
      FROM 'results.parquet'
      WHERE club = '${c}' AND suil_points IS NOT NULL AND suil_points > 0
      GROUP BY swimmer_id, yr, stroke, distance
    ),
    with_prior AS (
      SELECT swimmer_id, yr, stroke, distance, best_suil,
        MAX(best_suil) OVER (
          PARTITION BY swimmer_id, stroke, distance
          ORDER BY yr ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
        ) AS prior_suil
      FROM yearly_best
    )
    SELECT yr,
      ROUND(AVG(CASE WHEN prior_suil IS NOT NULL AND prior_suil > 0 THEN best_suil - prior_suil END), 2) AS avg_suil
    FROM with_prior GROUP BY yr ORDER BY yr
  `);
  return rows.map(r => ({ yr: Number(r.yr), avg_suil: r.avg_suil != null ? Number(r.avg_suil) : null }));
}

export async function queryAnalyysiAgeStructure(club, year) {
  const c = club.replace(/'/g, "''");
  const rows = await query(`
    SELECT ${seasonAgeExpr()} AS age, ${seasonExpr()} AS yr,
      COUNT(DISTINCT swimmer_id) AS cnt
    FROM 'results.parquet'
    WHERE club = '${c}' AND ${seasonExpr()} IN (${year - 1}, ${year})
      AND birth_year IS NOT NULL
    GROUP BY age, yr HAVING ${seasonAgeExpr()} BETWEEN 0 AND 20
    ORDER BY yr, age
  `);
  const toArr = yr => rows.filter(r => Number(r.yr) === yr).map(r => ({ age: Number(r.age), count: Number(r.cnt) }));
  return { current: toArr(year), prev: toArr(year - 1) };
}

export async function queryClubYearlyGenderSplit(ageGroupKeys) {
  if (isNeon()) {
    const rows = await query(`
      SELECT club, yr,
        COALESCE(SUM(n_swimmers) FILTER (WHERE gender = 'Woman'), 0) AS women,
        SUM(n_swimmers) AS total
      FROM sv_club_year_metrics
      WHERE TRUE ${svAgeClause(ageGroupKeys)}
      GROUP BY club, yr HAVING SUM(n_swimmers) > 0
      ORDER BY club, yr`);
    return rows.map(r => ({
      club: String(r.club), yr: Number(r.yr),
      women_pct: r.total > 0 ? Math.round(100 * Number(r.women) / Number(r.total) * 10) / 10 : null,
    }));
  }
  const af = ageGroupFilter(seasonAgeYearExpr(), 'birth_year', ageGroupKeys);
  const rows = await query(`
    SELECT club, ${seasonExpr()} AS yr,
      COUNT(DISTINCT CASE WHEN swimmer_gender = 'Woman' THEN swimmer_id END) AS women,
      COUNT(DISTINCT swimmer_id) AS total
    FROM 'results.parquet'
    WHERE club IS NOT NULL AND club != '' ${af}
    GROUP BY club, yr
    HAVING COUNT(DISTINCT swimmer_id) > 0
    ORDER BY club, yr
  `);
  return rows.map(r => ({
    club:      String(r.club),
    yr:        Number(r.yr),
    women_pct: r.total > 0 ? Math.round(100 * Number(r.women) / Number(r.total) * 10) / 10 : null,
  }));
}

export async function queryClubCohortDistribution(clubs, year, gender) {
  if (!clubs.length) return [];
  const gf = gender === 'women' ? "AND swimmer_gender = 'Woman'"
           : gender === 'men'   ? "AND swimmer_gender = 'Man'"
           : '';
  const clubList = clubs.map(c => `'${c.replace(/'/g, "''")}'`).join(', ');
  const ageYr = Math.min(year + 1, NOW_YEAR);   // season-end (spring) age year, capped if underway
  const rows = await query(`
    SELECT club, age_group, cnt FROM (
    SELECT club,
      CASE
        WHEN (${ageYr} - birth_year) BETWEEN 10 AND 12 THEN 'rollot'
        WHEN (${ageYr} - birth_year) BETWEEN 13 AND 16 THEN 'ikm'
        WHEN (${ageYr} - birth_year) BETWEEN 17 AND 18 THEN 'nsm'
        WHEN (${ageYr} - birth_year) BETWEEN 19 AND 24 THEN 'sm'
        WHEN (${ageYr} - birth_year) >= 25              THEN 'masters'
      END AS age_group,
      COUNT(DISTINCT swimmer_id) AS cnt
    FROM 'results.parquet'
    WHERE club IN (${clubList})
      AND ${seasonExpr()} = ${year}
      AND club IS NOT NULL AND club != '' ${gf}
    GROUP BY club, age_group
    ) t WHERE age_group IS NOT NULL
  `);
  return rows.map(r => ({ club: String(r.club), age_group: String(r.age_group), cnt: Number(r.cnt) }));
}

// The development index measures a gain over time, so the basis MUST be a
// time-linked points system. Aqua (World Aquatics) points score a swim against a
// fixed time standard, so a gain reflects real improvement. SUiL and Rudolph are
// age/age-group based — the same swim is worth different points at different ages —
// which would conflate maturation with development. Aqua is therefore the only
// basis for this metric: it does not follow the global points-system toggle.
export function valueAddBasis() {
  return 'aqua';
}

export function vaBasisCol(basis) {
  if (basis === 'aqua')    return 'aqua_points';
  if (basis === 'rudolph') return 'rudolph_points';
  return 'suil_points';
}

export function vaGenderClause(g) {
  if (g === 'women' || g === 'f') return "AND swimmer_gender = 'Woman'";
  if (g === 'men'   || g === 'm') return "AND swimmer_gender = 'Man'";
  return '';
}

export function ageGroupCaseSql(ageExpr) {
  const whens = AGE_GROUPS.map(g => {
    let cond;
    if (g.minAge === null)      cond = `${ageExpr} <= ${g.maxAge}`;
    else if (g.maxAge === null) cond = `${ageExpr} >= ${g.minAge}`;
    else                        cond = `${ageExpr} BETWEEN ${g.minAge} AND ${g.maxAge}`;
    return `WHEN ${cond} THEN '${g.key}'`;
  }).join(' ');
  return `CASE ${whens} ELSE NULL END`;
}

// ── Development-curve model (dev_curve.parquet, built by build_dev_curve.py) ──
// Single source of truth for the development index, shared by the swimmer
// Kehitysindeksi and the club Valmennusindeksi. Expected gain over an interval
// is the fitted nonlinear curve m(age) + a level-persistence term + a centring
// offset, evaluated at the exact start/end ages — replacing the old discrete
// elapsed-time bands (VA_DT_BANDS) so nonlinear development in time and level is
// modelled properly, not step-approximated.

// Fractional (calendar-cohort) age from a date column; needs birth_year in scope.
function ageFracSql(dcol) {
  return `(year(${dcol}) + dayofyear(${dcol}) / 365.25 - birth_year)`;
}

// Two joins from a pairs alias to the curve: cf = start-age row, ct = end-age row.
// age10 = round(age*10) is an integer key, so the join is exact (no float equality).
function curveJoinSql(a) {
  return `JOIN 'dev_curve.parquet' cf ON cf.gender = ${a}.gender
            AND cf.age10 = CAST(round(${a}.age_from * 10) AS INTEGER)
          JOIN 'dev_curve.parquet' ct ON ct.gender = ${a}.gender
            AND ct.age10 = CAST(round(${a}.age_to * 10) AS INTEGER)`;
}

// Residual = actual gain − expected gain. Expected = m(age_to) + rho·(level_from
// − m(age_from)) − level_from, minus the gender centring offset b. Needs pairs
// alias `a` (actual_gain, level_from) plus cf/ct from curveJoinSql.
function curveResidualSql(a) {
  return `(${a}.actual_gain - (ct.m + cf.rho * (${a}.level_from - cf.m) - ${a}.level_from) - cf.b)`;
}

// Season-over-season pairs with continuous ages + starting level: one row per
// swimmer-event-season that has a prior-season best. `whereClause` filters the
// yb aggregation (gender/age-group for the club index, or a single swimmer for
// speed). Ages are NOT filtered here — consumers add the 9–20 curve-domain guard.
// Emits CTEs yb, wp, p (p exposes swimmer_id, club, yr, age, gender, stroke,
// distance, level_from, actual_gain, age_from, age_to, evt_rank).
function devPairsCte(whereClause = '') {
  const col = 'aqua_points';  // Aqua only: time-linked, and the curve is fit on it
  return `
    WITH yb AS (
      SELECT swimmer_id, club, ${seasonExpr()} AS yr, ${seasonAgeExpr()} AS age,
        swimmer_gender AS gender, birth_year, stroke, distance,
        MAX(${col}) AS best, arg_max(event_date, ${col}) AS best_date
      FROM 'results.parquet'
      WHERE ${col} IS NOT NULL AND ${col} > 0
        AND birth_year IS NOT NULL AND swimmer_gender IN ('Man','Woman')
        ${whereClause}
      GROUP BY swimmer_id, club, yr, age, gender, birth_year, stroke, distance
    ),
    wp AS (
      SELECT *,
        MAX(best) OVER w AS prior_best,
        arg_max(best_date, best) OVER w AS prior_date
      FROM yb
      WINDOW w AS (
        PARTITION BY swimmer_id, stroke, distance
        -- RANGE (not ROWS) on yr: prior is every STRICTLY EARLIER season, so a
        -- swimmer's two same-year rows (club transfer) can't mis-pair.
        ORDER BY yr RANGE BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      )
    ),
    p AS (
      SELECT swimmer_id, club, yr, age, gender, stroke, distance,
        prior_best AS level_from, (best - prior_best) AS actual_gain,
        ${ageFracSql('best_date')} AS age_to,
        ${ageFracSql('prior_date')} AS age_from,
        ROW_NUMBER() OVER (
          PARTITION BY swimmer_id, yr ORDER BY best DESC, distance, stroke
        ) AS evt_rank
      FROM wp WHERE prior_best IS NOT NULL
    )`;
}

// Club/decomposition value-add (Valmennusindeksi, shown as Kehitysindeksi). Mean
// model residual over each swimmer's VA_TOP_EVENTS strongest events, aggregated
// per the caller's outSelect/outGroup. yb is NOT club-filtered (a transferred
// swimmer's prior best at their old club must still count); clubClause selects
// the club at the residual stage, attributing the gain to the club in the season
// that produced the new best. Ages restricted to the curve domain (9–20).
//
// `club` (optional) narrows yb to swimmers who EVER swam for that club. Exact,
// not an approximation: every window/rank in devPairsCte partitions by
// swimmer_id, so keeping whole swimmers leaves their pairs unchanged, and only
// those swimmers can produce rows for clubClause. It turns a full-history scan
// into an index lookup — the single-club decompositions went from ~10 s each on
// Neon (three in parallel blew the proxy's function timeout) to well under 1 s.
export function valueAddSql({ gender, ageGroupKeys = [], outSelect, outGroup, having, clubClause = '', yearClause = '', club = null }) {
  const gf = vaGenderClause(gender);
  const af = ageGroupFilter(seasonAgeYearExpr(), 'birth_year', ageGroupKeys);
  const sf = club == null ? '' : `AND swimmer_id IN (
        SELECT swimmer_id FROM 'results.parquet' WHERE club = '${String(club).replace(/'/g, "''")}')`;
  return `
    ${devPairsCte(`AND club IS NOT NULL AND club != '' ${gf} ${af} ${sf}`)}
    , resid AS (
      SELECT d.club, d.yr, d.age, d.stroke, d.distance,
        ${curveResidualSql('d')} AS residual
      FROM p AS d
      ${curveJoinSql('d')}
      WHERE d.evt_rank <= ${VA_TOP_EVENTS}
        AND d.age_from BETWEEN 9 AND 20 AND d.age_to BETWEEN 9 AND 20
        ${clubClause} ${yearClause}
    )
    SELECT ${outSelect} AVG(residual) AS value, COUNT(*) AS n
    FROM resid
    GROUP BY ${outGroup}
    HAVING COUNT(*) >= ${having}
  `;
}

// Returns { clubs: club → {yr → {index, n}}, national: yr → index }. The national
// mean covers every club, including those too small to get an index of their own.
export async function queryClubDevelopmentIndex(gender, ageGroupKeys) {
  const rows = isNeon()
    ? await query(`
        SELECT club, yr, SUM(di_sum_residual) / NULLIF(SUM(di_cnt), 0) AS value, SUM(di_cnt) AS n
        FROM sv_club_year_metrics
        WHERE TRUE ${svGenderClause(gender)} ${svAgeClause(ageGroupKeys)}
        GROUP BY club, yr HAVING SUM(di_cnt) > 0`)
    : await query(valueAddSql({
        gender, ageGroupKeys,
        outSelect: 'club, yr,', outGroup: 'club, yr', having: 1,
      }));
  const clubs = {}, totals = {};
  rows.forEach(r => {
    const club = String(r.club), yr = Number(r.yr), index = Number(r.value), n = Number(r.n);
    const tot = (totals[yr] ||= { sum: 0, n: 0 });
    tot.sum += index * n;
    tot.n += n;
    if (n >= VA_MIN_CLUB_N) (clubs[club] ||= {})[yr] = { index, n };
  });
  const national = Object.fromEntries(Object.entries(totals).map(([yr, x]) => [yr, x.sum / x.n]));
  return { clubs, national };
}

// Latest-season model residual for one swimmer + event (the per-event
// Kehitysindeksi on Kausitulokset and Tab C's stat4), or null when there is no
// prior-season pair in the curve's 9–20 domain. Early swimmer filter → fast.
export async function querySwimmerEventDevIndex(swimmerId, stroke, distance) {
  const rows = await query(`
    ${devPairsCte(`AND swimmer_id = ${Number(swimmerId)}`)}
    SELECT d.yr AS yr, ${curveResidualSql('d')} AS residual
    FROM p AS d
    ${curveJoinSql('d')}
    WHERE d.stroke = '${stroke}' AND d.distance = ${Number(distance)}
      AND d.age_from BETWEEN 9 AND 20 AND d.age_to BETWEEN 9 AND 20
    ORDER BY d.yr DESC
    LIMIT 1
  `);
  if (!rows.length) return null;
  return { year: Number(rows[0].yr), index: Number(rows[0].residual), n: 1 };
}

// Model residual for every swimmer-event of one club in one season, keyed
// `${swimmer_id}_${stroke}_${distance}` → { index, n }.
export async function queryClubEventDevIndex(club, year) {
  if (!club || club === 'all') return {};
  const clubEsc = String(club).replace(/'/g, "''");
  const rows = await query(`
    ${devPairsCte()}
    SELECT d.swimmer_id AS swimmer_id, d.stroke AS stroke, d.distance AS distance,
      ${curveResidualSql('d')} AS residual
    FROM p AS d
    ${curveJoinSql('d')}
    WHERE d.club = '${clubEsc}' AND d.yr = ${Number(year)}
      AND d.age_from BETWEEN 9 AND 20 AND d.age_to BETWEEN 9 AND 20
  `);
  const map = {};
  rows.forEach(r => {
    map[`${Number(r.swimmer_id)}_${String(r.stroke)}_${Number(r.distance)}`] = { index: Number(r.residual), n: 1 };
  });
  return map;
}

export async function queryClubValueAddByAgeGroup(club, gender, year) {
  const clubEsc = club.replace(/'/g, "''");
  const ageCase = ageGroupCaseSql('age');
  const rows = await query(valueAddSql({
    gender,
    outSelect: `${ageCase} AS bucket,`, outGroup: ageCase, having: VA_MIN_CELL_N,
    clubClause: `AND d.club = '${clubEsc}'`,
    yearClause: year ? `AND d.yr = ${Number(year)}` : '',
    club,
  }));
  const found = new Map(rows.filter(r => r.bucket != null).map(r => [String(r.bucket), { value: Number(r.value), n: Number(r.n) }]));
  return AGE_GROUPS.map(g => {
    const hit = found.get(g.key);
    return { key: g.key, label: FILTERS.lang === 'fi' ? g.fi : g.en, value: hit ? hit.value : null, n: hit ? hit.n : 0, noData: !hit };
  });
}

export async function queryClubValueAddByStroke(club, gender, year) {
  const clubEsc = club.replace(/'/g, "''");
  const rows = await query(valueAddSql({
    gender,
    outSelect: 'stroke,', outGroup: 'stroke', having: VA_MIN_CELL_N,
    clubClause: `AND d.club = '${clubEsc}'`,
    yearClause: year ? `AND d.yr = ${Number(year)}` : '',
    club,
  }));
  const found = new Map(rows.map(r => [String(r.stroke), { value: Number(r.value), n: Number(r.n) }]));
  return ['freestyle', 'backstroke', 'breaststroke', 'butterfly', 'medley'].map(s => {
    const hit = found.get(s);
    return { key: s, label: t(STROKE_LABEL_KEY[s] || s), value: hit ? hit.value : null, n: hit ? hit.n : 0, noData: !hit };
  });
}

export async function queryClubValueAddByDistance(club, gender, year) {
  const clubEsc = club.replace(/'/g, "''");
  const rows = await query(valueAddSql({
    gender,
    outSelect: 'distance,', outGroup: 'distance', having: VA_MIN_CELL_N,
    clubClause: `AND d.club = '${clubEsc}'`,
    yearClause: year ? `AND d.yr = ${Number(year)}` : '',
    club,
  }));
  const found = new Map(rows.map(r => [Number(r.distance), { value: Number(r.value), n: Number(r.n) }]));
  return [50, 100, 200, 400, 800, 1500].map(dist => {
    const hit = found.get(dist);
    return { key: String(dist), label: dist + 'm', value: hit ? hit.value : null, n: hit ? hit.n : 0, noData: !hit };
  });
}

export function ageViewGenderClause() {
  if (AGE_VIEW.gender === 'f') return "AND swimmer_gender = 'Woman'";
  if (AGE_VIEW.gender === 'm') return "AND swimmer_gender = 'Man'";
  return '';
}

export function ageViewCourseClause() {
  if (AGE_VIEW.course === '50m') return "AND course = 'LCM'";
  if (AGE_VIEW.course === '25m') return "AND course = 'SCM'";
  return '';
}

export function ageViewEventClause() {
  if (AGE_VIEW.stroke === 'all' || !AGE_VIEW.distance) return '';
  return `AND stroke = '${DB_STROKE[AGE_VIEW.stroke]}' AND distance = ${AGE_VIEW.distance}`;
}

export function ageViewPtsCol() {
  if (AGE_VIEW.yAxis === 'rudolph') return 'rudolph_points';
  if (AGE_VIEW.yAxis === 'suil')    return 'suil_points';
  if (AGE_VIEW.yAxis === 'time')    return null;
  return 'aqua_points';
}

export function jakaumaStep() {
  if (AGE_VIEW.yAxis === 'time') return (JAKAUMA_STEP.time[AGE_VIEW.distance] ?? 10);
  return JAKAUMA_STEP[AGE_VIEW.yAxis] ?? 50;
}

export async function queryAvailableBirthYears() {
  const rows = await query("SELECT DISTINCT birth_year FROM 'cohort_results.parquet' WHERE birth_year IS NOT NULL ORDER BY birth_year DESC");
  return rows.map(r => Number(r.birth_year));
}

export async function queryKehityskaarData(birthYear) {
  const gc = ageViewGenderClause(), cc = ageViewCourseClause(), ec = ageViewEventClause();
  const col = ageViewPtsCol();
  let valueExpr, filter;
  if (AGE_VIEW.yAxis === 'time') {
    const offExpr = AGE_VIEW.course === 'all' ? scmOffsetSql() : '0';
    valueExpr = `-(time_seconds + (${offExpr}))`;
    filter = 'AND time_seconds IS NOT NULL AND time_seconds > 0';
  } else {
    valueExpr = col;
    filter = `AND ${col} IS NOT NULL AND ${col} > 0`;
  }
  const sql = `
    WITH best AS (
      SELECT (YEAR(event_date) - birth_year) AS age, swimmer_id, MAX(${valueExpr}) AS best_val
      FROM 'cohort_results.parquet'
      WHERE birth_year = ${birthYear} ${gc} ${cc} ${ec} ${filter}
        AND (YEAR(event_date) - birth_year) BETWEEN 8 AND 30
      GROUP BY age, swimmer_id
    )
    SELECT age,
      PERCENTILE_CONT(0.10) WITHIN GROUP (ORDER BY best_val) AS p10,
      PERCENTILE_CONT(0.50) WITHIN GROUP (ORDER BY best_val) AS p50,
      PERCENTILE_CONT(0.90) WITHIN GROUP (ORDER BY best_val) AS p90,
      COUNT(*) AS cnt
    FROM best GROUP BY age HAVING COUNT(*) >= 3 ORDER BY age`;
  const rows = await query(sql);
  return rows.map(r => ({ age: Number(r.age), p10: Number(r.p10), median: Number(r.p50), p90: Number(r.p90), cnt: Number(r.cnt) }));
}

export async function queryJakaumaData(birthYear, age) {
  const gc = ageViewGenderClause(), cc = ageViewCourseClause(), ec = ageViewEventClause();
  const step = jakaumaStep(), col = ageViewPtsCol();
  let valueExpr, filter;
  if (AGE_VIEW.yAxis === 'time') {
    const offExpr = AGE_VIEW.course === 'all' ? scmOffsetSql() : '0';
    valueExpr = `time_seconds + (${offExpr})`;
    filter = 'AND time_seconds IS NOT NULL AND time_seconds > 0';
  } else {
    valueExpr = col;
    filter = `AND ${col} IS NOT NULL AND ${col} > 0`;
  }
  const sql = `
    WITH aged AS (
      SELECT swimmer_id, MAX(${valueExpr}) AS best_val
      FROM 'cohort_results.parquet'
      WHERE birth_year = ${birthYear} AND (YEAR(event_date) - birth_year) = ${age} ${gc} ${cc} ${ec} ${filter}
      GROUP BY swimmer_id
    ),
    bucketed AS (SELECT FLOOR(best_val / ${step}) * ${step} AS bucket, COUNT(*) AS cnt FROM aged GROUP BY bucket),
    total AS (SELECT COUNT(*) AS total_cnt FROM aged)
    SELECT b.bucket, b.cnt, ROUND(b.cnt * 100.0 / t.total_cnt, 2) AS pct
    FROM bucketed b, total t WHERE t.total_cnt > 0 ORDER BY b.bucket`;
  const rows = await query(sql);
  return { rows: rows.map(r => ({ bucket: Number(r.bucket), cnt: Number(r.cnt), pct: Number(r.pct) })), totalSwimmers: rows.reduce((s, r) => s + Number(r.cnt), 0) };
}

export async function queryUimarimaara(birthYear) {
  const gc = ageViewGenderClause(), cc = ageViewCourseClause();
  const showGender = AGE_VIEW.gender === 'all';
  const sql = showGender
    ? `SELECT (YEAR(event_date) - birth_year) AS age, swimmer_gender, COUNT(DISTINCT swimmer_id) AS cnt
       FROM 'cohort_results.parquet'
       WHERE birth_year = ${birthYear} ${cc} AND (YEAR(event_date) - birth_year) BETWEEN 8 AND 30
       GROUP BY age, swimmer_gender ORDER BY age, swimmer_gender`
    : `SELECT (YEAR(event_date) - birth_year) AS age, COUNT(DISTINCT swimmer_id) AS cnt
       FROM 'cohort_results.parquet'
       WHERE birth_year = ${birthYear} ${gc} ${cc} AND (YEAR(event_date) - birth_year) BETWEEN 8 AND 30
       GROUP BY age ORDER BY age`;
  const rows = await query(sql);
  return rows.map(r => ({ age: Number(r.age), cnt: Number(r.cnt), gender: showGender ? String(r.swimmer_gender || '') : null }));
}


// ── Viestikone (relay builder) ───────────────────────────────────────────────

// Relay candidate bests for a club: one row per swimmer × stroke × distance
// (50/100) × course, carrying the current-season best and the all-time best
// side by side, each with the date of the swim that produced it. Both courses
// are returned raw — normalisation to the page's target pool happens in
// web/relay.js — so this re-runs only when the club changes. The Tempus
// dual-fetch sibling dedup keeps arg_min from picking a duplicate's date.
//
// The roster is the swimmers whose CURRENT club (swimmers.parquet — the same
// source the club picker uses) is `club`, and their times come from their
// ENTIRE result history regardless of which club each swim was recorded under.
// So a swimmer who transferred in brings their former-club times with them.
// Each row also carries the swimmer's Tempus Open status (`is_active`, null =
// never synced) and when it was synced (`status_synced_at`), written by the
// backend's active-swimmer sync. Data exported before that sync existed has no
// such columns, so the first failure switches to a query without them.
let _relayStatusCols = true;

export async function queryRelayCandidates(club) {
  if (!club || club === 'all') return [];
  const clubEsc = club.replace(/'/g, "''");
  const now = new Date();
  const curSeason = now.getMonth() + 1 >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  const inSeason = `${seasonExpr('a.event_date')} = ${curSeason}`;
  const build = withStatus => `
    WITH roster AS (
      SELECT tempusopen_id AS sid${withStatus ? ', is_active, status_synced_at' : ''}
      FROM 'swimmers.parquet' WHERE club = '${clubEsc}'
    )
    SELECT a.swimmer_id                                      AS id,
      any_value(a.first_name || ' ' || a.last_name)          AS name,
      any_value(a.birth_year)                                AS birth_year,
      any_value(a.swimmer_gender)                            AS gender,
      ${withStatus
        ? `any_value(r.is_active)                                  AS is_active,
      any_value(CAST(r.status_synced_at AS VARCHAR))         AS status_synced_at,`
        : `NULL AS is_active, NULL AS status_synced_at,`}
      a.stroke, a.distance, a.course,
      min(a.time_seconds)          FILTER (WHERE ${inSeason}) AS season_seconds,
      arg_min(CAST(a.event_date AS VARCHAR), a.time_seconds)
                                   FILTER (WHERE ${inSeason}) AS season_date,
      min(a.time_seconds)                                     AS all_seconds,
      arg_min(CAST(a.event_date AS VARCHAR), a.time_seconds)  AS all_date
    FROM 'results.parquet' a
    JOIN roster r ON a.swimmer_id = r.sid
    WHERE a.distance IN (50, 100)
      AND a.stroke IN ('freestyle', 'backstroke', 'breaststroke', 'butterfly')
      AND a.time_seconds > 0
      ${dupSiblingFilter('a')}
    GROUP BY a.swimmer_id, a.stroke, a.distance, a.course`;
  let rows;
  if (_relayStatusCols) {
    try { rows = await query(build(true)); }
    catch (e) { _relayStatusCols = false; }
  }
  if (!rows) rows = await query(build(false));
  return rows.map(r => ({
    id: Number(r.id),
    name: String(r.name || ''),
    birth_year: Number(r.birth_year),
    gender: String(r.gender || ''),
    is_active: r.is_active == null ? null : (r.is_active === true || r.is_active === 1 || r.is_active === 't' || r.is_active === 'true'),
    status_synced_at: r.status_synced_at == null ? null : String(r.status_synced_at).slice(0, 10),
    stroke: String(r.stroke),
    distance: Number(r.distance),
    course: String(r.course || ''),
    season_seconds: r.season_seconds == null ? null : Number(r.season_seconds),
    season_date: r.season_date == null ? null : String(r.season_date).slice(0, 10),
    all_seconds: r.all_seconds == null ? null : Number(r.all_seconds),
    all_date: r.all_date == null ? null : String(r.all_date).slice(0, 10),
  }));
}

// ── Ikäluokka page: percentile chart + gain-residual index ──────────────────
// The chart's percentile trajectory comes from the optional precomputed
// dev_index_swimmers.parquet (positioning within the age class); the headline
// index number is the live gain-residual below (relative development magnitude).
// Chart callers must gate on isDevIndexAvailable().

// Per-event percentile trajectory for one swimmer: dots = pct_q (raw quarterly
// best), line = pct_12m (rolling 12-month best), ordered oldest first. Filtered
// to the selected (stroke, distance) — the swim is ranked among same-age peers
// in that same event.
export async function querySwimmerPercentileTrajectory(swimmerId, stroke, distance) {
  const rows = await query(`
    SELECT CAST(period_end AS VARCHAR) AS period_end, pct_q, pct_12m
    FROM 'dev_index_swimmers.parquet'
    WHERE swimmer_id = ${Number(swimmerId)}
      AND stroke = '${stroke}' AND distance = ${Number(distance)}
    ORDER BY period_end
  `);
  return rows.map(r => ({
    period_end: String(r.period_end).slice(0, 10),
    pct_q: Number(r.pct_q),
    pct_12m: Number(r.pct_12m),
  }));
}

// Swimmer-level gain-residual development index. Measures how much more a
// swimmer improved than expected: their season-over-season Aqua-point gain per
// event minus the EXPECTED gain from the fitted nonlinear development model
// (dev_curve.parquet, built by build_dev_curve.py), averaged over their
// VA_TOP_EVENTS strongest events in the most recent season. The expected gain
// is `m(age_to) + rho·(level_from − m(age_from)) − level_from − b`, a continuous
// function of the exact ages and starting level — replacing the discrete
// elapsed-time bands (VA_DT_BANDS) so nonlinear development over time is modelled
// properly, not step-approximated. Positive = developed faster than the typical
// same-age swimmer; 0 = national median. Only ages 9–20 (the curve's domain) are
// scored. null → no prior-season pair in range ("not enough data"). Live over
// results.parquet + the tiny curve table.
export async function querySwimmerDevelopmentIndex(swimmerId) {
  const rows = await query(`
    ${devPairsCte(`AND swimmer_id = ${Number(swimmerId)}`)}
    , r AS (
      SELECT d.yr AS yr, ${curveResidualSql('d')} AS residual
      FROM p AS d
      ${curveJoinSql('d')}
      WHERE d.evt_rank <= ${VA_TOP_EVENTS}
        AND d.age_from BETWEEN 9 AND 20 AND d.age_to BETWEEN 9 AND 20
    )
    SELECT yr, AVG(residual) AS value, COUNT(*) AS n
    FROM r
    WHERE yr = (SELECT MAX(yr) FROM r)
    GROUP BY yr
  `);
  if (!rows.length) return null;
  return { index: Number(rows[0].value), nEvents: Number(rows[0].n), season: Number(rows[0].yr) };
}
