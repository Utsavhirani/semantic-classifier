# Semantic Classifier Workbench: Project Plan

A web workbench for building, testing and evaluating a **hierarchical semantic classifier**
for a customer support bot. You add examples, train it, watch messages flow through the
classifier tree live, and measure real evals, including how often it *would* escalate to an
LLM. Once the classifier is good enough, you export it and use it in a real project.

Constraint: **runs locally for now**, but is designed so it *can* be hosted for free later.

---

## 1. The problem

A support bot receives every message the user types. Most messages don't need real work
("hi", "thanks", "ok"). Running every message through an LLM wastes money and time.

The workbench builds a cheap embedding-based classifier tree that:
1. Decides if a message is **significant** (the bot must act or look something up) or **insignificant** (canned reply).
2. Routes significant messages to a **type**, and optionally a **subtype**.
3. When unsure at any layer, marks the message as **"would escalate to LLM"**. The LLM is never actually called; we only measure how often that would happen and at which threshold.

### Starter taxonomy (editable in the UI)

```
root: significance
├── insignificant: greeting | thanks | acknowledgement | small_talk
└── significant
    ├── billing:   double_charge | invoice | payment_failed
    ├── order:     status | cancel | return
    ├── technical
    ├── account
    └── complaint
```

---

## 2. Running it (local first, hosting not decided)

Everything runs locally. **The hosting provider is not decided yet.** The design keeps
deployment portable: any host that runs a Docker container will do.

### Two ways to run locally

| Mode | Command | Use for |
|---|---|---|
| **Dev** | `uvicorn app.main:app --reload` (in `api/`) + `npm run dev` (in `web/`, Vite proxies `/api` → `:8010`) | day-to-day work with hot reload |
| **Container** | `docker compose up --build` → http://localhost:8010 | production-like run of the full app |

### Multi-stage Dockerfile

| Stage | Base | Output |
|---|---|---|
| `web-build` | `node:22-alpine` | `npm ci && npm run build` → `/web/dist` |
| `py-build` | `python:3.10-slim` | venv at `/opt/venv` with API deps + `core` installed |
| `models` | from `py-build` | embedding model pre-downloaded → `/models` |
| `runtime` | `python:3.10-slim` | copies venv, models, `web/dist` → `/app/static`, API code; non-root user, healthcheck on `/api/health` |

The runtime image contains no Node, no build tools and no pip cache. Only the build outputs.

### Design decisions that keep future hosting cheap and portable
- **One container.** FastAPI serves the API under `/api` and the built React app at `/`. One URL, no CORS issues.
- **Light embedding runtime.** Use **`fastembed`** (ONNX Runtime) instead of PyTorch. Measured image: about 1.1 GB as Docker reports it (about 700 MB of content: Python deps 490 MB, model 65 MB), versus about 3 GB+ with PyTorch. The container starts in about 3 s and runs well on CPU. Possible later trim: replace scikit-learn and scipy (about 180 MB) with numpy code for logreg and metrics. Default model: `BAAI/bge-small-en-v1.5` (384-dim), baked into the image at build time.
- **Stateless server.** The **browser owns the projects** (stored in IndexedDB, with JSON import/export). Each request sends what it needs. The server only keeps an in-memory LRU cache of embeddings keyed by `(model, text-hash)`. This works on any host, including ones with ephemeral disks.
- **API embeddings are bring-your-own-key.** The key is entered in the UI, sent per request, and never stored server-side.
- **Config through env vars** (`PORT`, `SEMCLF_EMBED_MODEL`, `SEMCLF_STATIC_DIR`, `FASTEMBED_CACHE_PATH`), so moving hosts needs no code change.

Hosting options to evaluate later (not decided): Hugging Face Spaces (Docker), Render,
Koyeb, a VPS, or splitting the static frontend onto GitHub/Cloudflare Pages.

---

## 3. Architecture

```
semantic-classifier/
├── core/                         # pip-installable library, no web dependencies
│   └── semclf/
│       ├── embedders/            # Embedder interface
│       │   ├── base.py
│       │   ├── local.py          # fastembed (default)
│       │   └── openai_api.py     # optional, BYO key
│       ├── methods/              # per-block classification methods
│       │   ├── centroid.py
│       │   ├── knn.py
│       │   └── logreg.py         # logistic regression on embeddings (numpy/sklearn)
│       ├── block.py              # ClassifierBlock: method + threshold + escalation rule
│       ├── tree.py               # HierarchicalClassifier: routes through blocks
│       ├── evaluate.py           # per-block, end-to-end, threshold sweep, escalation stats
│       ├── schema.py             # pydantic models: Project, Node, Example, Result
│       └── io.py                 # save/load .semclf (JSON + npz embeddings)
├── api/
│   └── app/
│       ├── main.py               # FastAPI app, serves /api + static frontend
│       ├── routes/               # train, predict, evaluate, export, models
│       └── cache.py              # LRU embedding cache
├── web/                          # React + Vite + TypeScript
│   └── src/
│       ├── pages/                # Tree, Examples, Playground, Evals, Runs, Export
│       ├── components/           # TreeView, ConfusionMatrix, SweepChart, PathTrace…
│       ├── store/                # project state + IndexedDB persistence
│       └── api/                  # typed client
├── data/
│   └── support_bot/              # starter dataset: train.jsonl, test.jsonl, tree.json
├── scripts/
│   └── generate_dataset.py       # synthetic data generation (run once, output committed)
├── tests/
├── Dockerfile                    # multi-stage: web-build → py-build → models → runtime
├── docker-compose.yml            # local container run
├── .dockerignore
└── .github/workflows/            # CI: tests + lint + docker build
```

**Rule:** `core/` has no idea the UI exists. The workbench calls exactly the same code a real
bot would, so what you measure is what you ship.

### Core concepts

- **ClassifierBlock.** One node in the tree: its child labels, the examples for each label, a method (centroid / kNN / logreg), and a **confidence threshold**. Its output is `{label, confidence, scores, nearest_examples, escalated: bool}`.
- **Confidence.** For centroid and kNN: softmax over cosine similarities, plus the *margin* (top-1 minus top-2). For logreg: predicted probability. The threshold can apply to either, and the UI lets you choose.
- **Escalation (simulated).** If `confidence < threshold`, the block stops and returns `escalated=True, at_node=<id>`. The trace records it. No LLM call is made.
- **HierarchicalClassifier.** Starts at the root and follows the predicted child while it is a block. It returns the full **path trace**, for example `significant (0.94) › billing (0.81) › double_charge (0.58 → ESCALATE)`.

### Project JSON (stored in the browser, sent to the API)

```json
{
  "name": "support-bot",
  "embedder": {"kind": "local", "model": "BAAI/bge-small-en-v1.5"},
  "nodes": [
    {"id": "root", "parent": null, "method": "logreg", "threshold": 0.6,
     "labels": ["insignificant", "significant"]},
    {"id": "significant", "parent": "root", "method": "centroid", "threshold": 0.55,
     "labels": ["billing", "order", "technical", "account", "complaint"]}
  ],
  "examples": [{"text": "I was charged twice", "path": ["significant", "billing", "double_charge"]}],
  "test_set": [{"text": "...", "path": ["..."]}]
}
```

Examples are stored once with their **full path**. The training set for each block is derived
from the paths, so you never label the same message twice.

---

## 4. Evals (the important part)

| Eval | What it shows |
|---|---|
| Per-block accuracy, precision/recall/F1, confusion matrix | how good each node is in isolation (given the correct parent) |
| **End-to-end path accuracy** | is the full path correct? exposes **error propagation** from upper layers |
| **Escalation rate**, overall and per node | how many messages would hit the LLM, and at which layer |
| **Accuracy on non-escalated messages** | quality of what the cheap classifier handles alone |
| **Threshold sweep chart** | per node: threshold vs (escalation rate, retained accuracy). Pick the operating point. |
| Estimated LLM cost | escalations × user-set $/call, projected per 1k / 1M messages |
| Latency | p50/p95 ms per message for the embedding classifier |
| Misclassified list | click one → see its nearest examples → one-click "move to training" (moved, not copied, so the test set stays honest) |
| Run comparison | results update live; save a run to keep its methods, thresholds and metrics, then compare side by side |

Test set: an uploaded file, or an automatic stratified split (default 80/20, fixed seed).
The starter dataset ships a separate hand-checked test set so the numbers are honest.

---

## 5. API (FastAPI, stateless)

Every request carries the whole project. The server trains on demand and keeps trained
classifiers in an LRU cache keyed by a hash of everything that affects training
(embedder, nodes without thresholds, examples). **Changing a threshold never retrains.**
Embeddings are cached per model, so even a real retrain only embeds new texts.

| Endpoint | Purpose |
|---|---|
| `GET  /api/health` | status, version, number of cached models (UI uses it to detect a cold start) |
| `GET  /api/embedders` | embedders this server allows (local allowlist, hashing, API if enabled) |
| `GET  /api/sample-project` | the starter support-bot project |
| `POST /api/train` | project → model id, cache hit or not, train time, per-node example counts |
| `POST /api/predict` | project + text (+ threshold overrides) → path trace with scores and neighbours |
| `POST /api/evaluate` | project (+ test set, or the project's, or a split) → full eval report |
| `POST /api/sweep` | one node or all nodes → threshold vs coverage/accuracy curve |
| `POST /api/tune` | recommend a threshold from a validation split of the *training* data |
| `POST /api/export` | → `.semclf` file download with the chosen thresholds |

Errors come back as `{"detail": {"message", "problems": [...]}}`. Guardrails: local models
are allowlisted (no surprise downloads), API keys arrive per request in `X-Embedder-Key`
and are never stored, and request sizes are capped.

---

## 6. Frontend pages (React + Vite + TS)

1. **Tree.** A visual editor for the classifier tree: add/rename nodes, set the method and threshold per block.
2. **Examples.** A table grouped by path, with add/paste/CSV import and per-class counts (warning for classes under 10 examples).
3. **Playground.** Type a message and watch it **flow through the tree**: each node lights up with its confidence, and an escalation is shown as a red "→ LLM" exit. Shows the nearest training examples per step.
4. **Evals.** Metric cards, per-block confusion matrices, the path-accuracy table, threshold sweep charts with draggable thresholds, and the misclassified list.
5. **Runs.** History and side-by-side comparison.
6. **Draft with AI.** Labels and messages written by an AI, in the app or in any AI chat, checked before use.
7. **Settings.** Name, embedding model, project file, and the trained `.semclf` download plus a usage snippet.
8. **Projects.** All projects in this browser: open, rename, duplicate, download, delete. The sidebar switches between them.

Libraries: React Router, Zustand (state), `idb-keyval` (IndexedDB), Recharts (charts),
React Flow (tree view), Tailwind (styling).

---

## 7. Using the result in a real project

```python
from semclf import HierarchicalClassifier

clf = HierarchicalClassifier.load("support_bot.semclf")
r = clf.predict("I got charged twice for my order")
r.path  # ["significant", "billing", "double_charge"]
r.escalated  # False
r.trace  # per-node confidences
if r.escalated:
    answer = call_llm(message)  # the real bot decides here
```

---

## 8. Build phases

| Phase | Deliverable | Done when |
|---|---|---|
| **0. Setup** ✅ | git repo, folder structure, Python venv, Vite app, pre-commit (ruff, prettier) | `pytest` and `npm run dev` both run |
| **1. Core library** ✅ | embedders, 3 methods, block, tree, evaluate, save/load | unit tests pass; a CLI script trains and evaluates the starter data and prints metrics |
| **2. Dataset** ✅ | synthetic support-bot dataset (~30–50 per leaf, separate test set incl. hard/ambiguous cases) | loads in core; baseline metrics recorded in README |
| **3. API** ✅ | FastAPI routes + embedding cache + static serving | all endpoints covered by tests with httpx |
| **4. UI: core loop** ✅ | Tree, Examples, Playground with path flow | can build the tree, train, and test live in the browser |
| **5. UI: evals** ✅ | Evals page, sweep charts, misclassified → fix loop, Runs | full eval story works end to end |
| **6. Containerize** ✅ | multi-stage Dockerfile (done early), docker-compose, GitHub Action that builds the image + runs tests | `docker compose up --build` serves the full app at localhost:8010, and CI passes on GitHub |
| **7. Polish** ✅ | README with architecture diagram, results table, demo GIF, "what I learned" write-up | ready to link on resume |
| **8. Copy-a-prompt** ✅ | describe a bot, get a prompt for any AI chat, paste the answer back; checks, preview and a follow-up prompt for fixes | a project made this way opens, trains and evaluates without hand-editing |
| **9. Built-in AI** ✅ | the same prompts and checks run in the app with the user's own API key: description → labels → messages, with review at each step | a new classifier goes from a description to its first eval inside the app |
| **10. Better drafts** ✅ | the AI asks before it designs, labels follow what the bot does, a blind second look at test messages, a check for mixed-up labels | each step is kept only if it helps in a comparison with the old prompts |
| **11. Several projects** ✅ | a project library in the browser; opening, drafting or starting a project never replaces another | projects saved by earlier versions move over unchanged, and two tabs can edit different projects at once |
| **Later** | multilingual embedding model, choose a host and deploy, API embedders (BYO key), comparing embedders in evals, OOD detection, active learning suggestions | optional |

---

## 9. Version 2: AI-assisted classifiers (phases 8 to 10)

Writing hundreds of example messages is the hardest part of using the workbench. Version 2 lets
an AI draft them, while the user stays in charge of the labels, the data and the tuning.

### Phase 8: copy-a-prompt (no API key)

1. The user describes the bot: what it does, who writes to it, in which languages.
2. The app builds a prompt with the file format, the rules for good data and that description.
3. The user runs it in any AI chat and pastes the answer back.
4. The app checks the answer and shows a preview before anything changes. If something is wrong,
   it offers a follow-up prompt that lists the problems for the AI to fix.

Three prompts: create a whole project, add training messages to weak labels, write test messages.

Replies use plain text sections (`[orders/cancel]`, one message per line, `[end]`) instead of JSON.
A reply that is cut off or has text around it can still be read, and the missing `[end]` shows that
it was cut off. The description and a line on what belongs under each label are saved with the
project, because the later prompts need them.

### Phase 9: built-in AI

Describe → review the labels → generate messages label by label → keep, edit or delete → tune.
It reuses the prompts and checks from phase 8.

- The browser calls the provider directly, so the API key never reaches our server. It is forgotten
  when the tab closes, unless the user chooses to keep it.
- One provider for now: Groq, with `qwen/qwen3.8-27b`. The model can be changed in the app, because
  it is a preview that may be withdrawn. Copy-a-prompt always works as the fallback.

The design follows the limits measured on a free key (`scripts/probe_groq.py`, December 2026):

| Limit | What the app does |
|---|---|
| 1,000 output tokens a minute | asks for about 60 messages at a time, waits and continues on its own |
| 100 requests a day | puts several labels in one request; a classifier with tests takes about 10 |
| 7,000 input tokens a minute | keeps prompts short |
| Thinking uses the same output tokens | turns it off; on the label step it used 1,556 tokens and followed the format no better |
| Browsers can't read the limit headers | reads the wait time from the error text |

Every finished request is kept, so stopping or reaching a limit loses nothing. Labels that come
back short are topped up once automatically.

### Phase 10: better drafts

The first drafts were shallow: one short description went in, and labels came out in one go.

1. **Ask first.** The AI asks 3 to 5 questions with likely answers, and the user corrects them.
   Real messages can be added too. They are left out of the test prompt, like training messages.
2. **Labels follow what the bot does.** Messages that get the same response share a label. Each
   description says what belongs, what doesn't, and what the bot does.
3. **A second look.** The AI files the test messages again without seeing their labels, and the
   user reviews only the disagreements. Optional for training messages.
4. **Mixed-up labels.** The draft is trained on most of its own training messages and tried on the
   rest. For labels it confuses, the AI can write messages that tell them apart.

In the user's own AI chat, the same steps are one guided conversation.

What the comparison showed (`web/scripts/compare-prompts.mjs` and `scripts/score_drafts.py`,
`qwen/qwen3.8-27b`, December 2026). Each prompt wrote about 20 training messages for each of the
sample's 13 labels, twice, and was scored on the sample's test set:

| Training data | Best guess right |
|---|---|
| Written by hand, 20 per label | 88.1% |
| Existing training prompt | 89.7%, 88.1% |
| Situations planned first, then messages | 84.3%, 73.0% |

- **Planning situations first made the data worse**, so it was dropped and is no longer in the code. The messages drifted away
  from their labels, and some labels came back short.
- With clear labels, the existing training prompt already does as well as writing by hand. That is
  why this phase works on the labels.
- The second look agreed with 182 of the 185 test labels, so few of its doubts are false alarms.
- A separate review of the labels found real gaps, but twice used 2,500 tokens without finishing.
  With Groq, the label step checks for gaps itself. The chat prompt keeps the review.
- Not measured: whether the second look helps training data, and whether messages for mixed-up
  labels raise the score.

### Keeping the scores honest

If one AI writes both sets, the messages sound alike and the score is inflated. So:

- Test messages are written in a separate step with different instructions (typos, slang, vague or
  mixed requests), and that step never sees the training messages.
- Near-duplicates between the two sets are removed, in drafts and in file imports.
- Results are labelled "tested on AI-written messages" until the user adds real ones.
