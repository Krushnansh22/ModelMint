# SQLite owner and inference peer

The public ModelMint API on VM A owns SQLite on a local Docker volume. It authorizes requests, validates uploads synchronously, chooses model versions, and writes inference logs. VM B runs only the internal inference API. It downloads artifacts from A on demand, verifies their recorded SHA-256, and caches them locally. No database file or credential is shared with B.

With the peer configured, ModelMint alternates eligible predictions and batches between A and B. The dashboard displays the server next to the latency, and the JSON response includes `inference_node`. A runs predictions locally if connecting to B fails or B reports that its artifact or runtime is unavailable. A timeout after connecting returns an error because the peer may have already run inference. If A goes offline, the dashboard and prediction endpoint are unavailable.

Use two VMs in the same private cloud network or two machines on a private LAN. Set each machine's private IPv4 address in `OWNER_PRIVATE_IP` and `PEER_PRIVATE_IP`, respectively. Allow TCP 8000 between the two machines only. The internal HTTP traffic includes the cluster token and model data, so restrict it to this trusted network. Use trusted model files. The supplied slim images support sklearn and ONNX.

From the deployment directory on both hosts, use a private `.env` file with both IP variables and the same `SQLITE_CLUSTER_TOKEN` generated with `openssl rand -hex 32`. Set `API_KEY_PEPPER` on A to a separate random value of at least 32 characters.

On VM A:

```sh
docker compose -f owner.yaml up -d --build
docker compose -f owner.yaml exec backend python -m app.cli create-key --name demo --scope admin
```

On VM B:

```sh
docker compose -f peer.yaml up -d --build
```

From the client, tunnel the private dashboard port with `ssh -L 8080:127.0.0.1:8080 ubuntu@OWNER_SSH_HOST`. Open `http://localhost:8080`, enter the key, upload a small model, and run the same prediction several times. Confirm both node labels and matching outputs. Stop B and confirm subsequent predictions return `owner`. Restart B and confirm it serves predictions again.

VM A's volume contains both the registry and the uploaded files. Back it up before removing the volume. VM B's cache can be rebuilt from A. Use this profile for the demo with synchronous uploads. The existing distributed validation worker requires PostgreSQL.

## Three-laptop LAN walkthrough

Laptop 1 is the client. Laptop 2 runs the dashboard, API and SQLite (A). Laptop 3 runs the inference peer (B). The client needs only a browser and curl. Install Docker Engine with the Compose plugin on Linux servers, or start Docker Desktop in Linux container mode on Windows servers. Run Linux commands in Bash and Windows commands in PowerShell. Initial image builds need internet access.

Put the same ModelMint source tree from the `three-peer` branch on both servers. If the branch is local, create a ZIP with `git archive --format=zip --prefix=ModelMint/ -o ModelMint-three-peer.zip three-peer` and extract it on each server. The archive includes tracked source files and excludes local secrets, databases, and model uploads. Run the commands below from the extracted `ModelMint` directory on each server. On Linux, use `ip -4 -br addr` to find your Wi-Fi/Ethernet address. On Windows, use `ipconfig`. Connect all three laptops to the same private network and substitute your actual addresses for these examples.

| Laptop | Example address |
| --- | --- |
| 1 Client | `192.168.1.10` |
| 2 Server A | `192.168.1.20` |
| 3 Server B | `192.168.1.30` |

### Laptop 2 · Start Server A

Linux:

```bash
cd deploy/sqlite-peer
umask 077
if [ ! -f .env ]; then
  cat > .env <<EOF_ENV
OWNER_PRIVATE_IP=192.168.1.20
PEER_PRIVATE_IP=192.168.1.30
OWNER_DASHBOARD_IP=192.168.1.20
SQLITE_CLUSTER_TOKEN=$(openssl rand -hex 32)
API_KEY_PEPPER=$(openssl rand -hex 32)
EOF_ENV
fi
docker compose -f owner.yaml up -d --build
docker compose -f owner.yaml ps
docker compose -f owner.yaml exec backend python -m app.cli create-key --name demo --scope admin
```

Windows PowerShell:

```powershell
Set-Location deploy/sqlite-peer
if (-not (Test-Path .env)) {
    $clusterToken = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
    $pepper = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
    @"
OWNER_PRIVATE_IP=192.168.1.20
PEER_PRIVATE_IP=192.168.1.30
OWNER_DASHBOARD_IP=192.168.1.20
SQLITE_CLUSTER_TOKEN=$clusterToken
API_KEY_PEPPER=$pepper
"@ | Set-Content -Encoding ascii .env
}
docker compose -f owner.yaml up -d --build
docker compose -f owner.yaml ps
docker compose -f owner.yaml exec backend python -m app.cli create-key --name demo --scope admin
```

Keep A's `.env` and preserve `API_KEY_PEPPER` across restarts so existing keys still work. Copy **only** its `SQLITE_CLUSTER_TOKEN` value to B privately. Give laptop 1 the admin key printed by the CLI. Allow inbound TCP 8080 on A from laptop 1 and TCP 8000 from B. If UFW is active, run the Linux commands below. On Windows, run the Windows firewall commands from an elevated PowerShell with the network profile set to Private. Apply the equivalent peer-only rules if you use a different firewall.

```bash
sudo ufw allow from 192.168.1.10 to any port 8080 proto tcp
sudo ufw allow from 192.168.1.30 to any port 8000 proto tcp
```

```powershell
New-NetFirewallRule -DisplayName 'ModelMint client' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8080 -RemoteAddress 192.168.1.10 -Profile Private
New-NetFirewallRule -DisplayName 'ModelMint peer to owner' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8000 -RemoteAddress 192.168.1.30 -Profile Private
```

### Laptop 3 · Start Server B

Linux:

```bash
cd deploy/sqlite-peer
umask 077
read -rsp 'Paste A cluster token: ' CLUSTER_TOKEN; echo
cat > .env <<EOF_ENV
OWNER_PRIVATE_IP=192.168.1.20
PEER_PRIVATE_IP=192.168.1.30
SQLITE_CLUSTER_TOKEN=$CLUSTER_TOKEN
EOF_ENV
unset CLUSTER_TOKEN
curl -fsS http://192.168.1.20:8000/ready
docker compose -f peer.yaml up -d --build
docker compose -f peer.yaml ps
```

Windows PowerShell:

```powershell
Set-Location deploy/sqlite-peer
$clusterToken = Read-Host 'Paste A cluster token'
@"
OWNER_PRIVATE_IP=192.168.1.20
PEER_PRIVATE_IP=192.168.1.30
SQLITE_CLUSTER_TOKEN=$clusterToken
"@ | Set-Content -Encoding ascii .env
Remove-Variable clusterToken
Invoke-RestMethod http://192.168.1.20:8000/ready
docker compose -f peer.yaml up -d --build
docker compose -f peer.yaml ps
```

Allow inbound TCP 8000 on B from A. Use the command for B's operating system.

```bash
sudo ufw allow from 192.168.1.20 to any port 8000 proto tcp
```

```powershell
New-NetFirewallRule -DisplayName 'ModelMint owner to peer' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8000 -RemoteAddress 192.168.1.20 -Profile Private
```

From A, verify B is reachable using `curl -fsS http://192.168.1.30:8000/health` on Linux or `Invoke-RestMethod http://192.168.1.30:8000/health` in PowerShell. If cross-machine requests time out, check the selected addresses, firewall rules and whether the router isolates Wi-Fi clients. Docker may publish ports outside some host firewall rule sets, so use a trusted LAN with no router port forwarding and verify that the peer ports are only reachable from intended devices.

### Laptop 1 · Upload and predict

Open `http://192.168.1.20:8080` and enter the admin key on the **API Keys** page. Use a trusted ONNX model you already have, or generate the small repository test fixture. For the fixture, run these commands on **A** from `deploy/sqlite-peer` in either Bash or PowerShell, then copy `iris_rf.onnx` to laptop 1:

```sh
docker compose -f owner.yaml cp ../../backend/tests/test_adapters/make_fixtures.py backend:/tmp/make_fixtures.py
docker compose -f owner.yaml exec backend python /tmp/make_fixtures.py
docker compose -f owner.yaml cp backend:/tmp/fixtures/iris_rf.onnx ./iris_rf.onnx
```

The following client commands assume `iris_rf.onnx` is in your current directory and `iris-lan` is a new model name. For a different model, change the path and request features. Alternatively, upload it in the dashboard and send predictions from its detail page.

Linux:

```bash
base=http://192.168.1.20:8080
curl -fsS "$base/health"
read -rsp 'Paste demo API key: ' API_KEY; echo
curl -fsS -H "X-API-Key: $API_KEY" -F 'file=@iris_rf.onnx' -F 'name=iris-lan' "$base/api/models"
for i in 1 2 3 4; do
  curl -fsS -H "X-API-Key: $API_KEY" -H 'Content-Type: application/json' \
    -d '{"features":[5.1,3.5,1.4,0.2]}' "$base/api/models/iris-lan/predict"
  echo
done
```

Windows PowerShell:

```powershell
$base = 'http://192.168.1.20:8080'
Invoke-RestMethod "$base/health"
$key = Read-Host 'Paste demo API key'
curl.exe -fsS -H "X-API-Key: $key" -F 'file=@iris_rf.onnx' -F 'name=iris-lan' "$base/api/models"
$headers = @{ 'X-API-Key' = $key }
$body = @{ features = @(5.1, 3.5, 1.4, 0.2) } | ConvertTo-Json -Compress
1..4 | ForEach-Object {
    Invoke-RestMethod -Uri "$base/api/models/iris-lan/predict" -Method Post -Headers $headers -ContentType 'application/json' -Body $body | ConvertTo-Json -Compress
}
```

If the upload response returns a different `slug` because `iris-lan` already exists, substitute the returned slug in the prediction URL. Expect matching predictions with both `owner` and `peer` in `inference_node`. On **B**, run `docker compose -f peer.yaml stop peer`, then repeat only the prediction commands on laptop 1. New predictions should return `owner`. Run `docker compose -f peer.yaml start peer` on B and repeat the predictions to see both labels again.

To stop the demo and retain the database and models, run `docker compose -f owner.yaml down` on A and `docker compose -f peer.yaml down` on B. Keep the existing `.env` files for the next run.

### Live architecture view

Open **Architecture** with an admin or monitoring key to see node status, addresses, SQLite, model storage, and recent predictions. Send predictions from another browser tab to watch the live activity. The page labels an older peer as reachable with its token unverified. Rebuild B with the current code to enable the authenticated status check.

To set up B, an admin can reveal the shared token in the **Peer setup** panel. On browsers that restrict clipboard access over LAN HTTP, select and copy the revealed field manually. Leave `PEER_PRIVATE_IP` unset on A for an A-only demo.
