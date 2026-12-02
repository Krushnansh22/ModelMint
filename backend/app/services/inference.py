"""Threadpool dispatch for sync, CPU-bound adapter inference."""
from __future__ import annotations

from itertools import count
import time

import httpx
from fastapi import HTTPException

from starlette.concurrency import run_in_threadpool

from app.config import get_settings
from app.models.adapters.base import AdapterInferenceError, AdapterLoadError, ModelAdapter
from app.models.registry import model_manager
from app.models.schemas import PredictionResult
from app.services.sqlite_peer import CLUSTER_HEADER, Execution, cluster_token
from app.services.storage import ensure_local_path

_requests = count()


async def dispatch_predict(adapter: ModelAdapter, payload: dict) -> tuple[PredictionResult, float]:
    t0 = time.perf_counter()
    result = await run_in_threadpool(adapter.predict, payload)
    return result, (time.perf_counter() - t0) * 1000


async def dispatch_predict_batch(
    adapter: ModelAdapter, payloads: list[dict]
) -> tuple[list[PredictionResult], float]:
    t0 = time.perf_counter()
    results = await run_in_threadpool(adapter.predict_batch, payloads)
    return results, (time.perf_counter() - t0) * 1000


async def execute_model(row, instances: list[dict], *, batch: bool) -> tuple[Execution, str]:
    """Use the optional peer for alternate requests; public state stays on A."""
    settings = get_settings()
    extension = f".{row.artifact_format}"
    if settings.sqlite_inference_peer and row.checksum and next(_requests) % 2:
        try:
            async with httpx.AsyncClient(
                timeout=settings.sandbox_timeout_seconds + settings.inference_timeout_seconds + 20,
                trust_env=False,
            ) as client:
                response = await client.post(
                    settings.sqlite_inference_peer.rstrip("/") + "/internal/predict",
                    headers={CLUSTER_HEADER: cluster_token()},
                    json=dict(model_id=row.id, framework=row.framework, extension=extension,
                              checksum=row.checksum, instances=instances, batch=batch),
                )
        except (httpx.ConnectError, httpx.ConnectTimeout):
            pass  # No work reached the peer.
        except httpx.RequestError as exc:
            raise HTTPException(status_code=502, detail="Inference peer did not complete the request") from exc
        else:
            if response.status_code == 200:
                try:
                    result = Execution.model_validate_json(response.content)
                    if len(result.results) == len(instances):
                        return result, "peer"
                except ValueError:
                    pass
                raise HTTPException(status_code=502, detail="Invalid inference peer response")
            if response.status_code == 400:
                raise AdapterInferenceError(response.json()["detail"])
            if response.status_code == 422:
                raise AdapterLoadError(response.json()["detail"])
            if response.status_code != 503:
                raise HTTPException(status_code=502, detail="Inference peer rejected the request")

    adapter, cold_start = await run_in_threadpool(
        lambda: model_manager.get_or_load(row.id, row.framework, ensure_local_path(row))
    )
    if batch:
        results, latency_ms = await dispatch_predict_batch(adapter, instances)
    else:
        result, latency_ms = await dispatch_predict(adapter, instances[0])
        results = [result]
    return Execution(results=results, latency_ms=latency_ms, cold_start=cold_start), "owner"
