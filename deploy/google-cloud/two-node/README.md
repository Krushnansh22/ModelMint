# Two-node traffic-distribution demo

This is option 1, not whole-VM failover. PostgreSQL, MinIO and the sole validation
worker stay on `modelmint`; `modelmint-secondary` serves frontend/API traffic.
Stopping the primary VM disables both apps. Limits remain per application process;
this profile does not introduce a shared Redis limiter. Uploaded artifacts are shared,
while loaded models/cache remain per node. Both nodes use the same API-key pepper.

No script here has been executed against your project automatically. Provisioning
creates billable resources. Run commands one block at a time and stop on errors.
Scripts create resources once, not idempotently. Check existing resources before
rerunning a partially completed script. Never run `docker compose down -v`.

## 1. Ship code while retaining the existing single-node configuration

Commit/push these changes on `codex/main-before-three-peer`. Leave the two new
GitHub variables unset for now. Wait for the existing single-node pipeline to pass.
In Cloud Shell, clone/update that branch and run:

```bash
git clone --branch codex/main-before-three-peer --single-branch https://github.com/Krushnansh22/ModelMint.git modelmint-two-node
cd modelmint-two-node
bash deploy/google-cloud/two-node/provision.sh
```

Record the printed primary private IP. This assumes the network, subnet, IAP rule,
VM and deploy service account from the original deployment. Keep that primary
private IP stable; don't delete/recreate its VM without updating both configurations.

On the secondary VM install Docker:

```bash
gcloud compute ssh modelmint-secondary --zone=us-central1-b --tunnel-through-iap
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-v2 curl
sudo systemctl enable --now docker
sudo install -d -m 700 /opt/modelmint
exit
```

## 2. Back up and prepare the primary (maintenance window)

Pause pushes/deployments during this procedure. SSH to the primary. Clone/update the
branch there too; `cd` to its repository root. Stop application writers first
(the maintenance window starts here), then save the database and env securely:

```bash
export MODELMINT_RELEASE=$(sudo cat /opt/modelmint/current/release)
sudo env MODELMINT_RELEASE="$MODELMINT_RELEASE" docker compose -p modelmint --env-file /opt/modelmint/.env -f /opt/modelmint/current/compose.yaml stop backend worker frontend
```

```bash
sudo bash -c 'umask 077; cp /opt/modelmint/.env /opt/modelmint/env.before-two-node; docker exec modelmint-postgres-1 pg_dump -U modelmint -d modelmint > /opt/modelmint/before-two-node.sql'
```

Also take a backup of the `modelmint_artifacts` Docker volume before proceeding:

```bash
sudo bash -c 'umask 077; docker run --rm -v modelmint_artifacts:/data:ro --entrypoint tar "modelmint-backend:$(cat /opt/modelmint/current/release)" -C /data -czf - . > /opt/modelmint/artifacts.before-two-node.tar.gz'
```

Copy all three backups securely off the VM.
Original artifact files are retained by migration, but that is not an off-VM backup.

Edit `/opt/modelmint/.env` with `sudoedit`. KEEP both existing values and append:

```dotenv
PRIMARY_PRIVATE_IP=REPLACE_WITH_PRINTED_PRIVATE_IP
S3_ACCESS_KEY=modelmintstorage
S3_SECRET_KEY=REPLACE_WITH_RANDOM_HEX
```

Generate the secret with `openssl rand -hex 32`; do not commit or share this file.
The demo uses a dedicated MinIO server with root credentials shared by the apps;
use a restricted bucket identity before expanding this beyond a trusted demo.

Run on the primary, from the repository root:

```bash
export MODELMINT_RELEASE=$(sudo cat /opt/modelmint/current/release)
# Stop writers before copying artifacts. Website maintenance starts here.
sudo env MODELMINT_RELEASE="$MODELMINT_RELEASE" docker compose -p modelmint --env-file /opt/modelmint/.env -f /opt/modelmint/current/compose.yaml stop backend worker frontend
sudo env MODELMINT_RELEASE="$MODELMINT_RELEASE" docker compose -p modelmint --env-file /opt/modelmint/.env -f deploy/google-cloud/two-node/primary.yaml up -d postgres minio
```

MinIO must be reachable before migration. Run migration below; if it reports a
connection error, inspect MinIO logs, wait for readiness, and retry. Other errors
must be investigated. Metadata commits only after all live artifacts are copied
and verified. Deleted model rows are intentionally excluded.

```bash
sudo env MODELMINT_RELEASE="$MODELMINT_RELEASE" docker compose -p modelmint --env-file /opt/modelmint/.env -f deploy/google-cloud/two-node/primary.yaml run --rm --no-deps -T backend python - < deploy/google-cloud/two-node/migrate_artifacts.py
```

ONLY after migration succeeds, activate the new primary profile:

```bash
sudo install -m 644 deploy/google-cloud/two-node/primary.yaml /opt/modelmint/current/compose.yaml
printf 'primary\n' | sudo tee /opt/modelmint/deployment-role
sudo env MODELMINT_RELEASE="$MODELMINT_RELEASE" docker compose -p modelmint --env-file /opt/modelmint/.env -f /opt/modelmint/current/compose.yaml up -d --wait --wait-timeout 180
curl --fail http://127.0.0.1:8080/ready
```

Test an existing model AND a new upload/prediction before proceeding. If migration
fails before commit, the old application configuration and original local files
remain usable. After migration commits, use the S3 configuration; restoring old
metadata requires the database backup and a deliberate maintenance rollback.

## 3. Configure and deploy the secondary

From the Cloud Shell checkout run:

```bash
bash deploy/google-cloud/two-node/copy-env.sh
```

This copies `/opt/modelmint/.env` through a private temporary file and removes it afterward.
Do not paste its contents into chat or GitHub. Both nodes need exactly the same
values. On the secondary:

```bash
printf 'secondary\n' | sudo tee /opt/modelmint/deployment-role
sudo chmod 600 /opt/modelmint/.env
```

Add repository Actions variables:

- `GCP_SECONDARY_VM_NAME`: `modelmint-secondary`
- `GCP_SECONDARY_VM_ZONE`: `us-central1-b`

Re-run the deployment workflow. Primary deploys first and runs migrations; secondary
starts after it succeeds and skips migrations. A secondary failure leaves the
successful primary release running; this is not an atomic two-server rollback.
Schema changes must remain compatible with the old application during rollout.
There is a brief primary application interruption with the current Compose deployer;
this does not claim zero-downtime deployments. Historical releases use their saved
configuration and may need manual intervention after topology changes.

## 4. Create the load balancer and switch DNS

After both VMs pass local `/ready`, run in Cloud Shell from this checkout:

```bash
bash deploy/google-cloud/two-node/load-balancer.sh
gcloud compute backend-services get-health modelmint-web-backend --global
```

Both backend groups must be HEALTHY. Set DuckDNS's A/current IP to the printed
load-balancer address; remove any stale AAAA record. Keep the previous VM address
recorded for rollback. Then wait for the managed certificate:

```bash
gcloud compute ssl-certificates describe modelmint-web-cert --global --format='yaml(managed)'
```

Only port 443 is configured at the load balancer; use `https://`, not `http://`.
Keep any existing Caddy instance during DNS transition; it is bypassed by the LB.
The LB accesses port 8080, allowed only from Google proxy/health-check ranges.
PostgreSQL and MinIO bind to the primary private IP; MinIO console is not published.
Do not add public rules for 5432, 9000 or 8080.

## 5. Verify traffic and failure behavior

Use a test API key through `/api/` to observe `X-ModelMint-Instance` response headers
(primary or secondary); `/ready` is unauthenticated and also exposes the header:

```bash
for i in $(seq 1 20); do curl -fsS -D - -o /dev/null https://modelmint.duckdns.org/ready | tr -d '\r' | sed -n '/[Xx]-[Mm]odel[Mm]int-[Ii]nstance/p'; done
```

Requests are not guaranteed to alternate or split exactly 50/50. Confirm the same API key and
existing/new models work on both backends. Warm a model on B before timing failover.

Stop ONLY primary backend and frontend for the failure demo, leaving PostgreSQL,
MinIO and worker running. Use its current release's Compose configuration.
After health-check detection, new requests should reach B; in-flight requests can
fail. Restart those containers after the demo. Do NOT stop the primary VM.
Model cache invalidation across instances and global rate limiting are separate
concerns; this demo does not promise immediate cache eviction on both nodes.

## Architecture

```mermaid
flowchart TD
  Users --> LB[Managed HTTPS load balancer]
  LB --> A[Primary application]
  LB --> B[Secondary application]
  A --> DB[(PostgreSQL on primary VM)]
  B --> DB
  A --> S[(MinIO on primary VM)]
  B --> S
  W[Worker on primary VM] --> DB
  W --> S
```

The load balancer's readiness probe checks the database, not object-storage health.
Validate uploads/downloads explicitly before and after DNS cutover.
