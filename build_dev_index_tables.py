"""Precompute the Ikäluokka percentile trajectory (positioning within the age
class) for the swimmer page.

Builds national age-percentile baseline curves from Aqua points and scores
every swimmer's quarterly + rolling-12-month bests against them, producing the
percentile trajectory the Ikäluokka chart draws (dots = quarterly best, line =
rolling-12-month best, relative to same-age/gender national peers).

The headline *development index* is NOT computed here: it is the live gain-
residual (querySwimmerDevelopmentIndex in web/dbwasm/queries.js), the same
time-aware residual as the club Valmennusindeksi, which measures a real
magnitude of relative improvement rather than a rank displacement.
See openspec/changes/add-swimmer-dev-index/ for the full spec.

Usage:
    python build_dev_index_tables.py --data-dir web/data-real
    python build_dev_index_tables.py --data-dir web/data-mock --min-peers 10

Outputs (into --data-dir):
    dev_index_curves.parquet    gender, age, n_peers, p10, p25, p50, p75, p90
    dev_index_swimmers.parquet  one row per scored swimmer-quarter:
                                swimmer_id, period_end, age, best_points_q,
                                pct_q, best_points_12m, pct_12m
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

# Constants per openspec spec swimmer-dev-index
DI_MIN_PEERS = 150
DI_GRID_MIN = 9.0
DI_GRID_MAX = 20.0
DI_GRID_STEP = 0.25
DI_WINDOW = 0.5                  # +- years of peer window around a grid age
DI_ERA_START = "2015-01-01"      # limits points-standard drift in the baseline
SANITY_MEAN_RANGE = (45.0, 55.0)  # population mean pct_q must land here

QUANTILES = {"p10": 10, "p25": 25, "p50": 50, "p75": 75, "p90": 90}


def load_swims(data_dir: Path) -> pd.DataFrame:
    con = duckdb.connect()
    df = con.execute(f"""
        SELECT swimmer_id, swimmer_gender AS gender, birth_year,
               stroke, distance, event_date, aqua_points
        FROM '{data_dir / "results.parquet"}'
        WHERE aqua_points IS NOT NULL AND aqua_points > 0
          AND birth_year IS NOT NULL
          AND swimmer_gender IN ('Man', 'Woman')
          AND event_date >= DATE '{DI_ERA_START}'
    """).fetchdf()
    d = pd.to_datetime(df["event_date"])
    # Calendar-cohort fractional age: birth dates are unavailable, so all
    # swimmers of a birth year share the same age on a given date.
    df["age"] = d.dt.year + d.dt.dayofyear / 365.25 - df["birth_year"]
    df["event_date"] = d
    return df


def build_baseline(swims: pd.DataFrame, min_peers: int = DI_MIN_PEERS):
    """Percentiles are PER EVENT: a swim is ranked among same-age peers in the
    SAME (gender, stroke, distance), pooling courses via Aqua points. Returns
    (curves_df, lookup) where lookup maps (gender, stroke, distance, grid_age)
    to the sorted array of per-swimmer window bests. Sparse event×age cells
    (< min_peers distinct swimmers) are dropped."""
    grid = np.round(np.arange(DI_GRID_MIN, DI_GRID_MAX + 1e-9, DI_GRID_STEP), 2)
    lookup: dict[tuple, np.ndarray] = {}
    rows = []
    for (gender, stroke, distance), g in swims.groupby(["gender", "stroke", "distance"]):
        ages = g["age"].to_numpy()
        for a in grid:
            m = (ages >= a - DI_WINDOW) & (ages <= a + DI_WINDOW)
            if not m.any():
                continue
            best = g.loc[m].groupby("swimmer_id")["aqua_points"].max()
            if len(best) < min_peers:
                continue
            arr = np.sort(best.to_numpy(dtype=float))
            lookup[(gender, stroke, distance, a)] = arr
            rows.append({"gender": gender, "stroke": stroke, "distance": distance,
                         "age": a, "n_peers": len(arr),
                         **{k: float(np.percentile(arr, q))
                            for k, q in QUANTILES.items()}})
    return pd.DataFrame(rows), lookup


def swimmer_quarters(swims: pd.DataFrame) -> pd.DataFrame:
    """One row per swimmer-EVENT-quarter: quarterly best and rolling-12-month
    best (max of trailing 4 competed quarters incl. current) for that event."""
    swims = swims.copy()
    swims["period_end"] = (
        swims["event_date"].dt.to_period("Q").dt.end_time.dt.normalize()
    )
    keys = ["swimmer_id", "stroke", "distance"]
    sq = (swims.groupby(keys + ["period_end"])
          .agg(best_points_q=("aqua_points", "max"),
               gender=("gender", "first"), birth_year=("birth_year", "first"))
          .reset_index()
          .sort_values(keys + ["period_end"]))

    pe = sq["period_end"]
    sq["age"] = pe.dt.year + pe.dt.dayofyear / 365.25 - sq["birth_year"]

    # Rolling 12-month best within each swimmer-event: quarters are sampled at
    # quarter ends, so the trailing 365 days cover the current + 3 previous
    # competed quarters of THIS event.
    def rolling(g: pd.DataFrame) -> pd.Series:
        t = g["period_end"].to_numpy()
        b = g["best_points_q"].to_numpy(dtype=float)
        out = np.empty(len(g))
        for i in range(len(g)):
            m = (t <= t[i]) & (t > t[i] - np.timedelta64(365, "D"))
            out[i] = b[m].max()
        return pd.Series(out, index=g.index)

    sq["best_points_12m"] = (
        sq.groupby(keys, group_keys=False)[["period_end", "best_points_q"]]
        .apply(rolling)
    )
    return sq


def score_percentiles(sq: pd.DataFrame, lookup) -> pd.DataFrame:
    """Attach pct_q / pct_12m via midpoint ranking against the swim's own
    (gender, stroke, distance) age cell; drop unscorable rows (age out of grid
    or an event×age cell dropped for low population) entirely."""
    cell = np.round(np.round(sq["age"] / DI_GRID_STEP) * DI_GRID_STEP, 2)
    in_range = ((sq["age"] >= DI_GRID_MIN - DI_GRID_STEP / 2)
                & (sq["age"] <= DI_GRID_MAX + DI_GRID_STEP / 2))

    def pct(gender, stroke, distance, a, points):
        arr = lookup.get((gender, stroke, distance, a))
        if arr is None:
            return np.nan
        lo = np.searchsorted(arr, points, side="left")
        hi = np.searchsorted(arr, points, side="right")
        return 100.0 * (lo + hi) / (2 * len(arr))

    sq = sq.loc[in_range].copy()
    cell = cell.loc[sq.index]
    sq["pct_q"] = [pct(gn, st, di, a, p) for gn, st, di, a, p
                   in zip(sq["gender"], sq["stroke"], sq["distance"], cell, sq["best_points_q"])]
    sq["pct_12m"] = [pct(gn, st, di, a, p) for gn, st, di, a, p
                     in zip(sq["gender"], sq["stroke"], sq["distance"], cell, sq["best_points_12m"])]
    return sq.dropna(subset=["pct_q", "pct_12m"])


def run(data_dir: Path, min_peers: int = DI_MIN_PEERS) -> None:
    swims = load_swims(data_dir)
    print(f"swims loaded: {len(swims):,}")

    curves, lookup = build_baseline(swims, min_peers)
    if curves.empty:
        sys.exit("ERROR: no baseline cells met the population floor")
    print(f"baseline cells: {len(curves)} "
          f"(peers/cell median {int(curves['n_peers'].median())}, "
          f"min {int(curves['n_peers'].min())})")

    sq = swimmer_quarters(swims)
    scored = score_percentiles(sq, lookup)
    print(f"scored swimmer-quarters: {len(scored):,} "
          f"({scored['swimmer_id'].nunique():,} swimmers)")

    mean_pct = scored["pct_q"].mean()
    lo, hi = SANITY_MEAN_RANGE
    print(f"sanity: population mean pct_q = {mean_pct:.1f} (must be {lo}-{hi})")
    if not lo <= mean_pct <= hi:
        sys.exit(f"ERROR: mean pct_q {mean_pct:.1f} outside {lo}-{hi}; "
                 "artifacts NOT written")

    out = scored.sort_values(["swimmer_id", "stroke", "distance", "period_end"]).copy()
    out["period_end"] = out["period_end"].dt.date
    # The parquet holds the per-event percentile trajectory (the Ikäluokka chart
    # + "current position"), keyed by swimmer + stroke + distance so the page can
    # filter it. Only what the chart needs is stored (percentiles + period_end);
    # the headline index is the live gain-residual, computed separately. Sorted by
    # swimmer_id so DuckDB-WASM prunes row groups on the swimmer filter.
    cols = ["swimmer_id", "stroke", "distance", "period_end", "pct_q", "pct_12m"]
    con = duckdb.connect()
    con.register("curves_df", curves)
    con.register("swimmers_df", out[cols])
    con.execute(f"COPY curves_df TO '{data_dir / 'dev_index_curves.parquet'}' (FORMAT PARQUET)")
    con.execute(f"COPY swimmers_df TO '{data_dir / 'dev_index_swimmers.parquet'}' (FORMAT PARQUET)")
    print(f"wrote dev_index_curves.parquet ({len(curves)} rows) and "
          f"dev_index_swimmers.parquet ({len(out):,} rows, "
          f"{out['swimmer_id'].nunique():,} swimmers)")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", type=Path, default=Path("web/data"))
    ap.add_argument("--min-peers", type=int, default=DI_MIN_PEERS,
                    help="baseline cell population floor (lower for mock data)")
    args = ap.parse_args()
    run(args.data_dir, args.min_peers)


if __name__ == "__main__":
    main()
