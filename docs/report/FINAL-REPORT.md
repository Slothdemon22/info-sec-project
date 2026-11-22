# PolicyTwin: final report

Security Architecture Threat Modeler. This report says what was built, shows it working, and
ties every claim to a test, a document or a screenshot that proves it. The numbers come from
[`docs/evidence/RESULTS.md`](../evidence/RESULTS.md), which `npm run evidence` regenerates; a test
(`tests/finalReport.test.ts`) fails if this report and those results disagree.

## 1. What it is

PolicyTwin lets a team draw a system as components, data flows and trust boundaries, then:

1. generates STRIDE threats with 16 rules, each with a stated reason;
2. scores them (likelihood × impact, from 1 to 25) with thresholds an administrator can change;
3. shows the risk before and after the controls already in the design;
4. maps controls to threats and warns about controls that contradict each other or the flows;
5. explains every finding step by step, so nothing is a black box;
6. keeps versions, compares them, runs a four-eyes review and exports a verifiable report;
7. records everything that matters in a tamper-evident audit log.

It is also treated as a system to be attacked: the second half of this report is the evidence that
it stands up to the threats in [`docs/threat-table.md`](../threat-table.md).

## 2. The product in pictures

| | |
|---|---|
| ![Sign-in](screenshots/01-sign-in.png) **Sign in.** Generic failure message, no hint which part was wrong. | ![Models](screenshots/02-models.png) **Models.** Create, import, open; delete asks for the model's name. |
| ![Diagram](screenshots/04-diagram.png) **Diagram.** Unencrypted flows are dashed red; trust boundaries are dashed boxes. | ![Threats](screenshots/05-threats.png) **Threats.** Filter by severity and category. |
| ![Evidence](screenshots/06-evidence.png) **Evidence.** Why a threat was raised, step by step, with what to do. | ![Risk matrix](screenshots/07-risk-matrix.png) **Risk.** Click a cell to list its threats; switch to the risk after controls. |
| ![Controls](screenshots/08-controls.png) **Controls.** Catalogue with the effect of each control, and warnings. | ![Review](screenshots/09-review-submitted.png) **Review.** A submitted version is locked until it is decided. |
| ![Queue](screenshots/10-review-queue.png) **Review queue.** Only an administrator can decide, never on their own submission. | ![Audit](screenshots/11-audit-log.png) **Audit log.** "Verify the log" recomputes the hash chain. |

The same screens work on a phone (![Phone](screenshots/12-phone.png)) and by keyboard, with a skip link,
named controls and announced page changes.

## 3. How it is built

| Part | Path | Notes |
|---|---|---|
| Shared contracts | `packages/shared` | Types, schemas, roles, error codes, password policy |
| Security engine | `packages/engine` | Pure functions: validation, rules, risk, residual risk, controls, explanations, comparison, versioned rule manifest |
| API | `packages/server` | Express 5, PostgreSQL, Redis sessions, RBAC, CSRF, rate limits, audit log |
| Web app | `packages/web` | React, Mantine, Cytoscape |
| Tests, CI, scans, docs | `tests/`, `.github/`, `scripts/`, `docs/` | This report and its evidence |

The data-flow diagram and trust boundaries are in [`docs/security/DATA-FLOW.md`](../security/DATA-FLOW.md).

## 4. Claims and the evidence for each

Every row names where to look. Test files run with `npm test`; the figures are in the results file.

### Functionality

| # | Claim | Evidence |
|---|---|---|
| C1 | A model can be drawn and edited with validation, undo and a local backup of unsaved work | `packages/web/test/diagram.test.tsx`, `packages/web/test/editor.test.ts`, `packages/web/test/editorState.test.tsx`, [screenshot](screenshots/04-diagram.png) |
| C2 | Threats come from 16 documented rules, each with a reason | `packages/engine/test/stride-spoof-tamper.test.ts`, `packages/engine/test/stride-disclosure-privilege.test.ts`, `packages/engine/test/stride-repudiation-dos.test.ts`, [rule catalogue](../engine/RULES.md) |
| C3 | Risk is likelihood × impact with thresholds that are validated and configurable | `packages/engine/test/risk.test.ts`, `packages/server/test/config-api.test.ts`, `packages/web/test/admin.test.tsx` |
| C4 | Residual risk is computed from the controls in place | `packages/engine/test/residual.test.ts`, `packages/web/test/risk.test.tsx`, [screenshot](screenshots/07-risk-matrix.png) |
| C5 | Controls are mapped to threats, and conflicting or contradicted controls are reported (T3) | `packages/engine/test/catalogue.test.ts`, `packages/engine/test/conflicts.test.ts`, `tests/scenarios-t1-t3.test.ts`, [screenshot](screenshots/08-controls.png) |
| C6 | Every finding is explained: facts, rule, score working, controls, actions | `packages/engine/test/explain.test.ts`, `packages/web/test/threats.test.tsx`, [screenshot](screenshots/06-evidence.png) |
| C7 | Sample architectures give the findings a reviewer expects, and sound ones give none (T1, T2) | `tests/scenarios-t1-t3.test.ts`, `packages/engine/test/fixtures.test.ts`, `packages/engine/test/adverse.test.ts` |
| C8 | Two versions can be compared down to the property, with the change in risk (T5) | `tests/scenarios-t5-t6.test.ts`, `packages/engine/test/diff.test.ts`, `packages/server/test/versions-api.test.ts` |
| C9 | A review needs a second person, is race-safe and is audited | `packages/server/test/reviews-api.test.ts`, `tests/scenarios-t-final.test.ts`, [screenshot](screenshots/10-review-queue.png) |
| C10 | Reports are complete, carry a hash anyone can recompute and leak nothing internal (T6) | `tests/scenarios-t5-t6.test.ts`, `packages/server/test/reports-api.test.ts` |
| C11 | An analysis can be reproduced: rule set version and input hash are stored | `packages/engine/test/manifest.test.ts`, `packages/server/test/analysis-api.test.ts` |

### Security

| # | Claim | Evidence |
|---|---|---|
| S1 | Passwords are hashed with argon2id and guessing is limited per address and per name | `tests/session-auth.test.ts`, `packages/server/test/users.test.ts`, `packages/server/test/ratelimit.test.ts` |
| S2 | Sessions are HttpOnly, SameSite=Strict, expire, and cannot be fixed or forged | `tests/session-auth.test.ts`, `packages/server/test/auth.test.ts` |
| S3 | Every endpoint enforces its role on the server (T4) | `tests/authz-matrix.test.ts`, `packages/server/test/authz.test.ts` |
| S4 | Cross-site requests are refused (CSRF) | `tests/probes.test.ts`, `packages/server/test/csrf.test.ts` |
| S5 | Hostile input cannot become SQL | `tests/probes.test.ts`, `tests/scans.test.ts` |
| S6 | Hostile text cannot run as script in the browser or in a report | `tests/probes.test.ts` |
| S7 | The audit log is append-only and any change to it is detected | `packages/server/test/audit-api.test.ts`, [screenshot](screenshots/11-audit-log.png) |
| S8 | Malformed and oversized input is refused cleanly, and repeated actions are safe (T-final) | `tests/scenarios-t-final.test.ts`, `packages/server/test/hardening.test.ts` |
| S9 | No credential is committed, and none can be by accident | `tests/secretScan.test.ts`, `tests/scans.test.ts`, `.gitleaks.toml` |
| S10 | Dependencies and code are scanned on every change | `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `tests/scans.test.ts` |

### Quality

| # | Claim | Evidence |
|---|---|---|
| Q1 | Detection is accurate: 93.8% precision and 96.8% recall on the labelled samples, no warnings on sound designs | [results](../evidence/RESULTS.md), [evaluation](../engine/EVALUATION.md), `packages/engine/test/evaluate.test.ts` |
| Q2 | Decisions are fast | [results](../evidence/RESULTS.md), `packages/engine/test/latency.test.ts` |
| Q3 | The system recovers from a restart and has a written recovery guide | `tests/scenarios-t-final.test.ts`, [operations guide](../OPERATIONS.md), `tests/packaging.test.ts` |
| Q4 | The interface is usable by keyboard and on a phone | `packages/web/test/a11y.test.tsx`, [screenshot](screenshots/12-phone.png), `tests/e2e/smoke.e2e.ts` |
| Q5 | The whole flow works in a real browser, from sign-in to export | `tests/e2e/smoke.e2e.ts` |

## 5. Results

The full tables are in [`docs/evidence/RESULTS.md`](../evidence/RESULTS.md). In short:

- All automated tests pass, with the required T1 to T6 and T-final suites recording their input,
  expectation, result and evidence.
- The engine detects 30 of the 31 findings a reviewer expects, with 2 warnings nobody asked for.
  The one miss and both extras are explained in [`docs/engine/EVALUATION.md`](../engine/EVALUATION.md).
- Every role was tried against every endpoint. Nothing was let through that should not be.

## 6. What was found along the way

Testing was not only confirmation. Two real faults turned up and were fixed:

1. A NUL character in a model name caused a server error (a 500) instead of a refusal. It is now refused
   at the edge as a client mistake, with a regression test in `packages/server/test/hardening.test.ts`.
2. The first CI configuration failed its secret scan on harmless test passwords. The scan was
   narrowed to fixtures and tests only, so a real secret anywhere else still fails the build.

## 7. Limits

- **Known miss.** The engine does not treat `allow-all` as an absence of access control, so it misses one
  privilege finding in the conflicting-controls sample. It does report the conflict itself.
- **Local demonstration.** The system binds to localhost and sets the Secure cookie flag only when
  `COOKIE_SECURE=true`. A real deployment needs a TLS proxy in front.
- **Lockout can be abused.** A known username can be locked for one window by wrong guesses. The lockout is
  audited and short.
- **Rule set, not proof.** Findings reflect the rules. A design can be flawed in ways no rule describes.
- **No external penetration test.** The probes here are written by the team; they show the common attacks
  fail, not that none exist.

## 8. Who did what

| Area | Where | Share |
|---|---|---|
| Backend, data, authentication | `packages/server` | about 30% |
| Security engine and fixtures | `packages/engine`, `fixtures/` | about 25% |
| Frontend, reporting, integration | `packages/web` | about 25% |
| Automation, security testing, packaging, QA | `tests/`, `.github/`, `docs/`, `scripts/` | about 20% |

## 9. Reproducing this report

```bash
npm install
npm run start:all        # or: docker compose up -d --wait && npm run dev
npm test                 # all automated tests
npm run test:e2e         # browser smoke test (needs Chrome or Chromium)
npm run evidence         # regenerate docs/evidence/RESULTS.md
npm run screenshots      # regenerate the pictures above
```

Before a release, follow [`docs/RELEASE-CHECKLIST.md`](../RELEASE-CHECKLIST.md).
