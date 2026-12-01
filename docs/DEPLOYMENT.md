# Deployment: AWS, Cloudflare and CI/CD

Owner: account 4. This is the plan and the checklist for taking PolicyTwin from a local demonstration
to a real hosted service. Nothing here is set up yet. It says what the application already supports,
what has to be configured outside it, and who is responsible for each piece.

## Who is responsible

## Current deployment

PolicyTwin runs on one server (Amazon Linux on EC2) behind **Cloudflare**, with **nginx** terminating HTTPS using
the Let's Encrypt certificate that Certbot manages for the domain. Everything that runs on the server is in
[`deploy/`](../deploy/README.md): a compose file for the app, PostgreSQL and Redis, the nginx block, a script that
keeps Cloudflare's address list current, and `deploy.sh`, which builds, sends and starts a new version and goes back
if the new one is not healthy.

| Part | How it is done now |
|---|---|
| HTTPS | Cloudflare terminates the visitor's connection; nginx terminates Cloudflare's, with the Let's Encrypt certificate (Full strict) |
| Only through Cloudflare | nginx closes the connection for any address that is not a Cloudflare range (`deploy/cloudflare-ips.sh`) |
| Real visitor address | nginx reads `CF-Connecting-IP` from Cloudflare only, and gives the app that single address, so `TRUST_PROXY=1` |
| Bot check | Cloudflare Turnstile on sign-in (`TURNSTILE_*` in the server's `.env`); the content security policy allows Cloudflare's script and frame only |
| Secrets | In `~/policytwin/.env` on the server, owner-only; never in git |
| Data | Docker volumes for PostgreSQL and Redis; a new version never touches them |

The settings table below is the general guide; the values in use are the ones above.

Infrastructure, pipelines and hosting settings belong to **account 4** (`.github/`, `Dockerfile`,
`docker-compose.yml`, `scripts/`, `docs/`). When a deployment needs a change in application code, the
account that owns that code makes it, and it lands first (the cross-account rule).

| Work | Owner | Where it lives |
|---|---|---|
| CI pipeline: build, test, scan, required checks | Account 4 | `.github/workflows/` |
| CD pipeline: build the image, scan it, push it, deploy | Account 4 | `.github/workflows/`, `Dockerfile` |
| Container image and compose files | Account 4 | `Dockerfile`, `docker-compose.yml`, `.dockerignore` |
| AWS resources (network, compute, database, cache, load balancer, secrets) | Account 4 | A new `infra/` folder (Terraform or CloudFormation) and this document |
| Cloudflare (DNS, TLS mode, WAF, rate-limit rules, bot settings) | Account 4 | `docs/DEPLOYMENT.md` and `infra/` if managed as code |
| Secrets in the cloud (AWS Secrets Manager, GitHub environment secrets) | Account 4 | Never in the repository |
| Backups, monitoring, alerts, runbooks | Account 4 | `docs/OPERATIONS.md` |
| Deployment tests (smoke test against the deployed address) | Account 4 | `tests/` |
| Server settings that deployment needs: cookies, trusted proxy, origins, database and Redis TLS, graceful shutdown, health check | Account 1 | `packages/server`, `.env.example` |
| Rule set versions and anything the engine needs at run time | Account 2 | `packages/engine` |
| Web app build, caching headers for static files, the content security policy | Account 3 | `packages/web`, and `scripts/serve-web.mjs` with account 4 |

## What the application already supports

| Need | Already there |
|---|---|
| Run as a container | `Dockerfile`: non-root, read-only file system, no secrets inside, health check |
| Health check for a load balancer | `GET /api/health` returns 200 with `database` and `cache` flags, 503 when a store is down |
| Graceful stop on a new deployment | The server closes its connections on SIGTERM |
| One site for the page and the API | `scripts/serve-web.mjs` serves the app and forwards `/api` (the cookie and CSRF design need one origin) |
| Real client addresses behind a proxy | `TRUST_PROXY` (number of proxies in front), so rate limits count each person separately |
| Secure cookies over HTTPS | `COOKIE_SECURE=true` (Secure flag and `__Host-` prefix) |
| Settings from the environment | Every setting is an environment variable (see `.env.example`) |
| No caching of private answers | Every API answer is sent with `Cache-Control: no-store` |

## Target picture

```mermaid
flowchart LR
  P["Person"] -->|HTTPS| CF["Cloudflare<br/>DNS, TLS, WAF, rate limits"]
  CF -->|"HTTPS, only from Cloudflare"| LB["AWS load balancer<br/>(ALB)"]
  LB -->|"HTTP, /api/health checked"| APP["App container<br/>(ECS or EC2)<br/>web + API"]
  APP -->|"TLS"| DB[("RDS PostgreSQL<br/>encrypted, backups")]
  APP -->|"TLS"| RD[("ElastiCache Redis<br/>auth + TLS")]
  SM["Secrets Manager"] -.->|"passwords at start"| APP
```

## Settings for a hosted deployment

| Setting | Value | Why |
|---|---|---|
| `COOKIE_SECURE` | `true` | The session cookie must only travel over HTTPS |
| `TRUST_PROXY` | `1` when one proxy (nginx) sets the real address itself, as in `deploy/`; `2` with Cloudflare then an ALB in front and no address rewriting | The number of proxies the request passed. Too low and everyone shares one address; too high and a client can choose its own address |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_HOSTNAMES` | The three from the Cloudflare dashboard; empty switches the bot check off | A bot check on sign-in, verified on the server and never trusted from the browser |
| `RESEND_API_KEY`, `MAIL_FROM`, `PUBLIC_URL` | A Resend key, a sender on a verified domain, and the public address | Review notifications by email. Optional: empty means no email is sent |
| `ALLOW_SIGNUP` | `true` to let people ask for an account; they stay closed until approved | Off by default, so an install never opens itself to strangers |
| `SIGNUP_CODE`, `SIGNUP_CODE_ROLE` | A private code of 4 or more characters (a 4-digit number works), and `viewer` or `analyst` (`analyst` lets new people draw, analyse and submit models; `viewer` can only read) | Sign-up with no administrator: the right code opens an account at once. Five tries an hour per address, the bot check, and a pause on all codes after 20 wrong ones in an hour. Checked in constant time, never admin. Empty switches it off; with `ALLOW_SIGNUP=false` it is the only way in |
| `ALLOWED_ORIGINS` | Empty if the site and API share one address; otherwise the exact public address | Origin checks are part of the CSRF defence. Never use a wildcard |
| `DATABASE_URL` | `postgres://…?sslmode=require` | Encrypt the connection to RDS |
| `REDIS_URL` | `rediss://…` (TLS) with the auth token | Encrypt the connection to ElastiCache |
| `BOOTSTRAP_ADMIN_PASSWORD` | A long random value, changed after first sign-in | Only used while no users exist |
| `NODE_ENV` | `production` | Turns on the Secure cookie default |

Keep the web app and the API on the **same address**. Splitting them onto two addresses would break the
cookie and CSRF design and is not supported.

## Cloudflare checklist

- [ ] TLS mode **Full (strict)**, with a certificate on the load balancer that Cloudflare can verify
- [ ] Always use HTTPS on; HSTS on (the app already sends it; Cloudflare must not strip it)
- [ ] The load balancer accepts traffic **only from Cloudflare's address ranges** (security group), so the proxy cannot be skipped
- [ ] WAF managed rules on; a rate-limit rule on `POST /api/auth/login` (the application also limits, this is a second layer)
- [ ] Bot protection on the sign-in page, not on `/api/health`
- [ ] **Cache bypass for `/api/*`**. The API already says `no-store`; the rule makes sure nothing overrides it
- [ ] Static files under `/assets/` may be cached (they have fingerprinted names)
- [ ] Do not enable features that rewrite HTML or inject scripts (Rocket Loader, email obfuscation, auto-minify). The content security policy forbids injected scripts and the page would break
- [ ] Access rules (Cloudflare Access) in front of `/admin` are a good extra layer but do not replace the application's own role checks

## AWS checklist

- [ ] Private subnets for the app, the database and the cache; only the load balancer is public
- [ ] RDS PostgreSQL 16: encryption at rest, automated backups, deletion protection, not publicly accessible
- [ ] ElastiCache Redis: auth token, encryption in transit and at rest, not publicly accessible
- [ ] Secrets in Secrets Manager, passed to the container at start. Nothing in the image or the repository
- [ ] Container runs as a non-root user with a read-only file system (already how the image is built)
- [ ] Load balancer health check on `/api/health`, deregistration delay long enough for a graceful stop
- [ ] Logs to CloudWatch. The application never logs passwords, tokens or cookies (a static check enforces it)
- [ ] An alarm on health-check failures, on 5xx responses and on repeated `login_failed` audit events
- [ ] The audit log verified after every restore (`GET /api/audit/verify`)

## CI/CD plan

The deployment steps below are implemented in `.github/workflows/deploy.yml` and `deploy/remote-update.sh`; see [`deploy/README.md`](../deploy/README.md) for the secrets to add and the one-time setup. The pipeline sends the image through Docker Hub and SSH rather than ECR and OIDC, because the server is a single machine.

1. **Pull request:** the existing checks (typecheck, lint, tests on two Node versions, browser smoke test,
   security scans, CodeQL) are **required** by branch protection on `main`.
2. **Merge to `main`:** build the image and scan it for known vulnerabilities (for example Trivy). Fail on high and critical.
3. **Push:** to ECR using GitHub's OpenID Connect trust with a role that can only push to that repository.
   No long-lived AWS keys are stored in GitHub.
4. **Deploy:** to a staging environment first. Run a smoke test against the staging address (sign in, run an
   analysis, export a report). Deploy to production only after a person approves it in a GitHub environment.
5. **After deploy:** run the health check and the smoke test again. Roll back to the previous image if either fails.
6. **Migrations** run once at start, behind a database lock, and only move forward. Take a snapshot before a release that adds one.

## Before the first real deployment

- [ ] Everything in `docs/RELEASE-CHECKLIST.md` is ticked
- [ ] Every token that was shared during development is revoked
- [ ] A restore from backup was tried in staging
- [ ] The Cloudflare, AWS and settings checklists above are ticked
- [ ] Someone other than the author has read this document and the threat table
