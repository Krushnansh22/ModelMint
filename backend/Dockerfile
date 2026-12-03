# ModelMint backend.
#
# Build targets:
#   slim  (default) -- sklearn + ONNX only
#   full            -- adds xgboost/lightgbm/catboost/torch
#   dl              -- full + TensorFlow/Keras/TFLite/Hugging Face
#   gguf            -- full + llama-cpp-python
#   all             -- dl + GGUF + CPU vision/audio dependencies
#
#   docker build --target full -t modelmint-backend:full backend/
#   docker build --target dl   -t modelmint-backend:dl   backend/
#   docker build --target gguf -t modelmint-backend:gguf backend/
#   docker build --target all  -t modelmint-backend:all backend/
FROM python:3.12-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DEFAULT_TIMEOUT=300 \
    PIP_RETRIES=10

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install -r requirements.txt

COPY app ./app
COPY alembic ./alembic
COPY alembic.ini ./

RUN useradd --create-home --uid 10001 modelmint \
    && mkdir -p /app/storage \
    && chown -R modelmint:modelmint /app

USER modelmint
EXPOSE 8000

# One worker: the model cache and in-memory rate limiter are per-process.
# Use Redis for shared limits and scale out with a shared serving tier.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]


FROM base AS slim


FROM base AS full
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*
COPY requirements-formats.txt ./
# These cloud VMs have no GPU. Avoid downloading CUDA libraries with PyTorch.
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch==2.4.1 \
    && pip install -r requirements-formats.txt
USER modelmint


FROM full AS dl
USER root
COPY requirements-formats.txt requirements-dl.txt ./
RUN pip install -r requirements-dl.txt
USER modelmint


FROM full AS gguf-build
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential cmake ninja-build \
    && rm -rf /var/lib/apt/lists/*
COPY requirements-gguf.txt ./
# Build on the runner without specializing for the runner's CPU instruction set.
RUN CMAKE_ARGS="-DGGML_NATIVE=OFF -DGGML_CUDA=OFF" CMAKE_BUILD_PARALLEL_LEVEL=2 \
    pip wheel --no-deps --wheel-dir /wheels -r requirements-gguf.txt


FROM full AS gguf
USER root
COPY requirements-gguf.txt ./
COPY --from=gguf-build /wheels /tmp/gguf-wheels
RUN pip install --find-links=/tmp/gguf-wheels -r requirements-gguf.txt \
    && rm -rf /tmp/gguf-wheels
USER modelmint


FROM dl AS all
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg libsndfile1 \
    && rm -rf /var/lib/apt/lists/*
COPY requirements-gguf.txt requirements-all.txt ./
COPY --from=gguf-build /wheels /tmp/gguf-wheels
RUN pip install --index-url https://download.pytorch.org/whl/cpu torchvision==0.19.1 torchaudio==2.4.1 \
    && pip install --find-links=/tmp/gguf-wheels -r requirements-all.txt \
    && pip check \
    && rm -rf /tmp/gguf-wheels
USER modelmint
