# Threat table

Owner: account 4. Threats to PolicyTwin itself, mapped to the mitigation that stops them, where
that mitigation lives and the test that proves it. The data-flow diagram and the trust boundaries
these come from are in [`docs/security/DATA-FLOW.md`](security/DATA-FLOW.md). A test
(`tests/threatTable.test.ts`) checks that every file named here exists, every STRIDE category is
covered and there are at least eight threats.

Test names refer to files under `tests/` and `packages/*/test/`. Run them with `npm test`.

| # | Threat | STRIDE | Mitigation | Implemented in | Evidence |
|---|---|---|---|---|---|
| 1 | Guessing or stuffing passwords at the login | Spoofing | argon2id hashing; per-IP and per-username limits with lockout; the same answer for a wrong password and an unknown name; failures audited | `packages/server/src/routes/auth.ts`, `packages/server/src/passwords.ts` | `tests/session-auth.test.ts`, `packages/server/test/ratelimit.test.ts` |
| 2 | Stealing, forging or planting a session | Spoofing | Long random id; HttpOnly, SameSite=Strict (Secure and `__Host-` over HTTPS); new id at every login; idle and absolute expiry; ends at logout, disable and delete | `packages/server/src/auth.ts`, `packages/server/src/redis.ts` | `tests/session-auth.test.ts` |
| 3 | Cross-site request forgery | Tampering | SameSite cookie; Origin and Sec-Fetch-Site checks; per-session CSRF token on every write; mounted globally | `packages/server/src/csrf.ts` | `tests/probes.test.ts`, `packages/server/test/csrf.test.ts` |
| 4 | SQL injection | Tampering | Parameterised queries only; schema validation; NUL characters refused; a static check bans text-built SQL | `packages/server/src/db.ts`, `scripts/static-checks.mjs` | `tests/probes.test.ts`, `tests/scans.test.ts` |
| 5 | Cross-site scripting through model text | Tampering | React renders text only; CSP `default-src 'self'`; `nosniff`; Markdown escaped in reports; static check bans raw HTML | `packages/server/src/report.ts`, `packages/web/src` | `tests/probes.test.ts`, `tests/scans.test.ts` |
| 6 | Changing or deleting audit history | Repudiation | Append-only triggers; hash chain; admin-only verify endpoint that names the first broken event | `packages/server/migrations/001_initial.sql`, `packages/server/src/audit.ts` | `packages/server/test/audit-api.test.ts`, `tests/scenarios-t-final.test.ts` |
| 7 | Approving your own work, or two decisions at once | Repudiation | Four-eyes rule; review as a race-safe state machine; every decision recorded with the person and the reason | `packages/server/src/reviews.ts` | `tests/scenarios-t-final.test.ts`, `packages/server/test/reviews-api.test.ts` |
| 8 | Changing an analysis result or a report after the fact | Repudiation | Ruleset version and input hash stored with every run; report content hash anyone can recompute; golden record of rule behaviour | `packages/server/src/report.ts`, `packages/engine/src/manifest.ts` | `tests/scenarios-t5-t6.test.ts`, `packages/engine/test/manifest.test.ts` |
| 9 | Leaking secrets, internals or personal data in errors, logs and reports | Information disclosure | Generic error bodies with a request id; redaction; reports without internal ids or e-mail addresses; a static check bans printing secrets | `packages/server/src/errors.ts`, `packages/server/src/report.ts` | `tests/scenarios-t5-t6.test.ts`, `tests/scenarios-t-final.test.ts` |
| 10 | Credentials committed to the repository | Information disclosure | Pre-commit scan; repository-wide scan in CI; gitleaks with a narrow allow-list; `secrets/` and `.env` ignored | `scripts/scan-secrets.mjs`, `.gitleaks.toml`, `.githooks/pre-commit` | `tests/secretScan.test.ts`, `tests/scans.test.ts` |
| 11 | Malformed or oversized input | Denial of service | 256 KB body cap; schema validation with size limits (500 components, 100 boundaries, 2000 flows); prototype-pollution and depth guards | `packages/server/src/app.ts`, `packages/shared/src/model.ts` | `tests/scenarios-t-final.test.ts` |
| 12 | Flooding the API or the login | Denial of service | Per-IP API limit; login limits; the health check stays outside the limiter | `packages/server/src/ratelimit.ts` | `tests/session-auth.test.ts` |
| 13 | Losing data or sessions when the server restarts | Denial of service | State in PostgreSQL (volume) and Redis (append-only file); migrations safe to repeat; graceful shutdown | `docker-compose.yml`, `packages/server/src/shutdown.ts` | `tests/scenarios-t-final.test.ts`, `packages/server/test/shutdown.test.ts` |
| 14 | A viewer or analyst using administrator functions | Elevation of privilege | Server-side RBAC read from the database on each request; generic 403; every refusal audited | `packages/server/src/auth.ts`, `packages/shared/src/roles.ts` | `tests/authz-matrix.test.ts` |
| 15 | Changing another person's model by guessing its id | Elevation of privilege | Owner-or-administrator rule on every change; unknown and malformed ids answer 404 | `packages/server/src/access.ts` | `tests/scenarios-t-final.test.ts`, `packages/server/test/models-api.test.ts` |
| 16 | A vulnerable or tampered dependency | Tampering | Lock file; audit policy that fails on high and critical advisories (exceptions expire); Dependabot; CodeQL | `scripts/audit-deps.mjs`, `.github/workflows/ci.yml`, `.github/workflows/codeql.yml` | `tests/scans.test.ts` |
| 17 | Strangers filling the system with accounts, or reaching data by signing up | Elevation of privilege | Sign-up is off by default; a request is a closed, read-only viewer until an administrator approves it, or an open viewer or analyst only for someone who knows the private access code (4 or more characters, so a 4-digit number works; constant-time check, never logged, never admin; after 20 wrong codes in an hour from anywhere, codes are refused until the hour ends, so a short code cannot be found by trying them all); bot check, five requests an hour per address, the password rules and an audit entry; never more than the viewer role | `packages/server/src/routes/auth.ts`, `packages/server/src/users.ts` | `packages/server/test/signup.test.ts`, `tests/authz-matrix.test.ts` |

## Residual risk

| Risk | Why it remains | What limits it |
|---|---|---|
| Locking a known username out for one window | Lockout is per username, so it can be abused | The window is 15 minutes; the lockout is audited; the per-IP limit slows the attacker |
| A compromised administrator account | Administrators can change settings and decide reviews | Every action is attributable and the audit log is tamper-evident |
| Rules miss a real weakness | The rule set is a model of the design, not a proof | Evaluation with false-positive and false-negative figures in `docs/engine/EVALUATION.md` |
| No TLS in the local demo | The API binds to localhost | `COOKIE_SECURE=true` and a proxy for any real deployment |
