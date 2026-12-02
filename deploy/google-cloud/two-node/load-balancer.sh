#!/usr/bin/env bash
# Run once after BOTH applications pass /ready. Does not change DNS.
set -euo pipefail
gcloud config set project "${PROJECT_ID:-workshopquizzapp}"
for pair in primary:us-central1-a secondary:us-central1-b; do
  role=${pair%%:*}; zone=${pair#*:}
  vm=modelmint
  [[ "$role" == primary ]] || vm=modelmint-secondary
  gcloud compute instance-groups unmanaged create "modelmint-$role" --zone="$zone"
  gcloud compute instance-groups unmanaged add-instances "modelmint-$role" --zone="$zone" --instances="$vm"
  gcloud compute instance-groups unmanaged set-named-ports "modelmint-$role" --zone="$zone" --named-ports=http:8080
done
gcloud compute health-checks create http modelmint-ready --port=8080 --request-path=/ready
gcloud compute backend-services create modelmint-web-backend --global \
  --load-balancing-scheme=EXTERNAL_MANAGED --protocol=HTTP --port-name=http \
  --health-checks=modelmint-ready --timeout=300s --connection-draining-timeout=60s
for pair in primary:us-central1-a secondary:us-central1-b; do
  gcloud compute backend-services add-backend modelmint-web-backend --global \
    --instance-group="modelmint-${pair%%:*}" --instance-group-zone="${pair#*:}" \
    --balancing-mode=UTILIZATION --max-utilization=0.8
done
gcloud compute url-maps create modelmint-web-map --default-service=modelmint-web-backend
gcloud compute ssl-certificates create modelmint-web-cert --domains=modelmint.duckdns.org --global
gcloud compute target-https-proxies create modelmint-web-proxy --url-map=modelmint-web-map --ssl-certificates=modelmint-web-cert
gcloud compute addresses create modelmint-lb-ip --global --ip-version=IPV4
gcloud compute forwarding-rules create modelmint-https --global --load-balancing-scheme=EXTERNAL_MANAGED \
  --address=modelmint-lb-ip --target-https-proxy=modelmint-web-proxy --ports=443
gcloud compute addresses describe modelmint-lb-ip --global --format='value(address)'
echo 'Set DuckDNS to this IP; wait for modelmint-web-cert to become ACTIVE.'
