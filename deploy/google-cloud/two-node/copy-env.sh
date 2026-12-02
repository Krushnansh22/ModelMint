#!/usr/bin/env bash
# Run in Cloud Shell. Never prints secrets.
set -euo pipefail
umask 077
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
project=${PROJECT_ID:-workshopquizzapp}
gcloud compute ssh modelmint --project="$project" --zone=us-central1-a \
  --tunnel-through-iap --quiet --ssh-flag=-T \
  --command='sudo cat /opt/modelmint/.env' > "$scratch/env"
test -s "$scratch/env"
gcloud compute ssh modelmint-secondary --project="$project" --zone=us-central1-b \
  --tunnel-through-iap --quiet --ssh-flag=-T \
  --command='sudo install -d -m 700 /opt/modelmint; sudo sh -c '\''umask 077; cat > /opt/modelmint/.env'\''' < "$scratch/env"
