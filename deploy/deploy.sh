#!/usr/bin/env bash
# Deploys the current commit to the server, from your own computer.
#
#   DEPLOY_HOST=user@address DEPLOY_KEY=path/to/key.pem bash deploy/deploy.sh
#
# It builds the image here, sends it over SSH (no registry needed), starts the new version and checks
# that it is healthy. The server keeps its own .env (passwords, Turnstile keys); this never touches it
# except to change IMAGE_TAG. If the new version does not become healthy, the old one keeps running.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${DEPLOY_HOST:?set DEPLOY_HOST, for example ec2-user@your-server}"
: "${DEPLOY_KEY:?set DEPLOY_KEY to the path of the SSH private key}"
DEPLOY_DIR="${DEPLOY_DIR:-policytwin}"

[ -z "$(git status --porcelain)" ] || { echo "There are uncommitted changes. Commit them first so the image matches a commit."; exit 1; }
tag="$(git rev-parse --short HEAD)"
ssh_run() { ssh -i "$DEPLOY_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o LogLevel=ERROR "$DEPLOY_HOST" "$@"; }

echo "== Building policytwin-app:$tag"
docker build -q -t "policytwin-app:$tag" .

echo "== Sending the image"
docker save "policytwin-app:$tag" | gzip | ssh_run 'gunzip | docker load' | tail -1

echo "== Sending the compose file"
scp -q -i "$DEPLOY_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o LogLevel=ERROR deploy/docker-compose.prod.yml "$DEPLOY_HOST:$DEPLOY_DIR/docker-compose.yml"

echo "== Starting version $tag"
previous="$(ssh_run "sed -n 's/^IMAGE_TAG=//p' $DEPLOY_DIR/.env | tail -1")"
# This script sends the image itself, so the compose file must use the local name, not a Docker Hub one.
ssh_run "cd $DEPLOY_DIR && (grep -q '^IMAGE_REPO=' .env && sed -i 's|^IMAGE_REPO=.*|IMAGE_REPO=policytwin-app|' .env || echo 'IMAGE_REPO=policytwin-app' >> .env)"
if ssh_run "cd $DEPLOY_DIR && sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=$tag/' .env && docker compose up -d --wait --wait-timeout 180"; then
  ssh_run 'curl -fsS --retry 10 --retry-delay 2 --retry-all-errors http://127.0.0.1:5173/api/health' >/dev/null
  echo "== Healthy: version $tag is running (before: ${previous:-none})"
else
  echo "== The new version did not become healthy. Going back to ${previous:-the previous version}."
  [ -n "$previous" ] && ssh_run "cd $DEPLOY_DIR && sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=$previous/' .env && docker compose up -d --wait"
  exit 1
fi

# Old images of this application only; volumes are never touched.
ssh_run "docker images policytwin-app --format '{{.Tag}}' | grep -vxE '$tag|${previous:-none}' | xargs -r -I{} docker rmi policytwin-app:{} >/dev/null 2>&1 || true"
echo "Done."
