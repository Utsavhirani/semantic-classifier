"""Deterministic, dependency-free embedder.

Hashes word unigrams/bigrams and character trigrams into a fixed-size signed vector.
It is lexical, not semantic, so it is only a baseline and an offline/test embedder,
but it needs no model download and gives identical output on every machine.
"""

from __future__ import annotations

import hashlib
import re

import numpy as np

from .base import Embedder

_TOKEN = re.compile(r"[a-z0-9']+")


def _bucket(feature: str, dim: int) -> tuple[int, float]:
    h = int.from_bytes(hashlib.blake2b(feature.encode(), digest_size=8).digest(), "little")
    return h % dim, (1.0 if (h >> 63) & 1 else -1.0)


class HashingEmbedder(Embedder):
    def __init__(self, dim: int = 512):
        self._dim = dim
        self.name = f"hashing:{dim}"

    @property
    def dim(self) -> int:
        return self._dim

    def _features(self, text: str) -> list[tuple[str, float]]:
        words = _TOKEN.findall(text.lower())
        feats = [(f"w:{w}", 1.0) for w in words]
        feats += [(f"b:{a} {b}", 0.7) for a, b in zip(words, words[1:], strict=False)]
        for w in words:
            padded = f"#{w}#"
            feats += [(f"c:{padded[i : i + 3]}", 0.3) for i in range(len(padded) - 2)]
        return feats

    def _embed(self, texts: list[str]) -> np.ndarray:
        out = np.zeros((len(texts), self._dim), dtype=np.float32)
        for row, text in enumerate(texts):
            for feat, weight in self._features(text):
                idx, sign = _bucket(feat, self._dim)
                out[row, idx] += sign * weight
            if not out[row].any():
                out[row, 0] = 1.0  # empty/no-token text: avoid a zero vector
        return out
