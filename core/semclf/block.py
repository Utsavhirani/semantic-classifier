"""ClassifierBlock: one node of the tree. A method plus its training data and threshold."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .methods import Method, make_method
from .schema import NodeConfig


@dataclass
class Neighbor:
    text: str
    label: str
    similarity: float


class ClassifierBlock:
    def __init__(
        self,
        config: NodeConfig,
        method: Method,
        X: np.ndarray,
        y: np.ndarray,
        texts: list[str],
    ):
        self.config = config
        self.method = method
        self.X = X  # training embeddings, kept for nearest-example explanations
        self.y = y
        self.texts = texts

    @property
    def id(self) -> str:
        return self.config.id

    @property
    def labels(self) -> list[str]:
        return self.config.labels

    @classmethod
    def train(
        cls, config: NodeConfig, X: np.ndarray, labels: list[str], texts: list[str]
    ) -> ClassifierBlock:
        """Fit a block. Every label of the node needs at least one example."""
        index = {label: i for i, label in enumerate(config.labels)}
        y = np.array([index[label] for label in labels], dtype=np.int64)
        missing = [label for label, i in index.items() if not (y == i).any()]
        if missing:
            raise ValueError(f"node {config.id!r}: no examples for {missing}")
        method = make_method(config.method, len(config.labels), config.params)
        method.fit(X, y)
        return cls(config, method, X, y, texts)

    def label_counts(self) -> dict[str, int]:
        counts = np.bincount(self.y, minlength=len(self.labels))
        return {label: int(c) for label, c in zip(self.labels, counts, strict=True)}

    def proba(self, X: np.ndarray) -> np.ndarray:
        return self.method.predict_proba(X)

    def confidence(self, P: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Return (best label index, confidence) per row, using the node's confidence mode.

        - ``prob``: probability of the best label.
        - ``margin``: best minus second-best probability (how clearly it won).
        """
        best = P.argmax(axis=1)
        top = P[np.arange(len(P)), best]
        if self.config.confidence == "margin":
            second = np.sort(P, axis=1)[:, -2]
            return best, top - second
        return best, top

    def neighbors(self, x: np.ndarray, k: int = 3) -> list[Neighbor]:
        sims = self.X @ x
        idx = np.argsort(-sims)[:k]
        return [Neighbor(self.texts[i], self.labels[self.y[i]], float(sims[i])) for i in idx]
