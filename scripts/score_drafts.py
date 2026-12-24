"""Score training data written by different prompts on the support bot's own test set.

python scripts/score_drafts.py <folder written by web/scripts/compare-prompts.mjs>
"""

from __future__ import annotations

import json
import random
import sys
from collections import defaultdict
from pathlib import Path

from semclf import (
    CachedEmbedder,
    Example,
    HierarchicalClassifier,
    Project,
    evaluate,
    make_embedder,
    tune_threshold,
)

DATA = Path(__file__).resolve().parents[1] / "data" / "support_bot"


def read(name: str) -> list[Example]:
    lines = (DATA / name).read_text(encoding="utf-8").splitlines()
    return [Example.model_validate_json(line) for line in lines if line.strip()]


def main(folder: Path) -> None:
    tree = json.loads((DATA / "tree.json").read_text(encoding="utf-8"))
    test, by_hand = read("test.jsonl"), read("train.jsonl")
    groups = defaultdict(list)
    for ex in by_hand:
        groups[tuple(ex.path)].append(ex)
    rng = random.Random(0)
    sets = {"by hand, 20 each": [e for g in groups.values() for e in rng.sample(g, 20)]}
    for file in sorted(folder.glob("train-*.out.json")):
        rows = json.loads(file.read_text(encoding="utf-8"))["examples"]
        groups = defaultdict(list)
        for row in rows:
            groups[tuple(row["path"])].append(Example.model_validate(row))
        # An AI sometimes writes far more for one label. The same cap keeps sets comparable.
        name = file.name.split("-")[1].split(".")[0]
        sets[name] = [ex for g in groups.values() for ex in g[:20]]

    embedder = CachedEmbedder(make_embedder(Project(**tree, examples=[]).embedder))
    print(f"{'training data':18} {'n':>4} {'right':>6} {'plain':>6} {'hard':>6}", end="")
    print(f" | {'handled':>7} {'of those right':>14} | handled at 97% right")
    for name, examples in sets.items():
        clf = HierarchicalClassifier.train(Project(**tree, examples=examples), embedder)
        # Without thresholds, every message gets the classifier's best guess.
        guess = evaluate(clf, test, thresholds=dict.fromkeys(clf.blocks, 0.0))
        real = evaluate(clf, test).end_to_end
        best = tune_threshold(clf, test, 0.97)
        tags = guess.by_tag
        print(
            f"{name:18} {len(examples):4} {guess.end_to_end.path_accuracy:6.1%}"
            f" {tags['untagged'].path_accuracy:6.1%} {tags['hard'].path_accuracy:6.1%}"
            f" | {real.coverage:7.1%} {real.accuracy_on_handled or 0:14.1%} | {best.coverage:.1%}"
        )


if __name__ == "__main__":
    main(Path(sys.argv[1]))
