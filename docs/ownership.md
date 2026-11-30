# Ownership

| Area | Path | Share |
|---|---|---|
| Backend, data, authentication | `packages/server` | ~30% |
| Security engine, evaluation fixtures | `packages/engine`, `fixtures/` | ~25% |
| Frontend, reporting, integration | `packages/web` | ~25% |
| Automation, security testing, packaging, QA | `tests/`, `.github/`, `docs/` | ~20% |

`packages/shared` (contracts) is written together by everyone, at the start.

## When something new comes along

| New work | Who | Why |
|---|---|---|
| CI/CD, Docker, AWS, Cloudflare, secrets management, monitoring, backups | Account 4 | Automation and packaging. See [DEPLOYMENT.md](DEPLOYMENT.md) |
| A server setting a deployment needs (cookies, trusted proxy, TLS to the database) | Account 1 | It is server code; the change lands before the deployment work that uses it |
| A new rule or control in the engine | Account 2 | Raise the rule set version and update the golden record |
| A new screen, export or setting in the interface | Account 3 | And the screenshots and results are refreshed by account 4 |
| A new test, scan, document or evidence figure | Account 4 | |

If a change in one area needs a change in another area, the owner of that other area commits it first,
under their own name, and the dependent work follows.
