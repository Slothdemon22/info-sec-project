# PolicyTwin: phase tracker

15 commits per account, 60 in total. Tick a box (`[x]`) only after the commit's work is done,
tested and committed. Commit messages are one short line in plain keywords (for example
`schema migration done`), with no body and no attribution lines. The text next to each item below
describes the work, not the exact message.

Branch names use each account's real GitHub username (not role names like `pat1/auth`).

Progress: A1 15/15 · A2 15/15 · A3 15/15 · A4 15/15 · Total 60/60

Local only so far: nothing has been pushed to GitHub yet.

---

## Account 1: backend, data, auth (~30%)

Owner paths: `packages/server`, `docker-compose.yml`, `.env.example`

- [x] 1. `chore:` initial scaffold (workspaces, shared contracts, Docker compose, env example)
- [x] 2. `feat(db):` migration system and full schema (users, models, versions, reviews, config)
- [x] 3. `feat(auth):` user repository, argon2 hashing, password policy
- [x] 4. `feat(auth):` login/logout with Redis sessions, secure cookie flags, expiry
- [x] 5. `feat(security):` CSRF protection, login rate limiting, lockout
- [x] 6. `feat(authz):` role middleware from shared permissions, generic denial, `access_denied` audit
- [x] 7. `feat(admin):` bootstrap admin seed, user management endpoints
- [x] 8. `feat(models):` model CRUD with zod validation and server-generated IDs
- [x] 9. `feat(import):` import endpoint validating file type, size and structure
- [x] 10. `feat(analysis):` analysis endpoint calling the engine, storing rule versions and thresholds
- [x] 11. `feat(versions):` versioned snapshots, history and comparison endpoints
- [x] 12. `feat(review):` review state machine (submit, approve, reject) with confirmation
- [x] 13. `feat(config):` admin threshold and rule config endpoints, each change audited
- [x] 14. `feat(report):` sanitized report export, audit-log read and chain-verify endpoints
- [x] 15. `chore(api):` error-code hardening, request IDs, graceful shutdown, API docs

## Account 2: security engine and fixtures (~25%)

Owner paths: `packages/engine`, `fixtures/`

- [x] 1. `feat(engine):` stricter validation (duplicate IDs, dangling references, boundary integrity)
- [x] 2. `feat(fixtures):` good sample architectures (web app, microservices, IoT)
- [x] 3. `feat(fixtures):` adverse samples (missing boundary, conflicting controls, malformed, oversized)
- [x] 4. `feat(stride):` spoofing and tampering rules
- [x] 5. `feat(stride):` repudiation and denial-of-service rules
- [x] 6. `feat(stride):` information disclosure and privilege escalation rules, classification-aware
- [x] 7. `feat(risk):` configurable thresholds with validated config
- [x] 8. `feat(risk):` residual risk after mitigations
- [x] 9. `feat(controls):` controls catalogue and threat-to-control mappings
- [x] 10. `feat(controls):` config-driven conflict rules
- [x] 11. `feat(explain):` reason strings, evidence chain, recommended actions
- [x] 12. `feat(diff):` property-level version comparison with risk delta
- [x] 13. `feat(engine):` ruleset manifest and hash for reproducible decisions
- [x] 14. `test(engine):` edge-case tests, 90%+ coverage, decision-latency benchmark
- [x] 15. `docs(engine):` rule catalogue and false-positive/negative analysis

## Account 3: frontend, reporting, integration (~25%)

Owner paths: `packages/web`

- [x] 1. `feat(web):` design tokens, theme polish, responsive layout refinement
- [x] 2. `feat(web):` API client with CSRF handling and error mapping
- [x] 3. `feat(web):` real login, session-expiry handling, route guards
- [x] 4. `feat(web):` model list, create and delete with confirmation
- [x] 5. `feat(diagram):` add and remove components and trust boundaries
- [x] 6. `feat(diagram):` draw flows, validated properties form
- [x] 7. `feat(diagram):` save and load via API, undo/redo, draft autosave
- [x] 8. `feat(catalogue):` asset and data-flow tables with filters and inline edit
- [x] 9. `feat(threats):` API-backed threats, filters, evidence drawer
- [x] 10. `feat(risk):` interactive matrix (click a cell to filter), legend, residual risk
- [x] 11. `feat(controls):` mapping UI with conflict warnings
- [x] 12. `feat(review):` workflow UI with role-based actions and confirmations
- [x] 13. `feat(reports):` versioned reports, diff view, export download
- [x] 14. `feat(admin):` audit viewer with chain verification, threshold editor, user management
- [x] 15. `feat(web):` accessibility pass, loading, error and empty states

## Account 4: automation, security testing, packaging, QA (~20%)

Owner paths: `tests/`, `.github/`, `docs/`

- [x] 1. `ci:` tuned workflow (Node matrix, Postgres and Redis services, caching)
- [x] 2. `chore(quality):` lint rules, pre-commit hooks with secret scan and typecheck
- [x] 3. `test(infra):` shared helpers, factories, user and role seed script
- [x] 4. `test(authz):` T4 role permission matrix across every endpoint
- [x] 5. `test(auth):` sessions, cookie flags, expiry, lockout, rate limits
- [x] 6. `test(security):` SQL injection, XSS and CSRF probe suites
- [x] 7. `test:` T1–T3 (sample architectures, missing boundary, conflicting controls) with recorded evidence
- [x] 8. `test:` T5–T6 (version comparison, report completeness)
- [x] 9. `test:` T-final (malformed and oversized input, unauthorized request, repeat submission, restart recovery)
- [x] 10. `test(e2e):` browser smoke flow from login to export
- [x] 11. `chore(scan):` dependency audit, secret and static-analysis scanning
- [x] 12. `docs(security):` data-flow diagram with trust boundaries, 8+ threats mapped to mitigations
- [x] 13. `feat(pkg):` one-command start, seed data, optional app Dockerfile, recovery guide
- [x] 14. `docs(evidence):` evidence collector, results table, coverage, false positives/negatives and latency
- [x] 15. `docs(report):` final report, screenshots, claim-to-evidence links, release checklist

---

## Dependencies between accounts

- Account 3 commits 4–14 need account 1 commits 8–11 (the API).
- Account 4 commits 4–5 need account 1 commit 6 (role middleware).
- Account 4 commits 7–8 need account 2 commits 2–3 (fixtures).
- Account 4 commits 13–15 come last, after the other accounts finish.

## Log

| Date | Account | Commit # | Note |
|---|---|---|---|
| 2026-11-28 | 1 | 1 | Initial scaffold committed locally |
| 2026-11-28 | 1 | 2 | Migration runner with checksums, 2 migrations (initial schema; reviews and config), 33 tests passing |
| 2026-11-28 | 1 | 3 | Shared password policy, argon2id hashing, user repository, 51 tests passing |
| 2026-11-28 | 1 | 4 | Login, logout and me endpoints, Redis sessions (idle and absolute expiry), HttpOnly SameSite=Strict cookie, 69 tests passing |
| 2026-11-28 | 1 | 5 | CSRF (SameSite, origin check, per-session token), per-IP login limit, per-username lockout, 92 tests passing |
| 2026-11-28 | 1 | 6 | requirePermission middleware (role read from DB each request), generic 403, access_denied audit, permissions endpoint, 105 tests passing |
| 2026-11-28 | 1 | 7 | Bootstrap admin from env, admin-only user create/list/update/password reset, self password change, per-user session revocation, last-admin race guard, 126 tests passing |
| 2026-11-28 | 1 | 8 | Model create/list/read/rename/edit-draft/delete, ownership rule (owner or admin), server ids, size and duplicate-id checks, audited, 143 tests passing |
| 2026-11-28 | 1 | 9 | Import endpoint: JSON only (415), size cap (413), plain .json names, schema and duplicate-id checks, prototype-pollution and depth guard, warnings from engine, nothing written to disk, 158 tests passing |
| 2026-11-28 | 1 | 10 | Analysis runs via engine, stored with ruleset version, thresholds, disabled rules, input hash and timing; list, detail and reproduce endpoints; thresholds and rules from config, 174 tests passing |
| 2026-11-28 | 1 | 11 | Version list, read, create (only after review, race-safe), compare with structure diff and risk delta computed on the fly, owner or admin rule, audited, 191 tests passing |
| 2026-11-28 | 1 | 12 | Submit (needs fresh analysis and confirmation) and approve/reject (admin only, comment on reject, four-eyes rule) as race-safe state machine, review list and detail, audited, 211 tests passing |
| 2026-11-28 | 1 | 13 | Read settings (all roles), admin-only threshold and disabled-rule updates with strict validation, race-safe, audit with old and new value, effect on new runs only, 223 tests passing |
| 2026-11-28 | 1 | 14 | Sanitized JSON and Markdown report with evidence links and recomputable content hash, admin-only audit list with filters and paging, hash-chain verify endpoint that detects edits and deletions, 249 tests passing |
| 2026-11-28 | 1 | 15 | Stable error mapping (4xx stay 4xx, faults are generic 500), server-only request ids, no-store, OPTIONS hidden, general API rate limit, audit not floodable, graceful shutdown, docs/API.md, 269 tests passing |
| 2026-11-28 | 2 | 1 | Validation adds empty model, self-loop, external-to-external, duplicate id (all lists), duplicate flow, orphan component and empty boundary checks with error/warning severity, 281 tests passing |
| 2026-11-28 | 2 | 2 | Two new good fixtures (microservices, IoT), fixture manifest and README, tests proving good fixtures have no issues or threats and protected boundary crossings, 294 tests passing |
| 2026-11-28 | 2 | 3 | Five new adverse fixtures (unencrypted PII, no authentication, exposed datastore, weak process, structural errors) plus oversized input, manifest updated, tests assert the specific rule and element for each, 309 tests passing |
| 2026-11-28 | 2 | 4 | STRIDE rules are now a data-driven table; added S-002, S-003 (unauthenticated sensitive or external flows) and T-002 (datastore integrity), classification-aware impact helper, per-rule tests and fixture checks, 330 tests passing |
| 2026-11-28 | 2 | 5 | Added R-001 (sensitive process without audit logging), R-002 (external sensitive data with no audit trail), D-001 (externally exposed process without rate limiting), D-002 (datastore hub without availability controls), 349 tests passing |
| 2026-11-28 | 2 | 6 | Added ID-003, ID-004 (disclosure), E-002, E-003 (privilege); impact is now classification-aware across all 16 rules (public 2 to restricted 5, floor 3 for system attacks); good fixtures still clean, 371 tests passing |
| 2026-11-28 | 2 | 7 | Strict threshold parsing (keys, whole numbers 1 to 25, medium<high<critical, no echoed values), safe fallback, severity matrix and bands, scoring refuses invalid thresholds, exhaustive monotonicity test, 388 tests passing |
| 2026-11-28 | 2 | 8 | Residual risk: controls lower likelihood by category (combined multiplicatively, capped at 80 percent, floor of 1), impact unchanged, both ends of a flow counted, severity under thresholds, summary with reduction percent, 406 tests passing |
| 2026-11-28 | 2 | 9 | Catalogue of 27 controls with descriptions, per-category effect and framework references; residual risk now reads from it; rule to control mapping and mapControls (present vs recommended); test proves adding a recommended control removes control-based threats, 424 tests passing |
| 2026-11-28 | 2 | 10 | Conflict rules are now data (5 defaults, validated custom lists with path-only errors and safe fallback), findAllConflicts, and a check for controls that contradict the model's own flows, 444 tests passing |
| 2026-11-28 | 2 | 11 | Every threat now explains itself: facts about the element, matched rule and version, score working, threshold band, residual effect, plain-language risk, concrete actions and references; guidance covers all 16 rules, 461 tests passing |
| 2026-11-28 | 2 | 12 | diffModels now reports boundaries and property-level changes (old and new value, set-based control changes, null for missing fields) while keeping the old fields; riskDelta compares findings by rule and element with verdict improved, worse, mixed or unchanged, 481 tests passing |
| 2026-11-28 | 2 | 13 | Rule set 1.1.0 manifest (rules plus every parameter and control effect), canonical SHA-256 hash and short id, golden record with per-fixture behaviour fingerprints that fails until the version is bumped when a rule changes, server tests use the engine's version, 496 tests passing |
| 2026-11-28 | 2 | 14 | analyzeModel pipeline, seeded property tests over 150 random models (determinism, bounds, safer design never adds findings), edge cases, latency budgets, benchmark script, enforced 90 percent coverage (100 lines, 95 branches), 527 tests passing |
| 2026-11-28 | 2 | 15 | Generated rule catalogue (kept current by a test), hand-written ground truth for 12 fixtures, evaluator measuring false positives and negatives (precision 93.8 percent, recall 96.8 percent, no warnings on sound models, every rule exercised), error analysis and decision latency in docs/engine, two new fixtures, 551 tests passing |
| 2026-11-28 | 3 | 1 | Design tokens (severity and status colours and labels, diagram colours, sizes), shared theme, reusable page header, badges, stat card and empty state, responsive shell with account menu, reduced-motion and focus styles, component test setup with jsdom, 564 tests passing |
| 2026-11-28 | 3 | 2 | Same-origin only API client (paths must start with /api/), CSRF token learned at sign-in and sent on writes, one refresh and retry if stale, timeouts and cancellation, errors mapped to stable codes with plain-language messages, typed endpoint functions for every server route, 599 tests passing |
| 2026-11-28 | 3 | 3 | Real sign-in replaces the dev preview: session restored on start, expiry (401) returns to sign-in with a notice, generic failure message, rate-limit wait time shown, safe return path, route guards by permission, change-password dialog with live policy hints, 641 tests passing |
| 2026-11-28 | 3 | 4 | Model list from the API (paging, loading, empty and error states), create from empty or sample, import a JSON file with client-side checks and server warnings, delete only after typing the model's name, owner or admin rule, per-model page with overview and rename, 690 tests passing |
| 2026-11-28 | 3 | 5 | Diagram editor: pure edit functions (add, update, move, remove components and trust boundaries with safe generated ids and limits), shared editor draft, Cytoscape canvas that updates in place, toolbar, properties panel, delete confirmation, read-only mode with the reason, fixed a tab crash, 770 tests passing |
| 2026-11-28 | 3 | 6 | flow add/edit/delete, validated forms |
| 2026-11-28 | 3 | 7 | save via API, undo/redo, local draft backup |
| 2026-11-28 | 3 | 8 | asset and flow tables, filters, inline edit |
| 2026-11-28 | 3 | 9 | API-backed threats, filters, evidence drawer |
| 2026-11-28 | 3 | 10 | interactive matrix, legend, residual risk |
| 2026-11-28 | 3 | 11 | controls mapping UI with conflict warnings |
| 2026-11-28 | 3 | 12 | submit, decide, queue with confirmations |
| 2026-11-28 | 3 | 13 | versioned reports, compare, download |
| 2026-11-28 | 3 | 14 | audit viewer with verify, thresholds, users |
| 2026-11-28 | 3 | 15 | skip link, titles, focus, announcer, name audit |
| 2026-11-28 | 4 | 1 | Node matrix, services, concurrency, gitleaks config for test fixtures |
| 2026-11-28 | 4 | 2 | stricter lint, secret scanner, pre-commit hook with typecheck |
| 2026-11-28 | 4 | 3 | harness, factories, role seed script |
| 2026-11-28 | 4 | 4 | T4 matrix over every endpoint and role, coverage check, evidence records |
| 2026-11-28 | 4 | 5 | cookie flags, fixation, expiry, lockout, rate limits |
| 2026-11-28 | 4 | 6 | SQLi, XSS, CSRF probe suites |
| 2026-11-28 | 4 | 7 | T1 samples, T2 missing boundary, T3 conflicting controls with evidence |
| 2026-11-28 | 4 | 8 | T5 version compare, T6 report completeness, hash and privacy |
| 2026-11-28 | 4 | 9 | T-final malformed, oversized, unauthorized, repeat and restart; found NUL fault fixed by account 1 |
| 2026-11-28 | 4 | 10 | Playwright-core e2e from login to export, CI job |
| 2026-11-28 | 4 | 11 | audit policy with expiring exceptions, static checks, repo secret scan, CodeQL, Dependabot |
| 2026-11-28 | 4 | 12 | data-flow diagram, boundaries, 16 threats mapped to mitigations and tests |
| 2026-11-28 | 4 | 13 | start:all, env setup, web server, demo seed, Dockerfile, reset script, operations guide |
| 2026-11-28 | 4 | 14 | collector, results table, coverage, FP/FN and latency figures |
| 2026-11-28 | 4 | 15 | final report with claim-to-evidence table, 12 screenshots, release checklist |
