import os

import pytest

from semclf import CachedEmbedder, HashingEmbedder, HierarchicalClassifier, Project

LEAVES = {
    ("insignificant", "greeting"): [
        "hi there",
        "hello",
        "hey hello",
        "good morning",
        "hi hello there",
    ],
    ("insignificant", "thanks"): [
        "thanks a lot",
        "thank you",
        "thanks so much",
        "many thanks",
        "thank you very much",
    ],
    ("significant", "billing", "double_charge"): [
        "I was charged twice",
        "double charge on my card",
        "charged two times for one order",
        "you charged me twice",
        "duplicate charge on card",
    ],
    ("significant", "billing", "invoice"): [
        "send me the invoice",
        "where is my invoice",
        "need an invoice copy",
        "invoice for last month",
        "download invoice pdf",
    ],
    ("significant", "order"): [
        "where is my order",
        "order has not arrived",
        "track my order package",
        "order delivery status",
        "my order is late",
    ],
}

TREE = {
    "name": "fixture",
    "embedder": {"kind": "hashing", "model": "512"},
    "nodes": [
        {"path": [], "labels": ["insignificant", "significant"], "threshold": 0.5},
        {"path": ["insignificant"], "labels": ["greeting", "thanks"], "threshold": 0.5},
        {"path": ["significant"], "labels": ["billing", "order"], "threshold": 0.5},
        {
            "path": ["significant", "billing"],
            "labels": ["double_charge", "invoice"],
            "threshold": 0.5,
        },
    ],
}


def make_project(**overrides) -> Project:
    examples = [{"text": t, "path": list(p)} for p, texts in LEAVES.items() for t in texts]
    return Project(**{**TREE, "examples": examples, **overrides})


@pytest.fixture
def project() -> Project:
    return make_project()


@pytest.fixture
def embedder() -> CachedEmbedder:
    return CachedEmbedder(HashingEmbedder(512))


@pytest.fixture
def clf(project, embedder) -> HierarchicalClassifier:
    return HierarchicalClassifier.train(project, embedder)


def pytest_collection_modifyitems(config, items):
    if os.environ.get("RUN_SLOW") == "1":
        return
    skip = pytest.mark.skip(reason="slow; set RUN_SLOW=1 to run")
    for item in items:
        if "slow" in item.keywords:
            item.add_marker(skip)
