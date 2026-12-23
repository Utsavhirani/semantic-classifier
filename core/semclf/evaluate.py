"""Evaluation: per-block metrics, end-to-end path metrics, escalation, cost, sweeps, latency.

Two views of quality:

- **Per block (gold-conditioned).** Each block is scored on the test messages whose
  *true* path passes through it, as if every block above it were perfect. This
  isolates how good each block is on its own.
- **End-to-end.** Messages are routed through the real tree. A mistake at an upper
  block sends the message down the wrong branch. Comparing both views shows how
  much accuracy is lost to error propagation.

Escalations are simulated. A message "would call the LLM" when a block's confidence
is under its threshold. Nothing is actually called.
"""

from __future__ import annotations

import time
from collections import Counter
from collections.abc import Sequence
from typing import Literal

import numpy as np
from pydantic import BaseModel
from sklearn.metrics import confusion_matrix, precision_recall_fscore_support

from .embedders import CachedEmbedder
from .schema import Example, node_id
from .tree import HierarchicalClassifier, Route

UNTAGGED = "untagged"

# ---- report models ------------------------------------------------------------


class LabelMetrics(BaseModel):
    precision: float
    recall: float
    f1: float
    support: int


class NodeReport(BaseModel):
    node_id: str
    labels: list[str]
    support: int
    accuracy: float
    macro_f1: float
    per_label: dict[str, LabelMetrics]
    #: rows = true label, columns = predicted label, in ``labels`` order
    confusion: list[list[int]]
    threshold: float
    escalation_rate: float
    accuracy_on_handled: float | None


class EndToEnd(BaseModel):
    n: int
    correct: int
    wrong: int
    escalated: int
    #: correct / n (an escalation counts as "not solved by the classifier")
    path_accuracy: float
    #: share of messages the classifier answered without the LLM
    coverage: float
    escalation_rate: float
    #: correct / (correct + wrong): quality of what was not escalated
    accuracy_on_handled: float | None
    #: escalations where the classifier's best guess was right anyway (wasted LLM calls)
    escalated_would_be_correct: int
    #: escalations where the best guess was wrong (errors the threshold caught)
    escalated_would_be_wrong: int
    escalations_by_node: dict[str, int]
    #: for wrong answers: the block where the path first went wrong
    errors_by_node: dict[str, int]


class CostEstimate(BaseModel):
    cost_per_call: float
    llm_calls: int
    calls_per_1k: float
    cost_per_1k: float
    cost_per_1m: float


class TagStats(BaseModel):
    n: int
    correct: int
    wrong: int
    escalated: int
    path_accuracy: float
    accuracy_on_handled: float | None


class ItemResult(BaseModel):
    text: str
    tags: list[str] = []
    gold: list[str]
    predicted: list[str]
    best_guess: list[str]
    status: Literal["correct", "wrong", "escalated"]
    escalated_at: str | None
    first_wrong_node: str | None
    confidences: dict[str, float]


class Latency(BaseModel):
    n: int
    mean_ms: float
    p50_ms: float
    p95_ms: float


class EvalReport(BaseModel):
    n: int
    thresholds: dict[str, float]
    end_to_end: EndToEnd
    per_node: dict[str, NodeReport]
    #: end-to-end results per example tag; examples without tags count as "untagged"
    by_tag: dict[str, TagStats] = {}
    cost: CostEstimate
    items: list[ItemResult]
    latency: Latency | None = None


class SweepPoint(BaseModel):
    threshold: float
    escalation_rate: float
    coverage: float
    path_accuracy: float
    accuracy_on_handled: float | None
    llm_calls: int


# ---- helpers ---------------------------------------------------------------------


def _first_wrong(pred: list[str], gold: list[str]) -> str | None:
    for i, (p, g) in enumerate(zip(pred, gold, strict=False)):
        if p != g:
            return node_id(gold[:i])
    return None if len(pred) == len(gold) else node_id(gold[: min(len(pred), len(gold))])


def _ratio(a: int, b: int) -> float | None:
    return a / b if b else None


def _outcomes(
    routes: Sequence[Route], golds: Sequence[list[str]], thresholds: dict[str, float]
) -> list[tuple[str, int, str | None]]:
    """(status, accepted_steps, escalated_at) per item."""
    out = []
    for route, gold in zip(routes, golds, strict=True):
        accepted, at = route.cut(thresholds)
        if at is not None:
            out.append(("escalated", accepted, at))
        elif route.labels == gold:
            out.append(("correct", accepted, None))
        else:
            out.append(("wrong", accepted, None))
    return out


def _node_report(
    clf: HierarchicalClassifier, nid: str, X: np.ndarray, golds: list[list[str]], threshold: float
) -> NodeReport | None:
    block = clf.blocks[nid]
    depth = len(block.config.path)
    rows = [i for i, g in enumerate(golds) if g[:depth] == block.config.path]
    if not rows:
        return None
    index = {label: i for i, label in enumerate(block.labels)}
    y_true = np.array([index[golds[i][depth]] for i in rows])
    best, conf = block.confidence(block.proba(X[rows]))
    label_ids = list(range(len(block.labels)))
    p, r, f, s = precision_recall_fscore_support(y_true, best, labels=label_ids, zero_division=0)
    handled = conf >= threshold
    return NodeReport(
        node_id=nid,
        labels=block.labels,
        support=len(rows),
        accuracy=float((best == y_true).mean()),
        macro_f1=float(f[s > 0].mean()) if (s > 0).any() else 0.0,
        per_label={
            label: LabelMetrics(precision=p[i], recall=r[i], f1=f[i], support=int(s[i]))
            for i, label in enumerate(block.labels)
        },
        confusion=confusion_matrix(y_true, best, labels=label_ids).tolist(),
        threshold=threshold,
        escalation_rate=float(1 - handled.mean()),
        accuracy_on_handled=float((best[handled] == y_true[handled]).mean())
        if handled.any()
        else None,
    )


# ---- public API ----------------------------------------------------------------------


def evaluate(
    clf: HierarchicalClassifier,
    test: Sequence[Example],
    thresholds: dict[str, float] | None = None,
    cost_per_call: float = 0.0,
    latency_samples: int = 0,
) -> EvalReport:
    if not test:
        raise ValueError("test set is empty")
    th = clf.resolve_thresholds(thresholds)
    texts = [ex.text for ex in test]
    golds = [list(ex.path) for ex in test]
    X = clf.embed(texts)
    routes = clf.route(X)
    outcomes = _outcomes(routes, golds, th)

    items: list[ItemResult] = []
    esc_by_node: Counter[str] = Counter()
    err_by_node: Counter[str] = Counter()
    esc_right = esc_wrong = 0
    tag_counts: dict[str, Counter[str]] = {}
    for ex, text, gold, route, (status, accepted, at) in zip(
        test, texts, golds, routes, outcomes, strict=True
    ):
        for tag in ex.tags or [UNTAGGED]:
            tag_counts.setdefault(tag, Counter())[status] += 1
        first_wrong = _first_wrong(route.labels, gold)
        if status == "escalated":
            esc_by_node[at] += 1  # type: ignore[index]
            if route.labels == gold:
                esc_right += 1
            else:
                esc_wrong += 1
        elif status == "wrong":
            err_by_node[first_wrong] += 1  # type: ignore[index]
        items.append(
            ItemResult(
                text=text,
                tags=ex.tags,
                gold=gold,
                predicted=route.labels[:accepted],
                best_guess=route.labels,
                status=status,  # type: ignore[arg-type]
                escalated_at=at,
                first_wrong_node=first_wrong,
                confidences=dict(zip(route.node_ids, route.confidences, strict=True)),
            )
        )

    n = len(test)
    counts = Counter(status for status, _, _ in outcomes)
    correct, wrong, escalated = counts["correct"], counts["wrong"], counts["escalated"]
    end_to_end = EndToEnd(
        n=n,
        correct=correct,
        wrong=wrong,
        escalated=escalated,
        path_accuracy=correct / n,
        coverage=(n - escalated) / n,
        escalation_rate=escalated / n,
        accuracy_on_handled=_ratio(correct, correct + wrong),
        escalated_would_be_correct=esc_right,
        escalated_would_be_wrong=esc_wrong,
        escalations_by_node=dict(esc_by_node),
        errors_by_node=dict(err_by_node),
    )
    by_tag = {
        tag: TagStats(
            n=sum(c.values()),
            correct=c["correct"],
            wrong=c["wrong"],
            escalated=c["escalated"],
            path_accuracy=c["correct"] / sum(c.values()),
            accuracy_on_handled=_ratio(c["correct"], c["correct"] + c["wrong"]),
        )
        for tag, c in sorted(tag_counts.items())
    }

    per_node = {}
    for nid in clf.blocks:
        report = _node_report(clf, nid, X, golds, th[nid])
        if report is not None:
            per_node[nid] = report

    calls_per_1k = 1000 * escalated / n
    cost = CostEstimate(
        cost_per_call=cost_per_call,
        llm_calls=escalated,
        calls_per_1k=calls_per_1k,
        cost_per_1k=calls_per_1k * cost_per_call,
        cost_per_1m=calls_per_1k * cost_per_call * 1000,
    )

    latency = measure_latency(clf, texts[:latency_samples]) if latency_samples else None
    return EvalReport(
        n=n,
        thresholds=th,
        end_to_end=end_to_end,
        per_node=per_node,
        by_tag=by_tag,
        cost=cost,
        items=items,
        latency=latency,
    )


def threshold_sweep(
    clf: HierarchicalClassifier,
    test: Sequence[Example],
    node: str | None = None,
    grid: Sequence[float] | None = None,
    thresholds: dict[str, float] | None = None,
) -> list[SweepPoint]:
    """End-to-end metrics as one threshold varies.

    ``node=None`` sets every block to the same threshold; otherwise only ``node`` varies
    and the other blocks keep their current thresholds. Routes are computed once.
    """
    base = clf.resolve_thresholds(thresholds)
    if node is not None and node not in base:
        raise KeyError(f"unknown node {node!r}")
    grid = list(grid) if grid is not None else [round(x, 2) for x in np.linspace(0, 1, 21)]
    golds = [list(ex.path) for ex in test]
    routes = clf.route(clf.embed([ex.text for ex in test]))
    n = len(test)

    points = []
    for t in grid:
        th = {k: t for k in base} if node is None else {**base, node: t}
        counts = Counter(status for status, _, _ in _outcomes(routes, golds, th))
        correct, wrong, escalated = counts["correct"], counts["wrong"], counts["escalated"]
        points.append(
            SweepPoint(
                threshold=float(t),
                escalation_rate=escalated / n,
                coverage=(n - escalated) / n,
                path_accuracy=correct / n,
                accuracy_on_handled=_ratio(correct, correct + wrong),
                llm_calls=escalated,
            )
        )
    return points


def tune_threshold(
    clf: HierarchicalClassifier,
    validation: Sequence[Example],
    target_accuracy: float = 0.97,
    node: str | None = None,
    grid: Sequence[float] | None = None,
) -> SweepPoint:
    """Pick the threshold with the highest coverage whose accuracy on kept messages
    reaches ``target_accuracy``.

    Use a *validation* set (e.g. a split of the training data), never the test set,
    or the test numbers become optimistic. If no threshold reaches the target, the
    one with the best accuracy on kept messages is returned.
    """
    grid = grid if grid is not None else [round(x, 2) for x in np.arange(0, 1.0, 0.02)]
    points = threshold_sweep(clf, validation, node=node, grid=grid)
    ok = [p for p in points if p.accuracy_on_handled is not None]
    good = [p for p in ok if p.accuracy_on_handled >= target_accuracy]
    if good:
        return max(good, key=lambda p: (p.coverage, -p.threshold))
    return max(ok, key=lambda p: (p.accuracy_on_handled, p.coverage)) if ok else points[0]


def measure_latency(clf: HierarchicalClassifier, texts: Sequence[str]) -> Latency:
    """Per-message latency (embed + route), one message at a time, bypassing the cache."""
    embedder = clf.embedder
    if isinstance(embedder, CachedEmbedder):
        embedder = embedder.inner
    if embedder is None:
        raise RuntimeError("classifier has no embedder attached")
    texts = list(texts)
    if not texts:
        raise ValueError("no texts to time")
    clf.route(embedder.embed(texts[:1]))  # warm-up: model load, first-call overhead
    times = []
    for t in texts:
        start = time.perf_counter()
        clf.route(embedder.embed([t]))
        times.append((time.perf_counter() - start) * 1000)
    arr = np.array(times)
    return Latency(
        n=len(arr),
        mean_ms=float(arr.mean()),
        p50_ms=float(np.percentile(arr, 50)),
        p95_ms=float(np.percentile(arr, 95)),
    )
