// ── Pure display formatters (time, rudolph, date, course) ────────────────────

export function formatSeconds(secs) {
  if (!secs || !isFinite(secs) || secs <= 0) return '-';
  const m   = Math.floor(secs / 60);
  const s   = (secs % 60).toFixed(2);
  return m > 0 ? `${m}:${s.padStart(5, '0')}` : `${secs.toFixed(2)}`;
}

export function normalizeCourse(raw) {
  if (!raw) return '-';
  const v = String(raw).toUpperCase();
  if (v === 'LCM') return '50m';
  if (v === 'SCM') return '25m';
  return raw;
}

// Season display label: start year → "YYYY-YYYY" (e.g. 2024 → "2024-2025").
// Clubs run on a 1 Aug → 31 Jul season keyed by its start year.
export function seasonLabel(startYear) {
  const y = Number(startYear);
  return `${y}-${y + 1}`;
}

// Compact season label for axis ticks: start year → "YY-YY" (e.g. 2024 → "24-25").
export function seasonLabelShort(startYear) {
  const y = Number(startYear);
  const pad = n => String(((n % 100) + 100) % 100).padStart(2, '0');
  return `${pad(y)}-${pad(y + 1)}`;
}

export function fmtRudolph(v) {
  if (v == null || !isFinite(Number(v)) || Number(v) === 0) return '—';
  return Number(v).toFixed(1);
}

export function formatDate(raw) {
  if (raw === null || raw === undefined) return '-';
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return '-';
    const dd = String(raw.getUTCDate()).padStart(2, '0');
    const mm = String(raw.getUTCMonth() + 1).padStart(2, '0');
    return `${raw.getUTCFullYear()}-${mm}-${dd}`;
  }
  const n = Number(raw);
  if (!isNaN(n) && isFinite(n)) {
    // Days since Unix epoch (Date32 as Int32)
    const d = new Date(n * 86400 * 1000);
    if (isNaN(d.getTime())) return '-';
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    return `${d.getUTCFullYear()}-${mm}-${dd}`;
  }
  // Fallback: ISO string already "YYYY-MM-DD…"
  return String(raw).slice(0, 10);
}
