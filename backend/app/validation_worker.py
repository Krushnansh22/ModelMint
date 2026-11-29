"""Consume durable validation jobs from the PostgreSQL model registry."""
import logging
import time

from sqlalchemy.exc import SQLAlchemyError

from app.database.database import SessionLocal
from app.database.models import Model
from app.services.analyzer import analyze_and_finalize
from app.services.storage import ensure_local_path

logger = logging.getLogger(__name__)


def process_one(db):
    # Keep the row lock until finalization commits. Process death releases the
    # lock and leaves the committed QUEUED row available to another worker.
    row = (db.query(Model).filter(Model.status == "QUEUED", Model.deleted_at.is_(None))
           .order_by(Model.created_at, Model.id).with_for_update(skip_locked=True).first())
    if row is None:
        return False
    ensure_local_path(row)
    analyze_and_finalize(db, row, queued=True)
    return True


def main():
    while True:
        try:
            with SessionLocal() as db:
                if db.bind.dialect.name != "postgresql":
                    raise RuntimeError("Queued validation requires PostgreSQL")
                if process_one(db):
                    continue
        except (SQLAlchemyError, OSError):
            logger.exception("Validation worker will retry")
        time.sleep(2)


if __name__ == "__main__":
    main()
