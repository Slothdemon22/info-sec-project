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

Kept on the server in `~/policytwin/.env`, owner-only, never in git. It holds:

| Variable | Meaning |
|---|---|
| `POSTGRES_PASSWORD`, `REDIS_PASSWORD` | Random, created once |
| `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_PASSWORD` | The first administrator. Used only while there are no users. Change the password after the first sign-in |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_HOSTNAMES` | Cloudflare Turnstile. Leave empty to switch the bot check off |
| `RESEND_API_KEY`, `MAIL_FROM`, `PUBLIC_URL` | Email through Resend: the key, the sender (on a domain verified in Resend) and the site's address for links. Leave empty to switch email off |
| `IMAGE_TAG` | The version to run. `deploy.sh` changes it |
| `ALLOWED_ORIGINS` | Empty: the site and the API share one address |

## Deploy a new version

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
