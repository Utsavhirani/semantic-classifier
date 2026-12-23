"""OpenAI-compatible embeddings API (bring your own key).

Requires ``pip install semclf[openai]``.
"""

from __future__ import annotations

import numpy as np

from .base import Embedder

BATCH = 256


class OpenAIEmbedder(Embedder):
    def __init__(self, model: str = "text-embedding-3-small", api_key: str | None = None):
        if not api_key:
            raise ValueError("OpenAIEmbedder needs an api_key")
        try:
            from openai import OpenAI
        except ImportError as e:  # pragma: no cover - optional dependency
            raise ImportError("install semclf[openai] to use API embeddings") from e
        self.model = model
        self.name = f"openai:{model}"
        self._client = OpenAI(api_key=api_key)

    def _embed(self, texts: list[str]) -> np.ndarray:
        rows: list[list[float]] = []
        for start in range(0, len(texts), BATCH):
            resp = self._client.embeddings.create(
                model=self.model, input=texts[start : start + BATCH]
            )
            rows.extend(item.embedding for item in sorted(resp.data, key=lambda d: d.index))
        return np.asarray(rows, dtype=np.float32)
