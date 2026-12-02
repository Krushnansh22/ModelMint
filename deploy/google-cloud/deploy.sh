#!/usr/bin/env bash
set -euo pipefail

staging=${1:?pass the release directory}
root=/opt/modelmint
release=$(cat "$staging/release")
[[ "$release" =~ ^[0-9a-f]{40}$ ]]
test -f "$root/.env"
# Opt-in per VM; existing single-node deployments remain unchanged.
if [[ -f "$root/deployment-role" ]]; then
  role=$(cat "$root/deployment-role")
  [[ "$role" == primary || "$role" == secondary ]]
  cp "$staging/two-node/$role.yaml" "$staging/compose.yaml"
fi

exec 9>"$root/deploy.lock"
flock 9

compose() {
  local dir=$1
  shift
  MODELMINT_RELEASE="$(cat "$dir/release")" docker compose --project-name modelmint \
    --env-file "$root/.env" -f "$dir/compose.yaml" "$@"
}

docker load -i "$staging/images.tar.gz"
install -d "$root/releases/$release"
install -m 644 "$staging/compose.yaml" "$staging/release" "$root/releases/$release/"
next="$root/releases/$release"
previous=$(readlink -f "$root/current" || true)

if compose "$next" up -d --no-build --pull never --wait --wait-timeout 120 \
  && curl --fail --silent --show-error --max-time 10 \
    --retry 12 --retry-all-errors --retry-delay 3 --retry-max-time 90 \
    http://127.0.0.1:8080/ready; then
  ln -sfn "$next" "$root/current"
  printf '\nDeployed %s\n' "$release"
else
  compose "$next" logs --tail=30 || true
  if [[ -n "$previous" && -f "$previous/compose.yaml" ]]; then
    echo 'Restoring previous containers'
    compose "$previous" up -d --no-build --pull never --wait --wait-timeout 120
  fi
  exit 1
fi
