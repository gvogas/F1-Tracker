# Slipstream Foundation Implementation Plan (Milestones 0–2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reset the repo history, stand up the Slipstream TypeScript monorepo with green CI, and ingest every free historical data source since 2023 into Postgres.

**Architecture:** pnpm + Turborepo monorepo. `packages/db` (Drizzle) and `packages/shared` (Zod schemas and pure functions) are used by `apps/worker` (pg-boss jobs) and `apps/api` (Fastify). `apps/web` (React SPA) gets a shell only in this plan. Ingestion goes through one rate-limited, Zod-validating upstream client. Every job is idempotent (upserts) and recorded in `ingestion_runs`.

**Tech Stack:** Node ≥ 24 LTS, pnpm ≥ 10, Turborepo 2, TypeScript (strict), Fastify 5 + `fastify-type-provider-zod`, Drizzle ORM + `postgres` (postgres.js), pg-boss, Zod 4, Vitest, msw 2, `@testcontainers/postgresql`, React 19 + Vite, TanStack Router + Query, Tailwind v4, ESLint (flat config) + Prettier, GitHub Actions.

**Spec:** `docs/specs/2026-12-12-slipstream-design.md`. Read §2, §3, §4, §5 and §8 before starting.

**Later plans (written when the previous milestone merges):** M3 API · M4 live pipeline · M5 live page · M6 replay · M7 remaining pages · M8 auth and profile.

## Global Constraints

- The project name is **Slipstream**. Package scope is `@slipstream/*`.
- **Free sources only.** No API keys, no paid tiers (spec §1 goal 6).
- **Never call OpenF1 during a live window**, which runs from session `starts_at − 30 min` to `ends_at + 30 min` (spec §3).
- OpenF1 rate limits are 3 requests/s and 30 requests/min. Jolpica limits are conservative: 4 requests/s and 200 requests/hour. Both are configured through env vars `OPENF1_RPS`, `OPENF1_RPM`, `JOLPICA_RPS` and `JOLPICA_RPH`.
- Every upstream payload is parsed with Zod before any DB write. Bad payloads are recorded in `ingestion_runs` and never written (spec §3).
- Driver IDs are Jolpica `driverId` strings. Team IDs are Jolpica `constructorId`. Session and meeting PKs are OpenF1 `session_key` and `meeting_key` (spec §4).
- Data coverage is the **2023 season onward**.
- Package import rules: `web` imports only `shared`. `api` and `worker` import `db` and `shared`. Nothing imports an `apps/*` package (spec §2).
- Every env var is validated at boot with a Zod schema. A missing or invalid var makes the process exit non-zero with the var name in the message.
- README and web footer copy, verbatim: "Unofficial. Not associated with Formula 1 companies. F1 and related marks are trademarks of Formula One Licensing B.V."
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. PR bodies end with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

## Review Focus

1. **Cancelled or extra meetings.** The 2023 Emilia Romagna GP is in OpenF1 but cancelled and absent from Jolpica, and pre-season testing meetings have no round. The calendar sync must store them with `round = null` and not crash. Test in Task 16.
2. **Session naming drift.** "Sprint Shootout" (2023) and "Sprint Qualifying" (2024+) both map to `sprint_qualifying`. "Day 1/2/3" testing sessions map to `practice`. Test in Task 11.
3. **Mid-season driver changes.** Reserve and substitute drivers (Bearman at Ferrari in Jeddah 2024, Lawson and Tsunoda swapping in 2025) and drivers whose surnames have accents (Hülkenberg vs "Hulkenberg") must resolve for each session, never once per season. Test in Task 13.
4. **Upstream returns `[]` or 429.** Empty arrays for a session OpenF1 hasn't processed yet must be a no-op that leaves existing rows alone, not a delete. A 429 retries with backoff. Test in Tasks 10 and 17.
5. **A re-run, or a crash halfway through a backfill.** Running any job twice gives identical row counts. A failure leaves `ingestion_runs.status = 'failed'` with the error, and a re-run completes cleanly. Test in Tasks 15 and 17.

---

## Milestone 0 — History reset

### Task 1: Save the prototype on its own branch

**Files:**
- Branch `prototype/dashboard-variants` containing `prototypes/dashboard-variants.prototype.html`, which is currently untracked on `main`

- [ ] **Step 1:** `git switch -c prototype/dashboard-variants main`, then `git add prototypes/dashboard-variants.prototype.html`. Commit with message `prototype: three live-dashboard directions (A chosen: broadcast telemetry)`. The body should say: "Throwaway. Variant A won; B's stint/gap panels and C's battle cards were folded into the spec."
- [ ] **Step 2:** `git push -u origin prototype/dashboard-variants`. Expected: the branch exists on GitHub.
- [ ] **Step 3:** `git switch main`. Expected: the prototype file is gone from the working tree because it's tracked on the other branch. `docs/specs/` and `docs/plans/` are still there because they're untracked.

### Task 2: Orphan root commit and force-push

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `.gitignore`, `.nvmrc`, `.editorconfig`, `README.md`, `LICENSE` (MIT, George Vogas)
- Keep: `docs/specs/2026-12-12-slipstream-design.md`, `docs/plans/2026-12-12-slipstream-foundation.md`, and `.claude/` (ignored local settings)

- [ ] **Step 1:** `git switch --orphan v2`. Then run `git status --ignored` and delete only the old PHP artifacts it lists: `vendor/`, cache directories, `.env`. Leave `.claude/` and `docs/` alone. Expected: the working tree holds only `docs/` and `.claude/`.
- [ ] **Step 2:** Write the root files:
  - `package.json`: `"name": "slipstream"`, `"private": true`, `"packageManager": "pnpm@<current 10.x>"`, `"engines": {"node": ">=24"}`, and scripts `build`, `dev`, `lint`, `typecheck`, `test`, each running `turbo run <task>`.
  - `pnpm-workspace.yaml`: `apps/*` and `packages/*`.
  - `turbo.json`: tasks `build` (dependsOn `^build`, outputs `dist/**`), `typecheck` (dependsOn `^build`), `lint`, `test` (dependsOn `^build`), `dev` (persistent, no cache).
  - `.nvmrc`: `24`.
  - `README.md`: the title, the one-line description from spec line 5, a "Status: under construction" line, and the disclaimer from Global Constraints.
- [ ] **Step 3:** `pnpm install`. Expected: it succeeds with an empty workspace and creates `pnpm-lock.yaml`.
- [ ] **Step 4:** Commit everything with `chore: initial commit — Slipstream design spec and workspace root`.
- [ ] **Step 5: STOP and get George's explicit confirmation**, quoting: "This force-pushes `v2` over `origin/main`, permanently replacing all 28 existing commits. OK?" Do not continue without a yes in this conversation.
- [ ] **Step 6:** `git branch -M v2 main && git push --force origin main`. Then run `git ls-remote --heads origin`, list the branches to George, and delete every remote branch except `main` and `prototype/dashboard-variants` with `git push origin --delete <b>`. Expected: `git log origin/main --oneline` shows exactly one commit.

---

## Milestone 1 — Scaffold and CI (branch `m1-scaffold`, one PR)

### Task 3: Shared config package

**Files:**
- Create: `packages/config/package.json` (`@slipstream/config`), `packages/config/tsconfig.base.json`, `packages/config/eslint.config.js`, `packages/config/prettier.config.js`
- Create: root `eslint.config.js` and `prettier.config.js` re-exporting them, and root `tsconfig.json` (references only)

**Interfaces:**
- Produces: `@slipstream/config/tsconfig.base.json`. It sets `strict`, `noUncheckedIndexedAccess`, `module: "NodeNext"`, `target: "ES2023"` and `verbatimModuleSyntax`. Every package `extends` it.
- Produces: an ESLint flat config using typescript-eslint `recommendedTypeChecked`, plus an `import/no-restricted-paths` rule (or `eslint-plugin-boundaries`) that enforces the import rules in Global Constraints.

- [ ] **Step 1:** Write the files. Each Turbo `lint` task runs `eslint .` in its own package.
- [ ] **Step 2:** `pnpm lint`. Expected: it passes with no packages yet.
- [ ] **Step 3:** Commit with `chore(config): shared tsconfig, eslint and prettier presets`.

### Task 4: `packages/shared` with Vitest and the format utilities

**Files:**
- Create: `packages/shared/package.json` (`@slipstream/shared`, `type: module`, `exports` → `./dist/index.js`), `tsconfig.json`, `vitest.config.ts`, `src/index.ts`, `src/format.ts`
- Test: `packages/shared/src/format.test.ts`

**Interfaces:**
- Produces: `formatLapTime(ms: number): string`, `formatGap(ms: number | null, opts?: { lapped?: number }): string`, `formatInterval(ms: number | null): string`

- [ ] **Step 1: Write the failing tests**
```ts
expect(formatLapTime(94221)).toBe('1:34.221');
expect(formatLapTime(59999)).toBe('0:59.999');
expect(formatLapTime(3_723_004)).toBe('62:03.004');
expect(formatGap(1234)).toBe('+1.234');
expect(formatGap(0)).toBe('+0.000');
expect(formatGap(null)).toBe('—');
expect(formatGap(95000, { lapped: 1 })).toBe('+1 LAP');
expect(formatGap(0, { lapped: 3 })).toBe('+3 LAPS');
expect(formatInterval(987)).toBe('+0.987');
```
- [ ] **Step 2:** `pnpm --filter @slipstream/shared test`. Expected: FAIL, functions not defined.
- [ ] **Step 3:** Implement them in `src/format.ts` and re-export from `src/index.ts`.
- [ ] **Step 4:** Run again. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(shared): lap time and gap formatting`.

### Task 5: `packages/db` with a Postgres test harness

**Files:**
- Create: `docker-compose.yml` (service `db`: `postgres:17`, port `5432`, user/password/db `slipstream`, named volume)
- Create: `packages/db/package.json` (`@slipstream/db`), `drizzle.config.ts`, `src/index.ts`, `src/client.ts`, `src/schema/index.ts` (empty for now), `src/testing.ts`
- Create: `.env.example` with `DATABASE_URL=postgres://slipstream:slipstream@localhost:5432/slipstream`
- Test: `packages/db/src/client.test.ts`

**Interfaces:**
- Produces: `createDb(url: string): { db: PostgresJsDatabase<typeof schema>; sql: postgres.Sql; close(): Promise<void> }`
- Produces (`@slipstream/db/testing`): `startTestDb(): Promise<{ url: string; db; sql; stop(): Promise<void> }>`. It starts a `PostgreSqlContainer('postgres:17')`, runs migrations from `packages/db/drizzle/`, and returns a client. It's shared across a test file through `beforeAll`.
- Produces scripts in `packages/db/package.json`: `"generate": "drizzle-kit generate"` and `"migrate": "tsx src/migrate.ts"`. The second applies `drizzle/` to `DATABASE_URL`.

- [ ] **Step 1: Write the failing test.** `startTestDb()`, then ``await sql`select 1 as x` `` gives `[{ x: 1 }]`, then `stop()`.
- [ ] **Step 2:** Run it. Expected: FAIL, module missing.
- [ ] **Step 3:** Implement `createDb` and `startTestDb`. Migrations run with `drizzle-orm/postgres-js/migrator`. When the folder is empty, it's a no-op.
- [ ] **Step 4:** Run it. Expected: PASS. Docker must be running.
- [ ] **Step 5:** Commit with `feat(db): drizzle client and testcontainers harness`.

### Task 6: `apps/api` skeleton

**Files:**
- Create: `apps/api/package.json` (`@slipstream/api`), `src/env.ts`, `src/app.ts`, `src/server.ts`
- Test: `apps/api/src/app.test.ts`, `apps/api/src/env.test.ts`

**Interfaces:**
- Produces: `loadEnv(raw: NodeJS.ProcessEnv): ApiEnv`. `ApiEnv` has `PORT` (default 3000), `DATABASE_URL` (required URL), `WEB_ORIGIN` (default `http://localhost:5173`) and `LOG_LEVEL` (default `info`). It throws `EnvError` with the name of each failing var.
- Produces: `buildApp(deps: { env: ApiEnv; db?: Db }): FastifyInstance`. It uses the zod type provider, `@fastify/cors` restricted to `WEB_ORIGIN`, and pino with request IDs.
- Routes: `GET /healthz` returns `{ status: 'ok', version: string }`.

- [ ] **Step 1: Write the failing tests.** `buildApp(...).inject({ url: '/healthz' })` gives status 200 and `json().status === 'ok'`. `loadEnv({})` throws with a message containing `DATABASE_URL`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. `server.ts` calls `loadEnv(process.env)`, then `buildApp`, then `listen`. `dev` runs `tsx watch src/server.ts`.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(api): fastify skeleton with env validation and healthz`.

### Task 7: `apps/worker` skeleton

**Files:**
- Create: `apps/worker/package.json` (`@slipstream/worker`), `src/env.ts`, `src/boss.ts`, `src/main.ts`
- Test: `apps/worker/src/env.test.ts`, `apps/worker/src/boss.test.ts`

**Interfaces:**
- Produces: `loadWorkerEnv(raw): WorkerEnv`. Fields: `DATABASE_URL`; `OPENF1_RPS`=3, `OPENF1_RPM`=30, `JOLPICA_RPS`=4, `JOLPICA_RPH`=200 (numbers, with these defaults); `LOG_LEVEL`.
- Produces: `startBoss(url: string): Promise<PgBoss>`. It creates and starts pg-boss with schema `pgboss`.

- [ ] **Step 1: Write the failing tests.** `loadWorkerEnv({ DATABASE_URL: 'postgres://x' }).OPENF1_RPM === 30`. Then, against `startTestDb()`: `startBoss(url)` followed by `boss.send('noop', {})` returns a job id.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. `main.ts` boots the env and boss and logs `worker ready`.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(worker): pg-boss skeleton with env validation`.

### Task 8: `apps/web` shell with design tokens and routes

**Files:**
- Create: `apps/web/` (Vite React TS), `src/styles.css` (Tailwind v4 `@import "tailwindcss"` plus an `@theme` block), `src/router.tsx`, `src/routes/*.tsx` (stubs), `src/components/AppShell.tsx`, `index.html` (loads the Inter Tight 400/500/600/800 and JetBrains Mono 500/700 fonts)
- Test: `apps/web/src/components/AppShell.test.tsx` (Vitest + Testing Library + jsdom)

**Interfaces:**
- `@theme` tokens, exact values from spec §7: `--color-red: #FF1801`; `--color-bg-0: #070B14`; `--color-bg-1: #0C1221`; `--color-bg-2: #141C30`; `--color-line: #1C2640`; `--color-text: #EEF2FA`; `--color-muted: #8A96B2`; `--color-dim: #4A5675`; `--color-sector-purple: #B26BFF`; `--color-sector-green: #22D46A`; `--color-sector-yellow: #FACC15`; `--color-tyre-s: #FF2D2D`; `--color-tyre-m: #FFD12E`; `--color-tyre-h: #F0F0F0`; `--color-tyre-i: #43B02A`; `--color-tyre-w: #0067AD`; `--font-sans: "Inter Tight"`; `--font-mono: "JetBrains Mono"`
- Routes, using TanStack Router code-based routing: `/`, `/live`, `/replay`, `/replay/$sessionKey`, `/standings/{-$season}`, `/calendar/{-$season}`, `/drivers/$driverId`, `/profile`. Each is a stub with its page title.
- `AppShell`: header with the skewed red brand mark and "SLIPSTREAM", nav links (Live, Replay, Standings, Calendar), and a footer with the disclaimer.

- [ ] **Step 1: Write the failing test.** Rendering `AppShell` inside a memory router shows links named `Live`, `Replay`, `Standings` and `Calendar`, and the footer text matches the Global Constraints disclaimer exactly.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement. Square corners, 1 px `--color-line` rules, uppercase tracked nav labels. No glass effects, no cyan, no pulsing.
- [ ] **Step 4:** Run it, then `pnpm --filter @slipstream/web build`. Expected: PASS, and the build succeeds.
- [ ] **Step 5:** Commit with `feat(web): app shell, design tokens and route stubs`.

### Task 9: CI workflow and PR

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `README.md` (add the CI badge and a "Local development" section: `docker compose up -d`, `pnpm i`, `pnpm dev`)

- [ ] **Step 1:** Write `ci.yml`. Trigger on `pull_request` and on `push` to `main`. One `ubuntu-latest` job: checkout, `pnpm/action-setup`, `actions/setup-node` (`node-version-file: .nvmrc`, `cache: pnpm`), `pnpm install --frozen-lockfile`, `pnpm turbo run lint typecheck test build`. Docker is available on the runner, so Testcontainers needs no service block.
- [ ] **Step 2:** Run `pnpm turbo run lint typecheck test build` locally. Expected: all green.
- [ ] **Step 3:** Commit with `ci: lint, typecheck, test and build on every PR`. Push `m1-scaffold` and open a PR titled "M1: Scaffold and CI". Expected: the CI check passes on the PR.

---

## Milestone 2 — Schema and ingestion (branch `m2-ingestion`, one PR)

### Task 10: Drizzle schema and initial migration

**Files:**
- Create: `packages/db/src/schema/{reference,calendar,timing,telemetry,users,ops}.ts`, re-exported from `src/schema/index.ts`
- Create: `packages/db/drizzle/0000_*.sql`, generated with `drizzle-kit generate`
- Test: `packages/db/src/schema.test.ts`

**Interfaces:**
- Produces every table and column listed in spec §4, with these exact names: `circuits`, `teams`, `drivers`, `weather_forecasts`, `meetings`, `sessions`, `session_entries`, `laps`, `stints`, `pit_stops`, `timing_samples`, `race_control`, `weather`, `results`, `driver_standings`, `constructor_standings`, `location_chunks`, `car_chunks`, `user_favourites`, `ingestion_runs`, `unresolved_entries` (session_key, driver_number, raw jsonb, reason, created_at).
- Enums: `session_kind` = `practice|qualifying|sprint_qualifying|sprint|race`; `telemetry_status` = `none|queued|hydrating|ready|failed|evicted`; `run_status` = `running|succeeded|failed`.
- Nullable by design: `meetings.round` (cancelled and testing meetings), and the lap/sector `*_ms` columns (deleted or incomplete laps).
- Indexes: `(session_key, at)` on `timing_samples`, `race_control` and `weather`; `(season, round)` on both standings tables.
- Times are `timestamptz` everywhere.

- [ ] **Step 1: Write the failing test.** After `startTestDb()`, `information_schema.tables` in schema `public` contains all 21 table names above. Inserting a meeting with `round: null` succeeds. Inserting a session with `kind: 'sprint_shootout'` rejects.
- [ ] **Step 2:** Run it. Expected: FAIL, tables missing.
- [ ] **Step 3:** Write the schema and run `pnpm --filter @slipstream/db drizzle-kit generate`.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(db): full v2 schema and initial migration`.

### Task 11: Upstream Zod schemas and session-kind mapping

**Files:**
- Create: `packages/shared/src/upstream/openf1.ts`, `packages/shared/src/upstream/jolpica.ts`, `packages/shared/src/upstream/openmeteo.ts`, `packages/shared/src/upstream/sessionKind.ts`
- Create: `packages/shared/test/fixtures/{openf1,jolpica,openmeteo}/*.json`, recorded once from the real APIs for Bahrain 2024 (meeting 1229 / race session 9472), Jeddah 2024 (the Bearman substitution) and the 2023 season meetings list, trimmed to 2 drivers × 5 laps where large
- Test: `packages/shared/src/upstream/*.test.ts`

**Interfaces:**
- Produces Zod schemas, each `z.array(...)` of the endpoint's row:
  - `OpenF1Meeting`, `OpenF1Session`, `OpenF1Driver`, `OpenF1Lap`, `OpenF1Stint`, `OpenF1Pit`, `OpenF1Interval`, `OpenF1RaceControl`, `OpenF1Weather`, `OpenF1Location`, `OpenF1CarData`
  - `JolpicaSchedule`, `JolpicaResults`, `JolpicaDriverStandings`, `JolpicaConstructorStandings`, `JolpicaDrivers`, `JolpicaConstructors`. These unwrap `MRData.*Table`.
  - `OpenMeteoHourly`
- Unknown extra fields are allowed (`.loose()`). Missing required fields fail.
- Produces: `mapSessionKind(openf1SessionName: string, sessionType: string): SessionKind`.

- [ ] **Step 1: Write the failing tests.** Every fixture parses with its schema. A copy of the lap fixture with `lap_number` removed fails. Session-kind mapping:
```ts
expect(mapSessionKind('Sprint Shootout','Qualifying')).toBe('sprint_qualifying');
expect(mapSessionKind('Sprint Qualifying','Qualifying')).toBe('sprint_qualifying');
expect(mapSessionKind('Sprint','Race')).toBe('sprint');
expect(mapSessionKind('Race','Race')).toBe('race');
expect(mapSessionKind('Qualifying','Qualifying')).toBe('qualifying');
expect(mapSessionKind('Practice 2','Practice')).toBe('practice');
expect(mapSessionKind('Day 2','Practice')).toBe('practice');
expect(() => mapSessionKind('Mystery','Unknown')).toThrow(/Mystery/);
```
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Record the fixtures with a one-off `scripts/record-fixtures.ts`, which is committed. Then write the schemas and the mapper.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(shared): upstream zod schemas, fixtures and session-kind mapping`.

### Task 12: Rate-limited upstream client

**Files:**
- Create: `apps/worker/src/upstream/client.ts`, `apps/worker/src/upstream/tokenBucket.ts`
- Test: `apps/worker/src/upstream/client.test.ts` (msw node server, Vitest fake timers)

**Interfaces:**
- Produces: `createUpstreamClient(opts: { name: 'openf1'|'jolpica'|'openmeteo'; baseUrl: string; limits: { perSecond: number; perMinute?: number; perHour?: number }; maxRetries?: number /*default 4*/; fetch?: typeof fetch }): { get<T>(path: string, query: Record<string,string|number|undefined>, schema: z.ZodType<T>): Promise<T> }`
- Produces errors: `UpstreamSchemaError { source; path; issues }`, `UpstreamHttpError { source; path; status }`.
- Retries on 429, 5xx and network errors, with exponential backoff `500ms × 2^attempt` plus 0–250 ms jitter. Honours `Retry-After` when present. Doesn't retry other 4xx.

- [ ] **Step 1: Write the failing tests.**
  - Firing 35 calls with `perSecond: 3, perMinute: 30` lets exactly 30 complete within 60 s of fake time.
  - A 429 then a 200 resolves after one retry.
  - A 404 rejects with `UpstreamHttpError` and status 404, with no retry.
  - A payload that fails its schema rejects with `UpstreamSchemaError` naming the path.
  - A 200 with `[]` resolves to `[]`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. One token bucket per window, and a call waits on every bucket.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(worker): rate-limited, retrying, zod-validating upstream client`.

### Task 13: Driver identity resolver

**Files:**
- Create: `packages/shared/src/identity.ts`
- Test: `packages/shared/src/identity.test.ts`

**Interfaces:**
- Produces: `resolveEntries(input: { openf1: Array<{ driver_number: number; last_name: string; team_name: string }>; jolpica: Array<{ driverId: string; permanentNumber?: string; familyName: string; constructorId: string; number?: string }> }): { resolved: Array<{ driver_number: number; driver_id: string; team_id: string }>; unresolved: Array<{ driver_number: number; reason: 'no_match'|'ambiguous'; raw: unknown }> }`
- Matching rule: compare surnames normalised (NFD, accents stripped, lower-cased). A match needs the surname to agree **and** the number to equal Jolpica's race `number` or `permanentNumber`. If the surname matches but no number does, fall back to surname alone only when it's unique in that race. Never match on number alone.

- [ ] **Step 1: Write the failing tests.**
  - `Hülkenberg` #27 matches `hulkenberg`.
  - The Jeddah 2024 fixture resolves Bearman #38 to `bearman` with team `ferrari`.
  - Verstappen racing as #1 with `permanentNumber` 33 resolves.
  - An OpenF1 driver absent from Jolpica lands in `unresolved` with reason `no_match`.
  - Two Jolpica entries with the same normalised surname and neither number matching give `ambiguous`.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(shared): driver identity resolver`.

### Task 14: Circuit outlines from f1-circuits

**Files:**
- Create: `packages/db/seed/circuits/*.geojson` and `packages/db/seed/circuits/LICENSE`, vendored from `bacinger/f1-circuits` (MIT), keeping only circuits used from 2023 onward
- Create: `packages/db/seed/circuitMap.ts`, an explicit `Record<jolpicaCircuitId, f1CircuitsFileId>` map
- Create: `packages/shared/src/geo/projectOutline.ts`
- Test: `packages/shared/src/geo/projectOutline.test.ts`, `packages/db/seed/circuitMap.test.ts`

**Interfaces:**
- Produces: `projectOutline(line: Array<[lng: number, lat: number]>): { points: Array<[x: number, y: number]>; length: number }`. It uses an equirectangular projection at the centroid latitude, scales uniformly so the longer side spans 0–1000 (aspect ratio preserved), flips y so north is up, and closes the loop.
- Produces: `circuitMap` covering every Jolpica `circuitId` that appears in the 2023–2026 schedules.

- [ ] **Step 1: Write the failing tests.**
  - Projecting a 2:1 lng/lat rectangle at the equator gives x spanning 0–1000 and y spanning 0–500 (±1).
  - The first point equals the last.
  - `length > 0`.
  - For every circuitId in the recorded 2023 and 2024 schedule fixtures, `circuitMap[id]` exists and its file is present.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Vendor the files, write the map, and implement the projection.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat: vendored f1-circuits outlines and projection`.

### Task 15: Job runner with ingestion_runs and the live-window guard

**Files:**
- Create: `apps/worker/src/jobs/runJob.ts`, `packages/shared/src/liveWindow.ts`
- Test: `apps/worker/src/jobs/runJob.test.ts`, `packages/shared/src/liveWindow.test.ts`

**Interfaces:**
- Produces: `runJob<T>(db: Db, name: string, fn: (ctx: { addRows(n: number): void; log: Logger }) => Promise<T>): Promise<T>`. It inserts an `ingestion_runs` row with `running`, then updates it to `succeeded` with `rows_written` or to `failed` with `error` (message plus first stack line), and rethrows on failure.
- Produces: `LIVE_WINDOW_BEFORE_MS = 30*60_000`, `LIVE_WINDOW_AFTER_MS = 30*60_000`.
- Produces: `liveWindowEnd(now: Date, sessions: Array<{ starts_at: Date; ends_at: Date }>): Date | null`. It returns the end of the live window containing `now` (`ends_at + 30 min`), or `null` when outside every window.

- [ ] **Step 1: Write the failing tests.**
  - For a session from 14:00 to 16:00 UTC: at 13:29 the result is `null`; at 13:30 it's 16:30; at 16:30 it's 16:30; at 16:31 it's `null`.
  - With overlapping windows it returns the latest end.
  - `runJob` with a succeeding fn that calls `addRows(5)` leaves one row with `succeeded` and `rows_written = 5`.
  - A throwing fn leaves `failed` with the error text, and `runJob` rejects.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat: job runner bookkeeping and live-window guard`.

### Task 16: `sync:calendar`

**Files:**
- Create: `apps/worker/src/jobs/syncCalendar.ts`
- Test: `apps/worker/src/jobs/syncCalendar.test.ts` (Testcontainers + msw serving the Task 11 fixtures)

**Interfaces:**
- Consumes: `createUpstreamClient`, the schemas, `mapSessionKind`, `projectOutline`, `circuitMap`, `runJob`.
- Produces: `syncCalendar(deps: { db: Db; openf1: UpstreamClient; jolpica: UpstreamClient }, season: number): Promise<{ meetings: number; sessions: number }>`
- Behaviour:
  - Upserts the circuits, using the outline from the vendored file and lat/lng from Jolpica.
  - Upserts the meetings from OpenF1 `/meetings?year=`. `round` and `circuit_id` come from the Jolpica race whose date falls within ±3 days of the meeting's `date_start` in the same country. If none matches, they're `null`.
  - Upserts the sessions from OpenF1 `/sessions?year=`.
  - Every OpenF1 call is skipped while `liveWindowEnd(now, knownSessions)` is non-null, returning `{ deferredUntil }`.

- [ ] **Step 1: Write the failing tests.** Against the 2023 fixtures:
  - Each meeting count equals the OpenF1 fixture length.
  - Emilia Romagna 2023 exists with `round = null`.
  - Bahrain 2023 has `round = 1` and `circuit_id = 'bahrain'`.
  - Running twice leaves identical counts.
  - With `now` inside a seeded session's window, it returns `deferredUntil` and makes no OpenF1 request (the msw handler isn't called).
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement, upserting with `onConflictDoUpdate`.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(worker): sync:calendar`.

### Task 17: `sync:session-light`

**Files:**
- Create: `apps/worker/src/jobs/syncSessionLight.ts`
- Test: `apps/worker/src/jobs/syncSessionLight.test.ts`

**Interfaces:**
- Produces: `syncSessionLight(deps, sessionKey: number): Promise<{ laps: number; stints: number; pits: number; samples: number; raceControl: number; weather: number; results: number; unresolved: number }>`
- Behaviour:
  - Resolves entries (Task 13) and writes `session_entries` and `unresolved_entries`.
  - Fetches OpenF1 laps, stints, pit, intervals (giving `timing_samples`), race_control and weather. For `race` and `sprint` sessions it also fetches Jolpica results.
  - Rows for unresolved driver numbers are skipped and counted.
  - **An endpoint returning `[]` writes nothing and deletes nothing** for that table.
  - Each table is replaced for the session inside one transaction, and only when non-empty.
  - Uses the same live-window deferral as Task 16.

- [ ] **Step 1: Write the failing tests.** Against the Bahrain 2024 race fixture:
  - The lap count equals the fixture's laps for resolved drivers.
  - `formatLapTime` of the fastest stored `lap_ms` equals the fixture's fastest lap.
  - Running twice gives the same counts.
  - With the laps endpoint returning `[]` on the second run, the existing laps are untouched.
  - When msw makes `race_control` return 500 five times, the job rejects, `ingestion_runs` shows `failed`, and the laps from earlier in the same run are rolled back.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(worker): sync:session-light`.

### Task 18: `sync:standings` and `sync:forecasts`

**Files:**
- Create: `apps/worker/src/jobs/syncStandings.ts`, `apps/worker/src/jobs/syncForecasts.ts`
- Test: `apps/worker/src/jobs/syncStandings.test.ts`, `apps/worker/src/jobs/syncForecasts.test.ts`

**Interfaces:**
- Produces: `syncStandings(deps, season: number, round: number): Promise<{ drivers: number; constructors: number }>`. It upserts drivers and teams (setting `teams.colour` from OpenF1's `team_colour` for that season) and both standings tables.
- Produces: `syncForecasts(deps: { db; openmeteo }, meetingKey: number): Promise<{ hours: number }>`. It calls `/v1/forecast` with `hourly=temperature_2m,precipitation_probability,wind_speed_10m` at the circuit's lat/lng, covering Friday to Sunday of the meeting, and replaces that meeting's `weather_forecasts`.

- [ ] **Step 1: Write the failing tests.**
  - After the 2024 round-1 fixtures, `driver_standings` has 20 rows (or as many as the fixture contains) and the P1 entry matches the fixture.
  - Running twice gives the same count.
  - The forecast fixture writes 72 hourly rows. A meeting without a circuit throws an error that names the meeting.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(worker): sync:standings and sync:forecasts`.

### Task 19: Scheduling, backfill CLI and PR

**Files:**
- Create: `apps/worker/src/schedule.ts`, `apps/worker/src/backfill.ts`
- Modify: `apps/worker/src/main.ts` (register handlers and schedules), `apps/worker/package.json` (script `"backfill": "tsx src/backfill.ts"`), `README.md` (data sources table and the backfill instructions)
- Test: `apps/worker/src/schedule.test.ts`

**Interfaces:**
- Consumes: the jobs from Tasks 16–18. Handlers are wrapped in `runJob`.
- Produces pg-boss schedules:
  - `sync:calendar`: `0 4 * * *` UTC, current season.
  - `sync:forecasts`: `0 */3 * * *`, for meetings starting within 7 days.
- Produces: `planPostSessionJobs(session): Array<{ name: string; data: object; startAfter: Date }>`.
  - `sync:session-light` at `ends_at + 45 min`.
  - For races, `sync:standings` at `ends_at + 75 min`.
  - Enqueued by `sync:calendar` for future sessions, with singleton keys `${name}:${sessionKey}`.
- Produces the CLI `pnpm --filter @slipstream/worker backfill --from 2023 [--to 2026]`. It runs `syncCalendar` per season, then `syncSessionLight` for every past session, then `syncStandings` for each round, all sequentially, logging progress. It skips sessions whose latest `ingestion_runs` row is `succeeded` unless `--force` is passed.

- [ ] **Step 1: Write the failing test.** For a race ending 2024-03-02T17:00Z, `planPostSessionJobs` returns `sync:session-light` at 17:45Z and `sync:standings` at 18:15Z. A practice session gives only `sync:session-light`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement the schedule, the main wiring and the CLI.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5: Manual verification.** Run `docker compose up -d`, then `pnpm --filter @slipstream/db migrate`, then `pnpm --filter @slipstream/worker backfill --from 2024 --to 2024`. Expected:
  - It completes, staying within the rate limits (expect roughly 30–60 minutes at 30 requests/min).
  - `select count(*) from sessions where kind='race'` gives 24.
  - `ingestion_runs` has no `failed` rows, or every failure is explained.
  - `unresolved_entries` is empty, or each entry is listed in the PR body.
- [ ] **Step 6:** `pnpm turbo run lint typecheck test build` is green. Commit with `feat(worker): schedules and backfill CLI`. Push `m2-ingestion` and open the PR "M2: Schema and ingestion". CI must pass.
