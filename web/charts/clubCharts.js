// ── Tab A (Seuravertailu / Seura-analyysi) + Tab B (Side-by-side) charts ─────
// Chart.js reimplementation of the former inline SVG renderers
// (renderSeuraLineChart / renderSeuraBarChart / renderSeuraAgeBarChart /
// renderSeuraVertailuCohortChart) and renderClubOnCountryChart from charts.js.
// All Chart instances are constructed through the shared makeChart factory.

import { makeChart, upsertChart, chartTokens, bandFill, alpha, tealAreaFill, PALETTE, seriesDash } from './theme.js';
import { seasonLabel, seasonLabelShort } from '../format.js';

const _reg = new Map();
function release(key) {
  const c = _reg.get(key);
  if (c) { c.destroy(); _reg.delete(key); }
}
// Update in place when the container persisted (no flicker); else (re)create.
function mountChart(container, key, config) {
  return upsertChart(_reg, key, container, config);
}

// Ensure the host div has a height so Chart.js can size the canvas.
function sizedContainer(id, fallbackH) {
  const el = typeof id === 'string' ? document.getElementById(id) : id;
  if (!el) return null;
  const h = Number(el.dataset.chartHeight) || fallbackH;
  el.style.position = 'relative';
  el.style.height = h + 'px';
  return el;
}

function fmtTimeAxis(negSecs) {
  const s = -negSecs;
  if (!isFinite(s) || s <= 0) return '';
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

// ── Multi-series year line chart (was renderSeuraLineChart) ──────────────────
// A series with `reference: true` is a comparison level, not a club: drawn as a
// muted dashed line without points. Put it last so club colours keep their slots.
export async function renderSeuraLineChart(containerId, seriesArr, yLabel, fixedMax, highlightYear = null) {
  const el = sizedContainer(containerId, 200);
  if (!el) return;
  const series = seriesArr.map(s => ({ ...s, points: s.points.filter(p => p.yr >= 2010) }));
  if (!series.some(s => s.points.length)) { release(containerId); el.innerHTML = ''; return; }
  const isPercent = yLabel === '%';

  const T = chartTokens();
  // A lone series gets the teal area fill; several series stay unfilled lines.
  const single = series.filter(s => s.points.length && !s.reference).length === 1;
  // Align every series to one shared year list (null where a club has no data).
  // Hover mode 'index' pairs points by array position, so ragged series put a
  // later-starting club's hover dot on a different season than the others.
  const years = [...new Set(series.flatMap(s => s.points.map(p => p.yr)))].sort((a, b) => a - b);
  const datasets = series.map((s, i) => {
    const color = PALETTE[i % PALETTE.length];
    const byYr = new Map(s.points.map(p => [p.yr, p.y]));
    const data = years.map(yr => ({ x: yr, y: byYr.has(yr) ? byYr.get(yr) : null }));
    if (s.reference) return {
      label: s.club, data, spanGaps: true,
      borderColor: T.muted, backgroundColor: T.muted, borderWidth: 2, borderDash: [5, 4],
      cubicInterpolationMode: 'monotone', fill: false, pointRadius: 0, pointHoverRadius: 4,
    };
    return {
      label: s.club || '',
      data,
      spanGaps: true,  // keep joining across a missing middle season
      borderColor: color, backgroundColor: single ? tealAreaFill : color, borderWidth: 2.5,
      borderDash: seriesDash(i), cubicInterpolationMode: 'monotone',
      fill: single ? 'start' : false,
      pointRadius: years.map(yr => highlightYear != null && yr === highlightYear ? 5 : 3),
      pointHoverRadius: 6, pointBackgroundColor: color, pointBorderColor: T.surface, pointBorderWidth: 1.5,
    };
  });

  await mountChart(el, containerId, {
    type: 'line',
    ariaLabel: 'Club yearly trend',
    data: { datasets },
    options: {
      scales: {
        x: { ticks: { stepSize: 1, callback: v => seasonLabelShort(Math.round(v)) } },
        y: {
          min: fixedMax != null ? 0 : undefined,
          max: fixedMax ?? undefined,
          ticks: { callback: v => isPercent ? v + '%' : Math.round(v) },
        },
      },
      plugins: {
        tooltip: { filter: item => item.parsed.y != null, callbacks: {
          title: items => items.length ? seasonLabel(Math.round(items[0].parsed.x)) : '',
          label: c => `${c.dataset.label ? c.dataset.label + ': ' : ''}${isPercent ? Math.round(c.parsed.y) + '%' : Math.round(c.parsed.y)}`,
        } },
      },
    },
  });
}

// ── Diverging year bar chart (was renderSeuraBarChart) ───────────────────────
export async function renderSeuraBarChart(containerId, points, yLabel, highlightYear = null) {
  const el = sizedContainer(containerId, 180);
  if (!el) return;
  const T = chartTokens();
  const filtered = points.filter(p => p.yr >= 2010);
  if (!filtered.length) { release(containerId); el.innerHTML = ''; return; }
  const isPercent = yLabel === '%';

  const barColor = p => p.y >= 0 ? T.accent : T.warn;
  const opacityFor = p => highlightYear != null ? (p.yr === highlightYear ? 1 : 0.35) : 0.85;

  await mountChart(el, containerId, {
    type: 'bar',
    ariaLabel: 'Year-over-year change',
    data: {
      labels: filtered.map(p => seasonLabelShort(p.yr)),
      datasets: [{
        data: filtered.map(p => p.y),
        backgroundColor: filtered.map(p => alpha(barColor(p), opacityFor(p))),
        borderRadius: 3, borderSkipped: false,
      }],
    },
    options: {
      scales: {
        x: { type: 'category', grid: { display: false }, ticks: { autoSkip: true, maxTicksLimit: 8 } },
        y: { ticks: { callback: v => isPercent ? v + '%' : v }, grid: { color: T.lineSoft } },
      },
    },
  });
}

// ── Grouped age-structure bars (was renderSeuraAgeBarChart) ──────────────────
export async function renderSeuraAgeBarChart(containerId, ageData, year) {
  const el = sizedContainer(containerId, 200);
  if (!el) return;
  const T = chartTokens();
  const { current = [], prev = [] } = ageData || {};
  if (!current.length && !prev.length) { release(containerId); el.innerHTML = ''; return; }
  const ages = Array.from({ length: 21 }, (_, a) => a);
  const prevMap = new Map(prev.map(p => [p.age, p.count]));
  const currMap = new Map(current.map(p => [p.age, p.count]));
  const hasPrev = prev.length > 0;

  const datasets = [];
  if (hasPrev) datasets.push({
    label: seasonLabel(year - 1), data: ages.map(a => prevMap.get(a) ?? 0),
    backgroundColor: alpha(T.muted, 0.3), borderRadius: 2, borderSkipped: false,
  });
  datasets.push({
    label: seasonLabel(year), data: ages.map(a => currMap.get(a) ?? 0),
    backgroundColor: T.accent, borderRadius: 2, borderSkipped: false,
  });

  await mountChart(el, containerId, {
    type: 'bar',
    ariaLabel: 'Age structure',
    data: { labels: ages, datasets },
    options: {
      plugins: { legend: { display: hasPrev, position: 'top', labels: { boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 2, font: { size: 11 } } } },
      scales: {
        x: { type: 'category', grid: { display: false }, ticks: { callback: (v, i) => i % 2 === 0 ? ages[i] : '' } },
        y: { grid: { color: T.lineSoft }, ticks: { precision: 0 } },
      },
    },
  });
}

// ── Cohort age-group distribution, % normalised per club ─────────────────────
// rows: [{age_group, club, cnt}]  ageGroups: [{key, fi, en}]
export async function renderSeuraCohortChart(containerId, rows, selectedClubs, ageGroups, lang) {
  const el = sizedContainer(containerId, 160);
  if (!el) return;
  if (!selectedClubs.length) { release(containerId); el.innerHTML = ''; return; }
  const T = chartTokens();

  const counts = {};
  for (const g of ageGroups) counts[g.key] = {};
  for (const r of rows) if (counts[r.age_group]) counts[r.age_group][r.club] = r.cnt;
  const clubTotals = {};
  for (const club of selectedClubs) clubTotals[club] = ageGroups.reduce((s, g) => s + (counts[g.key][club] ?? 0), 0);
  const pct = (club, key) => clubTotals[club] > 0 ? (counts[key][club] ?? 0) / clubTotals[club] * 100 : 0;

  const datasets = selectedClubs.map((club, ci) => ({
    label: club,
    data: ageGroups.map(g => pct(club, g.key)),
    backgroundColor: alpha(PALETTE[ci % PALETTE.length], 0.8),
    borderRadius: 3, borderSkipped: false,
  }));

  await mountChart(el, containerId, {
    type: 'bar',
    ariaLabel: 'Age-group distribution',
    data: { labels: ageGroups.map(g => lang === 'fi' ? g.fi : g.en), datasets },
    options: {
      scales: {
        x: { type: 'category', grid: { display: false } },
        y: { grid: { color: T.lineSoft }, ticks: { callback: v => v + '%' } },
      },
    },
  });
}

// ── Side-by-side: country band + club swimmer dots (was renderClubOnCountryChart)
export async function renderClubOnCountryChart(container, countryData, swimmerDots, domain, filters) {
  const el = container;
  if (!el) return;
  el.style.position = 'relative';
  if (!el.style.height) el.style.height = '360px';
  const T = chartTokens();
  const useTime = filters.yAxis === 'time';
  const { xMin, xMax, yMin, yMax } = domain;

  if (!countryData || !countryData.length) {
    release('clubCountry');
    el.innerHTML = `<div class="rinnakkais-empty">${filters.lang === 'fi' ? 'Ei tietoja' : 'No data'}</div>`;
    return;
  }

  const datasets = [];
  if (countryData.length >= 2) {
    datasets.push({ label: '__hi', data: countryData.map(d => ({ x: d.x, y: d.high })), borderWidth: 0, pointRadius: 0, fill: false, cubicInterpolationMode: 'monotone', order: 9 });
    datasets.push({ label: '__lo', data: countryData.map(d => ({ x: d.x, y: d.low })), borderWidth: 0, pointRadius: 0, fill: '-1', backgroundColor: bandFill(), cubicInterpolationMode: 'monotone', order: 9 });
    datasets.push({ label: '__median', data: countryData.map(d => ({ x: d.x, y: d.median })), borderColor: T.muted, borderWidth: 2, borderDash: [4, 3], pointRadius: 0, fill: false, cubicInterpolationMode: 'monotone', order: 6 });
  }

  // Connector segments prev→curr (NaN-separated), coloured by improvement.
  const connData = [];
  const improved = [];
  const prevPts = [];
  const currPts = [];
  for (const d of swimmerDots) {
    if (d.prevX != null && d.prevPts != null && isFinite(d.prevX) && isFinite(d.prevPts)) {
      connData.push({ x: d.prevX, y: d.prevPts }, { x: d.currX, y: d.currPts }, { x: NaN, y: NaN });
      improved.push(d.currPts > d.prevPts);
      prevPts.push({ x: d.prevX, y: d.prevPts, _up: d.currPts > d.prevPts });
    }
    currPts.push({ x: d.currX, y: d.currPts });
  }
  if (connData.length) {
    datasets.push({
      label: '__conn', data: connData, pointRadius: 0, borderWidth: 1.5, fill: false, spanGaps: false, order: 4,
      segment: { borderColor: ctx => {
        const seg = Math.floor(ctx.p0DataIndex / 3);
        return ctx.p0DataIndex % 3 === 0 ? (improved[seg] ? T.ok : T.warn) : 'transparent';
      } },
    });
  }
  if (prevPts.length) datasets.push({
    label: '__prev', type: 'scatter', data: prevPts, order: 3,
    pointRadius: 4, pointStyle: 'circle', showLine: false,
    backgroundColor: 'transparent',
    borderColor: prevPts.map(p => p._up ? T.ok : T.warn), borderWidth: 1.5,
  });
  if (currPts.length) datasets.push({
    label: '__curr', type: 'scatter', data: currPts, order: 1,
    pointRadius: 5, pointStyle: 'circle', showLine: false,
    backgroundColor: T.accent, borderColor: T.surface, borderWidth: 2,
  });

  await mountChart(el, 'clubCountry', {
    type: 'line',
    ariaLabel: 'Club swimmers against national distribution',
    data: { datasets },
    options: {
      scales: {
        x: { min: xMin, max: xMax, ticks: { callback: v => Math.round(v) } },
        y: { min: yMin, max: yMax, ticks: { callback: useTime ? (v => fmtTimeAxis(v)) : (v => Math.round(v)) } },
      },
      plugins: { tooltip: { enabled: false } },
    },
  });
}

// ── Diverging horizontal bar chart (Kehitysindeksi decomposition) ────────────
// items: [{key, label, value, n, noData}] — +/- value per category around zero.
export async function renderDivergingBarChart(containerId, items, opts = {}) {
  const el = typeof containerId === 'string' ? document.getElementById(containerId) : containerId;
  if (!el) return;
  const rows = items || [];
  const key = (el.id || 'diverging') + '_dv';
  if (!rows.length) { release(key); el.innerHTML = ''; return; }
  const T = chartTokens();
  const noDataLabel = opts.noDataLabel || '';

  el.style.position = 'relative';
  el.style.height = (rows.length * 30 + 36) + 'px';

  const labels = rows.map(r => r.label);
  const data = rows.map(r => (r.noData || r.value == null) ? null : r.value);
  const colors = rows.map(r => (r.value >= 0 ? T.accent : T.warn));
  const absMax = Math.max(1, ...data.filter(v => v != null).map(v => Math.abs(v)));

  // Inline plugin: draw the +/- value at each bar's outer end, or a muted
  // "no data" note at centre for categories without enough data.
  const valueLabels = {
    id: 'vaValueLabels',
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      const meta = chart.getDatasetMeta(0);
      const cx = chart.scales.x.getPixelForValue(0);
      ctx.save();
      ctx.textBaseline = 'middle';
      const liveData = chart.data.datasets[0].data;  // read current data, survives chart.update()
      meta.data.forEach((bar, i) => {
        const v = liveData[i];
        if (v == null) {
          ctx.font = 'italic 11px Inter, system-ui, sans-serif';
          ctx.fillStyle = T.muted;
          ctx.textAlign = 'left';
          ctx.fillText(noDataLabel, cx + 6, bar.y);
          return;
        }
        ctx.font = '600 11px Inter, system-ui, sans-serif';
        ctx.fillStyle = T.muted;
        const txt = (v >= 0 ? '+' : '') + v.toFixed(1);
        ctx.textAlign = v >= 0 ? 'left' : 'right';
        ctx.fillText(txt, bar.x + (v >= 0 ? 4 : -4), bar.y);
      });
      ctx.restore();
    },
  };

  await mountChart(el, key, {
    type: 'bar',
    ariaLabel: 'Value-add by category',
    data: { labels, datasets: [{ data, backgroundColor: colors, borderRadius: 3, borderSkipped: false, barPercentage: 0.7 }] },
    plugins: [valueLabels],
    options: {
      indexAxis: 'y',
      layout: { padding: { right: 28, left: 4 } },
      scales: {
        x: { min: -absMax * 1.15, max: absMax * 1.15, grid: { color: T.lineSoft }, border: { display: false },
             ticks: { callback: v => (v > 0 ? '+' : '') + Math.round(v) } },
        y: { grid: { display: false }, border: { display: false }, ticks: { color: T.ink, autoSkip: false, font: { size: 12 } } },
      },
      plugins: { tooltip: { callbacks: { label: c => (c.parsed.x >= 0 ? '+' : '') + c.parsed.x.toFixed(1) } } },
    },
  });
}

export function destroyClubCharts() {
  for (const c of _reg.values()) c.destroy();
  _reg.clear();
}
