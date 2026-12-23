from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Sequence

import numpy as np


def l2_normalize(x: np.ndarray) -> np.ndarray:
    x = np.asarray(x, dtype=np.float32)
    norms = np.linalg.norm(x, axis=1, keepdims=True)
    return x / np.maximum(norms, 1e-12)


class Embedder(ABC):
    """Turns texts into L2-normalized float32 vectors of shape (n, dim)."""

    #: Identifies the embedding space. Saved classifiers record it so they are never
    #: used with vectors from a different model.
    name: str

    @abstractmethod
    def _embed(self, texts: list[str]) -> np.ndarray: ...

    def embed(self, texts: Sequence[str]) -> np.ndarray:
        texts = list(texts)
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        return l2_normalize(self._embed(texts))

    @property
    def dim(self) -> int:
        return int(self.embed(["dimension probe"]).shape[1])
