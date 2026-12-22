# Slipstream — Design Spec

**Date:** 2026-12-12
**Status:** Built, except deployment and the F1 static archive fallback (§5)
**One-liner:** An F1 live timing and telemetry app. It shows live sessions, lets you replay any session since 2023, and covers standings, the calendar and driver stats.
**Purpose:** A portfolio project for full-stack roles. Every architectural choice should be easy to explain in an interview.

---

## 1. Goals and non-goals

### Goals
1. **Something is always moving.** The Live page shows a live session when one is running. Otherwise it plays back the most recent race, clearly labelled `REPLAY`.
2. **Replay any session since 2023** with a scrubber, playback speed, the timing tower and the track map.
3. **Our own data layer.** Data from the F1 Live Timing feed, OpenF1, Jolpica, Open-Meteo and f1-circuits is ingested into Postgres. The frontend never calls upstream APIs.
6. **Zero cost for data.** Only free, keyless sources. No paid API tiers, ever.
4. **End-to-end types.** One set of Zod schemas validates upstream data, defines API contracts and types the frontend.
5. **Visible quality bar.** CI on every PR, tests against a real database, readable milestone PRs.

### Non-goals (v2.0)
- AI features of any kind (dropped from v1).
- Telemetry from before 2023.
- Push notifications, fantasy, betting, or social features.
- A native mobile app. The web app is responsive instead.
- Deployment. It's deferred, but the architecture has to stay deployable to a host that runs long-lived Node processes (see §10).

---

## 2. Architecture

```
                 ┌──────────────┐        ┌──────────────┐
   F1 LiveTiming▶│              │        │              │
   OpenF1 ──────▶│              │        │              │
   Jolpica ─────▶│ apps/worker  │──SQL──▶│   Postgres   │
   Open-Meteo ──▶│              │        │              │
   f1-circuits ─▶│              │        │              │
                 │  (pg-boss)   │        │  (Supabase)  │
                 │              │─NOTIFY▶│              │
                 └──────────────┘        └──────┬───────┘
                                       SQL + LISTEN
                                                │
                                         ┌──────▼───────┐   REST (JSON)    ┌─────────────┐
                                         │  apps/api    │◀────────────────▶│  apps/web   │
                                         │  (Fastify)   │──── SSE ────────▶│ (React SPA) │
                                         └──────────────┘                  └─────────────┘
                                                ▲  verifies JWT                   │
                                                └──────── Supabase Auth ◀─────────┘ (GitHub OAuth)
```

### Monorepo layout (pnpm workspaces + Turborepo)

| Path | Responsibility |
|---|---|
| `apps/web` | React 19 + Vite + TypeScript, TanStack Router and Query, Tailwind v4, Zustand for live and replay state |
| `apps/api` | Fastify 5 with `fastify-type-provider-zod`. Serves REST and SSE, verifies Supabase JWTs, serves OpenAPI docs at `/docs` |
| `apps/worker` | pg-boss jobs: scheduled syncs, telemetry fetched on first replay, the live SignalR recorder, and the replay broadcaster |
| `packages/db` | Drizzle schema, migrations, typed query helpers. Used by the API and the worker |
| `packages/shared` | Zod schemas (upstream payloads, API DTOs, live events), the pure `liveReducer`, time and format utilities |
| `packages/config` | Shared tsconfig, ESLint and Prettier presets |

**Rules for each part:**
- `web` imports only `shared`.
- `api` and `worker` import `db` and `shared`.
- Nothing imports from an `apps/*` package.

---

## 3. Data sources

| Source | Used for | Notes |
|---|---|---|
| **F1 Live Timing feed** (`livetiming.formula1.com/signalr`, the classic ASP.NET SignalR protocol; unofficial) | **Live sessions:** TimingData (positions, gaps, intervals, sectors, lap times), TimingAppData (tyres and stints), RaceControlMessages, TrackStatus, LapCount, WeatherData, SessionInfo, DriverList | Free with no login. Since the 2025 Dutch GP, `Position.z` (GPS) and `CarData.z` (telemetry) need an F1 TV login, so **we don't use them live.** The static archive (`livetiming.formula1.com/static/…`) is a fallback source for past sessions. |
| **OpenF1** (`api.openf1.org/v1`) | **Past sessions only:** meetings, sessions, drivers, laps, stints, pit, intervals, race_control, weather, location, car_data | The free "Community" tier covers every session since 2023, with no key, at 3 requests a second and 30 a minute. Live access is paid, so **we never call OpenF1 during a live window** (session start − 30 min to end + 30 min). The free tier is reported to return 401 then. Jobs that need OpenF1 are pushed to after the window. |
| **Jolpica** (`api.jolpi.ca/ergast/f1`, the Ergast successor) | season schedule, race results, driver and constructor standings, canonical driver and constructor IDs | Free, non-commercial. Slow-moving data, synced on a schedule |
| **Open-Meteo** (`api.open-meteo.com`) | hourly forecast at each circuit (temperature, rain probability, wind) for the race weekend | Free, no key. Shown on Home and Calendar |
| **bacinger/f1-circuits** (GeoJSON, MIT licence; vendored into the repo) | accurate track outlines for every circuit | Used by every map. The replay map projects OpenF1 x/y onto it through a fitted transform for each circuit (see §7) |

**Licensing:** every source is used under free, non-commercial terms. The README and footer say "Unofficial. Not associated with Formula 1 companies. F1 and related marks are trademarks of Formula One Licensing B.V." No F1 logos are used.

- Every upstream response is parsed with Zod at the ingestion boundary. When a payload fails, the worker logs it and records it in `ingestion_runs`, and never writes bad rows.
- A token-bucket rate limiter for each upstream, configured through environment variables, wraps every call. Retries use exponential backoff with jitter.

### Identity resolution
- OpenF1 and F1 Live Timing key drivers by car number. Jolpica uses string IDs such as `max_verstappen`.
- The `drivers` table uses the Jolpica ID as its key.
- `session_entries` maps `(session_key, driver_number)` to `driver_id` and `team_id`, matched on season, number and surname.
- When a match can't be made, the entry goes to a review log instead of being guessed. This is a deliberate, testable unit.

---

## 4. Data model (Drizzle, Postgres)

**Reference data**
- `circuits` (id, name, locality, country, lat, lng, `outline` jsonb: the f1-circuits GeoJSON line projected to a normalised 0–1000 plane, `outline_length`, `openf1_transform` jsonb: an affine transform fitted from OpenF1 x/y to the outline plane, computed once from the first hydrated lap)
- `weather_forecasts` (meeting_key, at, temp_c, rain_prob, wind_kmh, fetched_at), from Open-Meteo
- `teams` (id = Jolpica constructorId, name, colour)
- `drivers` (id = Jolpica driverId, code, first_name, last_name, nationality, headshot_url)

**Calendar**
- `meetings` (meeting_key PK, season, round, name, circuit_id, date_start)
- `sessions` (session_key PK, meeting_key FK, kind enum `practice|qualifying|sprint_qualifying|sprint|race`, name, starts_at, ends_at, `telemetry_status` enum `none|queued|hydrating|ready|failed|evicted`, telemetry_bytes, last_accessed_at)
- `session_entries` (session_key, driver_number, driver_id, team_id). PK (session_key, driver_number)

**Timing (light data, synced for all sessions since 2023)**
- `laps` (session_key, driver_id, lap_number, lap_ms, s1_ms, s2_ms, s3_ms, pit_out, started_at). PK (session_key, driver_id, lap_number)
- `stints` (session_key, driver_id, stint_number, compound, lap_start, lap_end, tyre_age_at_start)
- `pit_stops` (session_key, driver_id, lap_number, duration_ms, at)
- `timing_samples` (session_key, at, driver_id, position, gap_to_leader_ms, gap_to_leader_laps, interval_ms, interval_laps). Feeds the replay tower. Positions and intervals are merged, so each row is the driver's full state at `at`. Lapped cars have the `_laps` value instead of `_ms`
- `race_control` (session_key, at, lap_number, category, flag, scope, message)
- `weather` (session_key, at, air_c, track_c, humidity, wind_ms, wind_dir, rainfall)
- `results` (session_key, driver_id, position, grid, status, points, time_ms, gap_ms, q1_ms, q2_ms, q3_ms). Races, sprints and qualifying
- `driver_standings` and `constructor_standings` (season, round, entity_id, position, points, wins)

**Telemetry (heavy data, fetched the first time a session is replayed)**
- `location_chunks` (session_key, driver_id, t0, n, `xs` int2[], `ys` int2[], `dt` int2[]): one row per driver per 60 s window. Coordinates are quantised.
- `car_chunks` (session_key, driver_id, t0, n, packed int2 arrays of dt, speed, throttle, brake, gear, rpm and drs)
- Packing cuts storage by about 10× compared with a row per sample. That keeps a race at a few MB and fits Supabase's free tier.
- **Eviction:** when total telemetry passes `TELEMETRY_BUDGET_MB`, the sessions with the oldest `last_accessed_at` move to `evicted`. Their chunks are deleted, and the next replay request fetches them again. The latest race is pinned so it's never evicted.

**Users and operations**
- `user_favourites` (user_id uuid = Supabase `auth.users.id`, driver_id nullable, team_id nullable)
- `live_batches` (seq, batch, created_at) and the `live_seq` sequence. See §5
- `ingestion_runs` (id, job, started_at, finished_at, status, rows_written, error)

**Indexes:** every timing table is indexed on `(session_key, at)`. Standings are indexed on `(season, round)`.

---

## 5. Worker jobs (pg-boss)

| Job | Trigger | Does |
|---|---|---|
| `sync:calendar` | daily, cron | Jolpica schedule, then upsert meetings, sessions and circuits. Outlines come from the vendored f1-circuits GeoJSON |
| `sync:forecasts` | every 3 h during race weeks | Open-Meteo hourly forecast at the circuit's coordinates, written to `weather_forecasts` |
| `sync:session-light` | 45 min after each session ends (outside the OpenF1 live window), plus a one-off backfill for 2023 onward | OpenF1 laps, stints, pit, position, intervals, race_control and weather, plus Jolpica results (race, sprint and qualifying). Recorded as `incomplete`, and retried, while OpenF1 has no drivers or laps. Replaces the provisional rows the live recorder wrote |
| `sync:standings` | after each race's `sync:session-light` | Jolpica standings for the season |
| `hydrate:telemetry` | on demand: the API sets `telemetry_status = queued` and sends `NOTIFY telemetry_requested`; singleton per session; deferred during live windows | OpenF1 location and car_data. (A fallback to the F1 static archive, `Position.z` / `CarData.z`, is not built yet.) Then pack into chunks, set status `ready`, then evict if over budget |
| live session (`apps/worker/src/live`, a supervised loop, not a pg-boss job) | runs when a session is inside `[starts_at − 15 min, ends_at + 30 min]` | subscribes to the F1 Live Timing SignalR hub (no auth) and gets the initial state, then streams diffs. A source adapter translates the feed's topics into normalised `LiveEvent`s. Also records timing samples, laps, stints, race control and weather provisionally. Reconnects with backoff, and falls back to the replay broadcast for five minutes after repeated failures |
| (all OpenF1 jobs) | deferred while any session is in its live window | a scheduler guard, so free-tier calls never hit OpenF1 during live sessions |
| replay broadcast (same loop) | runs whenever no session is live | plays the latest race's stored data at 1× through the same `LiveEvent` path and loops it, with `mode: "replay"` |

**Path from worker to API**
- The worker writes events to the DB, then sends `NOTIFY live, <batch>`.
- Batches stay under Postgres's 8 KB payload limit. If a batch is larger, it's written to `live_batches` and the notification carries only a pointer.
- An API that has just connected sends `NOTIFY live_hello`, and the worker answers with the whole state. So a restarted API or a lost batch heals itself.

---

## 6. API (Fastify)

All routes are typed with Zod and documented as OpenAPI at `/docs`.

```
GET  /healthz
GET  /api/calendar/:season
GET  /api/sessions/:sessionKey                 session + entries + circuit outline
GET  /api/sessions/:sessionKey/laps|stints|pit-stops|race-control|results|weather
GET  /api/sessions/:sessionKey/timing?from&to   timing_samples in [from, to), at most 30 min,
                                               plus each driver's state just before `from`
GET  /api/sessions/:sessionKey/telemetry?from&to&kind=location|car&drivers=
       200 → packed chunks
       202 → { status: "queued"|"hydrating"|"failed"|"unavailable" }; asks for hydration when needed
GET  /api/standings/:season/drivers|constructors   latest table, with per-round history
GET  /api/standings/:season/races              every driver's result in every race
GET  /api/drivers/:driverId                    profile + career summary
GET  /api/drivers/:driverId/seasons/:season    results, stats, teammate head-to-head
GET  /api/home                                 next session, standings leaders, latest race battles
GET  /api/live/snapshot                        current LiveState
GET  /api/live/stream                          SSE: `snapshot` then `delta` events; supports Last-Event-ID
GET  /api/me/favourites            (auth)
PUT  /api/me/favourites            (auth)
```

**Live fan-out**
- The API keeps one `LISTEN live` connection and folds events into an in-memory `LiveState` using the shared `liveReducer`. It's the same pure function the web client and the tests use.
- Each SSE client gets a snapshot, then deltas.
- Each event has a monotonic sequence ID, so a reconnect with `Last-Event-ID` gets only what it missed.
- There's a heartbeat every 15 s.
- One upstream poller serves N clients.

**Auth**
- A `requireUser` hook verifies the Supabase JWT (HS256 with `SUPABASE_JWT_SECRET`, or JWKS) and attaches `userId`.
- Every route except `/api/me/*` is public.

**Cross-cutting:** pino structured logs, a request ID, `@fastify/rate-limit`, CORS limited to the web origin, ETag and Cache-Control on historical endpoints (one hour once a session is a week old, 30 s before that or while it has no data).

---

## 7. Frontend (apps/web)

### Routes

| Route | Content |
|---|---|
| `/` **Home** | "Battles to watch" cards (from mockup C), countdown to the next session with the race-weekend forecast (Open-Meteo), championship leaders, a "Live now" or "Watch the latest race" call to action |
| `/live` **Live** | The variant A dashboard: header (session, LIVE or REPLAY badge, weather, lap counter), timing tower (INT/LEADER toggle, tyre, fastest lap, and a highlight for cars within a second of the one ahead: "DRS range" up to 2025), canvas track map, focus-driver panel (in replay: speed, gear, throttle, brake, DRS; while live: last and best lap, sectors, tyre and stint, gap trend, because live car telemetry isn't free), race control feed and ticker. Optional panels from variant B: **tyre stints** and **gap to leader chart** |
| `/replay` | Session picker: season, then meeting, then session |
| `/replay/:sessionKey` | The Live layout plus a playback bar: play/pause, 1/2/5/10/20×, a scrubber with lap markers and race control flags, jump to lap. Shows a hydration progress state while telemetry is fetched |
| `/standings/:season?` | Driver and constructor tables, points progression chart, per-race results matrix |
| `/calendar/:season?` | Season schedule with a mini track outline for each round, session times in the browser's local time zone, the weekend forecast, results links for past races |
| `/drivers/:driverId` | Season stats, results history, teammate head-to-head (quali and race) |
| `/profile` | Sign in with GitHub, choose favourite driver and team |

### Live and replay client engine
- `useLiveStream()` wraps `EventSource`, applies `liveReducer`, and writes to a Zustand store. It reconnects with backoff.
- `PlaybackClock` (replay only) runs a session-time clock with speed and seek. Data loads in 5-minute windows ahead of the playhead, through TanStack Query, with prefetching. `ReplayEngine` folds the same events as the live stream; playing forward is incremental and seeking rebuilds from the start.
- **Track map:** Canvas 2D with interpolation in `requestAnimationFrame` between samples, so cars move smoothly at 60 fps from about 4 Hz data. The circuit outline comes from `circuits.outline` (f1-circuits).
- **Map position source** (one interface, `PositionSource`, with two implementations):
  - **Replay:** real OpenF1 x/y, projected onto the outline through `openf1_transform`.
  - **Live: estimated.** GPS isn't free live, so each car's distance along the lap is estimated from free timing data: its last sector crossing plus elapsed time at its usual pace, waiting at the next line until the feed reports it. A car without a known crossing is placed `gap_to_leader` behind the leader. The estimate is corrected at every sector crossing. The map shows an `EST. POSITIONS` tag. This estimator is a pure, well-tested function, and a good engineering story.
- Live and replay share every presentational component. Only the data source differs.

### Favourites
- The favourite driver and team are highlighted in the tower, on the map and in the standings. Signed-out users get the same highlight from `localStorage`.

### Responsive
- Desktop first.
- At 1024 px or below, Live stacks: header, compact tower, map, panels.
- The focus-driver panel becomes a bottom sheet.
- The map stays interactive.

### Design system (from mockup A, carried over as Tailwind v4 `@theme` tokens)

| Token | Value |
|---|---|
| `--color-red` | `#FF1801` |
| `--color-bg-0 / 1 / 2` | `#070B14` / `#0C1221` / `#141C30` |
| `--color-line` | `#1C2640` |
| `--color-text / muted / dim` | `#EEF2FA` / `#8A96B2` / `#4A5675` |
| sector colours | purple `#B26BFF`, green `#22D46A`, yellow `#FACC15` |
| tyres | S `#FF2D2D`, M `#FFD12E`, H `#F0F0F0`, I `#43B02A`, W `#0067AD` |
| team colours | from the DB (`teams.colour`), never hard-coded |

- **Type:** Inter Tight (400/500/600/800) for UI. JetBrains Mono (500/700) with `tabular-nums` for every number.
- **Style:** square edges, 1 px rules, skewed red brand mark, uppercase tracked labels. No glassmorphism, no cyan accent, no animated gradients, and no decorative pulsing.
- **Motion:** only where it carries data (car movement, tower position changes). Respects `prefers-reduced-motion`.

### Accessibility
- The tower is a semantic table with `aria-live="polite"` announcements for position changes, throttled.
- Colours are never the only signal: sectors and tyres also have text labels.
- Every control is reachable by keyboard.
- WCAG AA contrast on the token pairs.

---

## 8. Testing and CI

| Layer | Tool | Covers |
|---|---|---|
| Unit | Vitest | `liveReducer`, identity resolution, chunk pack/unpack, `PlaybackClock`, formatting |
| Ingestion integration | Vitest + Testcontainers Postgres + recorded upstream fixtures (msw) | each job is idempotent (running twice gives the same rows), Zod rejections recorded, eviction |
| API integration | Vitest + `fastify.inject` + Testcontainers | route contracts, 202 hydrate flow, SSE snapshot/delta/resume, auth guard |
| Web components | Vitest + Testing Library | tower rendering, INT/LEADER toggle, playback controls |
| E2E smoke | Playwright against a seeded DB | Home renders, then Live in replay mode shows 20+ tower rows and a moving map, then Replay scrub works |

- **CI (GitHub Actions):** install with the pnpm cache, then `turbo lint typecheck test build`, then Playwright. Runs on every PR. Turbo remote caching is optional.
- **README:** status badges, an architecture diagram, a GIF, and the reasoning behind each decision ("Why SSE", "Why pack telemetry").

---

## 9. Milestones (one PR each into `main`)

0. **History reset.** Orphan branch with the scaffold and this spec, then force-push `main` (only after a final confirmation). Push the mockup to `prototype/dashboard-variants`.
1. **Scaffold and CI.** Workspaces, Turbo, configs, empty apps, docker-compose Postgres, GitHub Actions green.
2. **Schema and ingestion.** Drizzle schema and migrations, upstream clients with Zod and the rate limiter, sync jobs, identity resolution, backfill for 2023 onward.
3. **API.** REST routes, OpenAPI, caching headers, integration tests.
4. **Live pipeline.** `liveReducer`, the F1 SignalR client and source adapter (tested with recorded feed fixtures), `live:replay-broadcast`, NOTIFY/LISTEN, SSE with resume, position estimator.
5. **Live page.** Design tokens, layout, tower, canvas map, focus panel, race control, optional B panels, responsive.
6. **Replay.** Session picker, telemetry hydration flow, packed chunks and eviction, `PlaybackClock`, scrubber.
7. **Remaining pages.** Home, Standings, Calendar, Driver pages.
8. **Auth and profile.** Supabase GitHub OAuth, JWT guard, favourites, highlighting across the app.

---

## 10. Hosting assumptions (decision deferred)

- The API and worker are **long-running Node processes**, because of SSE and LISTEN. That rules out serverless functions for them.
- They're likely to run on Fly.io, Railway or Render. The web app is a static build and can go anywhere.
- Postgres runs on Supabase. The worker's LISTEN connection needs a **direct (non-pooled)** connection string. Supabase's transaction pooler doesn't support LISTEN.
- All configuration comes from environment variables, validated at boot with Zod.

---

## 11. Risks

| Risk | Mitigation |
|---|---|
| The F1 Live Timing feed is unofficial and could change or gate more topics | The source adapter isolates it. If it breaks, Live drops to replay broadcast, which is already a first-class path. No paid fallback by design |
| OpenF1's free tier is unavailable during live sessions | A scheduler guard defers every OpenF1 job until after the live window |
| Estimated live positions drift from reality | Corrected at every sector crossing, clearly labelled `EST.`, and replaced by real GPS in replay once the session is hydrated |
| Telemetry storage on the Supabase free tier | Packed chunks, an eviction budget, the latest race pinned |
| Upstream schema drift | Zod at the boundary, failed runs visible in `ingestion_runs` |
| Driver identity mismatches between sources | Explicit resolver with tests and a review log, never guessing |
| Scope creep | The non-goals in §1. Milestones ship one at a time |
