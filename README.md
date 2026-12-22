# Slipstream

[![CI](https://github.com/gvogas/F1-Tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/gvogas/F1-Tracker/actions/workflows/ci.yml)

An F1 live timing and telemetry app. It shows live sessions, lets you replay any session since 2023, and covers standings, the calendar and driver stats.

**Status:** under construction. See the [design spec](docs/specs/2026-12-12-slipstream-design.md).

## Local development

Prerequisites: Node >= 24, pnpm 10, and Docker Desktop running (tests use Testcontainers).

```sh
docker compose up -d      # local Postgres
cp .env.example .env
pnpm i
pnpm dev
pnpm test
```

On Windows, Testcontainers needs Docker's `resources\bin` directory on `PATH`. The Docker Desktop installer normally adds it; restart your terminal after installing.

## API

With Postgres running and `DATABASE_URL` exported, `pnpm --filter @slipstream/api dev` serves the REST API on port 3000. Every route is documented at <http://localhost:3000/docs>.

The web dev server on port 5173 forwards `/api` to it. When building the web app for a host that does not serve the API itself, set `VITE_API_URL` to the API's origin.

## Live

`pnpm --filter @slipstream/worker dev` also keeps something on air. During a session it follows the F1 Live Timing feed. Otherwise it plays the latest race it has data for, on a loop, through the same path. The API relays either one at `/api/live/stream` as server-sent events. Run one worker at a time, and give it a direct Postgres connection: transaction poolers do not support `LISTEN`.

## Data sources

| Source                                                          | Used for                                                             |
| --------------------------------------------------------------- | -------------------------------------------------------------------- |
| F1 Live Timing SignalR                                          | Live timing. Unofficial.                                             |
| OpenF1 (free tier)                                              | Historical sessions and telemetry. Never polled during live windows. |
| Jolpica                                                         | Schedule, results and standings.                                     |
| Open-Meteo                                                      | Weather forecasts.                                                   |
| [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) | Circuit outlines (MIT).                                              |

## Backfill

Load historical data into a local database:

```sh
docker compose up -d
export DATABASE_URL=postgres://slipstream:slipstream@127.0.0.1:5432/slipstream
pnpm --filter @slipstream/db migrate
pnpm --filter @slipstream/worker backfill --from 2024 --to 2024
```

`tsx` does not load `.env`, so `migrate` and `backfill` need `DATABASE_URL` exported in your shell (the local Docker URL is shown above).

Expect roughly 1–2 hours per season because of upstream rate limits (OpenF1 defaults to 20 requests/minute). Re-runs skip work that already succeeded; pass `--force` to redo it. A session OpenF1 has no drivers or laps for is counted as `incomplete` and is tried again on the next run.

Do not run the worker and a backfill at the same time: each process has its own rate limiter, so the effective request rate doubles and upstreams answer HTTP 429.

---

Unofficial. Not associated with Formula 1 companies. F1 and related marks are trademarks of Formula One Licensing B.V.
