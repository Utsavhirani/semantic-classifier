"""Dataset helpers: JSONL examples, project folders, stratified splits.

A project folder contains:

- ``tree.json``: ``{"name", "embedder", "nodes"}``
- ``train.jsonl``: one ``{"text", "path"}`` per line
- ``test.jsonl``: optional held-out set, same format
"""

from __future__ import annotations

import json
import random
from collections import defaultdict
from collections.abc import Iterable, Sequence
from pathlib import Path

from .schema import Example, Project


def load_jsonl(path: str | Path) -> list[Example]:
    out = []
    with open(path, encoding="utf-8") as f:
        for line_no, line in enumerate(f, 1):
            if line.strip():
                try:
                    out.append(Example(**json.loads(line)))
                except Exception as e:
                    raise ValueError(f"{path}:{line_no}: {e}") from e
    return out


def dump_jsonl(examples: Iterable[Example], path: str | Path) -> None:
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for ex in examples:
            f.write(json.dumps(ex.model_dump(exclude_defaults=True), ensure_ascii=False) + "\n")


def load_project_dir(folder: str | Path) -> Project:
    folder = Path(folder)
    tree = json.loads((folder / "tree.json").read_text(encoding="utf-8"))
    test_file = folder / "test.jsonl"
    return Project(
        **tree,
        examples=load_jsonl(folder / "train.jsonl"),
        test_set=load_jsonl(test_file) if test_file.exists() else [],
    )


def stratified_split(
    examples: Sequence[Example], test_fraction: float = 0.2, seed: int = 42
) -> tuple[list[Example], list[Example]]:
    """Split per leaf path so every class keeps the same train/test ratio.

    A class with a single example stays in train (it cannot be both learned and tested).
    """
    if not 0 < test_fraction < 1:
        raise ValueError("test_fraction must be between 0 and 1")
    groups: dict[tuple[str, ...], list[Example]] = defaultdict(list)
    for ex in examples:
        groups[tuple(ex.path)].append(ex)

    rng = random.Random(seed)
    train: list[Example] = []
    test: list[Example] = []
    for key in sorted(groups):
        items = groups[key][:]
        rng.shuffle(items)
        n_test = round(len(items) * test_fraction) if len(items) > 1 else 0
        n_test = min(max(n_test, 1 if len(items) > 1 else 0), len(items) - 1)
        test.extend(items[:n_test])
        train.extend(items[n_test:])
    return train, test
