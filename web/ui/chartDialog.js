// ── Enlarged chart view ─────────────────────────────────────────────────────
// A native modal <dialog> that rebuilds the clicked card's chart as a separate
// Chart instance at near full-screen size. The page chart is never touched; the
// dialog's chart is destroyed when the dialog closes.

import { t } from '../i18n.js';
import { loadChart, makeChart, deepMerge } from '../charts/theme.js';
import { safeAnimate, DIALOG_IN } from './motion.js';

const CARD_SEL = '.seura-chart-block, .age-chart-card, .card';
const TITLE_SEL = '.seura-chart-title, .chart-head h2, .age-chart-title, h2, h3';
const META_SEL = '.chart-meta, .seura-chart-meta';
const LEGEND_SEL = '.legend-row, .chart-legend, .seura-legend, .age-legend';

let dialog = null;
let opener = null;
let openerIndex = -1;  // position among the page's enlarge buttons
let dlgChart = null;

const CLOSE_ICON = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4.5 4.5l9 9M13.5 4.5l-9 9"/></svg>';

function ensureDialog() {
  if (dialog) return dialog;
  dialog = document.createElement('dialog');
  dialog.className = 'chart-dialog';
  dialog.setAttribute('aria-labelledby', 'chart-dialog-title');
  dialog.innerHTML = `
    <div class="dlg-head">
      <div class="dlg-titles">
        <h2 id="chart-dialog-title"></h2>
        <p class="dlg-meta"></p>
      </div>
      <button type="button" class="dlg-close"></button>
    </div>
    <div class="dlg-legend"></div>
    <div class="dlg-body"><div class="dlg-chart"></div></div>`;
  document.body.appendChild(dialog);
  dialog.querySelector('.dlg-close').addEventListener('click', closeDialog);
  // A click on the backdrop lands on the <dialog> element itself.
  dialog.addEventListener('click', e => { if (e.target === dialog) closeDialog(); });
  // Escape closes natively; the 'close' event covers that path.
  dialog.addEventListener('close', onClose);
  return dialog;
}

// Close and clean up right away. The native 'close' event is queued as a task
// that browsers may delay in background tabs, so don't rely on it alone.
function closeDialog() {
  if (dialog.open) dialog.close();
  onClose();
}

let cleaned = true;
function onClose() {
  if (cleaned) return;  // already ran for this opening
  cleaned = true;
  if (dlgChart) { try { dlgChart.destroy(); } catch { /* already gone */ } dlgChart = null; }
  dialog.querySelector('.dlg-chart').innerHTML = '';
  dialog.querySelector('.dlg-legend').innerHTML = '';
  // The page may have re-rendered while the dialog was open; fall back to the
  // same card's new enlarge button so focus doesn't drop to <body>.
  if (opener && opener.isConnected) opener.focus();
  else if (openerIndex >= 0) document.querySelectorAll('#app .chart-enlarge')[openerIndex]?.focus();
  openerIndex = -1;
  opener = null;
}

// Copy a dataset so the dialog chart never shares arrays with the page chart.
const cloneDataset = d => ({ ...d, data: Array.isArray(d.data) ? d.data.map(v => (v && typeof v === 'object' ? { ...v } : v)) : d.data });

// Everything the dialog needs, read synchronously inside the click. The app's
// own document click handler runs right after this one and may re-render the
// page (e.g. closing an open dropdown), which destroys the page chart.
function snapshot(btn) {
  const card = btn.closest(CARD_SEL);
  const canvas = card?.querySelector('canvas');
  const src = canvas?.$aquaChart;
  if (!src || !src.$aqua) return null;
  const a = src.$aqua;
  const legend = card.querySelector(LEGEND_SEL)
    || card.closest('.seura-fit, .analyysi-fit, .kausi-fit, .uimari-fit, .page-wrap')?.querySelector(LEGEND_SEL);
  const legendCopy = legend ? legend.cloneNode(true) : null;
  // A reference line's own key (e.g. the national average) joins the club legend.
  const ref = card.querySelector('.chart-ref-legend');
  if (legendCopy && ref) legendCopy.append(...ref.cloneNode(true).children);
  return {
    index: [...document.querySelectorAll('#app .chart-enlarge')].indexOf(btn),
    title: card.querySelector(TITLE_SEL)?.textContent.trim() || a.ariaLabel || '',
    meta: card.querySelector(META_SEL)?.textContent.trim() || '',
    legend: legendCopy,
    aqua: {
      type: a.type, ariaLabel: a.ariaLabel, plugins: a.plugins, options: a.options,
      data: { labels: a.data.labels ? [...a.data.labels] : undefined, datasets: (a.data.datasets || []).map(cloneDataset) },
    },
  };
}

async function openFor(btn, snap) {
  if (!snap) return;
  await loadChart();
  const dlg = ensureDialog();
  if (dlg.open) return;
  opener = btn;
  openerIndex = snap.index;
  dlg.querySelector('#chart-dialog-title').textContent = snap.title;
  const meta = snap.meta;
  const metaEl = dlg.querySelector('.dlg-meta');
  metaEl.textContent = meta;
  metaEl.hidden = !meta;
  const closeBtn = dlg.querySelector('.dlg-close');
  closeBtn.innerHTML = CLOSE_ICON;
  closeBtn.setAttribute('aria-label', t('chartClose'));
  closeBtn.title = t('chartClose');

  // Read-only copy of the card's legend (no remove buttons, nothing focusable).
  const legendBox = dlg.querySelector('.dlg-legend');
  legendBox.innerHTML = '';
  // The card's own legend, else the page-level one (Seuravertailu keeps its
  // club legend above the chart grid, shared by every card).
  if (snap.legend) {
    const copy = snap.legend;
    copy.querySelectorAll('button, input, select, a').forEach(el => el.remove());
    copy.removeAttribute('id');
    copy.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    legendBox.appendChild(copy);
  }

  cleaned = false;
  dlg.showModal();
  safeAnimate(dlg, DIALOG_IN, 240);
  const { type, data, options, plugins, ariaLabel } = snap.aqua;
  dlgChart = await makeChart(dlg.querySelector('.dlg-chart'), {
    type,
    ariaLabel,
    enlarge: false,
    plugins,
    data,
    // Larger type for the big view; everything else as on the page.
    options: deepMerge(options, { scales: { x: { ticks: { font: { size: 13 } } }, y: { ticks: { font: { size: 13 } } } } }),
  });
  // Closed before the chart finished building: don't leave it behind.
  if (cleaned && dlgChart) { dlgChart.destroy(); dlgChart = null; }
}

export function initChartDialog() {
  // Capture phase: snapshot before any bubbling handler can re-render the page.
  document.addEventListener('click', e => {
    const btn = e.target.closest?.('.chart-enlarge');
    if (btn) { e.preventDefault(); openFor(btn, snapshot(btn)); }
  }, true);
}
