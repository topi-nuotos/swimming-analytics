// ── Tab C trajectory charts (hero + breakdown sparklines) ───────────────────
// Chart.js reimplementation of the former hand-SVG renderHeroChart / renderMiniChart.
// Preserves: country band (10–90%) + dashed median, focus line with per-race
// markers (last bigger), SCM-square vs LCM-circle point styles, comparison
// overlays in the shared palette, age vs calendar-year x-mode, points vs time y-mode.

import { upsertChart, chartTokens, bandFill, tealAreaFill, PALETTE, seriesDash } from './theme.js';

// Live Chart instances, keyed so upsertChart can update them in place. Updating
// (rather than destroy + recreate) lets Chart.js animate added/removed series —
// e.g. a comparison swimmer's line draws in instead of the whole chart flashing.
const _reg = new Map();

// Format negative-seconds (time mode) as "m:ss.s".
function fmtTimeAxis(negSecs) {
  const s = -negSecs;
  if (!isFinite(s) || s <= 0) return '';
  const m = Math.floor(s / 60);
  const sec = (s % 60).toFixed(1);
  return `${m}:${sec.padStart(4, '0')}`;
}

// Data-driven y-domain with 10% padding; floor 0 in points mode (matches the
// previous SVG behaviour).
function yDomain(allValues, isTime) {
  const finite = allValues.filter(v => isFinite(v) && v !== 0);
  if (finite.length === 0) return isTime ? { min: -300, max: -20 } : { min: 0, max: 900 };
  const rawMin = Math.min(...finite);
  const rawMax = Math.max(...finite);
  const range = rawMax - rawMin || Math.abs(rawMax) * 0.2 || 1;
  const pad = range * 0.1;
  return {
    min: isTime ? rawMin - pad : Math.max(0, rawMin - pad),
    max: rawMax + pad,
  };
}

function xTickStep(range) {
  if (range <= 15) return 1;
  if (range <= 30) return 2;
  if (range <= 60) return 5;
  return 10;
}

// Build the dataset list shared by hero and mini (mini just hides axes + shrinks).
function buildDatasets(focusData, compareData, countryRef, filters, mini) {
  const T = chartTokens();
  const useYear = filters.xAxis === 'year';
  const useTime = filters.yAxis === 'time';
  const birthYear = filters.swimmerBirthYear || 2008;
  const toX = d => useYear ? (birthYear + d.age) : d.age;

  const datasets = [];

  // Country band — high line (hidden) then low line filling up to it.
  const ref = countryRef || [];
  if (ref.length >= 2) {
    datasets.push({
      label: '__bandHigh', data: ref.map(d => ({ x: toX(d), y: d.high })),
      borderWidth: 0, pointRadius: 0, fill: false, cubicInterpolationMode: 'monotone', order: 9,
    });
    datasets.push({
      label: '__bandLow', data: ref.map(d => ({ x: toX(d), y: d.low })),
      borderWidth: 0, pointRadius: 0, fill: '-1', backgroundColor: bandFill(),
      cubicInterpolationMode: 'monotone', order: 9,
    });
    datasets.push({
      label: '__median', data: ref.map(d => ({ x: toX(d), y: d.median })),
      borderColor: T.muted, borderWidth: 1.5, borderDash: [5, 4],
      pointRadius: 0, fill: false, cubicInterpolationMode: 'monotone', order: 6,
    });
  }

  // Comparison swimmers — each in its own palette colour with per-swim dots.
  (compareData || []).forEach((c, i) => {
    // Slot 0 is the focus swimmer's accent, so comparisons start at slot 1.
    const slot = (i + 1) % PALETTE.length;
    const color = PALETTE[slot];
    const cBy = c.birthYear || birthYear;
    const toXC = d => useYear ? (cBy + d.age) : d.age;
    const pts = (c.traj || []).map(d => ({ x: toXC(d), y: d.pts }));
    if (!pts.length) return;
    datasets.push({
      label: c.name, data: pts, borderColor: color, borderWidth: mini ? 1.5 : 2,
      borderDash: seriesDash(slot),
      pointRadius: mini ? 2 : 3, pointBackgroundColor: color, pointBorderColor: T.surface,
      pointBorderWidth: 1, fill: false, cubicInterpolationMode: 'monotone', order: 3,
    });
  });

  // Focus swimmer — line + a marker per race, the most recent one larger,
  // squares for SCM and circles for LCM.
  const focus = (focusData || []);
  if (focus.length) {
    const last = focus.length - 1;
    datasets.push({
      label: filters.focusName || 'Focus',
      data: focus.map(d => ({ x: toX(d), y: d.pts, _m: { date: d.date, comp: d.competition, pool: d.pool } })),
      borderColor: T.accent, borderWidth: mini ? 2 : 2.5,
      pointRadius: focus.map((_, i) => i === last ? (mini ? 3.5 : 5) : (mini ? 2 : 4)),
      pointStyle: focus.map(d => d.course === 'SCM' ? 'rect' : 'circle'),
      pointBackgroundColor: T.accent, pointBorderColor: T.surface, pointBorderWidth: mini ? 1 : 2,
      // Lone primary series: teal gradient area beneath the line, but only when
      // no national band is drawn; the band is the chart's one fill otherwise.
      backgroundColor: tealAreaFill,
      fill: (compareData || []).length === 0 && ref.length < 2 && !mini ? 'start' : false,
      cubicInterpolationMode: 'monotone', order: 1,
    });
  }

  // Y-domain inputs from every visible series.
  const yVals = [
    ...focus.map(d => d.pts),
    ...(compareData || []).flatMap(c => (c.traj || []).map(d => d.pts)),
    ...ref.flatMap(d => [d.low, d.high]),
  ];
  return { datasets, yVals, useTime };
}

// Hero chart (Tab C main).
export async function renderHeroChart(container, focusData, compareData, filters, countryRef, xMin, xMax) {
  if (!container) return;
  try {
  const { datasets, yVals, useTime } = buildDatasets(focusData, compareData, countryRef, filters, false);
  const yd = yDomain(yVals, useTime);
  const step = xTickStep((xMax ?? 20) - (xMin ?? 8));

  await upsertChart(_reg, 'hero', container, {
    type: 'line',
    ariaLabel: 'Career trajectory chart',
    data: { datasets },
    options: {
      scales: {
        x: { min: xMin, max: xMax, ticks: { stepSize: step, callback: v => Math.round(v) } },
        y: {
          min: yd.min, max: yd.max,
          ticks: { callback: useTime ? (v => fmtTimeAxis(v)) : (v => Math.round(v)) },
        },
      },
      plugins: {
        tooltip: {
          filter: i => !String(i.dataset.label).startsWith('__'),
          callbacks: {
            title: items => {
              const x = items[0]?.parsed?.x;
              return x == null ? '' : String(Math.round(x));
            },
            label: ctx => {
              const base = useTime
                ? `${ctx.dataset.label}: ${fmtTimeAxis(ctx.parsed.y)}`
                : `${ctx.dataset.label}: ${Math.round(ctx.parsed.y)}`;
              const m = ctx.raw && ctx.raw._m;
              if (!m) return base;
              const L = filters.tipLabels || {};
              const lines = [base];
              if (m.date) lines.push(`${L.date || 'Date'}: ${m.date}`);
              if (m.comp) lines.push(`${L.competition || 'Competition'}: ${m.comp}`);
              if (filters.eventLabel) lines.push(filters.eventLabel);
              if (m.pool) lines.push(`${L.pool || 'Pool'}: ${m.pool}`);
              return lines;
            },
          },
        },
      },
    },
  });
  } catch (err) { console.error('[renderHeroChart] failed:', err); }
}

// Breakdown sparkline (Tab C small multiples) — axes hidden, own y-domain.
export async function renderMiniChart(container, focusData, compareData, countryRef, yAxis, xMin, xMax, filters, swimmerDots) {
  if (!container) return;
  const key = container.id || 'mini';
  try {
  const f = { ...filters, yAxis };
  const { datasets, yVals, useTime } = buildDatasets(
    swimmerDots && swimmerDots.length ? swimmerDots : focusData,
    compareData, countryRef, f, true,
  );
  const yd = yDomain(yVals, useTime);

  await upsertChart(_reg, key, container, {
    type: 'line',
    ariaLabel: 'Breakdown trend',
    enlarge: false, drawIn: false,
    data: { datasets },
    options: {
      layout: { padding: 2 },
      scales: {
        x: { min: xMin, max: xMax, display: false },
        y: { min: yd.min, max: yd.max, display: false },
      },
      plugins: { tooltip: { enabled: false } },
    },
  });
  } catch (err) { console.error('[renderMiniChart] failed:', err); }
}

// Tear down all trajectory charts (called when Tab C unmounts — group 5).
export function destroyTrajectoryCharts() {
  for (const c of _reg.values()) c.destroy();
  _reg.clear();
}
