import numpy as np
import pytest

from semclf import Example, evaluate, threshold_sweep, tune_threshold

TEST = [
    Example(text="hello good morning", path=["insignificant", "greeting"]),
    Example(text="thanks so much", path=["insignificant", "thanks"]),
    Example(text="charged twice on card", path=["significant", "billing", "double_charge"]),
    Example(text="invoice copy please", path=["significant", "billing", "invoice"]),
    Example(text="track my order", path=["significant", "order"]),
    Example(text="order not arrived yet", path=["significant", "order"]),
]


def test_counts_are_consistent(clf):
    r = evaluate(clf, TEST, cost_per_call=0.01)
    e = r.end_to_end
    assert e.correct + e.wrong + e.escalated == e.n == len(TEST)
    assert e.escalated == e.escalated_would_be_correct + e.escalated_would_be_wrong
    assert sum(e.escalations_by_node.values()) == e.escalated
    assert sum(e.errors_by_node.values()) == e.wrong
    assert e.coverage == pytest.approx(1 - e.escalation_rate)
    assert r.cost.llm_calls == e.escalated
    assert r.cost.cost_per_1k == pytest.approx(1000 * e.escalated / e.n * 0.01)
    assert len(r.items) == len(TEST)


def test_no_thresholds_means_no_escalation_and_good_accuracy(clf):
    r = evaluate(clf, TEST, thresholds={nid: 0.0 for nid in clf.blocks})
    assert r.end_to_end.escalated == 0
    assert r.end_to_end.path_accuracy >= 5 / 6


def test_max_threshold_escalates_everything_at_root(clf):
    r = evaluate(clf, TEST, thresholds={"root": 1.0})
    assert r.end_to_end.escalated == len(TEST)
    assert r.end_to_end.escalations_by_node == {"root": len(TEST)}
    assert r.end_to_end.accuracy_on_handled is None


def test_per_node_is_gold_conditioned(clf):
    r = evaluate(clf, TEST)
    assert r.per_node["root"].support == 6
    assert r.per_node["significant"].support == 4
    assert r.per_node["significant/billing"].support == 2
    assert r.per_node["insignificant"].support == 2
    billing = r.per_node["significant/billing"]
    assert billing.labels == ["double_charge", "invoice"]
    assert sum(map(sum, billing.confusion)) == billing.support


def test_wrong_item_records_first_wrong_node(clf):
    tricky = [Example(text="hello", path=["significant", "order"])]  # deliberately mislabeled
    r = evaluate(clf, tricky, thresholds={nid: 0.0 for nid in clf.blocks})
    item = r.items[0]
    assert item.status == "wrong" and item.first_wrong_node == "root"
    assert r.end_to_end.errors_by_node == {"root": 1}


def test_latency(clf):
    r = evaluate(clf, TEST, latency_samples=3)
    assert r.latency.n == 3 and r.latency.p95_ms >= r.latency.p50_ms > 0


def test_sweep_is_monotonic(clf):
    points = threshold_sweep(clf, TEST)
    assert points[0].threshold == 0.0 and points[-1].threshold == 1.0
    assert points[0].escalation_rate == 0.0
    rates = [p.escalation_rate for p in points]
    assert rates == sorted(rates)


def test_single_node_sweep(clf):
    points = threshold_sweep(
        clf,
        TEST,
        node="significant/billing",
        grid=[0.0, 1.0],
        thresholds={nid: 0.0 for nid in clf.blocks},
    )
    assert points[0].llm_calls == 0
    assert points[1].llm_calls == 2  # only the two billing messages reach that block


def test_empty_test_set(clf):
    with pytest.raises(ValueError):
        evaluate(clf, [])


def test_by_tag(clf):
    tagged = [
        Example(text="hello", path=["insignificant", "greeting"], tags=["hard", "short"]),
        Example(text="thanks", path=["insignificant", "thanks"], tags=["short"]),
        Example(text="where is my order", path=["significant", "order"]),
    ]
    r = evaluate(clf, tagged, thresholds={nid: 0.0 for nid in clf.blocks})
    assert set(r.by_tag) == {"hard", "short", "untagged"}
    assert r.by_tag["short"].n == 2 and r.by_tag["hard"].n == 1 and r.by_tag["untagged"].n == 1
    assert r.items[0].tags == ["hard", "short"]


def test_tune_threshold_meets_target(clf):
    best = tune_threshold(clf, TEST, target_accuracy=0.9)
    assert best.accuracy_on_handled >= 0.9
    sweep = threshold_sweep(clf, TEST, grid=[round(x, 2) for x in np.arange(0, 1.0, 0.02)])
    qualifying = [p for p in sweep if p.accuracy_on_handled and p.accuracy_on_handled >= 0.9]
    assert best.coverage == max(p.coverage for p in qualifying)


def test_tune_threshold_unreachable_target_returns_best_accuracy(clf):
    best = tune_threshold(clf, TEST, target_accuracy=1.01)
    assert best.accuracy_on_handled is not None
