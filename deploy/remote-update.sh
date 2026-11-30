#!/usr/bin/env bash
# Runs ON THE SERVER, started by the Deploy workflow over SSH:
#   printf '%s' "$DOCKERHUB_TOKEN" | bash policytwin/remote-update.sh <repo> <tag> [dockerhub-user]
# It pulls the image, starts it, checks it is healthy, and removes old images. If the new version is
# not healthy it puts the previous one back and exits with an error, so the pipeline turns red.
# Data volumes are never touched. The Docker Hub token (optional: only needed for a private
# repository) is read from standard input and the login is removed again before the script ends.
set -euo pipefail

repo="${1:?image repository, for example user/policytwin}"
tag="${2:?image tag, for example sha-1a2b3c4}"
hub_user="${3:-}"

# Everything that came in is checked before it is used, so no value can run as a command.
[[ "$repo" =~ ^[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9._-]*$ ]] || { echo "Odd image repository."; exit 2; }
[[ "$tag" =~ ^sha-[0-9a-f]{7,40}$ ]] || { echo "Odd image tag."; exit 2; }
[ -z "$hub_user" ] || [[ "$hub_user" =~ ^[A-Za-z0-9._-]{1,64}$ ]] || { echo "Odd Docker Hub user."; exit 2; }

cd "$(dirname "$0")"
[ -f .env ] || { echo "No .env beside this script."; exit 1; }

read -r token || true
logged_in=0
logout() { [ "$logged_in" = 1 ] && docker logout >/dev/null 2>&1 || true; }
trap logout EXIT
if [ -n "${token:-}" ] && [ -n "$hub_user" ]; then
  printf '%s' "$token" | docker login -u "$hub_user" --password-stdin >/dev/null
  logged_in=1
fi
token=""

env_value() { sed -n "s/^$1=//p" .env | tail -1; }
set_env() {
  if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\n' "$1" "$2" >> .env; fi
}
healthy() { curl -fsS --retry 15 --retry-delay 2 --retry-all-errors http://127.0.0.1:5173/api/health >/dev/null; }

previous_repo="$(env_value IMAGE_REPO)"
previous_tag="$(env_value IMAGE_TAG)"

echo "== Pulling $repo:$tag"
docker pull -q "$repo:$tag" >/dev/null

echo "== Starting it"
set_env IMAGE_REPO "$repo"
set_env IMAGE_TAG "$tag"
if docker compose up -d --wait --wait-timeout 180 && healthy; then
  echo "== Healthy: $repo:$tag is running (before: ${previous_repo:-none}:${previous_tag:-none})"
else
  echo "== The new version did not become healthy."
  if [ -n "$previous_tag" ]; then
    echo "== Going back to ${previous_repo:-policytwin-app}:$previous_tag"
    set_env IMAGE_REPO "${previous_repo:-policytwin-app}"
    set_env IMAGE_TAG "$previous_tag"
    docker compose up -d --wait --wait-timeout 180 || true
  fi
  exit 1
fi

echo "== Removing old images (keeping the running one and the one before it)"
keep_now="$repo:$tag"
keep_before="${previous_repo:-none}:${previous_tag:-none}"
docker images --format '{{.Repository}}:{{.Tag}}' \
  | grep -E "^(policytwin-app|${repo//\//\\/}):" \
  | grep -vxF -e "$keep_now" -e "$keep_before" -e "$repo:latest" \
  | xargs -r docker rmi >/dev/null 2>&1 || true
docker image prune -f >/dev/null
echo "Done."
