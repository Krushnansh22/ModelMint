# Three-laptop distributed ModelMint demonstration

## Goal

Run ModelMint across three laptops on a private LAN and demonstrate shared state, load balancing, background work, server failure, and scaling with repeatable measurements. This plan covers implementation and demonstration. No cloud account is required.

## Topology

```text
Laptop 1: client                      Laptop 2: server A                    Laptop 3: server B
Browser + load generator ───────────> Gateway + frontend ────────────────> API B
                                     │             │                       Worker B
                                     │             └────> API A             │
                                     │                   Worker A           │
                                     └─ PostgreSQL + object storage + Redis ─┘
```

Example private addresses: client `192.168.1.10`, server A `192.168.1.20`, server B `192.168.1.30`. Substitute actual LAN addresses. The client accesses the gateway on server A. Server B contacts PostgreSQL, S3-compatible object storage, and Redis on server A. Both APIs and both workers share the same database, object-store bucket, API-key pepper, and Redis limiter. Each node keeps a separate local artifact cache and resident model cache.

Server A holds the gateway and shared services, so losing it stops the demo. Stopping server B demonstrates application-node failure only. The design is a local distributed deployment, not a highly available database or object store. All three devices must be on a network that permits peer traffic. A phone hotspot may isolate clients, so verify connectivity first.

## User and request flow

1. The browser opens the gateway address and enters an API key. The gateway serves the existing dashboard and routes `/api` requests to healthy API nodes.
2. An upload reaches either API. It streams the artifact to object storage, records metadata and a queued validation job in PostgreSQL, and returns the model ID and status.
3. A worker on either server claims the job using PostgreSQL row locking. It downloads the artifact to its own cache, validates it, and records the result. The dashboard polls until validation finishes.
4. A prediction reaches a healthy API node. It authenticates the key, reads the model record, retrieves the artifact if needed, loads it in its local cache, and returns the result. Responses or logs identify the serving node and whether the load was cold.
5. Monitoring aggregates inference records from the shared database. Redis keeps rate limits consistent between the two APIs.

## Implementation

1. **LAN configuration.** Add a dedicated demo deployment under `deploy/lan/`, with separate Compose files for server A and server B and an example environment file. Include a startup script or clear commands to discover/set addresses, create shared secrets locally, build images, start services in dependency order, and create the first admin key. Keep credentials out of Git and do not reuse the developer database. Use persistent named volumes on server A for PostgreSQL and object storage, with separate disposable cache volumes on each API/worker. Provide offline preparation instructions for downloading images and model artifacts before the demonstration.
2. **Network and routing.** Configure the gateway with both API addresses, upstream timeouts, and a documented failure policy. Expose only the gateway to the client and only the required data-service ports to server B, restricted to the private network using host firewall rules. Configure a shared Redis URL and the same API-key pepper on both nodes. Configure trusted proxy handling explicitly so audit identity and rate limiting cannot be spoofed by arbitrary forwarded headers. Use a test-only response header such as `X-ModelMint-Node` and expose it to the dashboard/client.
3. **Shared artifact correctness.** Reuse the existing S3 storage abstraction and PostgreSQL worker queue. Fix the analyzer to resolve the object-store artifact to a local path before detecting/loading it on the worker. Ensure cache downloads are atomic and safe for concurrent readers. Check error handling for unavailable object storage and prevent an API on one machine from deleting another machine's unrelated local file path. Validate upload, cache miss, cache reuse, worker restart, and missing object behavior.
4. **Lifecycle across nodes.** Ensure deleting a model or changing its serving state prevents stale cached copies from being served on another node. Define and implement cache invalidation or recheck shared state before serving. Ensure one node's resident model cache is not mistaken for shared state. Exercise concurrent uploads and version allocation; enforce uniqueness or handle collisions safely.
5. **Health and worker recovery.** Add readiness checks for the database and object store and define how the gateway excludes/retries failed nodes. Do not retry non-idempotent requests automatically after an ambiguous failure. Check that a worker crash releases its claimed job and another worker can finish it, including failures during download and analysis. Show node and worker identity in structured logs.
6. **Observability and demonstration.** Add a small load generator and a runbook with timestamps, server identifiers, request outcomes, throughput, median and p95 latency, and cold/warm runs. Capture node resource usage and identify failures. Keep generated reports and models out of Git.

## Network contract

| Connection | Example | Purpose |
| --- | --- | --- |
| Client → gateway A | `192.168.1.20:8080` | Dashboard and API |
| Gateway A → API A/B | `:8000` on each server | Route requests |
| API/worker B → PostgreSQL A | `:5432` | Shared registry and queue |
| API/worker B → object store A | `:9000` | Shared artifacts |
| API B → Redis A | `:6379` | Shared rate limiting |

Restrict these ports to the demo LAN and select nonconflicting host ports. Use a private, trusted network and trusted model files. The existing subprocess sandbox is not sufficient isolation for hostile models. For a public or production deployment, use TLS, stronger workload isolation, managed or replicated shared services, and independently assessed security controls.

## Demo script and acceptance checks

1. Start shared services and API A on laptop 2, API B on laptop 3, then open the dashboard on laptop 1. Verify readiness from the client and the required inter-server connections.
2. Upload a known ONNX or sklearn artifact through the gateway. Observe `QUEUED` and the worker identity. Query the same model directly through each API and verify the artifact checksum and predictions match.
3. Send enough independent predictions through the gateway to observe both node identifiers. Confirm logs identify the serving node and both calls appear in shared monitoring. Routing need not be perfectly even.
4. Stop API B while issuing requests. Confirm new requests are served by A after failure detection, record transient failures, then restart B and confirm it rejoins. Avoid claiming the database or gateway survived failure.
5. Submit multiple validation jobs, stop the worker holding a job, and confirm another worker completes the job without duplicate finalization. Record what happens to in-flight uploads and predictions separately.
6. Benchmark one API node and then two with the same known model, concurrency, duration, warm-up, and client hardware. Report request count, success/error count, throughput, p50/p95 latency, model cold starts, and CPU/memory. Repeat runs and include raw results. Scaling is measured, not guaranteed; a shared database, one gateway, network, or model CPU cost can dominate.
7. Stop server A and show that the system is unavailable, then restart it and verify persisted metadata and artifacts. This makes the shared-service failure boundary visible.
8. Run unit tests, integration tests with PostgreSQL and object storage, and an actual three-device end-to-end test. Include authentication, direct node access, interrupted jobs, checksum equality, invalid input, cache invalidation, and concurrent requests. Record hardware, versions, network, and known limitations.

## Sharding as a later extension

After the shared-database demo works, add two PostgreSQL instances and a documented deterministic mapping from model family to shard. Route model lookup, writes, jobs, and monitoring consistently; specify cross-shard aggregation and migration. Demonstrate that each shard contains different records and test node loss and rebalance. Sharding partitions data; replication makes copies and needs a separate design. Neither is required for the first demo.

## Decisions and open prerequisites

- Confirm OS, Docker/Compose availability, RAM, and CPU architecture for each laptop before selecting images and supported model formats.
- Verify that the network permits laptop-to-laptop traffic and that port/firewall changes are allowed. Choose stable LAN addresses for the demo.
- Use an isolated demo database and bucket. Decide whether the demo needs HTTPS on the local LAN or can use a trusted private network with HTTP for the first milestone.
- Agree on a small set of downloadable, license-appropriate models and their expected inputs/outputs. Begin with ONNX and sklearn, then expand once the distributed path works.
- A three-laptop run, scaling results, and failover behavior remain unverified until tested on the actual devices.

## SQLite alternative

SQLite can support this demonstration if one service on server A owns a local database file and both API nodes communicate with that service over the network. This needs a new, authenticated metadata and job service, transactional endpoints for the existing database operations, and a claim/lease mechanism for workers that survives crashes. Server B must not open the database file over Wi-Fi. A single-host SQLite deployment can use WAL for concurrent reads, but still has one writer at a time and must handle busy timeouts, backups, and recovery. The database service and file remain a single point of failure. The current worker explicitly requires PostgreSQL and relies on `FOR UPDATE SKIP LOCKED`; switching `DATABASE_URL` alone will not make two SQLite workers safe.

Another smaller SQLite demo runs the entire ModelMint API and SQLite database on server A and uses server B as a remote inference worker. This requires an inference-worker protocol and moves the distributed boundary to model execution. Separate SQLite databases on each server would instead need explicit synchronization or partitioning before uploads and logs could be shared; they do not automatically form one database.

Keep PostgreSQL as the proposed baseline for the original two-API, two-worker demonstration. SQLite is a viable alternative if the extra database-service or remote-inference architecture is an intentional part of the project. Evaluate both by measuring setup complexity, request latency, write contention, job recovery, and failure behavior using the same workload. Avoid a shared SQLite file on a network filesystem: filesystem locking and sync semantics vary, and SQLite WAL requires all database processes to run on the same host.

Sources: https://www.sqlite.org/useovernet.html and https://www.sqlite.org/wal.html

The implemented [SQLite deployment profile](../deploy/sqlite-peer/README.md) uses the smaller SQLite design above. The main API owns state and distributes inference to a remote peer. Upload validation remains synchronous and runs on the owner.
