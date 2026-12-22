# Slipstream

[![CI](https://github.com/gvogas/F1-Tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/gvogas/F1-Tracker/actions/workflows/ci.yml)

An F1 live timing and telemetry app. It shows live sessions, lets you replay any session since 2023, and covers standings, the calendar and driver stats.

![The replay dashboard: timing tower, track map and the driver in focus](docs/replay.png)

_The screenshot shows the made-up demo season described below._

- **Live**: timing tower, track map, tyres, race control and weather over server-sent events. When no session is on, the latest race plays on a loop, labelled as a replay.
- **Replay**: any stored session at 1× to 20×, with a scrubber, flags on the timeline and real GPS positions.
- **Home, standings, calendar and driver pages** built from the same database.
- **Favourites** kept in the browser, or on your account after signing in with GitHub.

The [design spec](docs/specs/2026-12-12-slipstream-design.md) has the details.

## How it fits together

```mermaid
flowchart LR
  F1[F1 Live Timing] --> W
  OF[OpenF1] --> W
  JO[Jolpica] --> W
  OM[Open-Meteo] --> W
  W["apps/worker<br/>sync jobs, live feed, replays"] -- SQL --> DB[(Postgres)]
  W -- NOTIFY --> DB
  DB -- "SQL, LISTEN" --> A["apps/api<br/>Fastify"]
  A -- "JSON, server-sent events" --> B["apps/web<br/>React"]
  B -. "GitHub sign-in" .-> SB[Supabase Auth]
  A -. "checks tokens" .-> SB
```

`packages/shared` holds the Zod contracts and the live reducer, and `packages/db` the schema and migrations. The web app may import only `shared`, and lint enforces it.

### Why it is built this way

- **One reducer for everything.** The worker, the API and the browser fold the same events with the same pure function. A live session and a replay differ only in where the events come from.
- **Server-sent events, not WebSockets.** Data flows one way. The browser reconnects by itself and sends the last event it saw, so it gets only what it missed.
- **Postgres as the message bus.** `NOTIFY` carries live batches and pg-boss runs the jobs, so there is no Redis or broker to operate. Batches over the 8 KB limit go through a table.
- **Packed telemetry.** GPS and car data are stored as arrays, one row per driver and minute, at about a tenth of the size of a row per sample. It is fetched the first time a session is replayed and evicted by a size budget.
- **Estimated live positions.** GPS is not free during a session, so the live map works out each car's place from its sector times and says so. Replays use the real thing.

## Local development

Prerequisites: Node >= 24, pnpm 10, and Docker Desktop running (tests use Testcontainers).

```sh
docker compose up -d      # local Postgres
pnpm i
pnpm build
export DATABASE_URL=postgres://slipstream:slipstream@127.0.0.1:5432/slipstream
pnpm --filter @slipstream/db migrate
pnpm --filter @slipstream/db demo      # a made-up season, for an empty database
```

Then start these, each in its own terminal with `DATABASE_URL` exported, and open <http://localhost:5173>:

```sh
pnpm --filter @slipstream/api dev
pnpm --filter @slipstream/worker live:replay-broadcast   # Live, without calling any upstream service
pnpm --filter @slipstream/web dev
```

For real data, skip `demo`, run a [backfill](#backfill) and start `pnpm --filter @slipstream/worker dev` in place of the broadcast. `.env.example` lists every setting; nothing loads `.env` for you.

On Windows, Testcontainers needs Docker's `resources\bin` directory on `PATH`. The Docker Desktop installer normally adds it; restart your terminal after installing.

## Checks

```sh
pnpm lint && pnpm typecheck && pnpm test
pnpm --filter @slipstream/e2e exec playwright install chromium   # once
pnpm build && pnpm --filter @slipstream/e2e e2e                  # needs the demo season
```

CI runs all of them, and `prettier --check`, on every pull request.

## API

With Postgres running and `DATABASE_URL` exported, `pnpm --filter @slipstream/api dev` serves the REST API on port 3000. Every route is documented at <http://localhost:3000/docs>.

The web dev server on port 5173 forwards `/api` to it. When building the web app for a host that does not serve the API itself, set `VITE_API_URL` to the API's origin.

## Live

`pnpm --filter @slipstream/worker dev` also keeps something on air. During a session it follows the F1 Live Timing feed. Otherwise it plays the latest race it has data for, on a loop, through the same path. The API relays either one at `/api/live/stream` as server-sent events. Run one worker at a time, and give it a direct Postgres connection: transaction poolers do not support `LISTEN`.

## Accounts

Accounts are optional. Without them, favourites stay in the browser. To turn them on, create a Supabase project, enable GitHub as a sign-in provider, allow `<web origin>/profile` as a redirect URL, and set:

| Where | Variable                                                                                             |
| ----- | ---------------------------------------------------------------------------------------------------- |
| API   | `SUPABASE_URL`, and `SUPABASE_JWT_SECRET` only on a project that still uses the legacy shared secret |
| Web   | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`                                                 |

The API checks tokens itself and reads favourites over its own database connection. Row-level security is on for every table and no policy opens one to Supabase's public API.

## Deployment

The API and the worker are long-running Node processes. The web app is a static build. Set `WEB_ORIGIN` on the API, `VITE_API_URL` when building the web app, and `TRUST_PROXY_HOPS` to the number of proxies in front of the API; otherwise all visitors share one rate limit.

## Data sources

| Source                                                          | Used for                                                             |
| --------------------------------------------------------------- | -------------------------------------------------------------------- |
| F1 Live Timing SignalR                                          | Live timing. Unofficial.                                             |
| OpenF1 (free tier)                                              | Historical sessions and telemetry. Never polled during live windows. |
| Jolpica                                                         | Schedule, results and standings.                                     |
| Open-Meteo                                                      | Weather forecasts.                                                   |
| [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits) | Circuit outlines (MIT).                                              |

## Backfill

Load historical data into a migrated database:

```sh
pnpm --filter @slipstream/worker backfill --from 2024 --to 2024
```

Expect roughly 1–2 hours per season because of upstream rate limits (OpenF1 defaults to 20 requests/minute). Re-runs skip work that already succeeded; pass `--force` to redo it. A session OpenF1 has no drivers or laps for is counted as `incomplete` and is tried again on the next run.

Do not run the worker and a backfill at the same time: each process has its own rate limiter, so the effective request rate doubles and upstreams answer HTTP 429.

---

Unofficial. Not associated with Formula 1 companies. F1 and related marks are trademarks of Formula One Licensing B.V.
