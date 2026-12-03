# Neon read-only SQL proxy (`/api/query`)

A single Vercel serverless function that runs read-only SQL against the Neon
Postgres copy of the anonymized mock dataset, so the browser app can query Neon
without ever holding a DB credential.

Vercel serves **both** the static site (`web/`, via the rewrites in
`../vercel.json`) and this function, so the frontend calls `/api/query` on the
same origin — no CORS and no URL to configure.

## How it works

- Connects with the **`web_ro`** Postgres role — `SELECT` only, transactions
  forced read-only, `statement_timeout = 30 s`. Even a write attempt is rejected.
- The handler answers on its own after 18 s with a JSON `504` (CORS headers
  included), before Vercel's 20 s `maxDuration` would kill it with a bare
  platform error that browsers report as a CORS failure.
- `query.mjs` also validates that the request is a single `SELECT` / `WITH`
  statement before running it.
- Type parsers keep the row shapes the app expects (dates as `YYYY-MM-DD`
  strings, int8/numeric as JS numbers).

## Deploy (all-Vercel)

From the repo root:

```bash
vercel --prod
```

Set the env var once, to the **read-only** DSN (never the `neondb_owner` one):

```bash
vercel env add DATABASE_URL production   # paste the web_ro DSN, then redeploy
```

The `web_ro` DSN is in `db/.neon_web_ro_dsn.txt` (gitignored, and excluded from
the deploy by `.vercelignore`). `db/` is never uploaded.

## Local test

```bash
export DATABASE_URL="$(cat db/.neon_web_ro_dsn.txt)"
node api/dev-server.mjs        # http://localhost:3100/api/query
curl -s localhost:3100/api/query -H 'content-type: application/json' \
  -d '{"sql":"select count(*) as n from results"}'
```

To run the static site against a standalone proxy during local dev, start the
web dev server and load it with `?api=http://localhost:3100`.
