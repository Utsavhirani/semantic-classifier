# Semantic Classifier Workbench

Build, test and evaluate a hierarchical semantic classifier for a customer support bot,
with simulated LLM escalation. See [PLAN.md](PLAN.md) for the full design.

## Layout

| Path | What |
|---|---|
| `core/` | `semclf` Python library (no web dependencies) |
| `api/` | FastAPI server (`/api/*`, serves the built UI in Docker) |
| `web/` | React + Vite + TypeScript UI |
| `tests/` | pytest suite |

## Local development

Requirements: Python 3.10+, Node 22+.

```bash
# one-time setup
python -m venv .venv
.venv/Scripts/pip install -r requirements-dev.txt      # Windows
# .venv/bin/pip install -r requirements-dev.txt        # macOS/Linux
npm --prefix web install
.venv/Scripts/pre-commit install

# run (two terminals)
cd api && ../.venv/Scripts/uvicorn app.main:app --reload --port 8000
npm --prefix web run dev                                # http://localhost:5173
```

The Vite dev server forwards `/api` to `localhost:8000`.

## Checks

```bash
.venv/Scripts/pytest
.venv/Scripts/ruff check . && .venv/Scripts/ruff format --check .
npm --prefix web run lint && npm --prefix web run build
```

## Docker (production-like run)

```bash
docker compose up --build    # http://localhost:8000
```

Multi-stage build: `web-build` (Node) → `py-build` (venv) → `models` (embedding model
download) → slim `runtime`. Hosting is not decided yet.
