// ── Shared chart theme + Chart.js factory ───────────────────────────────────
// Single source of truth for every chart's colours, padding, fonts, grid, ticks
// and tooltip. Chart.js is lazy-loaded once and reused; colours are resolved from
// the CSS design tokens so a token change still flows through to the charts.

import { t } from '../i18n.js';

// ── Lazy Chart.js loader ─────────────────────────────────────────────────────
let _chartPromise = null;
// Resolved Chart constructor, kept so destroyChartsIn() can run synchronously
// (Chart.getChart) without awaiting the loader promise.
let _Chart = null;

// Loads Chart.js (auto bundle, all controllers registered) exactly once.
// Invoked on first chart-bearing mount — the shell and INFO tab never pay for it.
export function loadChart() {
  if (!_chartPromise) {
    _chartPromise = import('https://cdn.jsdelivr.net/npm/chart.js@4.4.1/auto/+esm')
      .then(mod => {
        const Chart = mod.Chart ?? mod.default;
        applyDefaults(Chart);
        _Chart = Chart;
        return Chart;
      });
  }
  return _chartPromise;
}

// Destroy every live Chart instance whose canvas lives inside `root`. Call this
// before wiping a region's innerHTML (e.g. renderMain) so charts are torn down —
// freeing their animation/observer hooks and data — instead of leaking as
// detached "zombie" instances that accumulate across tab switches.
//
// Safe to call before Chart.js has loaded (no-op) and tolerant of charts already
// destroyed elsewhere (trajectory.js release()/upsertChart() also call destroy);
// Chart.getChart only returns still-registered instances, so each is destroyed
// at most once here, and a later release()/upsertChart destroy() on an
// already-gone instance is a no-op because its canvas is null.
export function destroyChartsIn(root) {
  if (!_Chart || !root) return;
  root.querySelectorAll('canvas').forEach(canvas => {
    const chart = _Chart.getChart(canvas);
    if (chart) {
      try { chart.destroy(); } catch { /* already torn down — ignore */ }
    }
  });
}

// ── Design tokens, resolved once from styles.css ──────────────────────────────
// No colour is defined here: every value comes from a custom property in :root.
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

let _tokens = null;

// CHART_TOKENS — resolved colours pulled from styles.css custom properties.
export function chartTokens() {
  if (!_tokens?.accent) {  // never keep values read before the stylesheet applied
    _tokens = {
      accent:     cssVar('--accent'),
      accentInk:  cssVar('--accent-ink'),
      teal:       cssVar('--accent-teal'),
      tealBright: cssVar('--teal-bright'),
      pin:        cssVar('--pin'),
      muted:      cssVar('--muted'),
      muted2:     cssVar('--muted-2'),
      line:       cssVar('--line'),
      lineSoft:   cssVar('--line-soft'),
      band:       cssVar('--band'),
      ok:         cssVar('--ok'),
      warn:       cssVar('--warn'),
      ink:        cssVar('--ink'),
      surface:    cssVar('--surface'),
    };
  }
  return _tokens;
}

// Apply an alpha to a #rrggbb or rgb()/rgba() colour string.
export function alpha(color, a) {
  let m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || '');
  if (m) return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
  m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color || '');
  if (m) return `rgba(${m[1]},${m[2]},${m[3]},${a})`;
  return color;
}

// Mix a #rrggbb colour toward white by `amt` (0–1); returns a hex string.
export function tint(color, amt) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || '');
  if (!m) return color;
  const mix = c => Math.round(parseInt(c, 16) + (255 - parseInt(c, 16)) * amt).toString(16).padStart(2, '0');
  return `#${mix(m[1])}${mix(m[2])}${mix(m[3])}`;
}

// Translucent national-band fill, derived from the bright teal token.
export function bandFill(a = 0.16) {
  return alpha(chartTokens().tealBright, a);
}

// Vertical teal gradient for the area under a single primary series.
// Scriptable: Chart.js calls it with the chart context once the chart area is known.
export function tealAreaFill(ctx) {
  const { chart } = ctx;
  const area = chart.chartArea;
  if (!area) return 'transparent';
  const g = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
  const c = chartTokens().tealBright;
  g.addColorStop(0, alpha(c, 0.26));
  g.addColorStop(1, alpha(c, 0));
  return g;
}

// A palette read lazily from numbered custom properties (--series-1, --series-2…),
// so it is resolved after the stylesheet applies. Behaves like a plain array.
function tokenPalette(prefix, n) {
  const arr = [];
  // Re-read while empty: a read before the stylesheet applied must not stick.
  const fill = () => { if (!arr[0]) for (let i = 1; i <= n; i++) arr[i - 1] = cssVar(`${prefix}${i}`); };
  return new Proxy(arr, { get(t, k) { fill(); return Reflect.get(t, k); } });
}

// Single shared palette for comparison overlays (clubs, compared swimmers).
export const PALETTE = tokenPalette('--series-', 5);
// Dash pattern per palette slot: the 3rd series onward is also dashed, so lines
// stay distinguishable without leaving the blue/teal family.
export const PALETTE_DASH = [[], [], [6, 4], [2, 3], [8, 3, 2, 3]];
export const seriesDash = i => PALETTE_DASH[i % PALETTE_DASH.length];
// Inline style for a legend line swatch matching series i.
export const seriesSwatchStyle = i =>
  `color:${PALETTE[i % PALETTE.length]};border-top-style:${['solid', 'solid', 'dashed', 'dotted', 'dashed'][i % 5]}`;

// Categorical palette for birth-year cohorts (Ikäryhmävertailu).
export const AGE_PALETTE = tokenPalette('--cohort-', 8);

// ── Global Chart.js defaults (set once) ──────────────────────────────────────
function applyDefaults(Chart) {
  const T = chartTokens();
  Chart.defaults.font.family =
    "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
  Chart.defaults.font.size = 12;
  Chart.defaults.color = T.muted;
  // Render synchronously, not through Chart.js's animation loop. The animated
  // path defers the actual paint to a shared requestAnimationFrame; during rapid
  // filter changes (Tab C stroke/distance, Tab F cohort/filter churn) that frame
  // is starved and the chart stays drawn at its previous (often empty) state —
  // the intermittent blank/flat charts that only a hard refresh cleared. With
  // animation off, update()/create paint immediately via draw().
  Chart.defaults.animation = false;
  Chart.defaults.maintainAspectRatio = false;
}

// ── Shared options every chart inherits ──────────────────────────────────────
export function sharedOptions() {
  const T = chartTokens();
  return {
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { top: 6, right: 8, bottom: 0, left: 0 } },
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: T.ink,
        cornerRadius: 8,
        padding: 10,
        displayColors: false,
        titleColor: T.surface,
        bodyColor: T.surface,
        titleFont: { weight: '600' },
      },
    },
    scales: {
      x: {
        type: 'linear',
        grid: { display: false },
        border: { color: T.line },
        ticks: { color: T.muted, maxRotation: 0, autoSkipPadding: 12, padding: 6 },
      },
      y: {
        grid: { color: T.lineSoft, drawTicks: false },
        border: { display: false },
        ticks: { color: T.muted, padding: 6 },
      },
    },
  };
}

// ── Deep-merge helper (plain objects only; arrays replace) ───────────────────
export function deepMerge(base, over) {
  if (Array.isArray(over) || over === null || typeof over !== 'object') return over;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const k of Object.keys(over)) {
    const b = base ? base[k] : undefined;
    const o = over[k];
    out[k] = (b && o && typeof b === 'object' && typeof o === 'object' && !Array.isArray(o))
      ? deepMerge(b, o)
      : o;
  }
  return out;
}

// ── Factory: every Chart instance is created here ────────────────────────────
// Replaces the host container's contents with a fresh <canvas>, merges the
// shared options under the caller's overrides, and returns the Chart instance.
//
// The canvas is absolutely positioned inside the (height-defined) container so
// its pixel size can never feed back into a grid/flex ancestor's track sizing.
// Without this, a chart created mid-layout measures a tiny width, writes it onto
// the canvas, and pins its grid column small until a full page reload.
export async function makeChart(container, config) {
  const Chart = await loadChart();
  container.style.position = 'relative';
  // Destroy any Chart still attached to a canvas in this container before we wipe
  // it. Without this, rapid re-renders (e.g. Tab C stroke/distance changes, which
  // rebuild the container) orphan the previous instance — it keeps a live
  // animation/ResizeObserver and leaks. The orphans were the zombie instances
  // behind the intermittent blank charts.
  const stale = container.querySelector('canvas');
  if (stale) { const prev = Chart.getChart(stale); if (prev) prev.destroy(); }
  container.innerHTML = '<canvas style="position:absolute;inset:0"></canvas>';
  const canvas = container.querySelector('canvas');
  if (config.ariaLabel) {
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', config.ariaLabel);
  }
  const options = deepMerge(sharedOptions(), config.options || {});
  // Draw in once, at creation only. Skipped under reduced motion and in hidden
  // tabs (the animation frame would never run and the chart would stay blank).
  const drawIn = config.drawIn !== false && !REDUCE_MOTION.matches && !document.hidden;
  if (drawIn) options.animation = { duration: DRAW_IN_MS, easing: 'easeOutQuart' };
  const chart = new Chart(canvas, { type: config.type, data: config.data, options, plugins: config.plugins || [] });
  // Keep the config this chart was built from, so the enlarge view can rebuild
  // the same chart as a separate instance.
  chart.$aqua = { type: config.type, data: config.data, options, plugins: config.plugins || [], ariaLabel: config.ariaLabel };
  // Reachable synchronously from the canvas: the enlarge click must snapshot
  // the chart before the app's own click handler can re-render the page.
  canvas.$aquaChart = chart;
  if (config.enlarge !== false) addEnlargeButton(container);
  ensurePainted(chart, container);
  if (drawIn) {
    // After the draw-in, turn animation off for this instance so in-place
    // updates (filter changes) repaint immediately and never replay it. The
    // timer also force-finishes a draw-in whose frames were starved.
    setTimeout(() => {
      if (!chart.canvas || !chart.canvas.isConnected) return;
      chart.options.animation = false;
      chart.stop();
      chart.update('none');
    }, DRAW_IN_MS + 180);
  }
  return chart;
}

const DRAW_IN_MS = 600;
const REDUCE_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)');

// Guarantee the chart actually paints. Even with animation disabled, a chart
// created during an unsettled layout (cold load: the grid column width isn't
// final on the first frame) can measure the wrong size. We force a synchronous
// paint now and repaint once after layout settles; Chart.js's own responsive
// ResizeObserver covers any later window/reflow resize.
function ensurePainted(chart, container) {
  const paint = () => {
    if (!chart.canvas || !chart.canvas.isConnected) return;
    if (container.clientWidth > 0 && container.clientHeight > 0) {
      chart.resize();
      chart.draw();
    }
  };
  paint();
  requestAnimationFrame(paint);
}

// Update-in-place if a live instance for `key` still owns a connected canvas of
// the same type (no flicker — Chart.js animates to the new data); otherwise
// (re)create. Lets persistent-container interactions (Tab A view/club/year,
// Tab F age) refresh smoothly instead of destroying and rebuilding the canvas.
export async function upsertChart(reg, key, container, config) {
  await loadChart();
  const prev = reg.get(key);
  if (prev && prev.canvas && prev.canvas.isConnected && prev.config.type === config.type) {
    prev.data.labels = config.data.labels;
    prev.data.datasets = config.data.datasets;
    prev.options = deepMerge(sharedOptions(), config.options || {});
    if (prev.$aqua) Object.assign(prev.$aqua, { data: prev.data, options: prev.options });
    prev.update();
    return prev;
  }
  if (prev) prev.destroy();
  const chart = await makeChart(container, config);
  reg.set(key, chart);
  return chart;
}

// ── Enlarge button ───────────────────────────────────────────────────────────
// Every chart card gets one expand button (top-right). The dialog itself lives
// in ui/chartDialog.js and reads the chart back from the card's canvas.
const CARD_SEL = '.seura-chart-block, .age-chart-card, .card';
const ENLARGE_ICON = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.5h3.5V6M6 13.5H2.5V10M13.5 2.5L9 7M2.5 13.5L7 9"/></svg>';
function addEnlargeButton(container) {
  const card = container.closest(CARD_SEL);
  if (!card || card.querySelector(':scope > .chart-enlarge')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'chart-enlarge';
  btn.setAttribute('aria-label', t('chartEnlarge'));
  btn.title = t('chartEnlarge');
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.innerHTML = ENLARGE_ICON;
  card.classList.add('has-enlarge');
  card.appendChild(btn);
}
