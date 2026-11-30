# PolicyTwin — Security Architecture Threat Modeler

Collaborative tool to model system components, data flows and trust boundaries, generate STRIDE
threats, score risk, map controls and export versioned, evidence-linked reports.

## Layout

```
packages/shared   contracts: types, zod schemas, roles, error codes, audit format
packages/engine   security engine: validation, STRIDE, risk, controls, diff (pure functions)
packages/server   Express API, auth, PostgreSQL (Docker), hash-chained audit log
packages/web      Vite + Cytoscape.js UI
fixtures/         safe sample architectures
tests/            cross-package tests (T4, T6, T-final)
docs/             threat table, ownership, evidence
```

## Quick start

You need Node 22 or newer and Docker.

```bash
npm install
npm run start:all
```

That one command creates `.env` with random passwords (if there is none), starts PostgreSQL and
Redis in Docker, applies the migrations, builds the web app and starts everything. When it says
"Ready", open <http://127.0.0.1:5173>. Sign in as `admin`; the password is `BOOTSTRAP_ADMIN_PASSWORD`
in `.env`. To start with demo users and three demo models, run
`SEED_PASSWORD='a long passphrase' npm run start:all`.

Stopping, backups, recovery and running the app in Docker are in [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Developing

```bash
docker compose up -d --wait   # PostgreSQL 16 (127.0.0.1:5440) + Redis 7 (127.0.0.1:6380)
npm run dev                   # API on 127.0.0.1:3000, UI on 127.0.0.1:5173 with live reload
npm test                      # all tests, on an isolated database schema
npm run test:e2e              # browser smoke test from sign-in to export (needs Chrome or Chromium)
npm run typecheck && npm run lint
npm run security:scan         # secret scan, static checks, dependency audit
npm run evidence              # regenerate docs/evidence/RESULTS.md
```

## Documents

| Read | For |
|---|---|
| [docs/report/FINAL-REPORT.md](docs/report/FINAL-REPORT.md) | What was built, with every claim tied to evidence, and screenshots |
| [docs/evidence/RESULTS.md](docs/evidence/RESULTS.md) | Test results, accuracy, latency and coverage |
| [docs/threat-table.md](docs/threat-table.md) and [docs/security/DATA-FLOW.md](docs/security/DATA-FLOW.md) | Threats to the system and the data flow |
| [docs/API.md](docs/API.md) | Every endpoint, role and error code |
| [docs/engine/RULES.md](docs/engine/RULES.md) and [docs/engine/EVALUATION.md](docs/engine/EVALUATION.md) | The 16 rules and how accurate they are |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Running, backing up and recovering |
| [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md) | What to check before a release |
| [deploy/README.md](deploy/README.md) | The files that run on the server and how to deploy a new version |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Plan and checklists for AWS, Cloudflare and CI/CD, and who owns each part |

## Ports and services

Requires Node 22+ (for `process.loadEnvFile`) and Docker. The server and database bind to
localhost only. Host ports are 5440 (Postgres) and 6380 (Redis) because the default ports are
commonly used by other local containers; change `DB_PORT` / `REDIS_PORT` and the URLs in `.env`
if needed. Redis holds server-side sessions (opaque cookie id, 30 min sliding expiry) and
rate-limit counters; Postgres holds application data and the audit log.

## First sign-in and API

On first start, if no users exist, the server creates an administrator from
`BOOTSTRAP_ADMIN_USERNAME` and `BOOTSTRAP_ADMIN_PASSWORD` in `.env` (there is no default password;
it must pass the password policy). Every endpoint, permission, error code and an example session
are documented in [docs/API.md](docs/API.md).

## Database migrations

SQL files live in `packages/server/migrations/` as `NNN_name.sql` (contiguous from 001). Each is
applied once, in order, inside a transaction, and its checksum is stored in `schema_migrations`.
Never edit an applied migration: add a new numbered file instead. The runner refuses to start if
an applied file was changed.

## Secrets

Never commit tokens or `.env` files. The `secrets/` folder and `*pat*.txt` are git-ignored.

## Recovery (short version)

Data lives in the `policytwin_policytwin-pgdata` Docker volume and survives restarts
(`docker compose restart db`). Redis persists to `policytwin_policytwin-redisdata`, so sessions
also survive a restart; delete that volume to force everyone to log in again. To wipe everything and start clean:
`docker compose down -v && docker compose up -d --wait`. The full guide is [docs/OPERATIONS.md](docs/OPERATIONS.md).

