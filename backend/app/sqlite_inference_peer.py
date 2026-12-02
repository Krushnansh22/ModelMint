"""Inference-only server for a ModelMint API that owns SQLite."""
import hashlib
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
import time
from uuid import UUID

import httpx
from fastapi import Depends, FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from app.config import get_settings
from app.models.adapters.base import AdapterDetectionError, AdapterInferenceError, AdapterLoadError
from app.models.adapters.registry import spec_for_framework
from app.models.registry import model_manager
from app.services.sqlite_peer import CLUSTER_HEADER, Execution, cluster_token, require_cluster_token

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


class InferenceJob(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    model_id: UUID
    framework: str
    extension: str
    checksum: str = Field(pattern=r"^[a-f0-9]{64}$")
    instances: list[dict] = Field(min_length=1, max_length=1000)
    batch: bool


def artifact(job: InferenceJob) -> Path:
    settings = get_settings()
    spec = spec_for_framework(job.framework)
    if spec is None or not spec.installed or job.extension not in spec.extensions:
        raise HTTPException(status_code=503, detail="Peer does not support this artifact format")
    cache = Path(settings.model_storage_dir)
    cache.mkdir(parents=True, exist_ok=True)
    dest = cache / f"{job.model_id}-{job.checksum}{job.extension}"
    if dest.is_file():
        return dest
    temp_path = None
    try:
        with httpx.stream(
            "GET", f"{settings.sqlite_owner_url.rstrip('/')}/internal/artifacts/{job.model_id}",
            headers={CLUSTER_HEADER: cluster_token()}, timeout=15, trust_env=False,
        ) as response:
            response.raise_for_status()
            digest = hashlib.sha256()
            size = 0
            with NamedTemporaryFile(dir=cache, delete=False) as temp:
                temp_path = Path(temp.name)
                for chunk in response.iter_bytes():
                    size += len(chunk)
                    if size > settings.max_upload_bytes:
                        raise HTTPException(status_code=503, detail="Artifact exceeds peer size limit")
                    digest.update(chunk)
                    temp.write(chunk)
            if digest.hexdigest() != job.checksum:
                raise HTTPException(status_code=503, detail="Artifact checksum mismatch")
            os.replace(temp_path, dest)
    except (httpx.HTTPError, OSError) as exc:
        raise HTTPException(status_code=503, detail="Peer could not fetch model artifact") from exc
    finally:
        if temp_path:
            temp_path.unlink(missing_ok=True)
    return dest


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/internal/status", dependencies=[Depends(require_cluster_token)])
def status():
    if not get_settings().sqlite_owner_url:
        raise HTTPException(status_code=503, detail="Peer is missing its owner URL")
    return {"status": "ok"}


@app.post("/internal/predict", dependencies=[Depends(require_cluster_token)])
def predict(job: InferenceJob) -> Execution:
    if not get_settings().sqlite_owner_url:
        raise HTTPException(status_code=503, detail="Peer is missing its owner URL")
    if not job.batch and len(job.instances) != 1:
        raise HTTPException(status_code=400, detail="Single inference requires one instance")
    try:
        path = artifact(job)
        adapter, cold_start = model_manager.get_or_load(
            f"{job.model_id}:{job.checksum}", job.framework, str(path)
        )
        start = time.perf_counter()
        results = adapter.predict_batch(job.instances) if job.batch else [adapter.predict(job.instances[0])]
    except (AdapterDetectionError, AdapterLoadError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except AdapterInferenceError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Execution(results=results, latency_ms=(time.perf_counter() - start) * 1000, cold_start=cold_start)
