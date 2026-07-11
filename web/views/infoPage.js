// ── INFO tab view ───────────────────────────────────────────────────────────
// Static reference page (points/metrics formulas, per-page guide, conversion
// tables) plus the dynamic Rudolph reference table loaded from DuckDB. Relocated
// verbatim from app.js (group 6); dbReady comes from the shared RUNTIME flags.

import { t } from '../i18n.js';
import { FILTERS, RUNTIME } from '../state.js';
import { TAB_ICONS } from '../constants.js';
import { query } from '../dbwasm/duck.js';

export function renderInfoPage() {
  const fi = FILTERS.lang === 'fi';
  const frac = (num, den) =>
    `<span class="formula-frac"><span class="formula-num">${num}</span><span class="formula-den">${den}</span></span>`;

  const pointCards = [
    {
      title: t('infoAquaTitle'),
      desc:  t('infoAquaDesc'),
      formula: `AQUA = (t<sub>WR</sub> / t<sub>own</sub>)<sup>3</sup> × 1000`,
      legend: [
        { sym: 't<sub>WR</sub>',  def: fi ? 'maailmanennätysaika' : 'world record time' },
        { sym: 't<sub>own</sub>', def: fi ? 'uimarin aika'         : 'swimmer\'s time'   },
      ],
    },
    {
      title: t('infoRudolphTitle'),
      desc:  t('infoRudolphDesc'),
      formula: `R = p + ${frac('t<sub>low</sub> − t<sub>own</sub>', 't<sub>low</sub> − t<sub>high</sub>')}`,
      legend: [
        { sym: 'p',                def: fi ? 'pisteet alarajalla'    : 'points at lower threshold' },
        { sym: 't<sub>low</sub>',  def: fi ? 'alarajan viiteaika'    : 'lower threshold time'      },
        { sym: 't<sub>own</sub>',  def: fi ? 'uimarin aika'          : 'swimmer\'s time'           },
        { sym: 't<sub>high</sub>', def: fi ? 'ylärajan viiteaika'    : 'upper threshold time'      },
      ],
    },
    {
      title: t('infoSuilTitle'),
      desc:  t('infoSuilDesc'),
      formula: `SUiL = ${frac('AQUA', 'k<sub>ikä</sub>')} × 100`,
      legend: [
        { sym: 'k<sub>ikä</sub>', def: fi ? 'ikä- ja sukupuolikerroin' : 'age & gender divisor' },
      ],
    },
  ];

  const metricCards = [
    {
      title: t('infoKehitysPct'),
      desc:  t('infoKehitysPctDesc'),
      formula: `K% = ${frac('N<sub>PE</sub>', 'N<sub>total</sub>')} × 100`,
      legend: [
        { sym: 'N<sub>PE</sub>',    def: fi ? 'uimarit joilla uusi henk.koht. ennätys' : 'swimmers with a new personal best' },
        { sym: 'N<sub>total</sub>', def: fi ? 'kaikki vertailukelpoiset uimarit'        : 'all eligible swimmers'             },
      ],
    },
    {
      title: t('infoPaluuPct'),
      desc:  t('infoPaluuPctDesc'),
      formula: `P% = ${frac('N<sub>ret</sub>', 'N<sub>total</sub>')} × 100`,
      legend: [
        { sym: 'N<sub>ret</sub>',   def: fi ? 'seuraavana vuonna palaavat uimarit' : 'swimmers returning next year' },
        { sym: 'N<sub>total</sub>', def: fi ? 'uimarit kuluvana vuonna'             : 'swimmers in current year'     },
      ],
    },
    {
      title: t('infoMuutos'),
      desc:  t('infoMuutosDesc'),
      formulaGroup: [
        { label: t('infoFormulaLabelTime'), expr: `Δt = t<sub>ed.</sub> − t<sub>nyk.</sub>` },
        { label: t('infoFormulaLabelPts'),  expr: `Δp = p<sub>nyk.</sub> − p<sub>ed.</sub>` },
      ],
      legend: [
        { sym: 't<sub>ed.</sub>',  def: fi ? 'edellisen vuoden normaali-aika' : 'previous year normalised time' },
        { sym: 't<sub>nyk.</sub>', def: fi ? 'nykyisen vuoden normaali-aika'  : 'current year normalised time'  },
        { sym: 'p<sub>nyk.</sub>', def: fi ? 'nykyiset pisteet'               : 'current points'               },
        { sym: 'p<sub>ed.</sub>',  def: fi ? 'edelliset pisteet'              : 'previous points'              },
      ],
    },
    {
      title: t('infoScmLcm'),
      desc:  t('infoScmLcmDesc'),
      formula: `t<sub>lcm</sub> = t<sub>scm</sub> + δ(laji, matka)`,
      legend: [
        { sym: 't<sub>lcm</sub>', def: fi ? 'pitkän radan aika (50 m)'     : 'long-course time (50 m)'          },
        { sym: 't<sub>scm</sub>', def: fi ? 'lyhyen radan aika (25 m)'     : 'short-course time (25 m)'         },
        { sym: 'δ',               def: fi ? 'virallinen siirtymäkerroin'    : 'official conversion offset'       },
      ],
    },
  ];

  const pageCards = [
    { key: 'seuravertailu',  title: t('infoPageA'), desc: t('infoPageADesc') },
    { key: 'seura-analyysi', title: t('infoPageB'), desc: t('infoPageBDesc') },
    { key: 'kausitulokset',  title: t('infoPageE'), desc: t('infoPageEDesc') },
    { key: 'uimari-fokus',   title: t('infoPageC'), desc: t('infoPageCDesc') },
  ];

  const renderLegend = items => !items?.length ? '' : `
    <div class="formula-legend">
      ${items.map(({ sym, def }) => `
        <span class="formula-legend-item">
          <span class="formula-legend-sym">${sym}</span>
          <span class="formula-legend-def">${def}</span>
        </span>
      `).join('')}
    </div>`;

  const renderFormula = c => {
    const legendHtml = renderLegend(c.legend);
    if (c.formulaGroup) return `
      <div class="info-formula-group">
        ${c.formulaGroup.map(f => `
          <div class="info-formula">
            <span class="formula-label">${f.label}</span>
            <span>${f.expr}</span>
          </div>
        `).join('')}
      </div>${legendHtml}`;
    if (c.formula) return `<div class="info-formula">${c.formula}</div>${legendHtml}`;
    return '';
  };

  return `
    <div class="page-wrap info-page" id="main-content">

      <div class="card info-card mock-data-notice" role="note">
        <div class="info-card-title">ℹ Huomio: tämä sovellus käyttää anonymisoitua testidataa.</div>
        <div class="info-card-desc">Kaikki uimareiden nimet, seuranimet ja kilpailutiedot ovat keksittyjä — niistä ei voi tunnistaa todellisia henkilöitä. Tilastolliset ominaisuudet, kuten jakaumat, mediaaniviivat ja pisteet, vastaavat todellisia arvoja.</div>
      </div>

      <section class="info-section">
        <h2 class="info-section-title">${t('infoSectionPoints')}</h2>
        <div class="info-cards info-cards-3">
          ${pointCards.map(c => `
            <div class="card info-card">
              <div class="info-card-title">${c.title}</div>
              <div class="info-card-desc">${c.desc}</div>
              ${renderFormula(c)}
            </div>
          `).join('')}
        </div>
      </section>

      <section class="info-section">
        <h2 class="info-section-title">${t('infoSectionMetrics')}</h2>
        <div class="info-cards info-cards-4">
          ${metricCards.map(c => `
            <div class="card info-card">
              <div class="info-card-title">${c.title}</div>
              <div class="info-card-desc">${c.desc}</div>
              ${renderFormula(c)}
            </div>
          `).join('')}
        </div>
      </section>

      <section class="info-section">
        <h2 class="info-section-title">${t('infoValueAddTitle')}</h2>
        <div class="info-cards">
          <div class="card info-card">
            <div class="info-card-desc">${t('infoValueAddDesc')}</div>
          </div>
        </div>
      </section>

      <section class="info-section">
        <h2 class="info-section-title">${t('infoDevIdxTitle')}</h2>
        <div class="info-cards">
          <div class="card info-card">
            <div class="info-card-desc">${t('infoDevIdxDesc')}</div>
          </div>
        </div>
      </section>

      <section class="info-section">
        <h2 class="info-section-title">${t('infoSectionPages')}</h2>
        <div class="info-cards info-cards-2">
          ${pageCards.map(c => {
            const imgSrc = `img/screenshots/${c.key}.png`;
            return `
              <div class="card info-card info-card-page">
                <div class="info-card-screenshot">
                  <img src="${imgSrc}" alt="${c.title}" loading="lazy"
                    onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">
                  <div class="info-screenshot-placeholder" style="display:none">
                    ${TAB_ICONS.INFO ?? ''}
                    <span>${t('infoScreenshot')}</span>
                  </div>
                </div>
                <div class="info-card-title">${c.title}</div>
                <div class="info-card-desc">${c.desc}</div>
              </div>
            `;
          }).join('')}
        </div>
      </section>

      <section class="info-section">
        <h2 class="info-section-title">${t('infoSectionTables')}</h2>

        <!-- SCM → LCM offsets -->
        <details class="info-ref-panel">
          <summary class="info-ref-summary">${t('infoTableScmTitle')}</summary>
          <div class="info-ref-body">
            <table class="ref-table">
              <thead><tr>
                <th>${fi ? 'Laji' : 'Stroke'}</th>
                <th>50 m</th><th>100 m</th><th>200 m</th><th>400 m</th><th>800 m</th><th>1500 m</th>
              </tr></thead>
              <tbody>
                <tr><td>${fi ? 'Vapaa' : 'Free'}</td>      <td>0.80</td><td>1.80</td><td>4.40</td><td>9.10</td><td>18.60</td><td>31.50</td></tr>
                <tr><td>${fi ? 'Selkä' : 'Back'}</td>      <td>1.50</td><td>3.30</td><td>7.10</td><td>–</td><td>–</td><td>–</td></tr>
                <tr><td>${fi ? 'Rinta' : 'Breast'}</td>    <td>1.00</td><td>3.10</td><td>6.60</td><td>–</td><td>–</td><td>–</td></tr>
                <tr><td>${fi ? 'Perhonen' : 'Fly'}</td>    <td>0.60</td><td>1.60</td><td>5.40</td><td>–</td><td>–</td><td>–</td></tr>
                <tr><td>${fi ? 'Sekauinti' : 'Medley'}</td><td>–</td><td>–</td><td>5.80</td><td>12.80</td><td>–</td><td>–</td></tr>
              </tbody>
            </table>
            <p class="ref-note">${t('infoTableScmNote')}</p>
          </div>
        </details>

        <!-- SUiL divisors -->
        <details class="info-ref-panel">
          <summary class="info-ref-summary">${t('infoTableSuilTitle')}</summary>
          <div class="info-ref-body">
            <table class="ref-table">
              <thead><tr>
                <th>${fi ? 'Ikä' : 'Age'}</th>
                <th>${fi ? 'Naiset (N)' : 'Women (F)'}</th>
                <th>${fi ? 'Miehet (M)' : 'Men (M)'}</th>
              </tr></thead>
              <tbody>
                ${[[10,397,280],[11,507,349],[12,604,444],[13,692,541],[14,757,623],
                   [15,782,704],[16,814,763],[17,821,798],[18,828,813],[19,846,830],[20,896,895]]
                  .map(([age,f,m]) => `<tr><td>${age}</td><td>${f}</td><td>${m}</td></tr>`).join('')}
              </tbody>
            </table>
            <p class="ref-note">${t('infoTableSuilNote')}</p>
          </div>
        </details>

        <!-- Rudolph reference table (dynamic) -->
        <details class="info-ref-panel" id="rud-ref-panel">
          <summary class="info-ref-summary">${t('infoTableRudTitle')}</summary>
          <div class="info-ref-body">
            <div class="rud-ref-filters">
              <select id="rud-ref-stroke">
                <option value="freestyle">${fi ? 'Vapaa' : 'Free'}</option>
                <option value="backstroke">${fi ? 'Selkä' : 'Back'}</option>
                <option value="breaststroke">${fi ? 'Rinta' : 'Breast'}</option>
                <option value="butterfly">${fi ? 'Perhonen' : 'Fly'}</option>
                <option value="medley">${fi ? 'Sekauinti' : 'Medley'}</option>
              </select>
              <select id="rud-ref-distance">
                <option>50</option><option>100</option><option>200</option>
                <option>400</option><option>800</option><option>1500</option>
              </select>
              <select id="rud-ref-gender">
                <option value="F">${fi ? 'Naiset' : 'Women'}</option>
                <option value="M">${fi ? 'Miehet' : 'Men'}</option>
              </select>
              <select id="rud-ref-year"><option value="">${fi ? 'Vuosi…' : 'Year…'}</option></select>
              <button id="rudolph-ref-btn" class="chip active">${t('infoTableLoad')}</button>
            </div>
            <div id="rudolph-ref-result">
              <p class="ref-note">${t('infoTableEmpty')}</p>
            </div>
          </div>
        </details>

      </section>
    </div>
  `;
}

// ── Rudolph reference table query ──────────────────────────────────────────

export async function populateRudolphYears() {
  const yearEl = document.getElementById('rud-ref-year');
  if (!yearEl || yearEl.options.length > 1 || !RUNTIME.dbReady) return;
  try {
    const res = await query(`SELECT MIN(year) AS min_y, MAX(year) AS max_y FROM 'rudolph_tables.parquet'`);
    const minY = res[0]?.min_y ?? new Date().getFullYear();
    const maxY = Math.max(res[0]?.max_y ?? minY, new Date().getFullYear());
    for (let y = maxY; y >= minY; y--) {
      const opt = document.createElement('option');
      opt.value = y;
      opt.textContent = y;
      yearEl.appendChild(opt);
    }
    yearEl.value = maxY; // default to current year; fallback logic handles missing data
  } catch (_) {}
}

export async function loadRudolphRefTable() {
  const container = document.getElementById('rudolph-ref-result');
  if (!container) return;
  if (!RUNTIME.dbReady) {
    container.innerHTML = `<p class="ref-note" style="color:var(--warn)">${FILTERS.lang === 'fi' ? 'Tietokanta ei vielä valmis.' : 'Database not ready yet.'}</p>`;
    return;
  }
  const stroke      = document.getElementById('rud-ref-stroke')?.value;
  const distance    = document.getElementById('rud-ref-distance')?.value;
  const gender      = document.getElementById('rud-ref-gender')?.value;
  const yearEl      = document.getElementById('rud-ref-year');
  if (!stroke || !distance || !gender) return;

  const fi = FILTERS.lang === 'fi';
  container.innerHTML = `<p class="ref-note">${t('infoTableLoading')}</p>`;

  try {
    // Populate year dropdown if not yet done
    await populateRudolphYears();

    const selectedYear = yearEl?.value ? Number(yearEl.value) : null;

    // Resolve to nearest available year with data (matches backend logic for 2026 → 2025 fallback)
    const resolvedYearRows = selectedYear ? await query(`
      SELECT year FROM 'rudolph_tables.parquet'
      WHERE gender = '${gender}' AND stroke = '${stroke}' AND distance = ${Number(distance)}
      ORDER BY ABS(year - ${selectedYear}) ASC, year DESC
      LIMIT 1
    `) : [];
    const year     = resolvedYearRows[0]?.year ?? selectedYear;
    const fallback = year && selectedYear && year !== selectedYear;

    const rows = await query(`
      SELECT age_class, points, time_seconds
      FROM 'rudolph_tables.parquet'
      WHERE gender   = '${gender}'
        AND stroke   = '${stroke}'
        AND distance = ${Number(distance)}
        ${year ? `AND year = ${year}` : ''}
      ORDER BY age_class, points DESC
    `);

    if (!rows.length) {
      container.innerHTML = `<p class="ref-note">${t('infoTableNoData')}</p>`;
      return;
    }

    const fmtTime = sec => {
      if (sec == null) return '–';
      if (sec < 60) return sec.toFixed(2);
      const m = Math.floor(sec / 60);
      const s = (sec % 60).toFixed(2).padStart(5, '0');
      return `${m}:${s}`;
    };

    // Pivot: points as rows, age_class as columns
    const ageClasses = [...new Set(rows.map(r => r.age_class))].sort((a, b) => {
      const na = Number(a), nb = Number(b);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;   // both numeric → ascending
      if (!isNaN(na)) return -1;                        // number before label
      if (!isNaN(nb)) return 1;
      return a.localeCompare(b);                        // both labels → alphabetical
    });
    const pointsSet  = [...new Set(rows.map(r => r.points))].sort((a, b) => b - a);

    // Build lookup map {points: {age_class: time_seconds}}
    const lookup = {};
    rows.forEach(r => {
      (lookup[r.points] ??= {})[r.age_class] = r.time_seconds;
    });

    container.innerHTML = `
      <div class="rud-table-wrap">
        <table class="ref-table ref-table-rud">
          <thead><tr>
            <th>${t('infoTablePoints')}</th>
            ${ageClasses.map(cls => `<th>${cls}</th>`).join('')}
          </tr></thead>
          <tbody>
            ${pointsSet.map(pts => `
              <tr>
                <td>${pts}</td>
                ${ageClasses.map(cls => `<td>${fmtTime(lookup[pts]?.[cls] ?? null)}</td>`).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      ${fallback ? `<p class="ref-note ref-note-warn">${fi ? `Vuodelle ${selectedYear} ei löydy taulukkoa — näytetään vuoden ${year} arvot.` : `No table found for ${selectedYear} — showing ${year} values.`}</p>` : ''}
      <p class="ref-note">${t('infoTableRudNote')}</p>
    `;
  } catch (e) {
    container.innerHTML = `<p class="ref-note" style="color:var(--warn)">${e.message}</p>`;
  }
}
