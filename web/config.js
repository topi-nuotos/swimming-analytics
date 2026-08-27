// ── Runtime configuration ────────────────────────────────────────────────────
// Base URL of the Neon read-only SQL proxy that serves MOCK data
// (`${API_BASE}/api/query`, see api/query.js). No DB credential reaches browser.
//   * Empty (the default) → same-origin `/api/query`. This is the normal case
//     when Vercel serves the static site and the function together.
//   * Set it only for a split deploy (e.g. static site on a different origin) or
//     local dev pointing at a standalone proxy.
//
// REAL data (data-real/) is always read locally via DuckDB-WASM regardless.
//
// Resolution order (first present wins), no trailing slash:
//   1. `?api=<base>` query param (also remembered in localStorage for the session;
//      `?api=` with an empty value clears it back to same-origin)
//   2. `window.AQUA_API_BASE` set before this module loads
//   3. empty → same-origin `/api/query`
function resolveApiBase() {
  if (typeof window === 'undefined') return '';
  try {
    const q = new URLSearchParams(window.location.search).get('api');
    if (q !== null) {
      if (q) localStorage.setItem('aqua_api_base', q);
      else localStorage.removeItem('aqua_api_base');
      return q.replace(/\/$/, '');
    }
    const stored = localStorage.getItem('aqua_api_base');
    if (stored) return stored.replace(/\/$/, '');
  } catch { /* ignore storage/URL issues */ }
  return (window.AQUA_API_BASE || '').replace(/\/$/, '');
}

export const API_BASE = resolveApiBase();
