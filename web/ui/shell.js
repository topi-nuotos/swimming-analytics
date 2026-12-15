// ── Shell behaviour: collapsible rail, rail tooltips, sub-tab indicator, motion ──
// Pure UI state. No data loading, no page rendering.

import { UI_STATE } from '../state.js';
import { t } from '../i18n.js';
import { initChartDialog } from './chartDialog.js';
import { safeAnimate, ENTER, POP, REDUCE_MOTION } from './motion.js';

const RAIL_KEY = 'aqua_rail_collapsed';
const NARROW = window.matchMedia('(max-width: 899px)');

// Page / sub-view enter: the region fades up, then KPI cards stagger in.
export function animatePageEnter(main) {
  if (!main) return;
  safeAnimate(main, ENTER, 220);
  main.querySelectorAll('.kpi-row > .kpi-card').forEach((el, i) => safeAnimate(el, ENTER, 220, 60 + i * 50));
}

// ── Collapsible rail ───────────────────────────────────────────────────────
const isCollapsed = () => NARROW.matches || UI_STATE.railCollapsed;

export function applyRail() {
  const shell = document.querySelector('.app-shell');
  if (!shell) return;
  const collapsed = isCollapsed();
  shell.classList.toggle('rail-collapsed', collapsed);
  const btn = document.getElementById('rail-toggle');
  if (btn) {
    const label = t(UI_STATE.railCollapsed ? 'navExpand' : 'navCollapse');
    btn.setAttribute('aria-expanded', String(!collapsed));
    btn.setAttribute('aria-label', label);
    btn.dataset.tip = label;
    const lab = btn.querySelector('.sidebar-label');
    if (lab) lab.textContent = label;
  }
  if (!collapsed) hideTip();
}

export function toggleRail() {
  if (NARROW.matches) return;
  UI_STATE.railCollapsed = !UI_STATE.railCollapsed;
  try { localStorage.setItem(RAIL_KEY, UI_STATE.railCollapsed ? '1' : '0'); } catch { /* private mode */ }
  applyRail();
  // Charts size to their container; let them catch up once the rail settles.
  setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
}

let tipEl = null;
function showTip(item) {
  if (!isCollapsed() || !item.dataset.tip) return;
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'rail-tip';
    tipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(tipEl);
  }
  tipEl.textContent = item.dataset.tip;
  tipEl.hidden = false;
  const r = item.getBoundingClientRect();
  tipEl.style.left = `${r.right + 10}px`;
  tipEl.style.top = `${r.top + r.height / 2 - tipEl.offsetHeight / 2}px`;
}
function hideTip() { if (tipEl) tipEl.hidden = true; }

const isTyping = el => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

// Pop a dropdown panel in when it first appears (not on every re-render while open).
const seenPanels = new WeakSet();
let openPanelIds = new Set();
export function animateNewPanels() {
  const now = new Set();
  document.querySelectorAll('.dropdown-panel').forEach(p => {
    if (getComputedStyle(p).display === 'none') return;
    now.add(p.id);
    if (!openPanelIds.has(p.id) && !seenPanels.has(p)) safeAnimate(p, POP, 160);
    seenPanels.add(p);
  });
  openPanelIds = now;
}

export function initShell() {
  initChartDialog();
  // Panels are (re)rendered by many handlers; watch the DOM once instead.
  new MutationObserver(() => {
    animateNewPanels();
    // Sub-tab strips rendered outside renderMain (e.g. Viestikone after its
    // data loads) still get their underline.
    if (document.querySelector('.subtabs:not(.has-ind) .subtab.active')) positionSubtabs(document);
  }).observe(document.getElementById('app'), { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  document.addEventListener('click', e => {
    if (e.target.closest('#rail-toggle')) toggleRail();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== '[' || e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTyping(e.target) || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    toggleRail();
  });
  document.addEventListener('mouseover', e => {
    const item = e.target.closest('.app-sidebar .sidebar-item');
    if (item) showTip(item); else hideTip();
  });
  document.addEventListener('focusin', e => {
    const item = e.target.closest?.('.app-sidebar .sidebar-item');
    if (item) showTip(item); else hideTip();
  });
  document.addEventListener('scroll', hideTip, true);
  NARROW.addEventListener('change', applyRail);
  window.addEventListener('resize', () => positionSubtabs(document));
}

// ── Sub-tab underline ──────────────────────────────────────────────────────
// Pages rebuild their sub-tab strip on every view change, so the indicator
// remembers where it was and slides from there to the new active tab.
let lastInd = null;
export function positionSubtabs(root) {
  (root || document).querySelectorAll('.subtabs').forEach(nav => {
    const active = nav.querySelector('.subtab.active');
    let ind = nav.querySelector('.subtab-ind');
    if (!active) { ind?.remove(); return; }
    if (!ind) {
      ind = document.createElement('span');
      ind.className = 'subtab-ind';
      ind.setAttribute('aria-hidden', 'true');
      nav.appendChild(ind);
    }
    nav.classList.add('has-ind');
    const x = active.offsetLeft, w = active.offsetWidth;
    const key = [...nav.querySelectorAll('.subtab')].map(b => b.textContent.trim()).join('|');
    if (lastInd && lastInd.key === key && lastInd.x !== x && !REDUCE_MOTION.matches && !document.hidden) {
      ind.style.transition = 'none';
      ind.style.width = `${lastInd.w}px`;
      ind.style.transform = `translateX(${lastInd.x}px)`;
      void ind.offsetWidth;
      ind.style.transition = '';
    }
    ind.style.width = `${w}px`;
    ind.style.transform = `translateX(${x}px)`;
    lastInd = { key, x, w };
  });
}
