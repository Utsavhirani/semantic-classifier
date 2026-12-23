# syntax=docker/dockerfile:1
#
# Semantic Classifier Workbench: multi-stage build
#
#   1. web-build : Node builds the React app      -> /web/dist
#   2. py-build  : installs Python deps in a venv  -> /opt/venv
#   3. models    : downloads the embedding model   -> /models
#   4. runtime   : slim image with only the outputs of 1-3 + API code
#
# Build:  docker build -t semclf .
# Run:    docker run --rm -p 8000:8000 semclf      (or: docker compose up --build)

ARG PYTHON_VERSION=3.10
ARG NODE_VERSION=22

# ---------------------------------------------------------------------------
# Stage 1: build the React frontend
# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS web-build
WORKDIR /web

# Install deps first so this layer is cached until package files change
COPY web/package.json web/package-lock.json ./
RUN npm ci

COPY web/ ./
RUN npm run build

# ---------------------------------------------------------------------------
# Stage 2: install Python dependencies into an isolated venv
# ---------------------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim AS py-build
ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# API requirements first (changes rarely), then the core library
COPY api/requirements.txt /tmp/api-requirements.txt
RUN pip install -r /tmp/api-requirements.txt

COPY core/ /tmp/core/
RUN pip install /tmp/core

# ---------------------------------------------------------------------------
# Stage 3: pre-download the embedding model so containers start without network
# ---------------------------------------------------------------------------
FROM py-build AS models
ARG EMBED_MODEL=BAAI/bge-small-en-v1.5
RUN python -c "from fastembed import TextEmbedding; TextEmbedding('${EMBED_MODEL}', cache_dir='/models')"

# ---------------------------------------------------------------------------
# Stage 4: runtime image
# ---------------------------------------------------------------------------
FROM python:${PYTHON_VERSION}-slim AS runtime
ARG EMBED_MODEL=BAAI/bge-small-en-v1.5
ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    FASTEMBED_CACHE_PATH=/models \
    SEMCLF_EMBED_MODEL=${EMBED_MODEL} \
    SEMCLF_LOCAL_MODELS=${EMBED_MODEL} \
    SEMCLF_STATIC_DIR=/app/static \
    SEMCLF_SAMPLE_DIR=/app/data/support_bot \
    SEMCLF_PRELOAD=1 \
    PORT=8000

# Run as a non-root user
RUN useradd --create-home --uid 1000 app
WORKDIR /app

COPY --from=py-build  /opt/venv  /opt/venv
COPY --from=models    /models    /models
COPY --from=web-build /web/dist  /app/static
COPY api/app/ /app/app/
COPY data/support_bot/ /app/data/support_bot/

RUN chown -R app:app /app /models
USER app

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD python -c "import os,urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/api/health', timeout=4)" || exit 1

# sh -c so $PORT is expanded; exec so uvicorn becomes PID 1 and receives signals
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]
