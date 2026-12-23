from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, ClassVar

import numpy as np


def softmax(z: np.ndarray, temperature: float = 1.0) -> np.ndarray:
    z = np.asarray(z, dtype=np.float64) / temperature
    z = z - z.max(axis=1, keepdims=True)
    e = np.exp(z)
    return e / e.sum(axis=1, keepdims=True)


class Method(ABC):
    """A classification method for one block.

    Inputs are L2-normalized embeddings; ``y`` holds label indices ``0..n_labels-1``.
    ``predict_proba`` returns an (n, n_labels) matrix whose rows sum to 1.
    """

    name: ClassVar[str]
    #: Hyperparameters and their defaults. Unknown keys are rejected.
    defaults: ClassVar[dict[str, Any]] = {}

    def __init__(self, n_labels: int, **params: Any):
        unknown = set(params) - set(self.defaults)
        if unknown:
            raise ValueError(f"{self.name}: unknown params {sorted(unknown)}")
        self.n_labels = n_labels
        self.params = {**self.defaults, **params}

    @abstractmethod
    def fit(self, X: np.ndarray, y: np.ndarray) -> None: ...

    @abstractmethod
    def predict_proba(self, X: np.ndarray) -> np.ndarray: ...

    @abstractmethod
    def get_state(self) -> dict[str, np.ndarray]:
        """Learned arrays, for saving. Hyperparameters live in ``params``."""

    @abstractmethod
    def set_state(self, state: dict[str, np.ndarray]) -> None: ...
