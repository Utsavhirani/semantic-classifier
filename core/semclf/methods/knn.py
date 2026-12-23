"""k-nearest neighbours: similarity-weighted vote among the k closest examples."""

from __future__ import annotations

import numpy as np

from .base import Method


class KNNMethod(Method):
    name = "knn"
    defaults = {"k": 5, "temperature": 0.05}

    def fit(self, X: np.ndarray, y: np.ndarray) -> None:
        self.X = np.asarray(X, dtype=np.float32)
        self.y = np.asarray(y, dtype=np.int64)

    def predict_proba(self, X: np.ndarray) -> np.ndarray:
        k = min(int(self.params["k"]), len(self.X))
        sims = X @ self.X.T  # (n, m)
        top = np.argpartition(-sims, k - 1, axis=1)[:, :k]
        top_sims = np.take_along_axis(sims, top, axis=1)
        # Softmax weights over the k neighbours, then sum per label.
        w = np.exp((top_sims - top_sims.max(axis=1, keepdims=True)) / self.params["temperature"])
        w /= w.sum(axis=1, keepdims=True)
        probs = np.zeros((len(X), self.n_labels))
        np.add.at(probs, (np.arange(len(X))[:, None], self.y[top]), w)
        return probs

    def get_state(self) -> dict[str, np.ndarray]:
        return {"X": self.X, "y": self.y}

    def set_state(self, state: dict[str, np.ndarray]) -> None:
        self.X, self.y = state["X"], state["y"]
