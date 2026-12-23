"""Runtime configuration, read from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

REPO_SAMPLE_DIR = Path(__file__).resolve().parents[2] / "data" / "support_bot"


def _env_list(name: str, default: str) -> tuple[str, ...]:
    return tuple(x.strip() for x in os.environ.get(name, default).split(",") if x.strip())


@dataclass(frozen=True)
class Settings:
    #: default local embedding model
    embed_model: str = "BAAI/bge-small-en-v1.5"
    #: local models a request may use; others are rejected (no surprise downloads)
    local_models: tuple[str, ...] = ("BAAI/bge-small-en-v1.5",)
    #: allow bring-your-own-key API embedders (key sent per request, never stored)
    allow_api_embedders: bool = True
    #: built React app to serve at / (Docker); None in dev mode
    static_dir: Path | None = None
    #: starter project served by /api/sample-project
    sample_dir: Path | None = field(default=REPO_SAMPLE_DIR)
    #: trained classifiers kept in memory (LRU)
    max_models: int = 16
    #: embeddings kept in memory per embedder (LRU)
    max_cached_embeddings: int = 100_000
    #: load the default model at startup so the first request is fast
    preload: bool = False


def get_settings() -> Settings:
    embed_model = os.environ.get("SEMCLF_EMBED_MODEL", Settings.embed_model)
    static = os.environ.get("SEMCLF_STATIC_DIR")
    sample = os.environ.get("SEMCLF_SAMPLE_DIR")
    return Settings(
        embed_model=embed_model,
        local_models=_env_list("SEMCLF_LOCAL_MODELS", embed_model),
        allow_api_embedders=os.environ.get("SEMCLF_ALLOW_API_EMBEDDERS", "1") == "1",
        static_dir=Path(static) if static else None,
        sample_dir=Path(sample) if sample else REPO_SAMPLE_DIR,
        max_models=int(os.environ.get("SEMCLF_MAX_MODELS", "16")),
        max_cached_embeddings=int(os.environ.get("SEMCLF_MAX_CACHED_EMBEDDINGS", "100000")),
        preload=os.environ.get("SEMCLF_PRELOAD", "0") == "1",
    )
