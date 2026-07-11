// ── DuckDB-WASM connection layer ─────────────────────────────────────────────
// Owns the database handle and the low-level query() helper. Parquet paths are
// resolved relative to web/ (this module lives in web/db/, hence the '../').

let db = null;

export async function query(sql) {
  if (!db) throw new Error('DB not ready');
  const conn = await db.connect();
  try {
    const arrowResult = await conn.query(sql);
    const fields = arrowResult.schema.fields;
    const rows = [];
    for (const batch of arrowResult.batches) {
      for (let i = 0; i < batch.numRows; i++) {
        const row = {};
        fields.forEach((field, j) => {
          let val = batch.getChildAt(j).get(i);
          if (typeof val === 'bigint') val = Number(val);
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
  const duckdb = await import('https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.29.0/+esm');
  const BUNDLES = duckdb.getJsDelivrBundles();
  const bundle  = await duckdb.selectBundle(BUNDLES);

  const worker = await duckdb.createWorker(bundle.mainWorker);
  const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
  db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);

  const useReal = realDataAvailable && localStorage.getItem('aqua_data_source') === 'real';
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
