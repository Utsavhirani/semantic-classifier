"""Validate a project folder: paths, class balance, duplicates, train/test leakage.

    .venv/Scripts/python scripts/check_dataset.py data/support_bot

Exits 1 if there are duplicates or leakage. Texts are compared after lowercasing and
stripping punctuation, so "Hi!" and "hi" count as the same message.
"""

from __future__ import annotations

import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "core"))

from semclf.data import load_project_dir  # noqa: E402
from semclf.schema import Example  # noqa: E402


def normalize(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", "", text.lower())).strip()


def duplicates(examples: list[Example]) -> list[str]:
    counts = Counter(normalize(e.text) for e in examples)
    return sorted(t for t, c in counts.items() if c > 1)


def check(folder: str | Path) -> list[str]:
    """Return a list of problems (empty means the dataset is clean)."""
    project = load_project_dir(folder)  # raises on invalid paths
    problems = []
    for name, split in (("train", project.examples), ("test", project.test_set)):
        problems += [f"duplicate in {name}: {t!r}" for t in duplicates(split)]
    train_texts = {normalize(e.text) for e in project.examples}
    problems += [
        f"test example also in train: {e.text!r}"
        for e in project.test_set
        if normalize(e.text) in train_texts
    ]
    for leaf in project.leaf_paths():
        if not any(e.path == leaf for e in project.examples):
            problems.append(f"no training examples for {'/'.join(leaf)}")
    return problems


def main() -> int:
    folder = sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "data" / "support_bot")
    project = load_project_dir(folder)
    train = Counter("/".join(e.path) for e in project.examples)
    test = Counter("/".join(e.path) for e in project.test_set)
    tags = Counter(t for e in project.test_set for t in e.tags if t != "hard")

    print(f"{'leaf':<36} {'train':>6} {'test':>5}")
    for leaf in project.leaf_paths():
        key = "/".join(leaf)
        print(f"{key:<36} {train[key]:>6} {test[key]:>5}")
    print(f"{'total':<36} {sum(train.values()):>6} {sum(test.values()):>5}")
    if tags:
        print("hard test cases: " + ", ".join(f"{t} {n}" for t, n in sorted(tags.items())))

    problems = check(folder)
    for p in problems:
        print("PROBLEM:", p)
    print("OK" if not problems else f"{len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
