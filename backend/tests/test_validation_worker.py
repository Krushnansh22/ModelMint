from pathlib import Path

from app.database.models import Model
from app.validation_worker import process_one


def test_queued_model_is_finalized_once(db):
    artifact = Path(__file__).parent / "test_adapters/fixtures/iris_rf.onnx"
    row = Model(name="queued", slug="queued", framework="unknown",
                file_path=str(artifact), status="QUEUED")
    db.add(row)
    db.commit()
    assert process_one(db)
    db.refresh(row)
    assert row.status == "READY"
    assert row.framework == "onnx"
    assert not process_one(db)
