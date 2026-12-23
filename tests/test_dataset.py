"""The shipped starter dataset is valid, leak-free and in sync with its build script."""

import importlib.util
import json
from pathlib import Path

from semclf.data import load_jsonl

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "support_bot"


def _script(name: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_dataset_is_clean():
    assert _script("check_dataset").check(DATA) == []


def test_files_match_build_script():
    build = _script("build_support_dataset")
    train, test = build.build()
    assert load_jsonl(DATA / "train.jsonl") == train
    assert load_jsonl(DATA / "test.jsonl") == test
    assert json.loads((DATA / "tree.json").read_text(encoding="utf-8")) == build.TREE
