# Aqua Insights — Swimming Analytics

A browser-based analytics dashboard for Finnish competitive swimming. Runs entirely client-side — no server, no login, no build step, no install.

**[View the app →](https://topi-nuotos.github.io/swimming-analytics-website/)**

---

## What it does

The dashboard explores competitive swimming results across clubs, age groups, and events. Everything is shown relative to national distribution benchmarks, so you can see where a club, cohort, or swimmer stands in the broader field. The UI is bilingual (Finnish / English — toggle in the header).

### Pages

| Tab | Page (FI / EN) | Description |
|---|---|---|
| A | **Seuravertailu** / Club comparison | Compare up to 4 clubs — swimmer counts, retention, age structure, gender split, points development, and **Kehitysindeksi** year by year. Two views: *Rakenne* (structure) and *Kehitys* (development). |
| B | **Seura-analyysi** / Club analysis | Single-club deep dive — activity trends, new/returning swimmers, age structure, and the **value-add decomposition** (Kehitysindeksi by age group, stroke, distance). |
| E | **Kausitulokset** / Season results | All swimmers in a club for a season — best time, previous best, and change; plus a *Jakauma* view placing the club's swimmers against the national distribution. |
| C | **Uimari-fokus** / Swimmer focus | One swimmer's full career on a page — progression vs the national P10–P90 band and median, with a per-stroke/distance breakdown. |
| F | **Ikäryhmävertailu** / Age-group comparison | Compare birth-year cohorts — development trajectories (P10–P90), distribution at a chosen age, and swimmer counts by age. |
| — | **Info** | Plain-language explanation of the scoring systems and metrics. |

### Scoring systems & metrics

- **AQUA points** — official Finnish federation points: `(world-record time / swimmer time)³ × 1000`.
- **Rudolph points** — age-group reference table with linear interpolation between thresholds.
- **SUiL points** — age-adjusted AQUA: `(AQUA / age-group divisor) × 100`, comparable across ages.
- **Kehitysindeksi** (Development Index) — coaching value-add: how much faster/slower a club's swimmers develop season-over-season than swimmers of the same age and gender nationally (each swimmer's 3 strongest events, averaged per club). `0` = national average, positive = faster-than-average development.

---

## Running locally

The app needs a local HTTP server (browsers block `file://` access to the data files). There is no build step.

```bash
# Python (built in — no install needed)
python3 -m http.server 8000     # serves the repo root
# or
npm run serve                   # same: python -m http.server 8000

# then open  http://localhost:8000/web/
```

### Mock vs real data

The app reads Parquet files **directly** from `web/data-mock/` (committed) or `web/data-real/` (local only) — there is no symlink or command-line step. The active source is chosen entirely **in the UI**: a **Mock / Real** toggle in the header, persisted in `localStorage` as `aqua_data_source`. It defaults to mock, and the **Real** option only appears when `web/data-real/` exists on the server (detected at startup). Just start the server and switch with the header button.

> The published GitHub Pages build ships **mock data only** — all swimmer names, club names, and competition names are invented. The statistical structure (distributions, percentile bands, medians, points) is realistic.

---

## Architecture

Vanilla JavaScript using native ES modules — **no framework, no bundler**. All querying happens in the browser via [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview.html) reading Parquet over HTTP range requests. Charts render with [Chart.js](https://www.chartjs.org/) (lazy-loaded from a CDN) through one shared theme/factory.

```
web/
├── index.html              Entry point — loads app.js as a module
├── styles.css              Design tokens + all component styles
│
├── app.js                  Application controller: page views, render
│                           orchestration (render / renderShell / renderMain),
│                           data loaders, event delegation, init
├── state.js                Shared mutable state (FILTERS, UI_STATE,
│                           SEURA_STATE, AGE_VIEW, DATA) + getSelectedSwimmer()
├── i18n.js                 fi/en STRINGS + t()
├── constants.js            Strokes / distances / age groups, palettes, step
│                           tables, TAB_ICONS + pure helpers
├── format.js               Display formatters (time, rudolph, date, course)
├── components.js           Shell builders: header, tab nav, filter bar, rail
│
├── dbwasm/
│   ├── duck.js             DuckDB-WASM connection, query(), initDB(),
│   │                       data-source detection + Parquet registration
│   └── queries.js          All SQL query functions + SQL-building helpers
│                           (points columns, course/gender filters, value-add)
│
└── charts/
    ├── theme.js            Chart.js lazy loader + token-driven theme +
    │                       makeChart / upsertChart factory
    ├── trajectory.js       Uimari-fokus hero + breakdown sparklines
    ├── clubCharts.js       Seuravertailu/analyysi: line, diverging bar,
    │                       age-structure, cohort, side-by-side
    └── ageGroups.js        Ikäryhmävertailu cohort charts
```

**Rendering model:** the shell (header + tab nav) renders once into `#app-shell`; page content lives in `#app-main`. Events are bound once via delegation on `document`, so the DOM is patched in place without re-binding. Charts update in place (`chart.update()`) when their container persists, and are recreated otherwise.

### Data files

Each data-source directory holds the same four Parquet files:

| File | Contents |
|---|---|
| `results.parquet` | Individual race results (swimmer, event, time, points, club) |
| `swimmers.parquet` | Swimmer roster (id, name, birth year, gender, club) |
| `rudolph_tables.parquet` | Rudolph points reference tables |
| `cohort_results.parquet` | Denormalised results for the Ikäryhmävertailu (Tab F) cohort queries |

The active directory is selected at runtime by `web/dbwasm/duck.js` based on the header Mock/Real toggle — no symlink is involved.

---

## Repository contents — what's in version control

**Tracked (the publishable web app):**

```
web/*.js, web/charts/*.js, web/dbwasm/*.js    frontend modules
web/index.html, web/styles.css                markup + styles
web/img/screenshots/*.png                     Info-page screenshots
web/data-mock/*.parquet                        mock dataset (committed)
README.md, package.json
```

### Not in version control (gitignored)

These exist locally but are **not committed** — see `.gitignore`:

| Path | Why excluded |
|---|---|
| `app/`, `db/`, `scraper/`, `scrape.py`, `generate_mock_data.py` | Python backend & scraper — local-only, not published |
| `pyproject.toml`, `uv.lock`, `tests/`, `rudolph_points/` | Python tooling / tests / reference data |
| `web/data-real/`, `data/`, `mock_data/` | Real & intermediate datasets |
| `*.db`, `*.duckdb`, `*.duckdb.wal` | Database files (real data — never commit) |
| `.venv/`, `__pycache__/`, `*.py[cod]`, `.env`, `.streamlit/secrets.toml` | Python virtualenv / caches / secrets |
| `.claude/` | Local editor/agent tooling (e.g. `launch.json` for the dev server) |
| `openspec/` | OpenSpec change artifacts (proposals, specs, tasks) — local planning |
| `.DS_Store` | macOS cruft |

> The Python scraper/database layer that *produces* the Parquet files is intentionally kept out of this repo. This repository is the **frontend dashboard** plus its committed mock dataset: only `web/data-mock/` ships; real competition data lives in the gitignored `web/data-real/`.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Vanilla JS (native ES modules), HTML, CSS — no framework, no build step |
| In-browser query engine | [DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview.html) over Parquet |
| Charts | [Chart.js](https://www.chartjs.org/) (lazy-loaded), one shared theme |
| Data format | Apache Parquet |
| Hosting | GitHub Pages (static) |
