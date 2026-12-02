"""Live topology and peer setup information."""
from datetime import datetime, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import func
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.config import get_settings
from app.database.database import SessionLocal, engine
from app.database.models import Model
from app.security.auth import require_scopes
from app.services.cluster_activity import recent_predictions
from app.services.sqlite_peer import CLUSTER_HEADER, cluster_token

router = APIRouter(prefix="/api/architecture", tags=["architecture"])


def database_status() -> dict:
    data = {"type": engine.dialect.name, "online": False, "models": None}
    try:
        with SessionLocal() as db:
            count = db.query(func.count(Model.id)).filter(Model.deleted_at.is_(None)).scalar()
            data.update(online=True, models=count)
    except SQLAlchemyError:
        pass
    return data


async def peer_status(url: str | None) -> str:
    if not url:
        return "not_configured"
    try:
        async with httpx.AsyncClient(timeout=1.5, trust_env=False) as client:
            response = await client.get(
                f"{url.rstrip('/')}/internal/status", headers={CLUSTER_HEADER: cluster_token()},
            )
            if response.status_code == 200 and response.json() == {"status": "ok"}:
                return "online"
            if response.status_code in (401, 403):
                return "token_mismatch"
            if response.status_code == 404:
                health = await client.get(f"{url.rstrip('/')}/health")
                if health.status_code == 200 and health.json() == {"status": "ok"}:
                    return "unverified"
    except (httpx.HTTPError, RuntimeError, ValueError):
        pass
    return "offline"


@router.get("", dependencies=[Depends(require_scopes("monitoring:read"))])
async def topology():
    settings = get_settings()
    database = await run_in_threadpool(database_status)
    secondary_state = await peer_status(settings.sqlite_inference_peer)
    return JSONResponse(
        {
            "primary": {"url": settings.sqlite_owner_url, "storage": settings.storage_backend},
            "secondary": {"url": settings.sqlite_inference_peer, "status": secondary_state},
            "database": database,
            "token_configured": bool(settings.sqlite_cluster_token),
            "checked_at": datetime.now(timezone.utc).isoformat(),
            "activity": recent_predictions(),
        },
        headers={"Cache-Control": "no-store"},
    )


@router.get("/token", dependencies=[Depends(require_scopes("admin"))], include_in_schema=False)
def reveal_token():
    try:
        token = cluster_token()
    except RuntimeError as exc:
        raise HTTPException(status_code=404, detail="Cluster token is not configured") from exc
    return JSONResponse({"token": token}, headers={"Cache-Control": "no-store"})
