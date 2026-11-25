"""Lookup helpers for routes that accept either a UUID id or a human slug.

Model ids are stored as native ``UUID`` on Postgres and ``CHAR(36)`` on SQLite
(see ``app.database.models.GUID``). Comparing the Postgres column directly
against a slug makes psycopg2 cast the slug to UUID and raise
``InvalidTextRepresentation``. These helpers only add the id/family predicate
when the supplied value actually parses as a UUID, so slug lookups stay valid
on every backend.
"""
from __future__ import annotations

import uuid

from sqlalchemy import or_

from app.database import models as db_models


def is_uuid(value: object) -> bool:
    """True when ``value`` is parseable as a UUID."""
    if value is None:
        return False
    try:
        uuid.UUID(str(value))
    except (AttributeError, TypeError, ValueError):
        return False
    return True


def model_id_or_slug(value: str):
    """Predicate matching ``Model.id`` (when ``value`` is a UUID) or ``Model.slug``."""
    clauses = [db_models.Model.slug == value]
    if is_uuid(value):
        clauses.append(db_models.Model.id == value)
    return or_(*clauses)


def family_id_or_model(value: str):
    """Predicate matching a family alias.

    Matches ``family_id`` / ``id`` only for UUID-shaped input, plus ``slug`` so
    callers can use a human-readable family alias too.
    """
    clauses = [db_models.Model.slug == value]
    if is_uuid(value):
        clauses.extend(
            [
                db_models.Model.family_id == value,
                db_models.Model.id == value,
            ]
        )
    return or_(*clauses)
