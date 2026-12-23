"""Baseline results: every method x embedder on a project folder, printed as Markdown.

    .venv/Scripts/python scripts/baselines.py data/support_bot

Reports two things per run:
- raw quality with no escalation (all thresholds 0): path accuracy overall and per tag
- the tree's configured thresholds: coverage and accuracy on the messages kept
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "core"))

from semclf import (  # noqa: E402
    CachedEmbedder,
    HierarchicalClassifier,
    evaluate,
    make_embedder,
    tune_threshold,
)
from semclf.data import load_project_dir, stratified_split  # noqa: E402
from semclf.schema import EmbedderConfig  # noqa: E402

EMBEDDERS = [
    EmbedderConfig(kind="hashing", model="512"),
    EmbedderConfig(kind="local", model="BAAI/bge-small-en-v1.5"),
]
METHODS = ["centroid", "knn", "logreg"]
TARGET = 0.97
TAGS = ["untagged", "mixed", "typo", "hinglish", "short", "indirect", "borderline"]


def pct(x: float | None) -> str:
    return "–" if x is None else f"{100 * x:.1f}%"


def main() -> int:
    folder = sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "data" / "support_bot")
    base = load_project_dir(folder)
    rows_raw, rows_th, rows_tuned = [], [], []

    for emb_cfg in EMBEDDERS:
        embedder = CachedEmbedder(make_embedder(emb_cfg))
        emb_name = f"{emb_cfg.kind}:{emb_cfg.model}"
        for method in METHODS:
            project = base.model_copy(deep=True)
            project.embedder = emb_cfg
            for node in project.nodes:
                node.method = method
            clf = HierarchicalClassifier.train(project, embedder)

            raw = evaluate(clf, project.test_set, thresholds={n: 0.0 for n in clf.blocks})
            tag_acc = [pct(raw.by_tag[t].path_accuracy) if t in raw.by_tag else "–" for t in TAGS]
            root_acc = pct(raw.per_node["root"].accuracy)
            rows_raw.append(
                [emb_name, method, pct(raw.end_to_end.path_accuracy), root_acc, *tag_acc]
            )

            r = evaluate(clf, project.test_set, latency_samples=30)
            e = r.end_to_end
            rows_th.append(
                [
                    emb_name,
                    method,
                    pct(e.coverage),
                    pct(e.accuracy_on_handled),
                    f"{e.escalated_would_be_wrong} / {e.escalated_would_be_correct}",
                    str(e.wrong),
                    f"{r.latency.p50_ms:.1f} ms" if r.latency else "–",
                ]
            )
            # Honest operating point: tune one global threshold on a validation split
            # of the training data, then retrain on all training data and test once.
            fit, val = stratified_split(project.examples, 0.2, seed=42)
            tuned = tune_threshold(
                HierarchicalClassifier.train(
                    project.model_copy(update={"examples": fit}), embedder
                ),
                val,
                target_accuracy=TARGET,
            )
            final = evaluate(
                clf, project.test_set, thresholds={n: tuned.threshold for n in clf.blocks}
            )
            fe = final.end_to_end
            rows_tuned.append(
                [
                    emb_name,
                    method,
                    f"{tuned.threshold:.2f}",
                    f"{pct(tuned.coverage)} / {pct(tuned.accuracy_on_handled)}",
                    pct(fe.coverage),
                    pct(fe.accuracy_on_handled),
                    f"{final.cost.calls_per_1k:.0f}",
                ]
            )
            print(f"done: {emb_name} {method}", file=sys.stderr)

    def table(header: list[str], rows: list[list[str]]) -> None:
        print("| " + " | ".join(header) + " |")
        print("|" + "|".join("---" for _ in header) + "|")
        for row in rows:
            print("| " + " | ".join(row) + " |")

    n = len(base.test_set)
    print(f"\n### Raw accuracy, no escalation ({n} test messages)\n")
    table(["embedder", "method", "path acc", "root acc", *TAGS], rows_raw)
    print("\n### With the tree's thresholds\n")
    table(
        [
            "embedder",
            "method",
            "coverage",
            "acc on kept",
            "escalated (caught / wasted)",
            "wrong (uncaught)",
            "p50 latency",
        ],
        rows_th,
    )
    print(f"\n### Threshold tuned on a validation split (target {pct(TARGET)} accuracy on kept)\n")
    table(
        [
            "embedder",
            "method",
            "threshold",
            "validation coverage / acc",
            "test coverage",
            "test acc on kept",
            "LLM calls per 1k",
        ],
        rows_tuned,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
