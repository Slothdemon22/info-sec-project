# Running and recovering PolicyTwin

Owner: account 4. Everything needed to start the system, look after its data and get it back after
something goes wrong. All commands run from the project folder.

## Start

| Goal | Command |
|---|---|
| Everything, one command | `npm install` then `npm run start:all` |
| Same, with demo users and three demo models | `SEED_PASSWORD='a long passphrase' npm run start:all` |
| Demo users and models in a running system | `SEED_PASSWORD='a long passphrase' npm run seed:demo` |
| Only the databases (for development) | `docker compose up -d --wait`, then `npm run dev` |
| The application in Docker too | `docker compose --profile app up -d --build --wait` |

`npm run start:all` does these steps and tells you which it will take:

1. Creates `.env` with new random passwords if there is none (it never overwrites one). The first
   administrator's password is `BOOTSTRAP_ADMIN_PASSWORD` in that file; the user name is `admin`.
2. Starts PostgreSQL and Redis in Docker and waits until both are healthy.
3. Applies the database migrations.
4. Builds the web app if needed, then starts the API (`127.0.0.1:3000`) and the web server
   (`http://127.0.0.1:5173`). The web server forwards `/api` to the API, so the browser sees one site.

The seed users are `seed-admin`, `seed-analyst` and `seed-viewer`, all with the passphrase you set in
`SEED_PASSWORD`. Use them for a demonstration only, and remove them (Admin, Users, Disable) afterwards.

## Stop

`Ctrl+C` stops the API and the web server cleanly. `docker compose down` stops the databases and
keeps their data. `docker compose down -v` also **deletes the data**.

## Where the data lives

| Data | Where | Survives |
|---|---|---|
| Users, models, versions, analyses, reviews, audit log | PostgreSQL, Docker volume `policytwin-pgdata` | Restarts of the app and of the containers |
| Sessions, login lockout and rate-limit counters | Redis, Docker volume `policytwin-redisdata` (append-only file) | Restarts. If Redis is lost, people sign in again; nothing else is lost |
| Passwords and keys | `.env` (owner-only, never committed) | — |

## Back up and restore

```bash
# Back up (a plain SQL file; keep it somewhere safe, it contains password hashes and the audit log)
docker exec policytwin-db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > policytwin-backup.sql

# Restore into an empty database
docker exec -i policytwin-db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < policytwin-backup.sql
```

After a restore, run the tamper check (below). The audit log is part of the backup, so a restored
log that fails the check means the backup was changed.

## Check the audit log

Sign in as an administrator, open Admin, Audit log and choose "Verify the log". Or call
`GET /api/audit/verify`. It says whether the chain is intact and, if not, the first event that was
changed or removed.

## Recovery

| What happened | What to do |
|---|---|
| The page does not load | `curl http://127.0.0.1:3000/api/health`. `"database": false` or `"cache": false` names the store that is down. Run `docker compose up -d --wait` |
| Redis was emptied or restarted without its data | Nothing to repair. Everyone signs in again |
| The database container was recreated, data gone | Start the databases, run `npm run migrate -w @policytwin/server`, restore the latest backup |
| Nobody can sign in as an administrator | `NEW_PASSWORD='a long passphrase' npm run admin:reset -- admin --enable`. It needs the server's `.env`, follows the password policy, ends that person's sessions, clears a lockout and is written to the audit log |
| A user is locked out after too many wrong passwords | Wait for the window (15 minutes), or run the same reset command for that user |
| Migrations fail with a checksum error | A migration file was edited after it was applied. Restore the file from git; never edit an applied migration |
| The server refuses to start | Read its message. A missing or weak `BOOTSTRAP_ADMIN_PASSWORD` only matters while there are no users |
| Port already in use | Change `DB_PORT`, `REDIS_PORT` or `WEB_PORT` in `.env` and update the URLs there |

## Upgrade

1. Take a backup. 2. `git pull`. 3. `npm install`. 4. `npm run migrate -w @policytwin/server`
(also done on start). 5. `npm test`. 6. Start again. Migrations only move forward.

## Using HTTPS

The system binds to localhost. For anything else, put a TLS-terminating proxy in front and set
`COOKIE_SECURE=true`, which makes the session cookie Secure with the `__Host-` prefix.
