"""Local embeddings via fastembed (ONNX Runtime, CPU, no PyTorch)."""

from __future__ import annotations

import os
import threading

import numpy as np

from .base import Embedder

DEFAULT_LOCAL_MODEL = "BAAI/bge-small-en-v1.5"


class FastEmbedEmbedder(Embedder):
    def __init__(self, model: str = DEFAULT_LOCAL_MODEL, cache_dir: str | None = None):
        self.model = model
        self.name = f"local:{model}"
        self._cache_dir = cache_dir or os.environ.get("FASTEMBED_CACHE_PATH")
        self._engine = None
        self._lock = threading.Lock()
        self._dim: int | None = None

    def _load(self):
        if self._engine is None:
            with self._lock:
                if self._engine is None:
                    from fastembed import TextEmbedding  # heavy import, keep lazy

                    self._engine = TextEmbedding(model_name=self.model, cache_dir=self._cache_dir)
        return self._engine

    def _embed(self, texts: list[str]) -> np.ndarray:
        vectors = np.asarray(list(self._load().embed(texts)), dtype=np.float32)
        self._dim = int(vectors.shape[1])
        return vectors

    @property
    def dim(self) -> int:
        if self._dim is None:
            self._embed(["dimension probe"])
        return self._dim  # type: ignore[return-value]
