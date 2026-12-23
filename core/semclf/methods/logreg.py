"""Logistic regression on embeddings (a small trained classification head).

Trained with scikit-learn; prediction is plain numpy so a saved classifier only needs
the weight matrix.
"""

from __future__ import annotations

import numpy as np

from .base import Method, softmax


class LogRegMethod(Method):
    name = "logreg"
    # class_weight="balanced" keeps a majority class (e.g. "significant") from
    # swamping small ones.
    defaults = {"C": 10.0, "class_weight": "balanced", "max_iter": 2000}

    def fit(self, X: np.ndarray, y: np.ndarray) -> None:
        from sklearn.linear_model import LogisticRegression

        model = LogisticRegression(
            C=float(self.params["C"]),
            class_weight=self.params["class_weight"],
            max_iter=int(self.params["max_iter"]),
        )
        model.fit(X, y)
        W, b = model.coef_, model.intercept_
        if self.n_labels == 2:
            # Binary sklearn models store one row; softmax([0, z]) == sigmoid(z).
            W = np.vstack([np.zeros_like(W), W])
            b = np.concatenate([[0.0], b])
        self.W = W.astype(np.float32)
        self.b = b.astype(np.float32)

    def predict_proba(self, X: np.ndarray) -> np.ndarray:
        return softmax(X @ self.W.T + self.b)

    def get_state(self) -> dict[str, np.ndarray]:
        return {"W": self.W, "b": self.b}

    def set_state(self, state: dict[str, np.ndarray]) -> None:
        self.W, self.b = state["W"], state["b"]
