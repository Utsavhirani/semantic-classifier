import pytest
from conftest import make_project

from semclf import HierarchicalClassifier, TrainingError


@pytest.mark.parametrize(
    "text, path",
    [
        ("hello there", ["insignificant", "greeting"]),
        ("thank you so much", ["insignificant", "thanks"]),
        ("you charged me twice on my card", ["significant", "billing", "double_charge"]),
        ("where is the invoice", ["significant", "billing", "invoice"]),
        ("my order has not arrived", ["significant", "order"]),
    ],
)
def test_routes_full_path(clf, text, path):
    pred = clf.predict(text, thresholds={nid: 0.0 for nid in clf.blocks})
    assert pred.path == path
    assert not pred.escalated and pred.label == path[-1]
    assert pred.trace[0].node_id == "root"
    assert len(pred.trace) == len(path)  # one block decides each label


def test_trace_has_scores_and_neighbors(clf):
    pred = clf.predict("I was charged twice", thresholds={nid: 0.0 for nid in clf.blocks})
    assert [s.node_id for s in pred.trace] == ["root", "significant", "significant/billing"]
    for step in pred.trace:
        assert abs(sum(step.scores.values()) - 1) < 1e-6
        assert len(step.neighbors) == 3
        assert step.neighbors[0].similarity >= step.neighbors[-1].similarity


def test_escalates_at_root(clf):
    pred = clf.predict("I was charged twice", thresholds={"root": 1.0})
    assert pred.escalated and pred.escalated_at == "root"
    assert pred.path == [] and pred.label is None
    assert len(pred.trace) == 1 and pred.trace[0].escalated


def test_escalates_at_deeper_node(clf):
    th = {nid: 0.0 for nid in clf.blocks} | {"significant/billing": 1.0}
    pred = clf.predict("I was charged twice", thresholds=th)
    assert pred.escalated_at == "significant/billing"
    assert pred.path == ["significant", "billing"]
    assert [s.escalated for s in pred.trace] == [False, False, True]


def test_batch_matches_single(clf):
    texts = ["hello", "invoice please", "order late", "charged twice"]
    batch = clf.predict_batch(texts)
    for t, b in zip(texts, batch, strict=True):
        single = clf.predict(t, neighbors=0)
        assert (single.path, single.escalated_at) == (b.path, b.escalated_at)


def test_set_threshold(clf):
    clf.set_threshold("root", 1.0)
    assert clf.predict("hello").escalated_at == "root"
    with pytest.raises(KeyError):
        clf.set_threshold("nope", 0.5)
    with pytest.raises(ValueError):
        clf.set_threshold("root", 2)


def test_unknown_threshold_override(clf):
    with pytest.raises(KeyError):
        clf.predict("hi", thresholds={"nope": 0.1})


def test_margin_confidence(project, embedder):
    for node in project.nodes:
        node.confidence = "margin"
    clf = HierarchicalClassifier.train(project, embedder)
    step = clf.predict("I was charged twice").trace[0]
    top, second = sorted(step.scores.values(), reverse=True)[:2]
    assert step.confidence == pytest.approx(top - second)


@pytest.mark.parametrize("method", ["centroid", "knn", "logreg"])
def test_all_methods_train(project, embedder, method):
    for node in project.nodes:
        node.method = method
    clf = HierarchicalClassifier.train(project, embedder)
    th = {nid: 0.0 for nid in clf.blocks}
    assert clf.predict("thank you very much", thresholds=th).path == ["insignificant", "thanks"]


def test_training_error_lists_all_problems(embedder):
    project = make_project()
    project.examples = [ex for ex in project.examples if ex.path[-1] not in ("invoice", "thanks")]
    with pytest.raises(TrainingError) as info:
        HierarchicalClassifier.train(project, embedder)
    problems = " ".join(info.value.problems)
    assert "invoice" in problems and "thanks" in problems


def test_embedding_happens_once(project, embedder):
    HierarchicalClassifier.train(project, embedder)
    assert embedder.misses == len(project.examples)


def test_summary(clf):
    s = clf.summary()
    assert s["nodes"]["significant/billing"]["examples"] == {"double_charge": 5, "invoice": 5}
