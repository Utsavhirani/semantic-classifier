# Semantic Classifier Workbench

[![CI](https://github.com/Utsavhirani/semantic-classifier/actions/workflows/ci.yml/badge.svg)](https://github.com/Utsavhirani/semantic-classifier/actions/workflows/ci.yml)

A support bot doesn't need an LLM to understand "thanks" or "where is my order". This project
sorts customer messages with small local classifiers and only asks an LLM when they aren't sure.
The workbench is where you build that classifier, watch how it decides, and measure what it saves.

![A message is routed through the tree, an unsure one would go to the LLM, and lowering the threshold on the Evals page lets 14 mistakes through](docs/demo.gif)

On 185 test messages the shipped setup **handles 75.7% without an LLM, with no wrong answers**,
in about 10 ms each on a CPU. The other 24.3% would go to the LLM.

The LLM itself is simulated: the app shows and counts the messages that would be sent to one, but
never sends them. (An AI can optionally help you [write the training data](#drafting-with-ai).)

## Try it

With [Docker](https://docs.docker.com/get-docker/):

```bash
git clone https://github.com/Utsavhirani/semantic-classifier.git
cd semantic-classifier
docker compose up --build    # http://localhost:8010  (SEMCLF_PORT=9000 to change)
```

The first build downloads the embedding model. After that the app runs offline and needs no API key, apart
from the optional AI drafting. It opens with a sample support bot, ready to try.

## How it works

Each block in the tree is a small classifier that only picks between its own labels. If its
confidence reaches the block's threshold, the message moves on to the next block. If not, it
stops there and goes to the LLM.

```mermaid
flowchart LR
  M([Message]) --> E[Embed once<br/>bge-small, local] --> R{First block}
  R -->|chit-chat| I{insignificant}
  R -->|needs help| S{significant}
  I --> IL[greeting, thanks,<br/>acknowledgement, small talk]
  S --> B{billing} --> BL[double charge, invoice,<br/>payment failed]
  S --> O{order} --> OL[status, cancel, return]
  S --> SL[technical, account,<br/>complaint]
  R & I & S & B & O -.->|below threshold| L([Ask the LLM])
```

A block can use the nearest training examples (kNN), the average of each label (centroid) or
logistic regression.

```mermaid
flowchart LR
  subgraph Browser
    UI[React workbench] <--> DB[(IndexedDB<br/>projects and runs)]
  end
  subgraph Container[One Docker container]
    API[FastAPI, stateless] --> LIB[semclf library]
    LIB --> MODEL[Embedding model<br/>ONNX, CPU]
    API --- CACHE[(In-memory cache of<br/>embeddings and models)]
  end
  UI -->|whole project with each request| API
  API -->|.semclf file| BOT[Your bot, using<br/>the same library]
```

- **The server stores nothing.** The browser keeps the projects and sends the open one with each
  request, so there is no database or login, and any copy of the server can answer.
- **What you test is what you ship.** The workbench and a real bot run the same `semclf` library.
- **Changing a threshold never retrains.** Trained models are cached by their training content,
  with thresholds left out, so results update while you drag.

## Results

The test set was written separately from the 455 training messages. It has 130 ordinary messages
and 55 deliberately hard ones: typos, Hinglish, mixed intents, very short or indirect messages.

| Setup | Right with no threshold | Handled at 0.88 | Right, of those handled |
|---|---|---|---|
| Word matching (hashing) + kNN | 78.4% | 61.1% | 93.8% |
| `bge-small` + centroid | 82.2% | 3.2% | 100% |
| `bge-small` + logistic regression | 87.0% | 41.6% | 100% |
| **`bge-small` + kNN (shipped)** | **91.9%** | **75.7%** | **100%** |

The threshold is the trade-off. At 0.40 the shipped setup handles 99.5% of messages, but 14 of
those answers are wrong. At 0.88 all of those mistakes are caught, at the cost of 30 LLM calls that
weren't needed. [All tables and findings](docs/results.md) can be reproduced with
`python scripts/baselines.py data/support_bot`.

### Limits

- Zero mistakes in 140 answers is not a promise of zero: the true error rate could still be
  around 2%.
- The messages are synthetic, so real traffic will be messier. Expect to tune again on your own.
- The model is English-only. Hinglish gets 58.3% right with no threshold, and is mostly sent to
  the LLM.

## What this project taught

- **A confidence score means nothing across methods.** At the same 0.88 threshold, kNN keeps 76%
  of messages and centroid keeps 3%. Every method, and ideally every block, needs its own.
- **Easy validation data gives false comfort.** Thresholds tuned to 97% on held-out training
  messages fell to about 93% on the harder test set for centroid and logistic regression.
- **An eval tool can quietly ruin its own evals.** Adding a failed test message to training makes
  the score go up without the classifier getting better on new messages. So the workbench *moves*
  the message out of the test set, and flags runs that used different test messages.
- **Splitting the problem shows where it is weak.** Per-block results show that greetings and small
  talk are hardest to tell apart (84%), while billing is at 97.7%. Mixing up small talk is cheap, so
  that block could take a lower threshold.
- **Keeping data in the browser moves the hard problems there.** With no database, two open tabs
  could overwrite each other's edits. Now each project has its own slot, and tabs tell each other
  what they saved. The hardest bugs only showed up in tests that edit one tab at the exact moment
  the other is loading, and in a real browser that closes the page mid-save.

## The workbench

| Page | What you do there |
|---|---|
| Projects | keep several projects side by side: open files, rename, duplicate, download or delete them; switch between them from the sidebar |
| Tree | add, rename, split, merge and remove labels; set each block's method and threshold, or ask for a suggested one |
| Messages | manage training and test messages; paste them, or import CSV, JSONL or text |
| Draft with AI | describe your bot and let an AI draft a new classifier, more training messages or test messages, with your own Groq key or by pasting a prompt into any AI chat |
| Playground | send a message and watch its route, with scores, thresholds and the closest training messages |
| Evals | live results on the test set: LLM share and cost, per-block accuracy and mix-ups, draggable thresholds, results by tag, and every wrong or escalated message with a way to fix it |
| Runs | compare saved runs side by side and bring back a run's settings |
| Settings | name, embedding model, download the project file, download the trained classifier (`.semclf`) |

- **Training is automatic.** It happens when a message or an evaluation needs it. Moving a threshold
  re-runs the current message without retraining.
- **Test messages stay out of training.** Imports skip messages that are the same or nearly the same
  as one in the other set, and fixing a mistake on the Evals page *moves* the message.
- **Every change can be undone** until you close or reload the tab.
- Light and dark themes follow the system until you pick one, and the app works on phones.

### Several projects

![Three project files are opened at once, switched from the sidebar, then one is duplicated, deleted and brought back](docs/projects.gif)

Opening a file, drafting with AI or starting blank always adds a project and never replaces one.
Each has its own messages, settings, saved runs and undo history, and two tabs can work on different
projects. Projects are saved in this browser only (IndexedDB), so use "Download all" to back them up.

### Drafting with AI

![The AI asks about a dental clinic's bot, then suggests labels to correct](docs/drafting.gif)

*The replies in this recording are real ones from Groq, saved earlier and shown without the wait.*

Writing hundreds of messages by hand is the slowest part, so an AI can draft them. There are two ways:

- **In the app**, with a free [Groq](https://console.groq.com/keys) API key. It asks a few
  questions about your bot, suggests labels for you to correct, then writes messages for them. Your
  browser sends the key straight to Groq, never to the app's server. A free key allows about 70
  messages a minute, so a new classifier takes a few minutes; the app waits out the limit by itself.
- **In any AI chat**, without a key. Copy the prompt, answer its questions, paste the last reply
  back, and get a follow-up prompt if labels are missing messages.

Either way you review, edit or delete the messages before anything changes. The app can also try the
draft on part of its own messages to find labels that get mixed up.

AI-written data flatters itself, so test messages come from a separate prompt that never shows the
training messages. The AI then files them again without seeing their labels, and you settle the
disagreements. Evals says when a score rests on AI-written messages only.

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

## Project layout

| Path | What |
|---|---|
| `core/` | `semclf` Python library (no web dependencies) |
| `api/` | FastAPI server (`/api/*`, serves the built UI in Docker) |
| `web/` | React + Vite + TypeScript UI |
| `data/` | the support bot dataset |
| `tests/`, `scripts/` | pytest suite; baselines, dataset and smoke-test scripts |

[PLAN.md](PLAN.md) has the full design and build phases. Hosting is not decided yet.

## License

[MIT](LICENSE)
