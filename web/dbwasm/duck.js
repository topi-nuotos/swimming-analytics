// ── Data access layer ────────────────────────────────────────────────────────
// Owns the database handle and the low-level query() helper. Two backends share
// one query() interface and ONE SQL dialect (DuckDB's):
//   * 'duckdb' — reads Parquet files in-browser via DuckDB-WASM (always used for
//     REAL data; also the offline fallback for mock data).
//   * 'neon'   — sends the same SQL to the read-only Neon proxy (mock data, when
//     API_BASE is configured). The proxy's Postgres has a compatibility shim so
//     the DuckDB SQL runs unchanged; only the `'*.parquet'` table names are
//     rewritten to relation names here.
import { API_BASE } from '../config.js';

let db = null;
let backend = 'duckdb';

// DuckDB registers Parquet files under these quoted names; Neon exposes the same
// data as tables/views. `results.parquet`/`cohort_results.parquet` map to views
// that reconstruct the original (denormalized) column shape.
const PG_TABLE_MAP = {
  "'results.parquet'":            'results_full',
  "'cohort_results.parquet'":     'cohort_results',
  "'swimmers.parquet'":           'swimmers_src',
  "'rudolph_tables.parquet'":     'rudolph_tables',
  "'dev_curve.parquet'":          'dev_curve',
  "'dev_index_curves.parquet'":   'dev_index_curves',
  "'dev_index_swimmers.parquet'": 'dev_index_swimmers',
};

function toPostgres(sql) {
  let out = sql;
  for (const [name, rel] of Object.entries(PG_TABLE_MAP)) out = out.split(name).join(rel);
  return out;
}

async function apiQuery(sql) {
  const res = await fetch(`${API_BASE}/api/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql: toPostgres(sql) }),
  });
  let data = {};
  try { data = await res.json(); } catch { /* non-JSON error body */ }
  if (!res.ok) throw new Error(data.error || `API error ${res.status}`);
  return data.rows || [];
}

export async function query(sql) {
  if (backend === 'neon') return apiQuery(sql);
  if (!db) throw new Error('DB not ready');
  const conn = await db.connect();
  try {
    const arrowResult = await conn.query(sql);
    const fields = arrowResult.schema.fields;
    // Arrow hands DECIMAL values back unscaled (DECIMAL(4,1) 6.5 arrives as 65).
    // DuckDB types literals like `bin + 0.5` as DECIMAL, so apply the scale here;
    // Neon returns plain floats for the same SQL. typeId 7 = Arrow Type.Decimal.
    const decScale = fields.map(f => (f.type?.typeId === 7 && f.type.scale > 0) ? 10 ** f.type.scale : 0);
    const rows = [];
    for (const batch of arrowResult.batches) {
      for (let i = 0; i < batch.numRows; i++) {
        const row = {};
        fields.forEach((field, j) => {
          let val = batch.getChildAt(j).get(i);
          if (val != null && decScale[j]) val = Number(val) / decScale[j];
          else if (typeof val === 'bigint') val = Number(val);
          row[field.name] = val;
        });
        rows.push(row);
      }
    }
    return rows;
  } finally {
    await conn.close();
  }
}

// True when the optional dev-index artifacts registered — Tab C's Kehitys
// section is omitted entirely when false.
let devIndexAvailable = false;
// True when queries run against Neon (mock + proxy) rather than DuckDB-WASM.
// The heavy Seuravertailu metrics read a precomputed table on Neon (too slow to
// compute live there), so those query builders branch on this.
export function isNeon() { return backend === 'neon'; }

export function isDevIndexAvailable() { return devIndexAvailable; }

// True when data-real/ exists on the server — checked once at startup.
let realDataAvailable = false;
export function isRealDataAvailable() { return realDataAvailable; }

export async function checkRealDataAvailable() {
  try {
    const probe = new URL('../data-real/rudolph_tables.parquet', import.meta.url).href;
    const res = await fetch(probe, { method: 'HEAD' });
    realDataAvailable = res.ok;
  } catch {
    realDataAvailable = false;
  }
  // If real data disappeared but localStorage still says 'real', fall back to mock.
  if (!realDataAvailable) localStorage.removeItem('aqua_data_source');
}

export async function initDB() {
  const useReal = realDataAvailable && localStorage.getItem('aqua_data_source') === 'real';

  // Mock data is served by the Neon proxy (the local mock Parquet was removed),
  // so mock always uses the 'neon' backend and skips DuckDB-WASM entirely. The
  // request goes to `${API_BASE}/api/query`; API_BASE defaults to '' → the
  // same-origin `/api/query` (Vercel serves the site and the function together),
  // and can be overridden (e.g. ?api=…) for a split/local setup. Neon always
  // carries the dev-index tables, so the Ikäluokka chart is available.
  if (!useReal) {
    backend = 'neon';
    devIndexAvailable = true;
    return;
  }
  backend = 'duckdb';

  const duckdb = await import('https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.29.0/+esm');
  const BUNDLES = duckdb.getJsDelivrBundles();
  const bundle  = await duckdb.selectBundle(BUNDLES);

  const worker = await duckdb.createWorker(bundle.mainWorker);
  const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
  db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);

  const dataDir = useReal ? 'data-real/' : 'data-mock/';
  const base = new URL('../' + dataDir, import.meta.url).href;
  // Append Last-Modified as cache-buster so regenerated Parquet files are always fetched fresh.
  let v = '';
  try {
    const probe = await fetch(base + 'swimmers.parquet', { method: 'HEAD' });
    const lm = probe.headers.get('last-modified');
    if (lm) v = '?v=' + encodeURIComponent(lm);
  } catch { /* ignore — works without cache-busting */ }
  await db.registerFileURL('results.parquet',       base + 'results.parquet'       + v, 4, false);
  await db.registerFileURL('swimmers.parquet',       base + 'swimmers.parquet'       + v, 4, false);
  await db.registerFileURL('rudolph_tables.parquet', base + 'rudolph_tables.parquet' + v, 4, false);

  // Cohort table powers the Ikäryhmävertailu (Tab F) page. Its own cache-buster
  // probe so a regenerated file is always fetched fresh; ignore if absent.
  let vc = '';
  try {
    const probeC = await fetch(base + 'cohort_results.parquet', { method: 'HEAD' });
    const lmC = probeC.headers.get('last-modified');
    if (lmC) vc = '?v=' + encodeURIComponent(lmC);
  } catch { /* ignore */ }
  await db.registerFileURL('cohort_results.parquet', base + 'cohort_results.parquet' + vc, 4, false);

  // Fitted development curve (build_dev_curve.py). REQUIRED: it is the baseline
  // for every development index — the swimmer Kehitysindeksi AND the club
  // Valmennusindeksi (Tab A/B) — so it is registered unconditionally.
  let vdc = '';
  try {
    const probeCurve = await fetch(base + 'dev_curve.parquet', { method: 'HEAD' });
    const lmDc = probeCurve.headers.get('last-modified');
    if (lmDc) vdc = '?v=' + encodeURIComponent(lmDc);
  } catch { /* ignore */ }
  await db.registerFileURL('dev_curve.parquet', base + 'dev_curve.parquet' + vdc, 4, false);

  // Percentile-trajectory artifacts for the Ikäluokka chart are optional: the
  // page's chart + "current position" need them, but the index does not.
  devIndexAvailable = false;
  try {
    const probeD = await fetch(base + 'dev_index_swimmers.parquet', { method: 'HEAD' });
    if (probeD.ok) {
      const lmD = probeD.headers.get('last-modified');
      const vd = lmD ? '?v=' + encodeURIComponent(lmD) : '';
      await db.registerFileURL('dev_index_curves.parquet',   base + 'dev_index_curves.parquet'   + vd, 4, false);
      await db.registerFileURL('dev_index_swimmers.parquet', base + 'dev_index_swimmers.parquet' + vd, 4, false);
      devIndexAvailable = true;
    }
  } catch { /* absent — Ikäluokka chart hidden, index still works */ }
}
