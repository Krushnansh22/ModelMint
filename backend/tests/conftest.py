import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import tempfile

# Never reset a developer or production database during tests.
_test_dir = tempfile.TemporaryDirectory(prefix="modelmint-tests-")
os.environ["DATABASE_URL"] = f"sqlite:///{_test_dir.name}/test.db"
os.environ.setdefault("API_KEY_PEPPER", "test-pepper")


@pytest.fixture()
def db():
    from app.database.database import Base, SessionLocal, engine

    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def client(db):
    from fastapi.testclient import TestClient

    from app.main import app

    return TestClient(app)
