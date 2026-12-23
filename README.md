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

## Core library (`semclf`)

```python
from semclf import HierarchicalClassifier, make_embedder, evaluate
from semclf.data import load_project_dir

project = load_project_dir("data/support_bot")  # tree.json + train.jsonl + test.jsonl
clf = HierarchicalClassifier.train(project, make_embedder(project.embedder))
report = evaluate(clf, project.test_set, cost_per_call=0.002)
clf.save("support_bot.semclf")

clf = HierarchicalClassifier.load("support_bot.semclf")
pred = clf.predict("I was charged twice")
pred.path, pred.escalated, pred.escalated_at, pred.trace
```

CLI:

```bash
python -m semclf eval data/support_bot --method logreg --sweep --latency 20 --save out.semclf
python -m semclf predict out.semclf "my card got billed two times"
```

Embedders: `local` (fastembed, default `BAAI/bge-small-en-v1.5`), `hashing` (offline,
lexical baseline), `openai` (bring your own key, `pip install ./core[openai]`).

## Checks

```bash
.venv/Scripts/pytest                                    # fast suite (hashing embedder)
RUN_SLOW=1 .venv/Scripts/pytest -k fastembed            # also test the real embedding model
.venv/Scripts/ruff check . && .venv/Scripts/ruff format --check .
npm --prefix web run lint && npm --prefix web run build
```

## Docker (production-like run)

```bash
docker compose up --build    # http://localhost:8000
```

Multi-stage build: `web-build` (Node) → `py-build` (venv) → `models` (embedding model
download) → slim `runtime`. Hosting is not decided yet.
