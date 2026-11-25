"""Regression tests for id-vs-slug lookups on Postgres.

Model ids are native UUID on Postgres, so a query that compares the id column
to a slug raises ``InvalidTextRepresentation``. These tests compile the
predicates with the Postgres dialect (no database required) and assert that
non-UUID input never adds an id comparison.
"""
from sqlalchemy.dialects import postgresql

from app.database.query import family_id_or_model, is_uuid, model_id_or_slug


def _pg_sql(expr) -> str:
    """Compile just the WHERE expression with the Postgres dialect."""
    return str(expr.compile(dialect=postgresql.dialect()))


def test_is_uuid():
    assert is_uuid("9180fc49-feca-416c-a986-0225a0f0a360")
    assert not is_uuid("docker-e2e")
    assert not is_uuid("")
    assert not is_uuid(None)


def test_slug_lookup_has_no_uuid_predicate():
    sql = _pg_sql(model_id_or_slug("docker-e2e"))
    assert "models.slug" in sql
    assert "models.id" not in sql
    assert "::UUID" not in sql


def test_uuid_lookup_matches_id_and_slug():
    sql = _pg_sql(model_id_or_slug("9180fc49-feca-416c-a986-0225a0f0a360"))
    assert "models.slug" in sql
    assert "models.id" in sql


def test_family_slug_lookup_has_no_uuid_predicate():
    sql = _pg_sql(family_id_or_model("iris-classifier"))
    assert "models.slug" in sql
    assert "models.family_id" not in sql
    assert "models.id" not in sql
    assert "::UUID" not in sql


def test_family_uuid_lookup_matches_family_and_id():
    sql = _pg_sql(family_id_or_model("9180fc49-feca-416c-a986-0225a0f0a360"))
    assert "models.slug" in sql
    assert "models.family_id" in sql
    assert "models.id" in sql
