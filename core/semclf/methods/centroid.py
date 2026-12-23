"""Nearest centroid: one mean vector per label, cosine similarity, softmax."""

from __future__ import annotations

import numpy as np

from ..embedders.base import l2_normalize
from .base import Method, softmax


class CentroidMethod(Method):
    name = "centroid"
    # Cosine similarities sit in a narrow range, so a low temperature is needed to
    # turn them into usefully spread probabilities.
    defaults = {"temperature": 0.05}

    def fit(self, X: np.ndarray, y: np.ndarray) -> None:
        self.centroids = l2_normalize(
            np.stack([X[y == i].mean(axis=0) for i in range(self.n_labels)])
        )

    def predict_proba(self, X: np.ndarray) -> np.ndarray:
        return softmax(X @ self.centroids.T, self.params["temperature"])

    def get_state(self) -> dict[str, np.ndarray]:
        return {"centroids": self.centroids}

    def set_state(self, state: dict[str, np.ndarray]) -> None:
        self.centroids = state["centroids"]
