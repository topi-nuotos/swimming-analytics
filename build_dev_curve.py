"""Nonlinear development-trajectory model for the time dimension of the index.

The gain-residual index (querySwimmerDevelopmentIndex) compares a swimmer's
season-over-season Aqua-point gain to peers who improved over a comparable
*elapsed-time band* (VA_DT_BANDS). Bands are a step approximation: development
is not linear in time, so "expected gain over Δt" bends with both age and the
length of the interval. That curve fitting is not expressible in SQL.

This module fits, from the national data (Python does the parts SQL can't):

  1. m_g(age)  — a smooth nonlinear "expected performance level vs age" curve
                 per gender (kernel-weighted median over fractional age).
  2. rho       — how much a swimmer's position relative to that curve persists
                 season to season (ceiling / regression-to-the-curve effect),
                 fit by OLS-through-origin on season-over-season pairs.

From these, expected_gain(gender, age_from, age_to, level_from) evaluates the
expected improvement for ANY continuous interval — the nonlinear replacement
for the discrete elapsed-time band. SQL does the grouping/pairing it is good
at; the smoothing, continuous evaluation, and regression happen here.

Usage:
    python build_dev_curve.py --data-dir web/data-mock --out <dir>
"""

from __future__ import annotations

import argparse
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

ERA_START = "2015-01-01"      # match the index baseline era
AGE_LO, AGE_HI = 9.0, 20.0
GRID = np.round(np.arange(AGE_LO, AGE_HI + 1e-9, 0.1), 2)
BW = 0.75                     # kernel bandwidth (years) for the median smoother
SEASON = ("(CASE WHEN month(event_date) >= 8 THEN year(event_date) "
          "ELSE year(event_date) - 1 END)")


def load(data_dir: Path):
    """SQL does the season grouping + prior-season pairing; returns
    (levels, pairs) as DataFrames for the Python-side curve fitting."""
    con = duckdb.connect()
    yb = con.execute(f"""
        WITH yb AS (
          SELECT swimmer_id, swimmer_gender AS gender, birth_year, stroke, distance,
            {SEASON} AS season,
            MAX(aqua_points) AS best,
            arg_max(event_date, aqua_points) AS best_date
          FROM '{data_dir / "results.parquet"}'
          WHERE aqua_points > 0 AND birth_year IS NOT NULL
            AND swimmer_gender IN ('Man','Woman')
            AND event_date >= DATE '{ERA_START}'
          GROUP BY 1,2,3,4,5,6
        )
        SELECT swimmer_id, season, gender, birth_year, best, best_date,
          MAX(best) OVER w AS prior_best,
          arg_max(best_date, best) OVER w AS prior_date
        FROM yb
        WINDOW w AS (PARTITION BY swimmer_id, stroke, distance
                     ORDER BY season RANGE BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
    """).fetchdf()

    def frac_age(dates, by):
        d = pd.to_datetime(dates)
        return d.dt.year + d.dt.dayofyear / 365.25 - by

    yb["age"] = frac_age(yb["best_date"], yb["birth_year"])
    levels = yb[["gender", "age", "best"]].rename(columns={"best": "level"})

    pairs = yb.dropna(subset=["prior_best"]).copy()
    pairs["age_to"] = pairs["age"]
    pairs["age_from"] = frac_age(pairs["prior_date"], pairs["birth_year"])
    pairs["level_from"] = pairs["prior_best"]
    pairs["level_to"] = pairs["best"]
    pairs["elapsed_days"] = (pd.to_datetime(pairs["best_date"])
                             - pd.to_datetime(pairs["prior_date"])).dt.days
    pairs = pairs[(pairs["age_from"].between(AGE_LO, AGE_HI))
                  & (pairs["age_to"].between(AGE_LO, AGE_HI))
                  & (pairs["elapsed_days"] > 0)]
    # Rank events within each swimmer-season by the new best, so the centring
    # offset can be computed on the same best-3 subset the index scores.
    pairs["evt_rank"] = (pairs.groupby(["swimmer_id", "season"])["level_to"]
                         .rank(ascending=False, method="first"))
    return levels, pairs[["gender", "age_from", "age_to", "level_from",
                          "level_to", "elapsed_days", "evt_rank"]]


def smooth_median(ages: np.ndarray, vals: np.ndarray, grid=GRID, bw=BW) -> np.ndarray:
    """Kernel-weighted median of vals vs age on grid — the nonlinear m_g(age).
    (A weighted median is the SQL-inexpressible part: no GROUP BY gives this.)"""
    order = np.argsort(vals)
    v, a = vals[order], ages[order]
    out = np.full(len(grid), np.nan)
    for i, g in enumerate(grid):
        w = np.exp(-0.5 * ((a - g) / bw) ** 2)
        tot = w.sum()
        if tot <= 0:
            continue
        c = np.cumsum(w)
        out[i] = v[np.searchsorted(c, tot / 2.0)]
    return out


def fit_gender(levels: pd.DataFrame, pairs: pd.DataFrame, gender: str):
    lv = levels[levels["gender"] == gender]
    # Subsample the level cloud for a fast, stable median smooth.
    if len(lv) > 120_000:
        lv = lv.sample(120_000, random_state=1)
    m = smooth_median(lv["age"].to_numpy(), lv["level"].to_numpy())

    pr = pairs[pairs["gender"] == gender]
    m_from = np.interp(pr["age_from"], GRID, m)
    m_to = np.interp(pr["age_to"], GRID, m)
    x = (pr["level_from"].to_numpy() - m_from)   # standing above/below curve at start
    y = (pr["level_to"].to_numpy() - m_to)       # standing at end
    rho = float((x @ y) / (x @ x))               # OLS through origin: persistence
    return m, rho, len(pr)


def expected_gain(m: np.ndarray, rho: float, age_from, age_to, level_from):
    """Nonlinear expected improvement over [age_from, age_to] for a swimmer
    currently at level_from. On the curve → pure age progression m(to)-m(from);
    above the curve → less (ceiling), below → more (headroom)."""
    m_from = np.interp(age_from, GRID, m)
    m_to = np.interp(age_to, GRID, m)
    return m_to + rho * (level_from - m_from) - level_from


def make_chart(models, levels, pairs, out: Path):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    genders = list(models)
    fig, axes = plt.subplots(1, 3, figsize=(19, 5.6))

    # Panel A — the nonlinear expected-level curve per gender over a scatter.
    ax = axes[0]
    col = {"Man": "#2e86de", "Woman": "#e4572e"}
    for g in genders:
        lv = levels[(levels["gender"] == g) & levels["age"].between(AGE_LO, AGE_HI)]
        lv = lv.sample(min(4000, len(lv)), random_state=2)
        ax.scatter(lv["age"], lv["level"], s=4, alpha=0.10, color=col[g])
        ax.plot(GRID, models[g][0], color=col[g], lw=2.6, label=f"m(age) — {g}")
    ax.set_xlim(AGE_LO - 1, AGE_HI + 1)
    ax.set_title("A · Nonlinear development curve m(age)\n(Aqua points, per-event season best)")
    ax.set_xlabel("Age (fractional years)")
    ax.set_ylabel("Aqua points")
    ax.legend(fontsize=8); ax.grid(alpha=0.3)

    # Panel B — expected gain vs elapsed interval is NOT linear. Fix a swimmer
    # sitting on the curve at age 13; sweep the end age. Contrast with the
    # straight line a linear / single-band model would assume.
    ax = axes[1]
    g = "Woman" if "Woman" in models else genders[0]
    m, rho, _ = models[g]
    a0 = 13.0
    lvl0 = float(np.interp(a0, GRID, m))
    ends = np.arange(a0 + 0.25, 18.01, 0.1)
    eg = np.array([expected_gain(m, rho, a0, ae, lvl0) for ae in ends])
    ax.plot(ends - a0, eg, color="#27ae60", lw=2.6, label="model: expected gain (nonlinear)")
    lin_rate = eg[np.searchsorted(ends, a0 + 1.0)]   # 1-year expected gain
    ax.plot(ends - a0, lin_rate * (ends - a0), "--", color="#888",
            label="linear assumption (constant / year)")
    ax.set_title(f"B · Expected gain vs elapsed time — {g}, on curve at age {a0:.0f}\n"
                 "(the reason a band/linear model is wrong)")
    ax.set_xlabel("Elapsed interval (years)")
    ax.set_ylabel("Expected Aqua-point gain")
    ax.legend(fontsize=8); ax.grid(alpha=0.3)

    # Panel C — decomposition validity: observed gain vs model expected gain,
    # binned by elapsed interval, showing the model tracks the nonlinear mean.
    ax = axes[2]
    pr = pairs[pairs["gender"] == g].copy()
    m, rho, _ = models[g]
    mf = np.interp(pr["age_from"], GRID, m)
    mt = np.interp(pr["age_to"], GRID, m)
    pr["expected"] = mt + rho * (pr["level_from"] - mf) - pr["level_from"]
    pr["actual"] = pr["level_to"] - pr["level_from"]
    pr["yr"] = (pr["elapsed_days"] / 365.25).round(1)
    grp = pr[pr["yr"].between(0.3, 3.0)].groupby("yr").agg(
        exp=("expected", "mean"), act=("actual", "mean"), n=("actual", "size"))
    grp = grp[grp["n"] >= 30]
    ax.plot(grp.index, grp["act"], "o-", color="#e4572e", label="observed mean gain")
    ax.plot(grp.index, grp["exp"], "s--", color="#27ae60", label="model expected gain")
    ax.set_title(f"C · Model vs reality — {g}\n(mean gain by elapsed interval)")
    ax.set_xlabel("Elapsed interval (years)")
    ax.set_ylabel("Aqua-point gain")
    ax.legend(fontsize=8); ax.grid(alpha=0.3)

    fig.tight_layout()
    p = out / "dev_curve.png"
    fig.savefig(p, dpi=110)
    return p


def curve_bias(m, rho, pr):
    """Median residual of the raw model over a gender's best-3-event pairs — the
    same subset the index scores. The model replaces the self-referential band
    average, so the population residual is not 0 by construction; this offset
    (`b`) re-centres it so 0 = the typical (median) same-profile swimmer, keeping
    the zero baseline meaningful for the swimmer AND club indices."""
    pr = pr[pr["evt_rank"] <= 3]
    mf = np.interp(pr["age_from"], GRID, m)
    mt = np.interp(pr["age_to"], GRID, m)
    res = (pr["level_to"] - pr["level_from"]) - (mt + rho * (pr["level_from"] - mf) - pr["level_from"])
    return float(np.median(res))


def write_curve(models, pairs, data_dir: Path) -> Path:
    """Write the fitted curve as `dev_curve.parquet` for the live index query.
    age10 = round(age*10) is an INTEGER key so the SQL join is exact (no float
    equality). One row per (gender, 0.1-year grid age): m, the gender's rho, and
    the centring offset b (residual = actual − [m_to + rho·(lvl−m_from) − lvl] − b)."""
    rows = []
    for g, (m, rho, _) in models.items():
        b = curve_bias(m, rho, pairs[pairs["gender"] == g])
        ok = ~np.isnan(m)
        mm = np.interp(GRID, GRID[ok], m[ok])  # fill any empty grid cells
        for age, mv in zip(GRID, mm):
            rows.append({"gender": g, "age10": int(round(age * 10)),
                         "m": float(mv), "rho": float(rho), "b": b})
    df = pd.DataFrame(rows)
    con = duckdb.connect()
    con.register("c", df)
    p = data_dir / "dev_curve.parquet"
    con.execute(f"COPY c TO '{p}' (FORMAT PARQUET)")
    return p


def run(data_dir: Path, out: Path):
    levels, pairs = load(data_dir)
    print(f"levels (swimmer-event-season): {len(levels):,} | "
          f"season pairs: {len(pairs):,}")
    models = {}
    for g in ["Woman", "Man"]:
        if (levels["gender"] == g).any():
            m, rho, n = fit_gender(levels, pairs, g)
            models[g] = (m, rho, n)
            print(f"  {g:5}: rho={rho:.3f}  (n_pairs={n:,})  "
                  f"m(11)={np.interp(11, GRID, m):.0f}  "
                  f"m(14)={np.interp(14, GRID, m):.0f}  "
                  f"m(17)={np.interp(17, GRID, m):.0f}")
    print("centring offset b (median raw residual, re-centred to 0):")
    for g, (m, rho, _) in models.items():
        print(f"  {g:5}: b={curve_bias(m, rho, pairs[pairs['gender'] == g]):+.1f} pts")
    parquet = write_curve(models, pairs, data_dir)
    print(f"wrote {parquet} ({sum(len(m[0]) for m in models.values())} rows)")
    if out is not None:
        png = make_chart(models, levels, pairs, out)
        print(f"saved chart: {png}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", type=Path, default=Path("web/data"))
    ap.add_argument("--out", type=Path, default=None,
                    help="if set, also save the diagnostic dev_curve.png here")
    a = ap.parse_args()
    run(a.data_dir, a.out)


if __name__ == "__main__":
    main()
