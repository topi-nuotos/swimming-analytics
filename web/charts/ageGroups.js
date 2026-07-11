// ── Ikäryhmävertailu (Tab F) charts ─────────────────────────────────────────
// Three Chart.js charts driven by AGE_VIEW, one colour per birth-year cohort:
//   renderKehityskaarChart — P10–P90 band + median per cohort, by age
//   renderJakaumaChart      — % distribution at a chosen age, grouped bars
//   renderUimarimaara       — swimmer count by age, stacked (gender-split)
// series item: { birthYear, color, kehitys[], jakauma{rows,totalSwimmers}, uimarit[] }

import { makeChart, upsertChart, chartTokens } from './theme.js';

const _reg = new Map();
// Update in place when the container persisted (Tab F age change → no flicker).
function mountChart(container, key, config) {
  return upsertChart(_reg, key, container, config);
}
function clear(container, key, msg) {
  const old = _reg.get(key);
  if (old) { old.destroy(); _reg.delete(key); }
  container.innerHTML = msg ? `<div class="rinnakkais-empty">${msg}</div>` : '';
}

// ── colour helpers ───────────────────────────────────────────────────────────
function rgba(hex, a) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
}
function lighten(hex, amt) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const mix = c => Math.round(parseInt(c, 16) + (255 - parseInt(c, 16)) * amt);
  return `rgb(${mix(m[1])},${mix(m[2])},${mix(m[3])})`;
}
// Apply an alpha to a hex or rgb()/rgba() colour string (used to dim the
// non-selected age columns so the chosen age's bars stand out).
function withAlpha(color, a) {
  let m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (m) return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
  m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color);
  if (m) return `rgba(${m[1]},${m[2]},${m[3]},${a})`;
  return color;
}
function fmtTime(secs) {
  const s = Math.abs(secs);
  if (!isFinite(s) || s <= 0) return '';
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

// Vertical marker plugin — highlights the age chosen in the "Ikä" picker so it's
// clear which age slice the Jakauma chart is showing. Reads its position from
// chart.options.ageMarkerX each draw, so update-in-place (Tab F age change) moves
// the line without recreating the chart.
const ageMarkerPlugin = {
  id: 'ageMarker',
  afterDatasetsDraw(chart) {
    const x = chart.options.ageMarkerX;
    if (x == null) return;
    const xs = chart.scales.x, area = chart.chartArea;
    if (!xs || !area) return;
    // Linear axis (Kehityskaari): position by value. Category axis (Uimarimäärä):
    // position at the matching age's category centre.
    let px;
    if (xs.type === 'category') {
      const idx = (chart.data.labels || []).findIndex(l => Number(l) === Number(x));
      if (idx < 0) return;
      px = xs.getPixelForValue(idx);
    } else {
      px = xs.getPixelForValue(x);
    }
    if (px == null || px < area.left || px > area.right) return;
    const ctx = chart.ctx, color = chartTokens().pin;
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.moveTo(px, area.top); ctx.lineTo(px, area.bottom); ctx.stroke();
    const label = chart.options.ageMarkerLabel;
    if (label) {
      ctx.setLineDash([]);
      ctx.font = '600 10px Inter, sans-serif';
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(label, Math.min(Math.max(px, area.left + 16), area.right - 16), area.top + 2);
    }
    ctx.restore();
  },
};

// ── Chart 1 — Kehityskaaret: band + median per birth year, x = age ───────────
export async function renderKehityskaarChart(container, series, yAxis, lang, distAge) {
  if (!container) return;
  const active = series.filter(s => (s.kehitys || []).length);
  if (!active.length) { clear(container, 'kehitys', lang === 'fi' ? 'Ei tuloksia' : 'No data'); return; }
  const useTime = yAxis === 'time';

  const datasets = [];
  active.forEach(s => {
    const pts = s.kehitys;
    // band: high line then low line filling up to it
    datasets.push({ label: `__hi_${s.birthYear}`, data: pts.map(d => ({ x: d.age, y: d.p90 })), borderWidth: 0, pointRadius: 0, fill: false, tension: 0.35, order: 9 });
    datasets.push({ label: `__lo_${s.birthYear}`, data: pts.map(d => ({ x: d.age, y: d.p10 })), borderWidth: 0, pointRadius: 0, fill: '-1', backgroundColor: rgba(s.color, 0.13), tension: 0.35, order: 9 });
    datasets.push({ label: String(s.birthYear), data: pts.map(d => ({ x: d.age, y: d.median })), borderColor: s.color, backgroundColor: s.color, borderWidth: 2.5, pointRadius: 2.5, pointBackgroundColor: s.color, pointBorderColor: '#fff', pointBorderWidth: 1, fill: false, tension: 0.35, order: 1 });
  });

  const ages = active.flatMap(s => s.kehitys.map(d => d.age));
  const xMin = Math.min(...ages), xMax = Math.max(...ages);

  const markAge = (distAge != null && distAge >= xMin && distAge <= xMax) ? distAge : null;

  await mountChart(container, 'kehitys', {
    type: 'line',
    ariaLabel: 'Cohort development trajectories with P10-P90 band',
    plugins: [ageMarkerPlugin],
    data: { datasets },
    options: {
      ageMarkerX: markAge,
      ageMarkerLabel: markAge != null ? `${lang === 'fi' ? 'Ikä' : 'Age'} ${markAge}` : null,
      scales: {
        x: { min: xMin, max: xMax, ticks: { stepSize: 1, callback: v => Math.round(v) }, title: { display: true, text: lang === 'fi' ? 'Ikä' : 'Age', color: chartTokens().muted, font: { size: 11 } } },
        y: { ticks: { callback: useTime ? (v => fmtTime(v)) : (v => Math.round(v)) } },
      },
      plugins: {
        tooltip: {
          filter: i => !String(i.dataset.label).startsWith('__'),
          callbacks: { label: c => `${c.dataset.label}: ${useTime ? fmtTime(c.parsed.y) : Math.round(c.parsed.y)}` },
        },
      },
    },
  });
}

// ── Chart 2 — Jakauma: % distribution at a chosen age, grouped bars ──────────
export async function renderJakaumaChart(container, series, distAge, yAxis, distance, lang) {
  if (!container) return;
  const active = series.filter(s => (s.jakauma?.rows || []).length);
  if (!active.length) { clear(container, 'jakauma', `${lang === 'fi' ? 'Ei tuloksia iässä' : 'No results at age'} ${distAge}`); return; }
  const useTime = yAxis === 'time';

  // union of bucket lower-bounds across cohorts, sorted
  const buckets = [...new Set(active.flatMap(s => s.jakauma.rows.map(r => r.bucket)))].sort((a, b) => a - b);
  const labelFor = b => useTime ? fmtTime(b) : Math.round(b);

  const datasets = active.map(s => {
    const byBucket = new Map(s.jakauma.rows.map(r => [r.bucket, r.pct]));
    return {
      label: String(s.birthYear),
      data: buckets.map(b => byBucket.get(b) ?? 0),
      backgroundColor: s.color,
      borderRadius: 2, borderSkipped: false,
    };
  });

  await mountChart(container, 'jakauma', {
    type: 'bar',
    ariaLabel: `Distribution at age ${distAge}`,
    data: { labels: buckets.map(labelFor), datasets },
    options: {
      scales: {
        x: { type: 'category', grid: { display: false }, ticks: { autoSkip: true, maxTicksLimit: 12 } },
        y: { ticks: { callback: v => v + '%' }, grid: { color: chartTokens().lineSoft } },
      },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.parsed.y}%` } } },
    },
  });
}

// ── Chart 3 — Uimarimäärä: swimmer count by age, stacked (gender split) ──────
export async function renderUimarimaara(container, series, genderMode, distAge, lang) {
  if (!container) return;
  const active = series.filter(s => (s.uimarit || []).length);
  if (!active.length) { clear(container, 'uimarit', lang === 'fi' ? 'Ei tuloksia' : 'No data'); return; }
  const splitGender = genderMode === 'all';

  const ages = [...new Set(active.flatMap(s => s.uimarit.map(d => d.age)))].sort((a, b) => a - b);

  // Highlight the chosen age by dimming every other age column; the selected
  // age's bars keep full colour and stand out.
  const markAge = (distAge != null && ages.includes(distAge)) ? distAge : null;
  const barColor = color => markAge == null
    ? color
    : ages.map(a => a === markAge ? color : withAlpha(color, 0.25));

  // Each birth year is its own stack group → cohorts sit side-by-side (grouped);
  // the female/male datasets share that group → genders stack within the cohort.
  const datasets = [];
  active.forEach(s => {
    const stack = `by_${s.birthYear}`;
    if (splitGender) {
      const fem = new Map(s.uimarit.filter(d => d.gender === 'Woman').map(d => [d.age, d.cnt]));
      const male = new Map(s.uimarit.filter(d => d.gender === 'Man').map(d => [d.age, d.cnt]));
      datasets.push({ label: `${s.birthYear} ${lang === 'fi' ? 'N' : 'W'}`, data: ages.map(a => fem.get(a) ?? 0), backgroundColor: barColor(s.color), stack, borderRadius: 1, borderSkipped: false });
      datasets.push({ label: `${s.birthYear} ${lang === 'fi' ? 'M' : 'M'}`, data: ages.map(a => male.get(a) ?? 0), backgroundColor: barColor(lighten(s.color, 0.5)), stack, borderRadius: 1, borderSkipped: false });
    } else {
      const cnt = new Map(s.uimarit.map(d => [d.age, d.cnt]));
      datasets.push({ label: String(s.birthYear), data: ages.map(a => cnt.get(a) ?? 0), backgroundColor: barColor(s.color), stack, borderRadius: 1, borderSkipped: false });
    }
  });

  await mountChart(container, 'uimarit', {
    type: 'bar',
    ariaLabel: 'Swimmer count by age',
    data: { labels: ages, datasets },
    options: {
      scales: {
        x: { type: 'category', stacked: true, grid: { display: false }, title: { display: true, text: lang === 'fi' ? 'Ikä' : 'Age', color: chartTokens().muted, font: { size: 11 } } },
        y: { stacked: true, ticks: { precision: 0 }, grid: { color: chartTokens().lineSoft } },
      },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.parsed.y}` } } },
    },
  });
}

export function destroyAgeCharts() {
  for (const c of _reg.values()) c.destroy();
  _reg.clear();
}
