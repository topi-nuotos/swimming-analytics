// ── UI shell components: header, tab nav, filter bar, swimmer rail ───────────
// Pure HTML-string builders. No data loading; read shared state + helpers.

import { t } from './i18n.js';
import { FILTERS, UI_STATE, DATA, SEURA_STATE, AGE_VIEW, getSelectedSwimmer } from './state.js';
import { isRealDataAvailable } from './dbwasm/duck.js';
import { PALETTE } from './charts/theme.js';
import { fmtRudolph, seasonLabel } from './format.js';
import { STROKES, STROKE_DISTANCES, STROKE_KEY_MAP, STROKE_LABEL_KEY, AGE_GROUPS, TAB_ICONS, validDistancesFor, validCoursesFor } from './constants.js';

export function renderHeader() {
  const swimmer  = getSelectedSwimmer();

  let swimPool = DATA.swimmerList;
  if (FILTERS.selectedClub !== 'all') {
    swimPool = swimPool.filter(s => s.club === FILTERS.selectedClub);
  }
  const swimQ = UI_STATE.swimSearch.trim();
  const swimFiltered = UI_STATE.swimDropdownOpen && swimQ.length >= 1
    ? swimPool.filter(s => s.name.toLowerCase().includes(swimQ.toLowerCase())).slice(0, 8)
    : [];

  // Ikäryhmävertailu (F) compares national birth-year cohorts and is not
  // club-scoped, so it has no club picker (like INFO).
  const showClubPicker  = FILTERS.activeTab !== 'INFO' && FILTERS.activeTab !== 'F';
  const showSwimSearch  = FILTERS.activeTab === 'C';

  // The page title + description live in the white context strip (left side),
  // not as an in-page header, so each page starts straight into its content.
  const stripT = (() => {
    switch (FILTERS.activeTab) {
      case 'C':    return { main: swimmer ? swimmer.name : t('pageTitle'),
                            sub:  swimmer ? `${swimmer.birth_year} · ${swimmer.club}` : t('blurb') };
      case 'B':    return { main: FILTERS.selectedClub !== 'all' ? FILTERS.selectedClub : t('tabB'), sub: t('blurbC') };
      case 'E':    return { main: FILTERS.selectedClub !== 'all' ? FILTERS.selectedClub : t('tabE'), sub: t('blurbC') };
      case 'A':    return { main: t('tabA'),      sub: t('blurbE') };
      case 'F':    return { main: t('tabFTitle'), sub: t('tabFBlurb') };
      case 'V':    return { main: FILTERS.selectedClub !== 'all' ? FILTERS.selectedClub : t('tabVTitle'), sub: t('tabVBlurb') };
      default:     return { main: t('infoTitle'), sub: t('infoBlurb') };
    }
  })();

  return `
    <header class="context-strip pagehead">
      <div class="pagehead-bg" aria-hidden="true">
        <svg class="pagehead-wave" viewBox="0 0 1200 72" preserveAspectRatio="none"><path d="M0 46 C 150 26, 300 66, 450 46 S 750 26, 900 46 S 1100 62, 1200 44 L1200 72 L0 72 Z" fill="currentColor"/></svg>
      </div>
      <div class="strip-title">
        <h1 class="strip-title-main">${stripT.main}</h1>
        <p class="strip-title-sub">${stripT.sub}</p>
      </div>
      <div class="header-spacer"></div>

      ${showClubPicker ? `
      <!-- Club picker — all tabs except INFO -->
      <div class="picker-wrap">
        <button class="club-select-btn${FILTERS.selectedClub !== 'all' ? ' active' : ''}" id="club-picker-btn"
          aria-expanded="${UI_STATE.clubDropdownOpen}"
          aria-haspopup="listbox">
          <span class="picker-text">${FILTERS.selectedClub === 'all' ? t('noClubSelected') : FILTERS.selectedClub}</span><svg class="picker-chev" aria-hidden="true" width="10" height="6" viewBox="0 0 10 6"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        </button>
        ${UI_STATE.clubDropdownOpen ? `
        <div id="club-dropdown" role="listbox" class="dropdown-panel dropdown-panel--right" style="min-width:220px">
          <div class="dropdown-search">
            <input id="club-search-input"
              aria-label="${t('searchClub')}"
              placeholder="${t('searchClub')}"
              value="${UI_STATE.clubSearch}"
              autocomplete="off"
              class="dropdown-search-input">
          </div>
          <button class="compare-option${FILTERS.selectedClub === 'all' ? ' active' : ''}" data-club="all">${t('allClubs')}</button>
          ${(() => {
            const q = UI_STATE.clubSearch.trim().toLowerCase();
            const list = q ? DATA.clubs.filter(c => c.toLowerCase().includes(q)) : DATA.clubs;
            return list.map(c => `<button class="compare-option${c === FILTERS.selectedClub ? ' active' : ''}" data-club="${c}">${c}</button>`).join('');
          })()}
        </div>
        ` : ''}
      </div>
      ` : ''}

      ${showSwimSearch ? `
      <!-- Swimmer picker — Tab C only -->
      <div class="picker-wrap">
        <button class="club-select-btn${FILTERS.swimmerId ? ' active' : ''}" id="swim-picker-btn"
          aria-expanded="${UI_STATE.swimDropdownOpen}"
          aria-haspopup="listbox">
          <span class="picker-text">${swimmer ? swimmer.name : t('selectSwimmer')}</span><svg class="picker-chev" aria-hidden="true" width="10" height="6" viewBox="0 0 10 6"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        </button>
        ${UI_STATE.swimDropdownOpen ? `
        <div id="swim-dropdown" role="listbox" class="dropdown-panel dropdown-panel--right" style="min-width:260px">
          <div class="dropdown-search">
            <input id="header-swimmer-search"
              aria-label="${t('swimmer')}"
              placeholder="${t('searchPlaceholder')}"
              value="${UI_STATE.swimSearch}"
              autocomplete="off"
              class="dropdown-search-input">
          </div>
          ${swimFiltered.map(s => `
            <button class="compare-option" data-pick-swimmer="${s.id}">${s.name}<span class="compare-option-meta">${s.birth_year} · ${s.club}</span></button>
          `).join('')}
        </div>
        ` : ''}
      </div>
      ` : ''}

      <div class="lang-toggle" role="group" aria-label="Kieli / Language">
        <button class="${FILTERS.lang === 'fi' ? 'active' : ''}" data-lang="fi" aria-pressed="${FILTERS.lang === 'fi'}" aria-label="Suomi">FI</button>
        <button class="${FILTERS.lang === 'en' ? 'active' : ''}" data-lang="en" aria-pressed="${FILTERS.lang === 'en'}" aria-label="English">EN</button>
      </div>

      ${isRealDataAvailable() ? `
        <button id="data-source-toggle" class="data-source-btn ${localStorage.getItem('aqua_data_source') === 'real' ? 'real' : 'mock'}" title="Vaihda datalähde / Switch data source">
          ${localStorage.getItem('aqua_data_source') === 'real' ? '⚡ Real' : '🔷 Mock'}
        </button>` : ''}
    </header>
  `;
}

// In-page sub-tab strip (V2) for pages that hold multiple views. Underlined
// active item. `attr` lets a page reuse its existing click contract (e.g.
// Kausitulokset's `data-rinview`) instead of the generic `data-subview`.
export function renderSubTabs(views, activeKey, attr = 'data-subview') {
  return `
    <nav class="subtabs" aria-label="Näkymät">
      ${views.map(v => `
        <button class="subtab ${v.key === activeKey ? 'active' : ''}" ${attr}="${v.key}" aria-current="${v.key === activeKey ? 'page' : 'false'}">${v.label}</button>
      `).join('')}
    </nav>`;
}

// Left navigation rail. Lists the six top-level pages in their existing order.
// Reuses the same `data-tab` click contract as the old top-tab strip.
export function renderSidebar() {
  const groups = [
    { key: 'navGroupClubs',    tabs: [['A', 'tabA'], ['B', 'tabB'], ['E', 'tabE']] },
    { key: 'navGroupSwimmers', tabs: [['C', 'tabC'], ['F', 'tabF']] },
    { key: 'navGroupTools',    tabs: [['V', 'tabV']] },
  ];
  const navItem = (id, key) => `
    <button class="sidebar-item ${FILTERS.activeTab === id ? 'active' : ''}" data-tab="${id}" data-tip="${t(key)}" aria-current="${FILTERS.activeTab === id ? 'page' : 'false'}">
      <span class="sidebar-icon">${TAB_ICONS[id] ?? ''}</span>
      <span class="sidebar-label">${t(key)}</span>
    </button>`;
  const collapsed = UI_STATE.railCollapsed;
  const toggleLabel = t(collapsed ? 'navExpand' : 'navCollapse');
  return `
    <div class="sidebar-head">
      <div class="logo-badge" aria-hidden="true">
        <svg width="20" height="14" viewBox="0 0 20 14" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M1 5c1.3-2.7 2.7-2.7 4 0s2.7 2.7 4 0 2.7-2.7 4 0 2.7 2.7 4 0" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M1 10c1.3-2.7 2.7-2.7 4 0s2.7 2.7 4 0 2.7-2.7 4 0 2.7 2.7 4 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.55"/>
        </svg>
      </div>
      <div class="logo-text">
        <span class="logo-name">Aqua Insights</span>
        <span class="logo-sub">Uimaseura-analytiikka</span>
      </div>
    </div>
    <nav class="sidebar-nav" aria-label="Päänavigaatio">
      ${groups.map(g => `
        <div class="sidebar-group" role="group" aria-label="${t(g.key)}">
          <div class="sidebar-group-label" aria-hidden="true">${t(g.key)}</div>
          ${g.tabs.map(([id, key]) => navItem(id, key)).join('')}
        </div>`).join('')}
    </nav>
    <div class="sidebar-spacer"></div>
    <nav class="sidebar-nav sidebar-nav-foot" aria-label="Lisätiedot">
      ${navItem('INFO', 'tabInfo')}
      <button class="sidebar-item sidebar-collapse" id="rail-toggle" data-tip="${toggleLabel}" aria-expanded="${!collapsed}" aria-controls="app-sidebar" aria-label="${toggleLabel}">
        <span class="sidebar-icon"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="14" height="12" rx="2"/><line x1="7" y1="3" x2="7" y2="15"/><path d="M12.5 7l-2 2 2 2"/></svg></span>
        <span class="sidebar-label">${toggleLabel}</span>
        <kbd class="sidebar-kbd" aria-hidden="true">[</kbd>
      </button>
    </nav>
  `;
}

export function renderFilterBar() {
  // Viestikone supplies its own page-local controls; the club picker lives in
  // the top context strip, so the global filter bar is suppressed entirely.
  if (FILTERS.activeTab === 'V') return '';
  const isTabB = FILTERS.activeTab === 'B';
  const isTabE = FILTERS.activeTab === 'E';
  const isKausiView = isTabE && UI_STATE.rinnakkaisView === 'kausitulokset';
  const isKilpailutView = isTabE && UI_STATE.rinnakkaisView === 'kilpailut';
  // Kausitulokset shows all filters by default (no "Lisää suodattimia" toggle).
  const alwaysAdvanced = isTabE;

  const strokes = [
    { key: 'free',   label: t('strokeFree')   },
    { key: 'back',   label: t('strokeBack')   },
    { key: 'breast', label: t('strokeBreast') },
    { key: 'fly',    label: t('strokeFly')    },
    { key: 'im',     label: t('strokeIM')     },
  ];
  const distances = [50, 100, 200, 400, 800, 1500];
  const now = new Date();
  // Season start years (1 Aug → 31 Jul): the latest season is the one currently underway.
  const currentSeason = now.getMonth() + 1 >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  const years = Array.from({ length: currentSeason - 2015 + 1 }, (_, i) => currentSeason - i);

  // Birth year dropdown label
  const byLabel = FILTERS.birthYears.length === 0
    ? t('all')
    : FILTERS.birthYears.slice().sort((a, b) => a - b).join(', ');

  // hasAdvanced: non-default state in the collapsible row (Y-axis now in row 1, not counted here)
  const hasAdvanced = FILTERS.gender !== 'all' || FILTERS.birthYears.length > 0 || FILTERS.xAxis !== 'age' || FILTERS.course !== 'all';

  return `
    <div class="filter-bar">

      <!-- Row 1: Year · [Stroke · Distance · Y-axis · Lisää] (hidden on Tab B; Year hidden on Tab C) -->
      <div class="filter-row">
        ${FILTERS.activeTab !== 'C' ? `
        <div class="filter-group">
          <span class="filter-label">${t('filterYear')}</span>
          <select id="filter-year-select" class="year-select">
            ${years.map(y => `<option value="${y}"${FILTERS.year === y ? ' selected' : ''}>${seasonLabel(y)}</option>`).join('')}
          </select>
        </div>
        ` : ''}
        ${!isTabB ? `
        ${isKilpailutView ? renderKilpailutContestFilter() : `
        <div class="filter-group">
          <span class="filter-label">${t('filterStroke')}</span>
          ${strokes.map(s => `
            <button class="chip ${FILTERS.stroke === s.key ? 'active' : ''}" data-stroke="${s.key}"${isKausiView ? ' disabled aria-disabled="true"' : ''}>${s.label}</button>
          `).join('')}
        </div>
        <div class="filter-group">
          <span class="filter-label">${t('filterDistance')}</span>
          ${distances.map(d => {
            const dis = isKausiView || !validDistancesFor(FILTERS.stroke).includes(d);
            return `<button class="chip ${FILTERS.distance === d ? 'active' : ''}" data-distance="${d}"${dis ? ' disabled aria-disabled="true"' : ''}>${d}m</button>`;
          }).join('')}
        </div>
        <div class="filter-group">
          <span class="filter-label" id="yaxis-label">${t('filterYAxis')}</span>
          <div class="seg" role="group" aria-labelledby="yaxis-label">
            <button class="${FILTERS.yAxis === 'time'    ? 'active' : ''}" data-yaxis="time">${t('timeAxis')}</button>
            <button class="${FILTERS.yAxis === 'points'  ? 'active' : ''}" data-yaxis="points">${t('points')}</button>
            <button class="${FILTERS.yAxis === 'suil'    ? 'active' : ''}" data-yaxis="suil">${t('ySuil')}</button>
            <button class="${FILTERS.yAxis === 'rudolph' ? 'active' : ''}" data-yaxis="rudolph">${t('yRudolph')}</button>
            ${isKausiView ? `<button class="${FILTERS.yAxis === 'kehitysindeksi' ? 'active' : ''}" data-yaxis="kehitysindeksi">${t('yDevIndex')}</button>` : ''}
          </div>
        </div>
        `}
        <div class="filter-spacer"></div>
        ${alwaysAdvanced ? '' : (() => {
          const label = FILTERS.showAdvancedFilters
            ? (FILTERS.lang === 'fi' ? 'Vähemmän ▴' : 'Fewer ▴')
            : (FILTERS.lang === 'fi' ? 'Lisää suodattimia ▾' : 'More filters ▾');
          return `<button class="chip chip-sm chip-advanced-toggle${hasAdvanced ? ' active' : ''}" data-toggle-advanced-filters aria-expanded="${FILTERS.showAdvancedFilters}" aria-label="${FILTERS.lang === 'fi' ? 'Näytä lisäsuodattimet' : 'Show advanced filters'}">${label}</button>`;
        })()}
        ` : ''}
      </div>

      ${!isTabB && (FILTERS.showAdvancedFilters || alwaysAdvanced) ? `
      <!-- Row 2: Birth year · Gender · Allas · X-axis (X-axis hidden on Tab E) -->
      <div class="filter-row">
        ${DATA.birthYears.length > 0 ? `
        <div class="filter-group">
          <span class="filter-label">${t('filterBirthYear')}</span>
          <span style="position:relative;display:inline-flex">
          <button class="club-select-btn${FILTERS.birthYears.length > 0 ? ' active' : ''}" id="by-picker-btn" aria-expanded="${UI_STATE.birthYearDropdownOpen}" aria-haspopup="listbox" style="min-width:200px">${byLabel}<svg class="picker-chev" aria-hidden="true" width="10" height="6" viewBox="0 0 10 6"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
          <div id="by-dropdown" role="listbox" aria-label="${t('filterBirthYear')}" aria-multiselectable="true" style="display:${UI_STATE.birthYearDropdownOpen ? 'block' : 'none'};min-width:160px;max-height:280px" class="dropdown-panel">
            ${FILTERS.birthYears.length > 0 ? `<button class="compare-option" data-by-clear="1" style="display:block;width:100%;text-align:left;background:none;border:none;border-bottom:1px solid var(--line-soft);color:var(--muted);font-size:11px;padding:5px 10px;cursor:pointer">${FILTERS.lang === 'fi' ? 'Tyhjennä valinta' : 'Clear selection'}</button>` : ''}
            ${DATA.birthYears.map(y => {
              const sel = FILTERS.birthYears.includes(y);
              const dot = `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${sel ? 'var(--accent)' : 'var(--line)'};flex-shrink:0"></span>`;
              return `<button class="compare-option${sel ? ' active' : ''}" data-birthyear="${y}" role="option" aria-selected="${sel}" style="display:flex;width:100%;text-align:left;background:none;border:none;align-items:center;gap:8px;font-family:inherit">${dot}${y}</button>`;
            }).join('')}
          </div>
          </span>
        </div>
        ` : ''}
        ${FILTERS.activeTab !== 'C' ? `
        <div class="filter-group">
          <span class="filter-label" id="gender-label">${t('filterGender')}</span>
          <div class="seg" role="group" aria-labelledby="gender-label">
            <button class="${FILTERS.gender === 'all' ? 'active' : ''}" data-gender="all">${t('all')}</button>
            <button class="${FILTERS.gender === 'f'   ? 'active' : ''}" data-gender="f">${t('f')}</button>
            <button class="${FILTERS.gender === 'm'   ? 'active' : ''}" data-gender="m">${t('m')}</button>
          </div>
        </div>
        ` : ''}
        <div class="filter-group">
          <span class="filter-label">${t('filterCourse')}</span>
          <div class="seg">
            <button class="${FILTERS.course === 'all' ? 'active' : ''}" data-course="all">${t('all')}</button>
            <button class="${FILTERS.course === '25m' ? 'active' : ''}" data-course="25m">25m</button>
            <button class="${FILTERS.course === '50m' ? 'active' : ''}" data-course="50m"${!validCoursesFor(FILTERS.stroke, FILTERS.distance).includes('50m') ? ' disabled aria-disabled="true"' : ''}>50m</button>
          </div>
        </div>
        ${!isTabE ? `
        <div class="filter-group">
          <span class="filter-label" id="xaxis-label">${t('filterAxis')}</span>
          <div class="seg" role="group" aria-labelledby="xaxis-label">
            <button class="${FILTERS.xAxis === 'age'  ? 'active' : ''}" data-xaxis="age">${t('age')}</button>
            <button class="${FILTERS.xAxis === 'year' ? 'active' : ''}" data-xaxis="year">${t('year')}</button>
          </div>
        </div>
        ` : ''}
      </div>
      ` : ''}

    </div>
  `;
}

// Kilpailut Contest (Kilpailu) multi-select. Shown only on the Kilpailut view.
// Options come from the competitions in the currently loaded result set
// (DATA.kilpailutContestList); an empty selection means "all competitions".
function escKil(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function renderKilpailutContestFilter() {
  const contests = DATA.kilpailutContestList || [];
  const sel = UI_STATE.kilpailutContests || [];
  const label = sel.length === 0
    ? t('kilpailutAll')
    : (sel.length === 1
        ? (contests.find(c => c.id === sel[0])?.name || String(sel[0]))
        : `${sel.length} ${FILTERS.lang === 'fi' ? 'valittu' : 'selected'}`);
  return `
    <div class="filter-group">
      <span class="filter-label">${t('kilpailutFilter')}</span>
      <span style="position:relative;display:inline-flex">
      <button class="club-select-btn${sel.length > 0 ? ' active' : ''}" id="kilpailut-picker-btn" aria-expanded="${UI_STATE.kilpailutDropdownOpen}" aria-haspopup="listbox" style="min-width:200px;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escKil(label)}<svg class="picker-chev" aria-hidden="true" width="10" height="6" viewBox="0 0 10 6"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
      <div id="kilpailut-dropdown" role="listbox" aria-label="${t('kilpailutFilter')}" aria-multiselectable="true" style="display:${UI_STATE.kilpailutDropdownOpen ? 'block' : 'none'};min-width:240px;max-width:320px;max-height:300px" class="dropdown-panel">
        ${contests.length === 0 ? `<div style="padding:8px 10px;color:var(--muted-2);font-size:12px">${t('noResults')}</div>` : ''}
        ${sel.length > 0 ? `<button class="compare-option" data-contest-clear="1" style="display:block;width:100%;text-align:left;background:none;border:none;border-bottom:1px solid var(--line-soft);color:var(--muted);font-size:11px;padding:5px 10px;cursor:pointer">${t('kilpailutAll')}</button>` : ''}
        ${contests.map(c => {
          const on = sel.includes(c.id);
          const dot = `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${on ? 'var(--accent)' : 'var(--line)'};flex-shrink:0"></span>`;
          return `<button class="compare-option${on ? ' active' : ''}" data-contest="${escKil(c.id)}" role="option" aria-selected="${on}" style="display:flex;width:100%;text-align:left;background:none;border:none;align-items:center;gap:8px;font-family:inherit;padding:5px 10px;font-size:12px">${dot}<span style="flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escKil(c.name)}</span></button>`;
        }).join('')}
      </div>
      </span>
    </div>`;
}

// Comparison search results only. Rendered into the #compare-results container
// so typing updates just this list — not the whole rail (swimmer info, best
// events, actions) — keeping the input focused and the rest of the page still.
export function renderCompareDropdown() {
  const compareQ = FILTERS.compareSearch.toLowerCase().trim();
  if (compareQ.length < 2) return '';
  const filtered = DATA.swimmerList
    .filter(s => s.id !== FILTERS.swimmerId)
    .filter(s => !FILTERS.compareSwimmers.includes(s.id))
    .filter(s => s.name.toLowerCase().includes(compareQ))
    .slice(0, 8);
  if (!filtered.length) return '';
  return `<div class="compare-dropdown">
    ${filtered.map(s => `
      <div class="compare-option" data-add-compare="${s.id}" data-compare-name="${s.name}">
        ${s.name}
        <span class="compare-option-meta">${s.birth_year} · ${s.club}</span>
      </div>
    `).join('')}
  </div>`;
}

// Comparison chips + search input + results. Rendered into #compare-section so
// adding/removing a comparison swimmer updates just this block (and the chart),
// not the whole rail. The input is recreated here, which is fine: add/remove are
// click actions, not keystrokes.
export function renderCompareSection() {
  const chips = FILTERS.compareSwimmers.map((cid, i) => {
    const info = DATA.compareInfo[cid];
    const name = info?.name || String(cid);
    return `
      <span class="compare-chip">
        <span class="compare-chip-dot" style="background:${PALETTE[(i + 1) % PALETTE.length]}"></span>
        ${name}
        <button class="compare-chip-remove" data-remove-compare="${cid}" title="Remove">×</button>
      </span>`;
  }).join('');
  return `
    <div class="compare-chips">${chips}</div>
    <div class="compare-input-wrap" style="margin-top:6px">
      <input class="compare-input" id="compare-search"
        placeholder="${t('searchPlaceholder')}"
        value="${FILTERS.compareSearch}"
        autocomplete="off">
      <div id="compare-results">${renderCompareDropdown()}</div>
    </div>`;
}

export function renderSwimmerRail(dbReady) {
  const swimmer = getSelectedSwimmer();

  // Best events display depends on current Y mode
  const bestEventsHtml = DATA.bestEvents.length > 0
    ? DATA.bestEvents.map(e => {
        let ptsDisplay, subDisplay;
        if (FILTERS.yAxis === 'time') {
          ptsDisplay = e.time;
          subDisplay = '';
        } else if (FILTERS.yAxis === 'rudolph') {
          ptsDisplay = fmtRudolph(e.rudolphPts);
          subDisplay = `<span class="best-time">${e.time}</span>`;
        } else if (FILTERS.yAxis === 'suil') {
          ptsDisplay = e.suilPts > 0 ? e.suilPts.toFixed(1) : '—';
          subDisplay = `<span class="best-time">${e.time}</span>`;
        } else {
          ptsDisplay = e.aquaPts;
          subDisplay = `<span class="best-time">${e.time}</span>`;
        }
        return `
          <div class="best-event-row">
            <span>${e.event}</span>
            <span>
              <span class="best-pts">${ptsDisplay}</span>
              ${subDisplay}
            </span>
          </div>
        `;
      }).join('')
    : `<div class="swimmer-meta">${swimmer ? t('noResults') : '–'}</div>`;

  return `
    <div class="swimmer-rail card">

      <!-- Selected swimmer info -->
      <div class="rail-section" style="margin-top:0">
        ${swimmer ? `
          <div class="swimmer-name">${swimmer.name}</div>
          <div class="swimmer-meta">
            ${swimmer.birth_year} ·
            ${swimmer.gender === 'Man' ? t('m') : t('f')} ·
            ${swimmer.club}
          </div>
        ` : `
          <div class="swimmer-meta">${dbReady ? t('selectSwimmer') : t('loading')}</div>
        `}
      </div>

      <!-- Best events -->
      <div class="rail-section">
        <h2 class="rail-h3">${t('bestEvents')}</h2>
        ${bestEventsHtml}
      </div>

      <!-- Comparison picker — searches ALL swimmers regardless of selected club -->
      <div class="rail-section">
        <h2 class="rail-h3">${t('compareTo')}</h2>
        <div id="compare-section">${renderCompareSection()}</div>
      </div>

      <!-- Actions -->
      <div class="rail-section">
        <h2 class="rail-h3">${t('actions')}</h2>
        <button class="action-btn">${t('exportPdf')}</button>
        <button class="action-btn">${t('share')}</button>
      </div>

    </div>
  `;
}
