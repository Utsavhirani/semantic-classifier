# Semantic Classifier Workbench

[![CI](https://github.com/Utsavhirani/semantic-classifier/actions/workflows/ci.yml/badge.svg)](https://github.com/Utsavhirani/semantic-classifier/actions/workflows/ci.yml)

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
cd api && ../.venv/Scripts/uvicorn app.main:app --reload --port 8010
npm --prefix web run dev                                # http://localhost:5173
```

The Vite dev server forwards `/api` to `localhost:8010` (set `SEMCLF_API_URL` to change it).

## The workbench

| Page | What you do there |
|---|---|
| Tree | add, rename, split, merge and remove labels; set each block's method and threshold, or ask for a suggested one |
| Messages | manage training and test messages; paste them, or import CSV, JSONL or text |
| Playground | send a message and watch its route, with scores, thresholds and the closest training messages |
| Evals | live results on the test set: LLM share and cost, per-block accuracy and mix-ups, draggable thresholds, results by tag, and every wrong or escalated message with a way to fix it |
| Runs | compare saved runs side by side and bring back a run's settings |
| Project | name, embedding model, download/open the project file, download the trained classifier (`.semclf`) |

The project lives in the browser (IndexedDB), so download a copy to back it up. Every
change can be undone. Moving a threshold re-runs the current message without retraining.
Training happens on its own when a message or an evaluation needs it. Light and dark themes follow the
system until you pick one, and the app works on phones.
Imports skip messages that are already in the other set, so test messages don't leak
into training. Fixing a mistake on the Evals page *moves* the message from the test set to
training for the same reason, and Runs flags runs that used different test messages.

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

## HTTP API

Interactive docs at http://localhost:8010/docs when the server runs. The server stores
nothing: each request sends the project, and trained models are cached in memory by a
hash of their training content (thresholds excluded, so threshold changes never retrain).

| Endpoint | Purpose |
|---|---|
| `GET /api/health`, `/api/embedders`, `/api/sample-project` | status, allowed embedders, starter project |
| `POST /api/train` | train (or hit the cache) and return per-node stats |
| `POST /api/predict` | path trace for one message: scores, thresholds, escalation, neighbours |
| `POST /api/evaluate` | full eval report on a test set |
| `POST /api/sweep` / `POST /api/tune` | threshold curve / recommended threshold from a validation split |
| `POST /api/export` | download a `.semclf` file |

Configuration (environment variables): `SEMCLF_EMBED_MODEL`, `SEMCLF_LOCAL_MODELS`
(comma-separated allowlist), `SEMCLF_ALLOW_API_EMBEDDERS` (`1`/`0`), `SEMCLF_STATIC_DIR`,
`SEMCLF_SAMPLE_DIR`, `SEMCLF_MAX_MODELS`, `SEMCLF_PRELOAD` (`1` loads the model at startup),
`FASTEMBED_CACHE_PATH`.

## Baseline results

Starter dataset: [`data/support_bot`](data/support_bot/README.md), with 455 training
messages (35 per leaf, 13 leaves) and a separately written test set of 185 messages
(130 ordinary + 55 hard cases tagged `mixed`, `typo`, `hinglish`, `short`, `indirect`,
`borderline`). Reproduce with `python scripts/baselines.py data/support_bot`.

### Raw accuracy, no escalation (185 test messages)

| embedder | method | path acc | root acc | untagged | mixed | typo | hinglish | short | indirect | borderline |
|---|---|---|---|---|---|---|---|---|---|---|
| hashing:512 | centroid | 62.7% | 86.5% | 66.2% | 60.0% | 80.0% | 41.7% | 55.6% | 33.3% | 60.0% |
| hashing:512 | knn | 78.4% | 92.4% | 83.1% | 90.0% | 80.0% | 58.3% | 44.4% | 55.6% | 80.0% |
| hashing:512 | logreg | 75.7% | 87.0% | 82.3% | 90.0% | 80.0% | 33.3% | 55.6% | 33.3% | 80.0% |
| local:BAAI/bge-small-en-v1.5 | centroid | 82.2% | 92.4% | 90.8% | 90.0% | 50.0% | 58.3% | 33.3% | 66.7% | 80.0% |
| local:BAAI/bge-small-en-v1.5 | knn | 91.9% | 98.4% | 97.7% | 100.0% | 80.0% | 58.3% | 100.0% | 77.8% | 40.0% |
| local:BAAI/bge-small-en-v1.5 | logreg | 87.0% | 95.7% | 95.4% | 100.0% | 50.0% | 50.0% | 66.7% | 77.8% | 60.0% |

### Every method at the shipped threshold (0.88)

| embedder | method | coverage | acc on kept | escalated (caught / wasted) | wrong (uncaught) | p50 latency |
|---|---|---|---|---|---|---|
| hashing:512 | centroid | 26.5% | 95.9% | 67 / 69 | 2 | 0.3 ms |
| hashing:512 | knn | 61.1% | 93.8% | 33 / 39 | 7 | 0.5 ms |
| hashing:512 | logreg | 16.8% | 100.0% | 45 / 109 | 0 | 0.3 ms |
| local:BAAI/bge-small-en-v1.5 | centroid | 3.2% | 100.0% | 33 / 146 | 0 | 10.6 ms |
| local:BAAI/bge-small-en-v1.5 | knn | 75.7% | 100.0% | 15 / 30 | 0 | 10.5 ms |
| local:BAAI/bge-small-en-v1.5 | logreg | 41.6% | 100.0% | 24 / 84 | 0 | 11.6 ms |

### Threshold tuned on a validation split (target 97.0% accuracy on kept)

| embedder | method | threshold | validation coverage / acc | test coverage | test acc on kept | LLM calls per 1k |
|---|---|---|---|---|---|---|
| hashing:512 | centroid | 0.92 | 19.8% / 94.4% | 23.2% | 95.3% | 768 |
| hashing:512 | knn | 0.98 | 22.0% / 95.0% | 41.6% | 100.0% | 584 |
| hashing:512 | logreg | 0.88 | 17.6% / 100.0% | 16.8% | 100.0% | 832 |
| local:BAAI/bge-small-en-v1.5 | centroid | 0.46 | 84.6% / 97.4% | 75.7% | 92.9% | 243 |
| local:BAAI/bge-small-en-v1.5 | knn | 0.88 | 65.9% / 98.3% | 75.7% | 100.0% | 243 |
| local:BAAI/bge-small-en-v1.5 | logreg | 0.50 | 90.1% / 97.6% | 87.6% | 93.8% | 124 |

### Findings

- **Shipped config: kNN on `bge-small`, threshold 0.88 at every block.** It answers
  75.7% of test messages with **no uncaught errors**. The other 24% (243 LLM calls per 1k
  messages) would escalate: 15 of those were real mistakes caught by the threshold and 30
  were already right (wasted calls).
- **Semantic beats lexical**, but less than you might expect on ordinary paraphrases. The
  hashing baseline reaches 78% raw path accuracy against 92% for `bge-small` with kNN.
  The gap is largest on `indirect` and `short` messages.
- **Confidence is not comparable across methods.** kNN probabilities are high, centroid
  probabilities are spread out. At the same 0.88 threshold, kNN keeps 76% of messages and
  centroid keeps 3%. Thresholds have to be tuned per method (and ideally per block).
- **Tune on validation, not test, and make validation look like real traffic.** Thresholds
  tuned on a split of the training data hit 97% on that split, but centroid and logreg
  then reached only about 93–94% on the harder test set. The validation data was easier
  than the traffic the classifier will really see.
- **Where it struggles:** `hinglish` (the model is English-only), `typo` and `borderline`
  messages. On the shipped config these are mostly *escalated* rather than misclassified,
  which is the behaviour you want.
- **Block quality differs.** `insignificant` (greeting / thanks / acknowledgement /
  small talk) is the weakest block (84% accuracy, 30% escalated). Its mistakes are cheap
  (a canned reply), so it can take a lower threshold than `significant/billing`.
- **Latency:** about 10 ms per message on CPU for `bge-small`, versus hundreds of milliseconds or more
  for an LLM call.

## Checks

```bash
.venv/Scripts/pytest                                    # fast suite (hashing embedder)
RUN_SLOW=1 .venv/Scripts/pytest -k fastembed            # also test the real embedding model
.venv/Scripts/ruff check . && .venv/Scripts/ruff format --check .
npm --prefix web test && npm --prefix web run lint && npm --prefix web run build
python scripts/smoke.py http://localhost:8010           # a running app, end to end
```

GitHub Actions runs all of this on every pull request and on `main`: Python 3.10 and 3.13 with
the real embedding model, the web checks, and the Docker image. The image is started with no
internet access and has to classify, evaluate and export. The build fails if the shipped
classifier handles under 72% of the test set or gets under 98% of those right, so a change
that hurts quality can't slip through.

## Docker (production-like run)

```bash
docker compose up --build    # http://localhost:8010  (SEMCLF_PORT=9000 to change)
```

Multi-stage build: `web-build` (Node) → `py-build` (venv) → `models` (embedding model
download) → slim `runtime`. Hosting is not decided yet.
