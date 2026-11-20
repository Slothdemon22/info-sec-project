# Data flow and trust boundaries

Owner: account 4. This is the security view of PolicyTwin itself: where data moves, where trust
changes, and what stands at each crossing. The threats that follow from it are in
[`docs/threat-table.md`](../threat-table.md), each with a mitigation and a test.

## Diagram

```mermaid
flowchart LR
  subgraph B1["Boundary 1: the person's device (untrusted)"]
    U["Person<br/>admin, analyst or viewer"]
    BR["Browser<br/>React app"]
  end

  subgraph B2["Boundary 2: application host (trusted code, hostile input)"]
    API["Express API<br/>auth, CSRF, RBAC, validation,<br/>rate limits, audit"]
    ENG["Analysis engine<br/>pure functions, no I/O"]
    REP["Report builder<br/>sanitised output"]
  end

  subgraph B3["Boundary 3: data stores (private network, localhost only)"]
    PG[("PostgreSQL<br/>users, models, versions,<br/>analyses, reviews, audit log")]
    RD[("Redis<br/>sessions, rate-limit counters")]
  end

  subgraph B4["Boundary 4: development pipeline"]
    GH["GitHub<br/>repository and Actions"]
    DEV["Developer machine<br/>pre-commit scan"]
  end

  U -->|"1 types credentials and models"| BR
  BR -->|"2 HTTP: JSON, session cookie, CSRF token"| API
  API -->|"3 parameterised SQL"| PG
  API -->|"4 session and counter keys"| RD
  API -->|"5 model body"| ENG
  ENG -->|"6 threats and scores"| API
  API -->|"7 stored run"| REP
  REP -->|"8 JSON and Markdown report"| BR
  DEV -->|"9 commits"| GH
  GH -->|"10 CI: tests, scans, CodeQL"| GH
```

## Flows

| # | From → to | Data | Protection |
|---|---|---|---|
| 1 | Person → browser | Passwords, architecture models | Browser only; password fields are never stored by the app |
| 2 | Browser → API | Credentials, models, review decisions | One origin, HttpOnly + SameSite=Strict cookie (Secure and `__Host-` over HTTPS), CSRF token, Origin and Fetch-Metadata checks, 256 KB body cap, schema validation, per-IP rate limit |
| 3 | API → PostgreSQL | All persistent data | Parameterised queries only, argon2id password hashes, append-only hash-chained audit table, localhost binding |
| 4 | API → Redis | Session ids, CSRF secrets, counters | Password-protected, localhost binding, keys expire |
| 5–6 | API ↔ engine | Model body, threats, scores | Engine is pure (no files, network or clock), deterministic, versioned rule set |
| 7–8 | API → report → browser | Architecture, evidence, review outcome | No internal ids, e-mail addresses or credentials; Markdown escaped; hash anyone can recompute; attachment download with `nosniff` |
| 9–10 | Developer → GitHub → CI | Source code | Pre-commit secret scan and typecheck, CI tests, dependency audit policy, gitleaks, CodeQL |

## Trust boundaries

| Boundary | What is trusted | What is not | Crossing control |
|---|---|---|---|
| 1. Person's device | Nothing. The browser and everything in it can be controlled by an attacker or a careless user | Every request, header, cookie and byte of input | All checks run on the server; the UI only mirrors them |
| 2. Application host | The application code and the engine | Every input that reaches it | Validate at the edge, authorise each route from the database, never echo submitted values or internals |
| 3. Data stores | Only the application, over localhost, with credentials | Anything inside them that came from a person (stored text) | Parameterised access; stored text is escaped on output, never executed |
| 4. Pipeline | Reviewed commits on `main` | Dependencies, contributors' machines | Scans before and after commit; exceptions to the audit policy expire |

## Assumptions and what is out of scope

- The system is a local demonstration: the API binds to `127.0.0.1`. A real deployment would put a
  TLS-terminating proxy in front and set `COOKIE_SECURE=true`.
- Operating-system and container hardening, backups to another site, and denial of service by a
  network-level flood are out of scope.
- A compromised administrator account is out of scope except that it is attributable: everything
  an administrator does is in the audit log, and the log cannot be changed without detection.
