#!/usr/bin/env bash
# Run once in Cloud Shell. Creates billable resources. Stops on existing names.
set -euo pipefail
project=${PROJECT_ID:-workshopquizzapp}
gcloud config set project "$project"
gcloud compute instances create modelmint-secondary --zone=us-central1-b \
  --machine-type=e2-medium --image-family=ubuntu-2404-lts-amd64 \
  --image-project=ubuntu-os-cloud --boot-disk-size=30GB --boot-disk-type=pd-standard \
  --subnet=modelmint-subnet --tags=modelmint,modelmint-app \
  --metadata=enable-oslogin=TRUE --no-service-account --no-scopes
gcloud compute instances add-tags modelmint --zone=us-central1-a --tags=modelmint-app,modelmint-data
secondary_ip=$(gcloud compute instances describe modelmint-secondary --zone=us-central1-b --format='get(networkInterfaces[0].networkIP)')
primary_ip=$(gcloud compute instances describe modelmint --zone=us-central1-a --format='get(networkInterfaces[0].networkIP)')
# Include the primary's private IP for its own containers' host-port connections.
gcloud compute firewall-rules create modelmint-private-data --network=modelmint-net \
  --allow=tcp:5432,tcp:9000 --source-ranges="$secondary_ip/32,$primary_ip/32" --target-tags=modelmint-data
gcloud compute firewall-rules create modelmint-lb-backends --network=modelmint-net \
  --allow=tcp:8080 --source-ranges=35.191.0.0/16,130.211.0.0/22 --target-tags=modelmint-app
sa="modelmint-deploy@$project.iam.gserviceaccount.com"
gcloud compute instances add-iam-policy-binding modelmint-secondary --zone=us-central1-b \
  --member="serviceAccount:$sa" --role=roles/compute.osAdminLogin
printf 'PRIMARY_PRIVATE_IP=%s\nSECONDARY_PRIVATE_IP=%s\n' "$primary_ip" "$secondary_ip"
