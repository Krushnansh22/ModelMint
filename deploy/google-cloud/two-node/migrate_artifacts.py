"""Run with uploads/worker stopped; copy artifacts before committing row changes."""
from pathlib import Path
import hashlib
import os

import boto3
from botocore.config import Config
from app.config import get_settings
from app.database.database import SessionLocal
from app.database.models import Model

settings = get_settings()
client = boto3.client('s3', endpoint_url=settings.s3_endpoint_url,
    aws_access_key_id=settings.s3_access_key, aws_secret_access_key=settings.s3_secret_key,
    region_name=settings.s3_region,
    config=Config(signature_version='s3v4', s3={'addressing_style': 'path'}))
# MinIO only: bucket creation is idempotent after checking its existence.
try:
    client.head_bucket(Bucket=settings.s3_bucket)
except client.exceptions.ClientError as exc:
    if str(exc.response['Error']['Code']) not in ('404', 'NoSuchBucket'):
        raise
    client.create_bucket(Bucket=settings.s3_bucket)

with SessionLocal() as db:
    rows = db.query(Model).filter(Model.deleted_at.is_(None)).all()
    for row in rows:
        if row.storage_backend == 's3':
            client.head_object(Bucket=settings.s3_bucket, Key=row.storage_key)
            continue
        source = Path(row.file_path)
        if not source.is_file():
            raise RuntimeError(f'Missing artifact for {row.id}: {source}')
        key = f'{row.id}{source.suffix}'
        client.upload_file(str(source), settings.s3_bucket, key)
        # Verify bytes before changing metadata. Original files are retained.
        response = client.get_object(Bucket=settings.s3_bucket, Key=key)
        remote = hashlib.sha256()
        for chunk in response['Body'].iter_chunks():
            remote.update(chunk)
        response['Body'].close()
        local = hashlib.sha256(source.read_bytes()).digest()
        if remote.digest() != local:
            raise RuntimeError(f'Artifact verification failed: {row.id}')
        row.storage_key = key
        row.storage_backend = 's3'
    db.commit()
print('Artifact migration verified and committed; original files retained.')
