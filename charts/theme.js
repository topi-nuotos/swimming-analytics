// ── Shared chart theme + Chart.js factory ───────────────────────────────────
// Single source of truth for every chart's colours, padding, fonts, grid, ticks
// and tooltip. Chart.js is lazy-loaded once and reused; colours are resolved from
// the CSS design tokens so a token change still flows through to the charts.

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

// ── Design tokens, resolved to hex once ──────────────────────────────────────
function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

let _tokens = null;

// CHART_TOKENS — resolved hex pulled from styles.css custom properties.
export function chartTokens() {
  if (!_tokens) {
    _tokens = {
      accent:   cssVar('--accent',      '#003087'),
      accentInk:cssVar('--accent-ink',  '#001F52'),
      teal:     cssVar('--accent-teal', '#0097A7'),
      pin:      cssVar('--pin',         '#c2410c'),
      muted:    cssVar('--muted',       '#52525b'),
      line:     cssVar('--line',        '#d4d4d8'),
      lineSoft: cssVar('--line-soft',   '#ececef'),
      ok:       cssVar('--ok',          '#15803d'),
      warn:     cssVar('--warn',        '#b45309'),
      ink:      cssVar('--ink',         '#18181b'),
      surface:  cssVar('--surface',     '#ffffff'),
    };
  }
  return _tokens;
}

// Translucent national-band fill, derived from the teal token.
export function bandFill(alpha = 0.12) {
  const t = chartTokens().teal;
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(t);
  if (!m) return `rgba(0,151,167,${alpha})`;
  const r = parseInt(m[1], 16), g = parseInt(m[2], 16), b = parseInt(m[3], 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

// Single shared palette for comparison-swimmer overlays (was duplicated in
// app.js and charts.js).
export const PALETTE = ['#0f766e', '#7c3aed', '#b45309', '#0369a1', '#be185d'];

// ── Global Chart.js defaults (set once) ──────────────────────────────────────
function applyDefaults(Chart) {
  const T = chartTokens();
  Chart.defaults.font.family =
    "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif";
  Chart.defaults.font.size = 11;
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
        cornerRadius: 6,
        padding: 8,
        displayColors: false,
        titleColor: '#fff',
        bodyColor: '#fff',
      },
    },
    scales: {
      x: {
        type: 'linear',
        grid: { display: false },
        border: { color: T.line },
        ticks: { color: T.muted, maxRotation: 0, autoSkipPadding: 12 },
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
  const chart = new Chart(canvas, { type: config.type, data: config.data, options, plugins: config.plugins || [] });
  ensurePainted(chart, container);
  return chart;
}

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
    prev.update();
    return prev;
  }
  if (prev) prev.destroy();
  const chart = await makeChart(container, config);
  reg.set(key, chart);
  return chart;
}
