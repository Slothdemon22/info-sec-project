# Deploying PolicyTwin to a server

Owner: account 4. This folder holds everything that runs on the server. The plan and checklists are in
[`docs/DEPLOYMENT.md`](../docs/DEPLOYMENT.md); this is the working set.

## What runs where

```
Visitor → Cloudflare (HTTPS, bot rules) → nginx on the server (HTTPS, Let's Encrypt certificate)
        → PolicyTwin container (web + API, 127.0.0.1:5173) → PostgreSQL and Redis containers
```

| File | What it is |
|---|---|
| `docker-compose.prod.yml` | The three containers. Only the web port is published, and only on the server's own address |
| `nginx-policytwin.conf` | The block nginx includes inside its HTTPS server. It refuses anything that did not come through Cloudflare and passes the visitor's real address to the app |
| `cloudflare-ips.sh` | Writes `/etc/nginx/conf.d/cloudflare.conf` from Cloudflare's published address ranges. Run it again about once a month |
| `deploy.sh` | Builds the image on your computer, sends it over SSH, starts it and checks its health. If the new version is not healthy the old one keeps running |

## The server's `.env`

Kept on the server in `~/policytwin/.env`, owner-only, never in git. The app container reads it **when it starts** (`env_file` in the compose file), so a secret is never in the compose file, the image or the pipeline. To change one, edit the file on the server and run `docker compose up -d` in `~/policytwin`. It holds:

| Variable | Meaning |
|---|---|
| `POSTGRES_PASSWORD`, `REDIS_PASSWORD` | Random, created once |
| `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_PASSWORD` | The first administrator. Used only while there are no users. Change the password after the first sign-in |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_HOSTNAMES` | Cloudflare Turnstile. Leave empty to switch the bot check off |
| `RESEND_API_KEY`, `MAIL_FROM`, `PUBLIC_URL` | Email through Resend: the key, the sender (on a domain verified in Resend) and the site's address for links. Leave empty to switch email off |
| `ALLOW_SIGNUP` | `true` lets people ask for an account (an administrator must approve each one). Anything else switches this way off |
| `SIGNUP_CODE`, `SIGNUP_CODE_ROLE` | A private code of at least 4 characters (a 4-digit number works): whoever gives it gets an open account at once, with no administrator. After 20 wrong codes in an hour from anywhere, codes pause until the hour ends. The role is `viewer` (default, read only) or `analyst` (can draw, analyse and submit models). Sign-up needs an email address, and a welcome email is sent to it. Empty switches it off. Anyone with the code can read every model, so share it carefully and change it when needed |
| `IMAGE_TAG` | The version to run. `deploy.sh` changes it |
| `ALLOWED_ORIGINS` | Empty: the site and the API share one address |

## Automatic deployment (GitHub Actions)

`.github/workflows/deploy.yml` runs after the **CI** workflow passes on `main`:
build the image, push it to Docker Hub as `<user>/policytwin:sha-<commit>` and `:latest`, log in to the server
over SSH, run `deploy/remote-update.sh` (pull, start, health check, remove old images, roll back if unhealthy),
then check the public address. It switches itself on when the secrets below exist.

The GitHub secrets below are only for the pipeline itself (Docker Hub and SSH). The app's own secrets (Turnstile, Resend, passwords) stay in the server's `.env`.

**Secrets** (repository Settings, Secrets and variables, Actions, tab *Secrets*):

| Name | Value |
|---|---|
| `DOCKERHUB_USERNAME` | Your Docker Hub user name |
| `DOCKERHUB_TOKEN` | A Docker Hub access token with Read and Write (Account settings, Personal access tokens) |
| `DEPLOY_HOST` | The server's address |
| `DEPLOY_USER` | The SSH user on the server (`ec2-user`) |
| `DEPLOY_SSH_KEY` | The private half of a **dedicated** deploy key (the whole file, including the BEGIN and END lines) |
| `DEPLOY_KNOWN_HOSTS` | Optional but better. The server's public host key line, from `ssh-keyscan -t ed25519 <address>`. With it, the server's identity is pinned. Without it, the pipeline takes the server's key as it is at that moment and shows a warning |

**Variables** (same page, tab *Variables*), both optional: `DEPLOY_ENABLED` = `false` pauses the pipeline (it switches itself on when the secrets exist); `DEPLOY_URL` = the public address, for the outside health check.

**One-time setup:**

1. Make a dedicated key: `ssh-keygen -t ed25519 -N "" -C policytwin-github-actions-deploy -f deploy_key`.
2. Put the public half in the server user's `~/.ssh/authorized_keys`, with restrictions:
   `no-port-forwarding,no-agent-forwarding,no-X11-forwarding ssh-ed25519 AAAA... policytwin-github-actions-deploy`.
3. Add the secrets above. Only the repository owner (or an administrator of the repository) can.
4. Optional: create an environment named `production` (Settings, Environments) and add yourself as a required reviewer, so each deployment waits for your approval.
5. Push to `main`. Watch the *Deploy* workflow under the Actions tab.

If the new version is not healthy the server goes back to the previous one and the workflow fails, so you see it.

## Deploy a new version by hand

```bash
DEPLOY_HOST=ec2-user@<address> DEPLOY_KEY=<path to key> bash deploy/deploy.sh
```

## First-time setup of a server

1. Install Docker and nginx; get a certificate with Certbot for the domain.
2. Put the domain behind Cloudflare, TLS mode **Full (strict)**.
3. Copy this folder's `docker-compose.prod.yml` to `~/policytwin/docker-compose.yml`, create `~/policytwin/.env` (see above) with `chmod 600`.
4. `sudo bash cloudflare-ips.sh`, then copy `nginx-policytwin.conf` to `/etc/nginx/default.d/policytwin.conf`.
5. `sudo nginx -t && sudo systemctl reload nginx`, then run `deploy.sh`.

## Checks after a deploy

```bash
curl https://<domain>/api/health                       # {"status":"ok","database":true,"cache":true}
curl https://<domain>/api/auth/config                  # the Turnstile site key, or null when off
curl -sk --resolve <domain>:443:<server address> https://<domain>/   # must be refused: it skipped Cloudflare
```

## Back up and restore

See [`docs/OPERATIONS.md`](../docs/OPERATIONS.md). On the server the containers are named `policytwin-db-1`,
`policytwin-redis-1` and `policytwin-app-1`.
