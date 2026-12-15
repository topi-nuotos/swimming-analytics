// Read-only SQL proxy for the Neon Postgres mock dataset.
//
// The web app is a static site (GitHub Pages) that historically ran SQL in the
// browser via DuckDB-WASM. This function lets the browser run the SAME analytical
// SQL against Neon without ever seeing a DB credential: it connects with a
// dedicated read-only role (`web_ro`) whose transactions are forced read-only and
// carry a 30 s statement_timeout (the handler itself gives up at 18 s). The dataset is anonymized mock data that is
// already published publicly, so the only thing being protected here is the
// connection credential, not the data.
//
// Env: DATABASE_URL — the web_ro connection string (set in Vercel project env).
//
// POST { "sql": "SELECT ..." }  ->  200 { "rows": [...] }
//                                    400 { "error": "..." }
//                                    504 { "error": "query timed out ..." }

import { neon, types } from '@neondatabase/serverless';

// Match the shapes the app used to get from DuckDB-WASM:
//  - DATE  → 'YYYY-MM-DD' string (default would be a timezone-shifted JS Date)
//  - int8  → JS number (default is a string; all ids here are < 2^53, so safe)
//  - numeric → JS number
types.setTypeParser(1082, (v) => v);            // date: keep as 'YYYY-MM-DD'
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));   // int8
types.setTypeParser(1700, (v) => (v === null ? null : Number(v))); // numeric

const sql = neon(process.env.DATABASE_URL);

// Belt-and-suspenders on top of the read-only role: accept a single read-only
// statement only. Keeps error messages friendly and blocks obvious abuse early.
const WRITE_KEYWORDS =
  /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|call|do|vacuum|analyze|reindex|comment|lock|set|reset|begin|commit|rollback|prepare|listen|notify)\b/i;

function validate(q) {
  if (!q) return 'missing sql';
  if (q.length > 20000) return 'query too long';
  // strip a single trailing semicolon, then reject any remaining statement break
  const body = q.replace(/;\s*$/, '');
  if (body.includes(';')) return 'only a single statement is allowed';
  if (!/^\s*(select|with)\b/i.test(body)) return 'only SELECT / WITH queries are allowed';
  if (WRITE_KEYWORDS.test(body)) return 'read-only queries only';
  return null;
}

// Must stay below the function's maxDuration (vercel.json) so we answer first.
const QUERY_DEADLINE_MS = 18000;
class QueryTimeout extends Error {}

export default async function handler(req, res) {
  // Data is public + read-only, so a wildcard CORS origin is safe (no cookies).
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const q = ((body && body.sql) || '').toString();

  const bad = validate(q.trim());
  if (bad) return res.status(400).json({ error: bad });

  // Answer before Vercel kills the function (maxDuration 20 s in vercel.json; the
  // web_ro statement_timeout is 30 s, so Postgres would cancel too late). A
  // platform timeout returns Vercel's own 504 page WITHOUT our CORS headers,
  // which the browser reports as a CORS failure instead of a timeout.
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new QueryTimeout()), QUERY_DEADLINE_MS);
  });
  try {
    const rows = await Promise.race([sql(q), deadline]); // raw string → array of row objects
    return res.status(200).json({ rows });
  } catch (e) {
    if (e instanceof QueryTimeout) {
      return res.status(504).json({ error: `query timed out after ${QUERY_DEADLINE_MS / 1000} s` });
    }
    return res.status(400).json({ error: String((e && e.message) || e) });
  } finally {
    clearTimeout(timer);
  }
}
