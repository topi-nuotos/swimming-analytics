// ── Viestikone (Tab V) view ──────────────────────────────────────────────────
// Relay builder. Two sub-views: Osallistujat (participant selection) and
// Joukkueet (team builder). One query per club (queryRelayCandidates) is cached
// in DATA.relayRows; all optimisation runs client-side in web/relay.js. Only the
// #viesti-body region is re-rendered on interaction — the shell and filter bar
// stay put.

import { t } from '../i18n.js';
import { FILTERS, DATA, RUNTIME, VIESTI_STATE as V, makeViestiTeams } from '../state.js';
import { AGE_GROUPS } from '../constants.js';
import { formatSeconds, formatDate } from '../format.js';
import { scmToLcmOffset, queryRelayCandidates } from '../dbwasm/queries.js';
import { renderSubTabs } from '../components.js';
import { RELAY_DEFS, MAX_TEAMS, buildSwimmers, buildTeams, swapCandidates } from '../relay.js';

const LETTERS = 'ABCDEFGHIJ';
const OFFSET = (stroke, distance) => scmToLcmOffset(stroke, distance);

// Age year for age-group cutoffs: the current season's end (spring) year,
// which for the ongoing season equals this calendar year.
function ageYearNow() {
  const d = new Date();
  const seasonStart = d.getMonth() + 1 >= 8 ? d.getFullYear() : d.getFullYear() - 1;
  return Math.min(seasonStart + 1, d.getFullYear());
}

// Per-team age-group options reuse the AGE_GROUPS bands that have an upper
// bound, presented as a "≤ maxAge" cutoff (value = maxAge).
function ageOptions() {
  const bands = AGE_GROUPS.filter(g => g.maxAge != null).sort((a, b) => a.maxAge - b.maxAge);
  return [{ value: '', label: t('viestiAgeAll') }].concat(
    bands.map(g => ({ value: g.maxAge, label: `${FILTERS.lang === 'fi' ? g.fi : g.en} (≤${g.maxAge})` })));
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function legLabel(stroke, i, isFree) {
  if (isFree) return `${t('viestiLegFree')} ${i + 1}`;
  return { backstroke: t('viestiStrokeBack'), breaststroke: t('viestiStrokeBreast'), butterfly: t('viestiStrokeFly'), freestyle: t('viestiStrokeFree') }[stroke];
}

// Ensure the per-team config array matches the requested team count.
function syncTeams() {
  if (V.teams.length !== V.teamCount) {
    const next = makeViestiTeams(V.teamCount);
    for (let i = 0; i < Math.min(next.length, V.teams.length); i++) next[i] = V.teams[i];
    V.teams = next;
  }
}

function resetTeams() { V.teams = makeViestiTeams(V.teamCount); V.swap = null; }
function resetBelow(t0) { for (let i = t0 + 1; i < V.teams.length; i++) { V.teams[i].sel = 0; V.teams[i].ovr = {}; } }

// All club swimmers with at least one candidate time in the active basis.
// Used to build teams (times depend on season vs all-time).
function allSwimmers() {
  return buildSwimmers(DATA.relayRows, { basis: V.basis, targetCourse: V.course, offset: OFFSET });
}

// The participant universe for Osallistujat — basis-INDEPENDENT (every swimmer
// with any time in their history). Participation is "who's at the meet", so it
// must not change when the Ajat (season/all-time) time basis is toggled.
function rosterUniverse() {
  return buildSwimmers(DATA.relayRows, { basis: 'all', targetCourse: V.course, offset: OFFSET });
}

// Untouched roster (null) = every swimmer, except that swimmers marked inactive
// on Tempus Open start unticked (they only show up under Kaikki / All).
function defaultIn(id) { const info = activeInfo(); return info.mode !== 'tempus' || info.set.has(id); }
function rosterHas(id) { return V.roster == null ? defaultIn(id) : V.roster.has(id); }

// A swimmer matches the active series (Miehet → M, Naiset → W, Sekaviesti → both).
function matchesSeries(s) { return V.series === 'X' || s.gender === V.series; }

// "Active" = the swimmer's Tempus Open status (`is_active`, synced by the
// backend). When the club has no status data at all (data from before the sync
// existed), fall back to "raced this season" (has any current-season time).
// Memoised per loaded club; independent of the season/all-time display basis.
let _activeCache = { club: null, set: null, mode: 'season', syncedAt: null };
function activeInfo() {
  if (_activeCache.club !== V.loadedClub) {
    const hasStatus = DATA.relayRows.some(r => r.is_active != null);
    const s = new Set();
    let syncedAt = null;
    for (const r of DATA.relayRows) {
      if (hasStatus ? r.is_active === true : r.season_seconds != null) s.add(r.id);
      if (r.status_synced_at && (!syncedAt || r.status_synced_at > syncedAt)) syncedAt = r.status_synced_at;
    }
    _activeCache = { club: V.loadedClub, set: s, mode: hasStatus ? 'tempus' : 'season', syncedAt };
  }
  return _activeCache;
}
function activeSet() { return activeInfo().set; }
function passesActive(s) { return !V.activeOnly || activeSet().has(s.id); }

// Swimmers shown on Osallistujat: everyone in the active series (roster state
// is the checkbox, not a visibility filter), optionally active-only. Drawn from
// the basis-independent universe so selections survive an Ajat change.
function seriesSwimmers() { return rosterUniverse().filter(s => matchesSeries(s) && passesActive(s)); }

// Swimmers that feed the optimizer: participants (checked) in the series.
function seriesPool(swimmers) {
  return swimmers.filter(s => rosterHas(s.id) && matchesSeries(s) && passesActive(s));
}

// ── Rendering ────────────────────────────────────────────────────────────────

export function renderViestikone() {
  return `<div class="page-wrap viesti-page" id="main-content">
      <div id="viesti-panel">${renderViestiPanel()}</div>
    </div>`;
}

// The whole interactive panel — controls, sub-tabs, and body — is re-rendered
// as one unit so the segmented control (Sarja/Allas/Ajat) and sub-tab active
// states update on click, not just the body beneath them.
function renderViestiPanel() {
  if (FILTERS.selectedClub === 'all') return `<div class="viesti-empty">${t('viestiPickClub')}</div>`;
  const views = [
    { key: 'osallistujat', label: t('viestiSubParticipants') },
    { key: 'joukkueet',    label: t('viestiSubTeams') },
  ];
  const sub = views.some(v => v.key === V.subView) ? V.subView : 'osallistujat';
  return `
    ${renderViestiControls()}
    ${renderSubTabs(views, sub, 'data-viesti-sub')}
    <div id="viesti-body">${renderViestiBody()}</div>`;
}

function renderViestiControls() {
  if (FILTERS.selectedClub === 'all') return '';
  const relays = [
    { key: 'fr50',   label: '4 × 50 m ' + t('viestiStrokeFree').toLowerCase() },
    { key: 'fr100',  label: '4 × 100 m ' + t('viestiStrokeFree').toLowerCase() },
    { key: 'med50',  label: '4 × 50 m ' + t('strokeIM').toLowerCase() },
    { key: 'med100', label: '4 × 100 m ' + t('strokeIM').toLowerCase() },
  ];
  const seg = (attr, cur, opts) => `<div class="seg" role="group">${opts.map(o =>
    `<button class="${cur === o.v ? 'active' : ''}" ${attr}="${o.v}">${o.label}</button>`).join('')}</div>`;
  return `
    <div class="filter-bar viesti-controls">
      <div class="filter-row">
        <div class="filter-group">
          <span class="filter-label">${t('viestiRelay')}</span>
          <select class="year-select" data-viesti-relay>
            ${relays.map(r => `<option value="${r.key}"${V.relay === r.key ? ' selected' : ''}>${r.label}</option>`).join('')}
          </select>
        </div>
        <div class="filter-group">
          <span class="filter-label">${t('viestiCourse')}</span>
          ${seg('data-viesti-course', V.course, [{ v: '25m', label: '25 m' }, { v: '50m', label: '50 m' }])}
        </div>
        <div class="filter-group">
          <span class="filter-label">${t('viestiSeries')}</span>
          ${seg('data-viesti-series', V.series, [{ v: 'M', label: t('viestiSeriesMen') }, { v: 'W', label: t('viestiSeriesWomen') }, { v: 'X', label: t('viestiSeriesMixed') }])}
        </div>
        <div class="filter-group">
          <span class="filter-label">${t('viestiSwimmers')}${activeHelpMark()}</span>
          ${seg('data-viesti-active-set', V.activeOnly ? 'active' : 'all', [{ v: 'all', label: t('all') }, { v: 'active', label: t('viestiActive') }])}
        </div>
        <div class="filter-group">
          <span class="filter-label">${t('viestiBasis')}</span>
          ${seg('data-viesti-basis', V.basis, [{ v: 'season', label: t('viestiBasisSeason') }, { v: 'all', label: t('viestiBasisAll') }])}
        </div>
        <div class="filter-group">
          <span class="filter-label">${t('viestiTeamCount')}</span>
          <select class="year-select" data-viesti-count>
            ${Array.from({ length: MAX_TEAMS }, (_, i) => i + 1).map(n => `<option value="${n}"${V.teamCount === n ? ' selected' : ''}>${n}</option>`).join('')}
          </select>
        </div>
      </div>
    </div>`;
}

function renderViestiBody() {
  if (FILTERS.selectedClub === 'all') return `<div class="viesti-empty">${t('viestiPickClub')}</div>`;
  if (!RUNTIME.dbReady || (V.loadedClub !== FILTERS.selectedClub)) return `<div class="viesti-empty">${t('viestiLoading')}</div>`;
  return V.subView === 'joukkueet' ? renderTeamsView() : renderParticipantsView();
}

// The AGE_GROUPS band a birth year falls into for the current season, or null.
function ageGroupOf(born) {
  const age = ageYearNow() - born;
  return AGE_GROUPS.find(g => (g.minAge == null || age >= g.minAge) && (g.maxAge == null || age <= g.maxAge)) || null;
}

const CHECK_SVG = '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6.5 5 9.5 10 3"/></svg>';
const DASH_SVG  = '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2.5 6h7"/></svg>';

// Tri-state select-all box for a group header. state: 'all' | 'some' | 'none'.
function groupCheckHtml(state) {
  const cls = state === 'all' ? ' checkbox-on' : state === 'some' ? ' checkbox-partial' : '';
  const inner = state === 'all' ? CHECK_SVG : state === 'some' ? DASH_SVG : '';
  return `<span class="viesti-check${cls}" aria-hidden="true">${inner}</span>`;
}
function groupState(members) {
  const sel = members.filter(s => rosterHas(s.id)).length;
  return sel === 0 ? 'none' : sel === members.length ? 'all' : 'some';
}

// "ei aktiivinen" tag, only when inactive swimmers are visible (Kaikki) and
// the status comes from Tempus Open (the season fallback is too rough to label).
function inactiveTag(s) {
  if (V.activeOnly) return '';
  const info = activeInfo();
  if (info.mode !== 'tempus' || info.set.has(s.id)) return '';
  return `<span class="viesti-inactive-tag">${t('viestiInactiveTag')}</span>`;
}

// ⓘ on the Uimarit filter: where "active" comes from, and how fresh it is.
function activeHelpMark() {
  const info = activeInfo();
  const txt = info.mode === 'tempus'
    ? t('viestiActiveHelpTempus').replace('{date}', info.syncedAt ? formatDate(info.syncedAt) : '–')
    : t('viestiActiveHelpSeason');
  const a = esc(txt);
  return `<span class="help-mark" tabindex="0" role="img" title="${a}" aria-label="${a}">ⓘ</span>`;
}

function partRowHtml(s) {
  const on = rosterHas(s.id);
  return `<button class="viesti-part-row${on ? ' on' : ''}" data-viesti-participant="${s.id}" role="checkbox" aria-checked="${on}">
      <span class="viesti-check" aria-hidden="true">${on ? CHECK_SVG : ''}</span>
      <span class="viesti-part-name">${esc(s.name)}</span>
      ${inactiveTag(s)}
      <span class="viesti-part-meta">${s.born}</span>
    </button>`;
}

// The age-group key stored in a data attribute ('null' sentinel for the
// no-band "Muut" group, which has key === null).
function ageKeyAttr(g) { return g ? g.key : 'null'; }

// Gender sub-sections within one age group's swimmer list. Miehet/Naiset series
// yield a single gender sub-section; Sekaviesti yields both. Each header is a
// tri-state toggle that selects/deselects everyone in that gender+age group.
function genderSectionsHtml(list, ageAttr) {
  const genders = V.series === 'M' ? ['M'] : V.series === 'W' ? ['W'] : ['M', 'W'];
  const genderLabel = gd => gd === 'M' ? t('viestiSeriesMen') : t('viestiSeriesWomen');
  return genders.map(gd => {
    const members = list.filter(s => s.gender === gd);
    if (!members.length) return '';
    const sel = members.filter(s => rosterHas(s.id)).length;
    return `<div class="viesti-group">
      <button class="viesti-group-head" data-viesti-group-age="${ageAttr}" data-viesti-group-gender="${gd}" aria-label="${t('viestiSelectAll')} — ${genderLabel(gd)}">${groupCheckHtml(groupState(members))}${genderLabel(gd)}<span class="viesti-group-count">${sel}/${members.length}</span></button>
      <div class="viesti-part-list">${members.map(partRowHtml).join('')}</div>
    </div>`;
  }).join('');
}

function renderParticipantsView() {
  const swimmers = seriesSwimmers().sort((a, b) => a.name.localeCompare(b.name, 'fi'));
  const q = V.rosterSearch.trim().toLowerCase();
  const shown = q ? swimmers.filter(s => s.name.toLowerCase().includes(q)) : swimmers;
  const total = swimmers.length;
  const selected = swimmers.filter(s => rosterHas(s.id)).length;

  // Two-level grouping: age group → gender. Each age-group header is a tri-state
  // toggle that selects/deselects everyone in the group (all genders).
  const ageLabel = g => g ? (FILTERS.lang === 'fi' ? g.fi : g.en) : (FILTERS.lang === 'fi' ? 'Muut' : 'Other');
  const ageHtml = [...AGE_GROUPS, null].map(g => {
    const key = g ? g.key : null;
    const members = shown.filter(s => (ageGroupOf(s.born)?.key ?? null) === key);
    if (!members.length) return '';
    const sel = members.filter(s => rosterHas(s.id)).length;
    const attr = ageKeyAttr(g);
    const exp = V.expanded.has(attr) || q.length > 0;   // a search reveals matches
    return `<div class="viesti-agesec">
      <div class="viesti-agesec-head">
        <button class="viesti-checkbtn" data-viesti-group-age="${attr}" aria-label="${t('viestiSelectAll')} — ${ageLabel(g)}">${groupCheckHtml(groupState(members))}</button>
        <button class="viesti-collapsebtn" data-viesti-toggle-age="${attr}" aria-expanded="${exp}"><span class="viesti-chev">${exp ? '▾' : '▸'}</span>${ageLabel(g)}<span class="viesti-group-count">${sel}/${members.length}</span></button>
      </div>
      ${exp ? genderSectionsHtml(members, attr) : ''}
    </div>`;
  }).join('');

  return `
    <div class="card viesti-roster">
      <div class="viesti-roster-head">
        <div class="viesti-roster-count">${selected} / ${total} ${t('viestiParticipants')}</div>
        <div class="viesti-roster-actions">
          <button class="chip chip-sm" data-viesti-select-all>${t('viestiSelectAll')}</button>
          <button class="chip chip-sm" data-viesti-clear>${t('viestiClear')}</button>
        </div>
      </div>
      <input class="viesti-roster-search" id="viesti-roster-search" placeholder="${t('viestiRosterSearch')}" value="${esc(V.rosterSearch)}" autocomplete="off">
      ${ageHtml || `<div class="viesti-empty">${t('noResults')}</div>`}
    </div>`;
}

function renderTeamsView() {
  syncTeams();
  const swimmers = allSwimmers();
  const pool = seriesPool(swimmers);
  const def = RELAY_DEFS[V.relay];
  const ageYear = ageYearNow();
  const cfg = { def, series: V.series, ageYear, teamCount: V.teamCount, teams: V.teams };
  const teams = buildTeams(pool, cfg);

  const selectedCount = pool.length;
  if (selectedCount === 0) return `<div class="viesti-empty">${t('viestiNoParticipants')}</div>`;

  const linkBack = `<button class="viesti-count-link" data-viesti-sub="osallistujat">${selectedCount} ${t('viestiParticipants')}</button>`;
  const teamsHtml = teams.map((tm, ti) => renderTeam(tm, ti, def)).join('');
  // Page-level "not available" chips list swimmers excluded via ✕. Only shown
  // when a handful are excluded (the ✕-during-team-building flow) — a curated
  // small squad picked on the Osallistujat tab would otherwise flood the row.
  const excluded = V.roster == null ? [] : rosterUniverse().filter(s => matchesSeries(s) && passesActive(s) && !V.roster.has(s.id));
  const exHtml = (excluded.length > 0 && excluded.length <= 15)
    ? `<div class="viesti-excluded"><span class="viesti-chip-label">${t('viestiExcludedLabel')}</span>${
        excluded.map(s => `<button class="viesti-chip" data-viesti-restore-exclude="${s.id}">${esc(s.name)} ✕</button>`).join('')}</div>`
    : '';
  const ageToggle = `<button class="chip chip-sm${V.showAge ? ' active' : ''}" data-viesti-age-toggle aria-pressed="${V.showAge}">${t('viestiCombinedAge')}</button>`;
  return `
    <div class="viesti-teams-head"><div class="viesti-teams-actions">${linkBack}${ageToggle}</div><span class="viesti-note">${t('viestiNoRelayNote')}</span></div>
    ${exHtml}
    ${teamsHtml}`;
}

// Explain why a team could not be formed, with an actionable hint. `pool` is
// the swimmers available to this team (post age/ban/higher-team filters).
function cannotHints(pool, def) {
  const keys = [...new Set(def.legs.map(st => `${st}_${def.distance}`))];
  const usable = pool.filter(p => keys.some(k => p.times[k]));
  const parts = [];
  if (V.series === 'X') {
    const m = usable.filter(p => p.gender === 'M').length;
    const w = usable.filter(p => p.gender === 'W').length;
    parts.push(`<div class="viesti-cannot-hint">${t('viestiMixedRule')} — ${m} ${t('viestiSeriesMen')} / ${w} ${t('viestiSeriesWomen')}</div>`);
  }
  if (V.basis === 'season') parts.push(`<button class="viesti-chip" data-viesti-basis="all">${t('viestiTryAllTime')}</button>`);
  return parts.length ? `<div class="viesti-cannot-hints">${parts.join('')}</div>` : '';
}

function renderTeam(tm, ti, def) {
  const isFree = !def.medley;
  const bans = [...(V.teams[ti].ban || [])];
  const banChips = bans.length
    ? `<span class="viesti-chip-label">${t('viestiBannedLabel')}</span>` + bans.map(id => {
        const nm = nameOf(id); return `<button class="viesti-chip" data-viesti-unban="${ti}" data-id="${id}">${esc(nm)} ✕</button>`;
      }).join('')
    : '';
  const ageSel = `<label class="viesti-age"><span>${t('viestiAgeGroup')}</span><select data-viesti-age="${ti}">${
    ageOptions().map(o => `<option value="${o.value}"${String(V.teams[ti].maxAge ?? '') === String(o.value) ? ' selected' : ''}>${o.label}</option>`).join('')}</select></label>`;

  if (tm.empty) {
    return `<div class="viesti-team">
      <div class="viesti-team-head"><span class="viesti-team-name">${t('viestiTeam')} ${LETTERS[ti]}</span>${ageSel}${banChips}</div>
      <div class="card viesti-cannot">${t('viestiCannotForm')}${cannotHints(tm.pool, def)}</div>
    </div>`;
  }

  const base = tm.ls[0].total;
  const ov = tm.chosen.ovCount > 0;
  const restore = ov ? `<button class="viesti-chip" data-viesti-restore="${ti}">${t('viestiRestore')}</button>` : '';
  const totalStr = (tm.chosen.hasEst ? '~' : '') + formatSeconds(tm.chosen.total);
  const combinedAge = tm.chosen.sw.reduce((a, s) => a + (ageYearNow() - s.born), 0);
  const ageBadge = V.showAge ? `<span class="viesti-team-age">${t('viestiCombinedAge')} ${combinedAge}</span>` : '';

  const cards = tm.ls.map((L, i) => {
    const on = i === tm.sel;
    const view = on ? tm.chosen : L;
    let label;
    if (on && ov) label = t('viestiEdited');
    else if (i === 0) label = t('viestiBestLineup');
    else label = '+' + (L.total - base).toFixed(2) + ' s';
    const legs = view.sw.map((sw, li) => renderLeg(sw, view.legs[li], def.legs[li], li, isFree, on, ti)).join('');
    const cardTotal = (on && tm.chosen.hasEst ? '~' : '') + formatSeconds(view.total);
    return `<div class="viesti-card${on ? ' on' : ''}" data-viesti-variant="${ti}" data-i="${i}" role="button" aria-pressed="${on}">
      <div class="viesti-card-head"><span class="viesti-card-label${on ? ' on' : ''}">${label}</span><span class="viesti-card-total time-val">${cardTotal}</span></div>
      ${legs}
    </div>`;
  }).join('');

  return `<div class="viesti-team">
    <div class="viesti-team-head">
      <span class="viesti-team-name">${t('viestiTeam')} ${LETTERS[ti]}</span>
      <span class="viesti-team-total time-val">${totalStr}</span>
      <span class="viesti-team-total-label">${t('viestiTotal')}</span>
      ${ageBadge}${ageSel}${restore}${banChips}
    </div>
    <div class="viesti-cards">${cards}</div>
  </div>`;
}

function renderLeg(sw, c, stroke, li, isFree, editable, ti) {
  const swapOpen = editable && V.swap && V.swap.t === ti && V.swap.l === li;
  const ctrls = editable ? `<span class="viesti-leg-ctrls">
      <button class="viesti-ic" data-viesti-swap="${ti}" data-l="${li}" title="${t('viestiSwapTitle')}" aria-label="${t('viestiSwapTitle')}"><svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h8M8 2l2 2-2 2M12 10H4M6 8l-2 2 2 2"/></svg></button>
      <button class="viesti-ic" data-viesti-ban="${ti}" data-id="${sw.id}" title="${t('viestiBanTitle')}" aria-label="${t('viestiBanTitle')}"><svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2v8M4 7l3 3 3-3"/></svg></button>
      <button class="viesti-ic viesti-ic-x" data-viesti-exclude="${sw.id}" title="${t('viestiExcludeTitle')}" aria-label="${t('viestiExcludeTitle')}"><svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l8 8M11 3l-8 8"/></svg></button>
    </span>` : '';
  const conv = c.converted ? `<span class="viesti-conv" title="${FILTERS.lang === 'fi' ? 'eri altaasta, muunnettu' : 'converted from other pool'}">*</span>` : '';
  const genderMark = V.series === 'X' ? ` <span class="viesti-gb">${sw.gender === 'M' ? t('viestiSeriesMen').slice(0, 1) : t('viestiSeriesWomen').slice(0, 1)}</span>` : '';
  const timeStr = (c.est ? '~' : '') + formatSeconds(c.sec);
  const estBadge = c.est ? ` <span class="viesti-est">${t('viestiEstimate')}</span>` : '';
  const src = (c.est && c.src) ? ` · ${c.src.distance} m ${formatSeconds(c.src.sec)}` : '';
  const meta = `<span class="viesti-leg-meta"><span class="time-val">${timeStr}</span>${estBadge}${conv} · ${formatDate(c.date)} · <span class="pool-badge">${c.course}</span>${src}</span>`;

  let picker = '';
  if (swapOpen) picker = `<div class="viesti-pick" id="viesti-pick">${renderPicker(ti, li)}</div>`;
  return `<div class="viesti-leg">
    <div class="viesti-leg-top"><span class="viesti-leg-label">${legLabel(stroke, li, isFree)}</span>${ctrls}</div>
    <div class="viesti-leg-name">${esc(sw.name)} <span class="viesti-born">${sw.born}</span>${genderMark}</div>
    ${meta}${picker}</div>`;
}

function renderPicker(ti, li) {
  // Recompute teams to get the fresh pool for this team, then list candidates.
  const def = RELAY_DEFS[V.relay];
  const teams = buildTeams(seriesPool(allSwimmers()), { def, series: V.series, ageYear: ageYearNow(), teamCount: V.teamCount, teams: V.teams });
  const tm = teams[ti];
  if (!tm || tm.empty) return `<span class="viesti-nopick">${t('viestiNoSwap')}</span>`;
  const cands = swapCandidates(tm, li, def, V.series);
  if (!cands.length) return `<span class="viesti-nopick">${t('viestiNoSwap')}</span>`;
  return cands.map(x => `<button class="viesti-pick-opt" data-viesti-pick="${ti}" data-l="${li}" data-id="${x.p.id}">
      <span>${esc(x.p.name)} <span class="viesti-born">${x.p.born}</span>${x.c.est ? ` <span class="viesti-est">${t('viestiEstimate')}</span>` : ''}</span>
      <span class="time-val">${(x.c.est ? '~' : '') + formatSeconds(x.c.sec)}</span>
    </button>`).join('');
}

function nameOf(id) {
  const r = DATA.relayRows.find(r => r.id === id);
  return r ? r.name : String(id);
}

// ── Data load + targeted refresh ─────────────────────────────────────────────

export async function loadViestikoneData() {
  if (FILTERS.selectedClub === 'all') { refreshBody(); return; }
  if (V.loadedClub === FILTERS.selectedClub && DATA.relayRows.length) { refreshBody(); return; }
  DATA.relayRows = await queryRelayCandidates(FILTERS.selectedClub);
  V.loadedClub = FILTERS.selectedClub;
  V.roster = null;               // new club → everyone selected
  resetTeams();
  refreshBody();
}

// Re-render the whole panel (controls + sub-tabs + body) so segmented-control
// and sub-tab active states update, not just the content below them.
function refreshBody() {
  const el = document.getElementById('viesti-panel');
  if (el) el.innerHTML = renderViestiPanel();
}

function refocusSearch() {
  const el = document.getElementById('viesti-roster-search');
  if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
}

// Ensure V.roster is a concrete Set before removing a member. Uses the
// basis-independent universe so "all" means all swimmers, not just this basis'.
function materialiseRoster() {
  if (V.roster == null) V.roster = new Set(rosterUniverse().filter(s => defaultIn(s.id)).map(s => s.id));
}

// Members of one group as currently displayed: series + age group (+ gender) +
// active search filter. `ageKey` is an AGE_GROUPS key or null (the "Muut" band).
function participantsInGroup(ageKey, gender) {
  const q = V.rosterSearch.trim().toLowerCase();
  return seriesSwimmers()
    .filter(s => (ageGroupOf(s.born)?.key ?? null) === ageKey)
    .filter(s => gender == null || s.gender === gender)
    .filter(s => !q || s.name.toLowerCase().includes(q));
}

// Select the whole group unless it's already fully selected, in which case
// deselect it (tri-state toggle from a gender sub-header checkbox).
function toggleGroup(ageKey, gender) {
  materialiseRoster();
  const members = participantsInGroup(ageKey, gender);
  const allOn = members.length > 0 && members.every(s => V.roster.has(s.id));
  members.forEach(s => allOn ? V.roster.delete(s.id) : V.roster.add(s.id));
  resetTeams();
  refreshBody();
}

// Every swimmer in an age group across BOTH genders (gender-agnostic), for the
// age-group header toggle. Age-group selection is a coherent choice that spans
// genders, so switching Sarja keeps "only Masters" instead of revealing the
// other gender's leftover state.
function allGenderGroupMembers(ageKey) {
  const q = V.rosterSearch.trim().toLowerCase();
  return rosterUniverse()
    .filter(passesActive)
    .filter(s => (ageGroupOf(s.born)?.key ?? null) === ageKey)
    .filter(s => !q || s.name.toLowerCase().includes(q));
}

// Age-group header toggle. The on/off decision follows the currently viewed
// gender (so it matches the header's checkbox), but the action applies to the
// whole age group across genders.
function toggleAgeGroup(ageKey) {
  materialiseRoster();
  const view  = participantsInGroup(ageKey, null);   // current Sarja view → decides on/off
  const apply = allGenderGroupMembers(ageKey);       // both genders → applied
  const allOn = view.length > 0 && view.every(s => V.roster.has(s.id));
  apply.forEach(s => allOn ? V.roster.delete(s.id) : V.roster.add(s.id));
  resetTeams();
  refreshBody();
}

// Every active swimmer in the club, both genders — for the global top-level
// Valitse kaikki / Tyhjennä.
function wholeRoster() { return rosterUniverse().filter(passesActive); }

// ── Event handlers (called from app.js delegation). Return true if handled. ──

export function handleViestikoneClick(e) {
  const closest = sel => e.target.closest(sel);
  let el;
  if ((el = closest('[data-viesti-sub]')))    { V.subView = el.dataset.viestiSub; V.swap = null; refreshBody(); return true; }
  if ((el = closest('[data-viesti-course]')))  { V.course = el.dataset.viestiCourse; resetTeams(); refreshBody(); return true; }
  if ((el = closest('[data-viesti-series]')))  { V.series = el.dataset.viestiSeries; resetTeams(); refreshBody(); return true; }
  if ((el = closest('[data-viesti-basis]')))   { V.basis = el.dataset.viestiBasis; resetTeams(); refreshBody(); return true; }
  // Inner leg controls sit inside the variant card, so they MUST be matched
  // before the card's own data-viesti-variant click.
  if ((el = closest('[data-viesti-swap]')))    { const ti = +el.dataset.viestiSwap, l = +el.dataset.l; V.swap = (V.swap && V.swap.t === ti && V.swap.l === l) ? null : { t: ti, l }; refreshBody(); return true; }
  if ((el = closest('[data-viesti-pick]')))    { const ti = +el.dataset.viestiPick; V.teams[ti].ovr[el.dataset.l] = +el.dataset.id; V.swap = null; resetBelow(ti); refreshBody(); return true; }
  if ((el = closest('[data-viesti-restore]'))) { const ti = +el.dataset.viestiRestore; V.teams[ti].ovr = {}; V.teams[ti].sel = 0; V.swap = null; resetBelow(ti); refreshBody(); return true; }
  if ((el = closest('[data-viesti-ban]')))     { const ti = +el.dataset.viestiBan; V.teams[ti].ban.add(+el.dataset.id); V.teams[ti].sel = 0; V.teams[ti].ovr = {}; V.swap = null; resetBelow(ti); refreshBody(); return true; }
  if ((el = closest('[data-viesti-unban]')))   { const ti = +el.dataset.viestiUnban; V.teams[ti].ban.delete(+el.dataset.id); V.teams[ti].sel = 0; V.teams[ti].ovr = {}; V.swap = null; resetBelow(ti); refreshBody(); return true; }
  if ((el = closest('[data-viesti-exclude]'))) { materialiseRoster(); V.roster.delete(+el.dataset.viestiExclude); resetTeams(); refreshBody(); return true; }
  if ((el = closest('[data-viesti-restore-exclude]'))) { materialiseRoster(); V.roster.add(+el.dataset.viestiRestoreExclude); resetTeams(); refreshBody(); return true; }
  if ((el = closest('[data-viesti-variant]'))) { const ti = +el.dataset.viestiVariant, i = +el.dataset.i; if (V.teams[ti].sel !== i) { V.teams[ti].sel = i; V.teams[ti].ovr = {}; V.swap = null; resetBelow(ti); refreshBody(); } return true; }
  if ((el = closest('[data-viesti-participant]'))) { materialiseRoster(); const id = +el.dataset.viestiParticipant; if (V.roster.has(id)) V.roster.delete(id); else V.roster.add(id); resetTeams(); refreshBody(); return true; }
  if ((el = closest('[data-viesti-active-set]'))) { V.activeOnly = el.dataset.viestiActiveSet === 'active'; resetTeams(); refreshBody(); return true; }
  if (closest('[data-viesti-age-toggle]'))     { V.showAge = !V.showAge; refreshBody(); return true; }
  if (closest('[data-viesti-select-all]'))     { materialiseRoster(); wholeRoster().forEach(s => V.roster.add(s.id)); resetTeams(); refreshBody(); return true; }
  if (closest('[data-viesti-clear]'))          { materialiseRoster(); wholeRoster().forEach(s => V.roster.delete(s.id)); resetTeams(); refreshBody(); return true; }
  // Collapse/expand an age group (the checkbox is a separate button).
  if ((el = closest('[data-viesti-toggle-age]'))) { const k = el.dataset.viestiToggleAge; if (V.expanded.has(k)) V.expanded.delete(k); else V.expanded.add(k); refreshBody(); return true; }
  // Group-header select toggles: gender sub-header carries both attrs, match it first.
  if ((el = closest('[data-viesti-group-gender]'))) { const raw = el.dataset.viestiGroupAge; toggleGroup(raw === 'null' ? null : raw, el.dataset.viestiGroupGender); return true; }
  if ((el = closest('[data-viesti-group-age]')))    { const raw = el.dataset.viestiGroupAge; toggleAgeGroup(raw === 'null' ? null : raw); return true; }
  return false;
}

export function handleViestikoneChange(e) {
  const el = e.target;
  if (el.matches('[data-viesti-relay]')) { V.relay = el.value; resetTeams(); refreshBody(); return true; }
  if (el.matches('[data-viesti-count]')) { V.teamCount = Math.max(1, Math.min(MAX_TEAMS, +el.value)); syncTeams(); V.swap = null; refreshBody(); return true; }
  if (el.matches('[data-viesti-age]'))   { const ti = +el.dataset.viestiAge; V.teams[ti].maxAge = el.value === '' ? null : +el.value; V.teams[ti].sel = 0; V.teams[ti].ovr = {}; V.swap = null; resetBelow(ti); refreshBody(); return true; }
  return false;
}

export function handleViestikoneInput(e) {
  if (e.target.id === 'viesti-roster-search') { V.rosterSearch = e.target.value; refreshBody(); refocusSearch(); return true; }
  return false;
}
