"""Migration must verify remote bytes before committing shared artifact metadata."""
import io
from pathlib import Path
import runpy
from types import SimpleNamespace
from unittest.mock import MagicMock

import boto3
import pytest

from app import config
from app.database import database

SCRIPT = Path(__file__).resolve().parents[2] / 'deploy/google-cloud/two-node/migrate_artifacts.py'


@pytest.mark.parametrize('corrupt', [False, True])
def test_migration_verifies_copy_before_commit(tmp_path, monkeypatch, corrupt):
    source = tmp_path / 'original.onnx'
    source.write_bytes(b'trusted model bytes')
    row = SimpleNamespace(id='model-id', file_path=str(source), storage_backend='local', storage_key=None)
    db = MagicMock()
    db.__enter__.return_value = db
    db.query.return_value.filter.return_value.all.return_value = [row]
    monkeypatch.setattr(database, 'SessionLocal', lambda: db)
    monkeypatch.setattr(config, 'get_settings', lambda: SimpleNamespace(
        s3_endpoint_url='http://example.invalid:9000', s3_access_key='test',
        s3_secret_key='test', s3_region='us-east-1', s3_bucket='modelmint'))
    client = MagicMock()
    body = MagicMock()
    body.iter_chunks.return_value = [b'corrupted' if corrupt else source.read_bytes()]
    client.get_object.return_value = {'Body': body}
    monkeypatch.setattr(boto3, 'client', lambda *args, **kwargs: client)
    if corrupt:
        with pytest.raises(RuntimeError, match='verification failed'):
            runpy.run_path(str(SCRIPT))
        db.commit.assert_not_called()
        assert row.storage_backend == 'local'
    else:
        runpy.run_path(str(SCRIPT))
        db.commit.assert_called_once()
        assert row.storage_backend == 's3'
        assert row.storage_key == 'model-id.onnx'
    assert source.read_bytes() == b'trusted model bytes'
