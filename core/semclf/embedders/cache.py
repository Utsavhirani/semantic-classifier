"""In-memory LRU cache around any embedder, keyed by text hash."""

from __future__ import annotations

import hashlib
import threading
from collections import OrderedDict

import numpy as np

from .base import Embedder


class CachedEmbedder(Embedder):
    def __init__(self, inner: Embedder, max_items: int = 50_000):
        self.inner = inner
        self.name = inner.name
        self.max_items = max_items
        self._store: OrderedDict[str, np.ndarray] = OrderedDict()
        self._lock = threading.Lock()
        self.hits = 0
        self.misses = 0

    @property
    def dim(self) -> int:
        return self.inner.dim

    @staticmethod
    def _key(text: str) -> str:
        return hashlib.sha1(text.encode()).hexdigest()

    def _embed(self, texts: list[str]) -> np.ndarray:
        keys = [self._key(t) for t in texts]
        with self._lock:
            found = {k: self._store[k] for k in keys if k in self._store}
            for k in found:
                self._store.move_to_end(k)

        missing: dict[str, str] = {}
        for k, t in zip(keys, texts, strict=True):
            if k not in found:
                missing.setdefault(k, t)

        if missing:
            vectors = self.inner.embed(list(missing.values()))
            new = dict(zip(missing.keys(), vectors, strict=True))
            with self._lock:
                for k, v in new.items():
                    self._store[k] = v
                    self._store.move_to_end(k)
                while len(self._store) > self.max_items:
                    self._store.popitem(last=False)
            found.update(new)

        self.hits += len(texts) - len(missing)
        self.misses += len(missing)
        return np.stack([found[k] for k in keys])

    def __len__(self) -> int:
        return len(self._store)
