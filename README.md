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

---

Unofficial. Not associated with Formula 1 companies. F1 and related marks are trademarks of Formula One Licensing B.V.
