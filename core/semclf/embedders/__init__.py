from __future__ import annotations

from ..schema import EmbedderConfig
from .base import Embedder, l2_normalize
from .cache import CachedEmbedder
from .hashing import HashingEmbedder
from .local import DEFAULT_LOCAL_MODEL, FastEmbedEmbedder


def make_embedder(config: EmbedderConfig, api_key: str | None = None) -> Embedder:
    """Build an embedder from config. ``api_key`` is only used for API embedders."""
    if config.kind == "local":
        return FastEmbedEmbedder(config.model)
    if config.kind == "hashing":
        dim = int(config.model) if config.model.isdigit() else 512
        return HashingEmbedder(dim)
    if config.kind == "openai":
        from .openai_api import OpenAIEmbedder

        return OpenAIEmbedder(config.model, api_key=api_key)
    raise ValueError(f"unknown embedder kind {config.kind!r}")


__all__ = [
    "DEFAULT_LOCAL_MODEL",
    "CachedEmbedder",
    "Embedder",
    "FastEmbedEmbedder",
    "HashingEmbedder",
    "l2_normalize",
    "make_embedder",
]
