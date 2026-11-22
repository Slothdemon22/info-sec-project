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

## Run

```bash
cp .env.example .env        # then set a strong POSTGRES_PASSWORD and matching URLs
docker compose up -d --wait # PostgreSQL 16 (127.0.0.1:5440) + Redis 7 (127.0.0.1:6380)
npm install
npm run migrate -w @policytwin/server   # apply database migrations (also runs on API start)
npm run dev                 # API on 127.0.0.1:3000, UI on 127.0.0.1:5173
npm test                    # uses an isolated schema in the policytwin_test database
npm run typecheck
npm run lint
```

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

## Recovery

Data lives in the `policytwin_policytwin-pgdata` Docker volume and survives restarts
(`docker compose restart db`). Redis persists to `policytwin_policytwin-redisdata`, so sessions
also survive a restart; delete that volume to force everyone to log in again. To wipe everything and start clean:
`docker compose down -v && docker compose up -d --wait`.
