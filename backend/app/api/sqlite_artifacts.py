"""Read-only artifact access for the trusted inference peer."""
from pathlib import Path
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database.database import get_db
from app.database.models import Model
from app.services.sqlite_peer import require_cluster_token
from app.services.storage import ensure_local_path

router = APIRouter(include_in_schema=False)


@router.get("/internal/artifacts/{model_id}", dependencies=[Depends(require_cluster_token)])
def get_artifact(model_id: UUID, db: Session = Depends(get_db)):
    row = db.get(Model, str(model_id))
    if row is None or row.deleted_at or row.status not in {"READY", "READY_UNVALIDATED"}:
        raise HTTPException(status_code=404, detail="Servable model not found")
    path = Path(ensure_local_path(row)).resolve()
    if not path.is_relative_to(Path(get_settings().model_storage_dir).resolve()) or not path.is_file():
        raise HTTPException(status_code=404, detail="Artifact not found")
    return FileResponse(path, media_type="application/octet-stream")
