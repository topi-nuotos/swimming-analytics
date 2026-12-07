// ── Tab C Kehitysindeksi percentile chart ────────────────────────────────────
// Percentile-vs-time trajectory from the precomputed dev_index_swimmers
// parquet: dots = raw quarterly-best percentile (pct_q, taper sawtooth left
// visible on purpose), line = rolling-12-month percentile (pct_12m, the series
// the index is computed from), dashed reference at the national median (50).

import { upsertChart, chartTokens, bandFill } from './theme.js';

const _reg = new Map();

// '2025-06-30' → 2025.49… (fractional year for a linear x-axis; the house
// charts avoid the Chart.js time scale so no date adapter is ever loaded).
function yearFrac(iso) {
  const d = new Date(iso + 'T00:00:00');
  const start = Date.UTC(d.getFullYear(), 0, 1);
  const doy = (d.getTime() - start) / 86400000;
  return d.getFullYear() + doy / 365.25;
}

export function renderDevIndexChart(el, traj, labels) {
  const T = chartTokens();
  // Plot as PLACEMENT (top X%): 100 − percentile, so a strong swimmer is a low
  // number. The y-axis is reversed below so the best (low placement) sits at the
  // top. Median (P50) maps to placement 50 unchanged.
  const dots = traj.map(p => ({ x: yearFrac(p.period_end), y: 100 - p.pct_q, date: p.period_end }));
  const line = traj.map(p => ({ x: yearFrac(p.period_end), y: 100 - p.pct_12m, date: p.period_end }));
  const xMin = Math.floor(Math.min(...dots.map(p => p.x)));
  const xMax = Math.ceil(Math.max(...dots.map(p => p.x)) * 4) / 4 + 0.25;

  // upsertChart/makeChart own the canvas: pass the container element.
  upsertChart(_reg, 'dev-index', el, {
    type: 'scatter',
    data: {
      datasets: [
        {
          label: labels.line,
          type: 'line',
          data: line,
          borderColor: T.accent,
          backgroundColor: bandFill(0.10),
          borderWidth: 2.2,
          pointRadius: 0,
          cubicInterpolationMode: 'monotone',
          fill: false,
          order: 1,
        },
        {
          label: labels.dots,
          data: dots,
          backgroundColor: bandFill(0.6),
          borderColor: 'transparent',
          pointRadius: 3,
          order: 2,
        },
        {
          label: labels.median,
          type: 'line',
          data: [{ x: xMin, y: 50 }, { x: xMax, y: 50 }],
          borderColor: T.muted,
          borderWidth: 1.5,
          borderDash: [4, 3],
          pointRadius: 0,
          order: 3,
        },
      ],
    },
    options: {
      scales: {
        x: {
          type: 'linear',
          min: xMin,
          max: xMax,
          ticks: {
            stepSize: 1,
            callback: v => String(Math.round(v)),
          },
        },
        y: {
          min: 0,
          max: 100,
          reverse: true,   // placement: best (top X%) at the top
          title: { display: true, text: labels.yAxis },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            // Default scatter title is the raw x (a fractional year); show the
            // swim's quarter-end date instead.
            title: items => items[0]?.raw?.date || '',
            label: ctx => `${ctx.dataset.label}: ${Math.round(ctx.raw.y)}.`,
          },
        },
      },
    },
  });
}
