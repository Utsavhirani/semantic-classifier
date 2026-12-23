"""HierarchicalClassifier: routes a message through the tree of blocks.

Routing happens in two steps:

1. ``route`` follows the best label at every block until it reaches a leaf and
   records the confidence of each step. This ignores thresholds.
2. Thresholds are then applied. The message escalates at the first block whose
   confidence is below that block's threshold.

Because thresholds only decide *where to stop*, any threshold setting can be
evaluated from one routing pass. This is what makes threshold sweeps cheap.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np

from .block import ClassifierBlock, Neighbor
from .embedders import Embedder
from .schema import EmbedderConfig, NodeConfig, Project, node_id


class TrainingError(ValueError):
    def __init__(self, problems: list[str]):
        self.problems = problems
        super().__init__("cannot train: " + "; ".join(problems))


@dataclass
class Route:
    """Best-guess path through the tree, before thresholds are applied."""

    node_ids: list[str]
    labels: list[str]
    confidences: list[float]
    scores: list[np.ndarray]

    def cut(self, thresholds: dict[str, float]) -> tuple[int, str | None]:
        """Return (number of accepted steps, id of the escalating node or None)."""
        for i, (nid, conf) in enumerate(zip(self.node_ids, self.confidences, strict=True)):
            if conf < thresholds[nid]:
                return i, nid
        return len(self.node_ids), None


@dataclass
class Step:
    node_id: str
    label: str
    confidence: float
    threshold: float
    scores: dict[str, float]
    escalated: bool = False
    neighbors: list[Neighbor] = field(default_factory=list)


@dataclass
class Prediction:
    text: str
    #: Labels accepted before stopping. Complete root-to-leaf if not escalated.
    path: list[str]
    escalated: bool
    escalated_at: str | None
    #: Steps that were evaluated, including the escalating one (its label is the
    #: block's best guess, not accepted).
    trace: list[Step]
    latency_ms: float = 0.0

    @property
    def label(self) -> str | None:
        return None if self.escalated else self.path[-1]


class HierarchicalClassifier:
    def __init__(
        self,
        name: str,
        embedder_config: EmbedderConfig,
        blocks: dict[str, ClassifierBlock],
        embedder: Embedder | None = None,
    ):
        self.name = name
        self.embedder_config = embedder_config
        self.blocks = blocks
        self.embedder = embedder
        self.thresholds = {nid: b.config.threshold for nid, b in blocks.items()}

    # ---- training -------------------------------------------------------------

    @classmethod
    def train(cls, project: Project, embedder: Embedder) -> HierarchicalClassifier:
        """Embed all examples once, then fit every block on the examples passing through it."""
        texts = [ex.text for ex in project.examples]
        X = embedder.embed(texts)

        blocks: dict[str, ClassifierBlock] = {}
        problems: list[str] = []
        for node in project.nodes:
            depth = len(node.path)
            rows = [i for i, ex in enumerate(project.examples) if ex.path[:depth] == node.path]
            try:
                blocks[node.id] = ClassifierBlock.train(
                    node,
                    X[rows] if rows else np.zeros((0, X.shape[1]), np.float32),
                    [project.examples[i].path[depth] for i in rows],
                    [texts[i] for i in rows],
                )
            except ValueError as e:
                problems.append(str(e))
        if problems:
            raise TrainingError(problems)
        return cls(project.name, project.embedder, blocks, embedder)

    # ---- config helpers -------------------------------------------------------

    @property
    def nodes(self) -> list[NodeConfig]:
        return [b.config for b in self.blocks.values()]

    def set_threshold(self, nid: str, value: float) -> None:
        if nid not in self.blocks:
            raise KeyError(nid)
        if not 0.0 <= value <= 1.0:
            raise ValueError("threshold must be in [0, 1]")
        self.thresholds[nid] = value

    def resolve_thresholds(self, overrides: dict[str, float] | None) -> dict[str, float]:
        thresholds = dict(self.thresholds)
        for nid, value in (overrides or {}).items():
            if nid not in thresholds:
                raise KeyError(f"unknown node {nid!r}")
            thresholds[nid] = value
        return thresholds

    def embed(self, texts: list[str]) -> np.ndarray:
        if self.embedder is None:
            raise RuntimeError("classifier has no embedder attached")
        return self.embedder.embed(texts)

    # ---- routing ----------------------------------------------------------------

    def route(self, X: np.ndarray) -> list[Route]:
        """Best-guess routes for a batch of vectors. Each block runs once per batch."""
        routes = [Route([], [], [], []) for _ in range(len(X))]
        frontier: dict[tuple[str, ...], list[int]] = {(): list(range(len(X)))}
        while frontier:
            path, rows = frontier.popitem()
            block = self.blocks[node_id(path)]
            P = block.proba(X[rows])
            best, conf = block.confidence(P)
            for row, b, c, p in zip(rows, best, conf, P, strict=True):
                label = block.labels[b]
                r = routes[row]
                r.node_ids.append(block.id)
                r.labels.append(label)
                r.confidences.append(float(c))
                r.scores.append(p)
                child = (*path, label)
                if node_id(child) in self.blocks:
                    frontier.setdefault(child, []).append(row)
        return routes

    def _to_prediction(
        self, text: str, route: Route, x: np.ndarray, thresholds: dict[str, float], neighbors: int
    ) -> Prediction:
        accepted, escalated_at = route.cut(thresholds)
        trace = []
        for i in range(min(accepted + 1, len(route.node_ids))):
            block = self.blocks[route.node_ids[i]]
            trace.append(
                Step(
                    node_id=block.id,
                    label=route.labels[i],
                    confidence=route.confidences[i],
                    threshold=thresholds[block.id],
                    scores={
                        lbl: float(s) for lbl, s in zip(block.labels, route.scores[i], strict=True)
                    },
                    escalated=i == accepted,
                    neighbors=block.neighbors(x, neighbors) if neighbors else [],
                )
            )
        return Prediction(
            text=text,
            path=route.labels[:accepted],
            escalated=escalated_at is not None,
            escalated_at=escalated_at,
            trace=trace,
        )

    def predict_batch(
        self,
        texts: list[str],
        thresholds: dict[str, float] | None = None,
        neighbors: int = 0,
    ) -> list[Prediction]:
        th = self.resolve_thresholds(thresholds)
        X = self.embed(texts)
        return [
            self._to_prediction(t, r, x, th, neighbors)
            for t, r, x in zip(texts, self.route(X), X, strict=True)
        ]

    def predict(
        self, text: str, thresholds: dict[str, float] | None = None, neighbors: int = 3
    ) -> Prediction:
        start = time.perf_counter()
        pred = self.predict_batch([text], thresholds, neighbors)[0]
        pred.latency_ms = (time.perf_counter() - start) * 1000
        return pred

    # ---- persistence --------------------------------------------------------------

    def save(self, path):
        """Write a ``.semclf`` file (see ``semclf.io``)."""
        from .io import save

        return save(self, path)

    @staticmethod
    def load(path, embedder: Embedder | None = None, api_key: str | None = None):
        """Load a ``.semclf`` file. Builds the embedder it was trained with unless one is given."""
        from .io import load

        return load(path, embedder=embedder, api_key=api_key)

    # ---- introspection ----------------------------------------------------------

    def summary(self) -> dict:
        return {
            "name": self.name,
            "embedder": self.embedder_config.model_dump(),
            "nodes": {
                nid: {
                    "method": b.config.method,
                    "threshold": self.thresholds[nid],
                    "confidence": b.config.confidence,
                    "examples": b.label_counts(),
                }
                for nid, b in self.blocks.items()
            },
        }
