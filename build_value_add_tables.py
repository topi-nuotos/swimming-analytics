"""Precompute national average season-over-season gain tables for the
coaching value-add (Club Development Index) feature.

These parquet files are an OPTIONAL speed optimisation. The web app
(web/app.js) computes value-add live in DuckDB-WASM from results.parquet
and works correctly without them; precomputing only avoids the per-filter
window-function self-join over the full results table.

Usage:
    python build_value_add_tables.py --data-dir web/data-real
    python build_value_add_tables.py --data-dir web/data-mock

Outputs (into --data-dir):
    national_avg_gain.parquet           keyed (season, age, gender, basis)
    national_avg_gain_stroke.parquet    keyed (season, age, gender, basis, stroke)
    national_avg_gain_distance.parquet  keyed (season, age, gender, basis, distance)

Each row holds avg_delta (mean season-over-season points gain for the cell)
and n (number of qualifying swimmer-seasons).
"""

from __future__ import annotations

import argparse
from pathlib import Path

import duckdb

BASES = {
    "aqua": "aqua_points",
    "rudolph": "rudolph_points",
    "suil": "suil_points",
}


def _delta_cte(col: str) -> str:
    """CTE producing per swimmer-season-event deltas for one basis column."""
    return f"""
        WITH yb AS (
            SELECT swimmer_id, YEAR(event_date) AS yr,
                   (YEAR(event_date) - birth_year) AS age,
                   swimmer_gender AS gender, stroke, distance,
                   MAX({col}) AS best
            FROM results
            WHERE {col} IS NOT NULL AND {col} > 0
            GROUP BY swimmer_id, yr, age, gender, stroke, distance
        ),
        wp AS (
            SELECT *, MAX(best) OVER (
                PARTITION BY swimmer_id, stroke, distance
                ORDER BY yr ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
            ) AS prior_best
            FROM yb
        ),
        d AS (
            SELECT yr AS season, age, gender, stroke, distance,
                   (best - prior_best) AS delta
            FROM wp WHERE prior_best IS NOT NULL
        )
    """


def build(data_dir: Path) -> None:
    results = data_dir / "results.parquet"
    if not results.exists():
        raise SystemExit(f"results.parquet not found in {data_dir}")

    con = duckdb.connect()
    con.execute(f"CREATE VIEW results AS SELECT * FROM read_parquet('{results}')")

    grains = {
        "national_avg_gain.parquet": "",
        "national_avg_gain_stroke.parquet": ", stroke",
        "national_avg_gain_distance.parquet": ", distance",
    }

    for fname, dim in grains.items():
        union_parts = []
        for basis, col in BASES.items():
            union_parts.append(f"""
                SELECT season, age, gender, '{basis}' AS basis{dim},
                       AVG(delta) AS avg_delta, COUNT(*) AS n
                FROM ({_delta_cte(col)} SELECT * FROM d)
                GROUP BY season, age, gender{dim}
            """)
        sql = " UNION ALL ".join(union_parts)
        out = data_dir / fname
        con.execute(f"COPY ({sql}) TO '{out}' (FORMAT PARQUET)")
        cnt = con.execute(
            f"SELECT COUNT(*) FROM read_parquet('{out}')"
        ).fetchone()[0]
        print(f"wrote {out}  ({cnt:,} rows)")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", required=True, type=Path)
    args = ap.parse_args()
    build(args.data_dir)


if __name__ == "__main__":
    main()
