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

### The problem

Security teams often have the facts about a system (its parts, where data goes, which controls are in
place) but no small, understandable tool that turns them into a decision they can defend. PolicyTwin
takes a drawing of the system as controlled input, analyses it with an explicit method (STRIDE rules and a
likelihood × impact score), explains every result, and keeps enough evidence for a reviewer to reproduce
the decision. It runs at <https://seniorgrade.site> and locally from the steps in section 13.

## 2. Approved requirements and how each is met

The brief lists seven functional requirements. Each one must check its input, report a clear result and
record security-relevant actions without keeping sensitive data it does not need. The table shows how,
and where the proof is.

| FR | Requirement | What PolicyTwin does | Input checked | Recorded in the audit log | Evidence |
|---|---|---|---|---|---|
| FR-1 | Diagram editor | Draw components, data flows and trust boundaries; undo, redo, autosave and a local backup of unsaved work | Strict model schema on the server, size limits, and a structure check with 11 kinds of problem (flows to nowhere, components outside any boundary, duplicate ids and more) | Model created, changed, imported, renamed or deleted (`model_change`) | `packages/web/test/diagram.test.tsx`, `packages/server/test/models-api.test.ts`, `packages/engine/test/validate.test.ts`, [screenshot](screenshots/04-diagram.png) |
| FR-2 | Asset/data-flow catalogue | Every component and flow with its zone, data classification, protocol and controls, with filters | Built only from a model that passed the structure check | Imports and refused requests (`model_change`, `access_denied`) | `packages/web/test/catalogue.test.tsx`, `packages/server/test/models-import.test.ts` |
| FR-3 | STRIDE prompts | 16 rules ask the six STRIDE questions of every element; each finding names its rule, version and reason, with a step-by-step explanation | Rules run on the validated model only | Each analysis with its rule set version and input hash (`analysis_run`) | `packages/engine/test/stride-spoof-tamper.test.ts`, `packages/engine/test/explain.test.ts`, `packages/server/test/analysis-api.test.ts`, [screenshot](screenshots/06-evidence.png) |
| FR-4 | Risk matrix | Likelihood × impact from 1 to 25 in four bands, before and after the controls in place | Score bands validated (ordered, 1 to 25) before they are saved | Changes to the score bands (`config_change`) | `packages/engine/test/risk.test.ts`, `packages/engine/test/residual.test.ts`, `packages/web/test/risk.test.tsx`, [screenshot](screenshots/07-risk-matrix.png) |
| FR-5 | Control mapping | 27 controls with references, mapped to the threats they reduce, and warnings for controls that contradict each other | Only known controls on existing components are accepted | Control changes are model changes (`model_change`) | `packages/engine/test/catalogue.test.ts`, `packages/engine/test/conflicts.test.ts`, `packages/web/test/controls.test.tsx`, [screenshot](screenshots/08-controls.png) |
| FR-6 | Review workflow | An analyst submits a version; an administrator approves or rejects it with a comment; a submitted version is locked; nobody decides their own submission | Role and state checks on the server, safe against two decisions at once | Submissions and decisions (`submission`, `decision`) | `packages/server/test/reviews-api.test.ts`, `packages/web/test/review.test.tsx`, `tests/scenarios-t-final.test.ts`, [screenshot](screenshots/10-review-queue.png) |
| FR-7 | Versioned report | Every save is a version; two versions can be compared; any version exports as Markdown or JSON with a content hash and the facts needed to rerun it | Only existing versions the person may read; report text escaped so model names cannot inject markup | Every export (`export`) | `packages/server/test/reports-api.test.ts`, `packages/server/test/versions-api.test.ts`, `packages/web/test/reports.test.tsx`, `tests/scenarios-t5-t6.test.ts` |

## 3. The product in pictures

| | |
|---|---|
| ![Sign-in](screenshots/01-sign-in.png) **Sign in.** Generic failure message, no hint which part was wrong. | ![Models](screenshots/02-models.png) **Models.** Create, import, open; delete asks for the model's name. |
| ![Diagram](screenshots/04-diagram.png) **Diagram.** Unencrypted flows are dashed red; trust boundaries are dashed boxes. | ![Threats](screenshots/05-threats.png) **Threats.** Filter by severity and category. |
| ![Evidence](screenshots/06-evidence.png) **Evidence.** Why a threat was raised, step by step, with what to do. | ![Risk matrix](screenshots/07-risk-matrix.png) **Risk.** Click a cell to list its threats; switch to the risk after controls. |
| ![Controls](screenshots/08-controls.png) **Controls.** Catalogue with the effect of each control, and warnings. | ![Review](screenshots/09-review-submitted.png) **Review.** A submitted version is locked until it is decided. |
| ![Queue](screenshots/10-review-queue.png) **Review queue.** Only an administrator can decide, never on their own submission. | ![Audit](screenshots/11-audit-log.png) **Audit log.** "Verify the log" recomputes the hash chain. |

The same screens work on a phone (![Phone](screenshots/12-phone.png)) and by keyboard, with a skip link,
named controls and announced page changes.

## 4. How it is built

| Part | Path | Notes |
|---|---|---|
| Shared contracts | `packages/shared` | Types, schemas, roles, error codes, password policy |
| Security engine | `packages/engine` | Pure functions: validation, rules, risk, residual risk, controls, explanations, comparison, versioned rule manifest |
| API | `packages/server` | Express 5, PostgreSQL, Redis sessions, RBAC, CSRF, rate limits, audit log |
| Web app | `packages/web` | React, Mantine, Cytoscape |
| Tests, CI, scans, docs | `tests/`, `.github/`, `scripts/`, `docs/` | This report and its evidence |

The data-flow diagram and trust boundaries are in [`docs/security/DATA-FLOW.md`](../security/DATA-FLOW.md).

## 5. Claims and the evidence for each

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

## 6. Results

The full tables are in [`docs/evidence/RESULTS.md`](../evidence/RESULTS.md). In short:

- All 1391 automated tests pass in 91 files, and the required T1 to T6 and T-final suites record their
  input, expectation, result and evidence (172 records).
- Line coverage is 100% for the engine, 95.8% for the server and 97.6% for the shared contracts
  (branch coverage 93.9%, 87.2% and 96.7%).
- The engine detects 30 of the 31 findings a reviewer expects, with 2 warnings nobody asked for.
  The one miss and both extras are explained in [`docs/engine/EVALUATION.md`](../engine/EVALUATION.md).
- Every role was tried against every endpoint. Nothing was let through that should not be.

## 7. What was found along the way

Testing was not only confirmation. Two real faults turned up and were fixed:

1. A NUL character in a model name caused a server error (a 500) instead of a refusal. It is now refused
   at the edge as a client mistake, with a regression test in `packages/server/test/hardening.test.ts`.
2. The first CI configuration failed its secret scan on harmless test passwords. The scan was
   narrowed to fixtures and tests only, so a real secret anywhere else still fails the build.
3. The secret scanner in CI is an older gitleaks version that ignored the allow-list format, and flagged a
   fake key in a test. The allow-list was rewritten in the format every version reads (`.gitleaks.toml`).
4. A new advisory against a build dependency (`cross-spawn`) failed the dependency audit. It was updated,
   and the audit runs on every change (`tests/scans.test.ts`).
5. Allowing a short, 4-digit sign-up code made guessing realistic from many addresses. A site-wide limit now
   pauses all codes after 20 wrong ones in an hour (`packages/server/test/signupCode.test.ts`).

## 8. Limits

- **Known miss.** The engine does not treat `allow-all` as an absence of access control, so it misses one
  privilege finding in the conflicting-controls sample. It does report the conflict itself.
- **One server.** The live system runs on a single machine behind Cloudflare and nginx with TLS: one
  application container, one PostgreSQL and one Redis. There is no failover, and backups are taken by hand
  as described in [`docs/OPERATIONS.md`](../OPERATIONS.md).
- **Models are shared.** Every signed-in person can read every model. There are no separate teams or
  per-model permissions, so it should not hold real designs from different organisations.
- **Short sign-up code.** A 4-digit code is easy to share but weak on its own. It relies on the per-address
  limit, the bot check and the site-wide pause; someone who enters 20 wrong codes can pause sign-up for an hour.
- **Email is best effort.** Notices go through Resend. If it fails, the failure is recorded in the audit log,
  but the message is not retried.
- **Lockout can be abused.** A known username can be locked for one window by wrong guesses. The lockout is
  audited and short.
- **Rule set, not proof.** Findings reflect the rules. A design can be flawed in ways no rule describes.
- **No external penetration test.** The probes here are written by the team; they show the common attacks
  fail, not that none exist.

## 9. Ethical considerations

- **A threat model is sensitive.** It is a map of where a system is weak. Access is limited to signed-in
  people, sign-up needs a private code, viewers cannot change anything, and every refused request and
  every check of the audit log is recorded.
- **Personal data is kept to a minimum.** An account holds a username, an email address and an Argon2id
  password hash. Emails are sent only for account and review notices, and the audit log stores counts and
  request ids, never email addresses, passwords or the sign-up code.
- **Third parties are named.** Cloudflare (bot check, network) and Resend (email) see visitors' addresses
  and email addresses. Both are optional and switch off when their settings are empty.
- **The tool supports judgement; it does not replace it.** Findings come from written rules, every finding
  is explained, and nothing counts as approved until a second person has reviewed it.
- **Testing stayed in scope.** Every attack probe ran against our own instances. No external system was
  tested.
- **Results are reported honestly.** The precision and recall come from our own labelled samples, which are
  small. The one miss and both false alarms are published in [`docs/engine/EVALUATION.md`](../engine/EVALUATION.md).
- **Everyone can use it.** The interface works by keyboard and on a phone (`packages/web/test/a11y.test.tsx`).

## 10. Live demonstration

**Main workflow**, signed in as an analyst:

1. Sign in, choose **New model**, start from the sample "Customer portal (unencrypted data)".
2. **Diagram**: the unencrypted flows are dashed. **Catalogue**: every component with its zone and controls.
3. **Threats**: filter by severity, open **Show evidence** on a finding to see the rule and the reasoning.
4. **Risk**: the matrix before controls, then **After controls**.
5. **Controls**: add TLS to the Portal API and watch the risk after controls fall.
6. **Review**: submit the version. Sign in as an administrator, open **Reviews**, approve it with a comment.
7. **Reports**: download the report as Markdown and show its content hash and reproducibility section.

**Security cases** to show next to it:

1. An analyst tries to approve a review, or a viewer tries to change a model: the server refuses with
   `403`, and an `access_denied` event appears in the audit log.
2. A wrong password several times: the same generic message each time, then a short lockout.
3. **Admin & audit**, **Verify the log**: the hash chain is recomputed and reported intact.
4. `npm test -- tests/probes.test.ts`: SQL injection, script injection and cross-site requests are refused.

## 11. Using PolicyTwin

| Role | Can do |
|---|---|
| Viewer | Read every model, its diagram, threats, risk and controls, and follow the reviews |
| Analyst | Everything a viewer can, plus create, import and edit models, run the analysis, submit versions for review and export reports |
| Administrator | Everything except submitting, plus decide reviews, set the score bands, manage people and read and verify the audit log |

To get an account, open **Get access**, enter the access code you were given, a username, a password and an
email address. To start, choose **New model** on the Models page and either draw from scratch, start from a
sample or import a JSON file. Each tab of a model is one step of the workflow above.

## 12. Who did what

| Area | Where | Share |
|---|---|---|
| Backend, data, authentication | `packages/server` | about 30% |
| Security engine and fixtures | `packages/engine`, `fixtures/` | about 25% |
| Frontend, reporting, integration | `packages/web` | about 25% |
| Automation, security testing, packaging, QA | `tests/`, `.github/`, `docs/`, `scripts/` | about 20% |

## 13. Reproducing this report

The live system is at <https://seniorgrade.site>. To run it yourself:

```bash
npm install
npm run start:all        # or: docker compose up -d --wait && npm run dev
npm test                 # all automated tests
npm run test:e2e         # browser smoke test (needs Chrome or Chromium)
npm run evidence         # regenerate docs/evidence/RESULTS.md
npm run screenshots      # regenerate the pictures above
```

Before a release, follow [`docs/RELEASE-CHECKLIST.md`](../RELEASE-CHECKLIST.md).
