"""Transport shared by the SQLite owner and its inference peer."""
from hmac import compare_digest
from typing import Annotated

from fastapi import Header, HTTPException
from pydantic import BaseModel

from app.config import get_settings
from app.models.schemas import PredictionResult

CLUSTER_HEADER = "X-ModelMint-Cluster-Token"


class Execution(BaseModel):
    results: list[PredictionResult]
    latency_ms: float
    cold_start: bool


def cluster_token() -> str:
    token = get_settings().sqlite_cluster_token
    if not token or len(token) < 32 or not token.isascii():
        raise RuntimeError("Configure an ASCII SQLITE_CLUSTER_TOKEN of at least 32 characters")
    return token


def require_cluster_token(
    token: Annotated[str | None, Header(alias=CLUSTER_HEADER)] = None,
) -> None:
    if not token or not compare_digest(token.encode(), cluster_token().encode()):
        raise HTTPException(status_code=403, detail="Invalid cluster credentials")
