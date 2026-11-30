# Oracle Always Free deployment

Use a verified free-tier tenancy and check remaining monthly compute hours and combined boot/block volume usage in the home region. Select an Always Free eligible Ubuntu Arm image and VM.Standard.A1.Flex with 2 OCPUs, 12 GB RAM and a 50 GB boot disk only if the remaining free allowances cover the deployment. Stop if capacity or remaining allowance is insufficient. Oracle lists the current limits at https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm.

On the VM with Docker Engine and Compose installed, copy the project source (exclude local environment files, databases, model artifacts and backups). Allow SSH from your IP. From the project root:

```sh
cd deploy/oracle
umask 077
test -f .env || (echo "POSTGRES_PASSWORD=$(openssl rand -hex 32)"; echo "API_KEY_PEPPER=$(openssl rand -hex 32)") > .env
docker compose up -d --build
docker compose exec backend python -m app.cli create-key --name operator --scope admin
docker compose ps
```

Connect from the workstation with `ssh -L 8080:127.0.0.1:8080 ubuntu@VM_IP`. Open http://localhost:8080 and enter the operator key in the API Keys page. Use trusted sklearn or ONNX artifacts with the slim image. The API and worker run in separate service containers. Models share the worker's process environment and a persistent artifact volume. This deployment is for trusted uploaders.

An upload returns a model ID with status QUEUED. Poll GET /api/models/{id} and send predictions after validation. PostgreSQL locks each claimed model row through finalization. A worker crash before commit releases the claim. To exercise concurrent workers on the same VM, run `docker compose up -d --scale worker=2` and submit independent uploads. Compare total validation time and peak memory with one worker using the same artifacts. Return to one worker afterward. This changes validation capacity only.

The database and artifacts reside in named volumes on the boot disk. Retain the environment file with your backups. Removing the volumes deletes the deployment data.
