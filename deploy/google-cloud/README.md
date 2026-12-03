# ModelMint on Google Compute Engine

This Compose profile runs the dashboard, API, PostgreSQL and queued validation worker on one Linux VM. The database and model files live on persistent Docker volumes. GitHub Actions tests the code, builds the all-formats CPU backend image (sklearn, ONNX, tree models, TorchScript, TensorFlow/Keras/TFLite, Hugging Face and GGUF), and transfers the release over IAP SSH. The VM loads the images and starts the stack without pulling from a registry. It checks readiness and attempts to restore the previous release if startup fails. Back up the database before deploying schema changes, since restoring containers does not reverse migrations.

## Google Cloud prerequisites

1. In Google Cloud Console, select a project with billing enabled. Enable Compute Engine, IAP, IAM, Security Token Service, and IAM Service Account Credentials. Pick an existing VPC or create a subnet for the VM. Create one x86 Linux VM with OS Login enabled, a standard persistent boot disk, and no external IP. Allow TCP 22 from IAP's `35.235.240.0/20` range to this VM. Leave the dashboard and database ports closed to the internet.
2. Prepare the VM with Docker Engine, the Compose v2 plugin, Bash, curl, and flock. The release contains runtime images but does not install Docker. If the VM has no internet egress, prepare the packages elsewhere and transfer them with `gcloud compute scp --tunnel-through-iap`. Confirm that `sudo docker compose version` works over SSH.
3. The free-tier target is one eligible `e2-micro` in `us-west1`, `us-central1` or `us-east1`, with up to 30 GB-months of standard persistent disk within the project’s remaining allowance. Verify the allowances and network charges in Console before creating resources. An `e2-micro` has limited RAM. Use small trusted models, one worker and one cached model, and watch memory during validation. This profile has not been sized or benchmarked on an actual e2-micro. Use a larger shape only if you accept the extra cost. [Google Cloud Free Tier](https://docs.cloud.google.com/free/docs/free-cloud-features)

Connect from Cloud Shell or a workstation with gcloud, replacing the VM, zone and project:

```bash
gcloud compute ssh modelmint --zone us-central1-a --project YOUR_PROJECT_ID --tunnel-through-iap
```

On the VM, initialize the release directory and generate secrets once:

```bash
sudo install -d -m 700 /opt/modelmint
sudo bash -c 'set -eu; umask 077; if [ ! -f /opt/modelmint/.env ]; then printf "POSTGRES_PASSWORD=%s\nAPI_KEY_PEPPER=%s\n" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > /opt/modelmint/.env; fi'
sudo docker compose version
```

Keep the same pepper and PostgreSQL password across deployments. Back up the environment file securely along with the volume data.

## GitHub Actions setup

Create a dedicated deploy service account and a Workload Identity Federation provider for GitHub Actions. Use issuer `https://token.actions.githubusercontent.com`, map `google.subject=assertion.sub` and `attribute.repository=assertion.repository`, and set the provider condition to the intended repository and branch, for example:

```
assertion.repository == 'Krushnansh22/ModelMint' && assertion.ref == 'refs/heads/codex/main-before-three-peer'
```

Grant the pool's repository-specific principal set `roles/iam.workloadIdentityUser` on the deploy service account. Grant that service account `roles/iap.tunnelResourceAccessor` and `roles/compute.osAdminLogin` for the target VM, plus the project-level Compute read permissions required by gcloud (such as `roles/compute.viewer`). If a runtime service account is attached to the VM, grant the deploy service account `roles/iam.serviceAccountUser` on that runtime identity as required by OS Login. The deployment identity uses sudo on the VM to manage containers. Give interactive operators their own IAP and OS Login grants. [GitHub federation setup](https://github.com/google-github-actions/auth#setting-up-workload-identity-federation) · [IAP SSH setup](https://docs.cloud.google.com/compute/docs/connect/ssh-using-iap)

In GitHub, add these **repository Actions variables** and create an environment named `google-cloud` with its deployment branches restricted to `codex/main-before-three-peer`:

| Variable | Value |
| --- | --- |
| `GCP_PROJECT_ID` | Google Cloud project ID |
| `GCP_VM_NAME` | Compute Engine instance name |
| `GCP_VM_ZONE` | Compute Engine zone |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Full resource name including the numeric project number |
| `GCP_DEPLOY_SERVICE_ACCOUNT` | Deploy service account email |

Run **Deploy to Google Cloud** from GitHub Actions on `codex/main-before-three-peer` for the first deployment. The job runs CI before uploading anything. Pushes to `codex/main-before-three-peer` automatically run CI and deploy when the checks pass. Keep enough disk space for the uploaded archive and the current and previous images. Schedule cleanup of older release images by their exact tags to limit disk use.

After the workflow succeeds, SSH back to the VM and create an operator key:

```bash
sudo bash -c 'cd /opt/modelmint/current; MODELMINT_RELEASE=$(cat release) docker compose -p modelmint --env-file /opt/modelmint/.env -f compose.yaml exec backend python -m app.cli create-key --name operator --scope admin'
```

From your laptop forward the dashboard through IAP, then open `http://localhost:8080` and enter the key in the API Keys page:

```bash
gcloud compute ssh modelmint --zone us-central1-a --project YOUR_PROJECT_ID \
  --tunnel-through-iap -- -N -L 8080:127.0.0.1:8080
```

Upload a trusted ONNX model, observe the queued validation status, then send a prediction. The VM is the single failure point for the cloud profile. The separate SQLite peer setup remains available for the three-laptop demo.

## Two-instance demo

For traffic distribution across two application VMs while retaining data services on the primary, follow [the two-node rollout](two-node/README.md). The existing deployment remains single-node until explicitly opted in.

The cloud workflow uses Docker target `all` and checks each runtime import before uploading. This image includes CPU PyTorch vision/audio wheels, Pillow, common tokenizer dependencies, FFmpeg and libsndfile. The native GGUF wheel is built in a separate stage; compiler tools are excluded from the runtime image. Builds/transfers are larger, and installed adapters do not guarantee that a model fits the VM memory or the 64 MB upload limit.
