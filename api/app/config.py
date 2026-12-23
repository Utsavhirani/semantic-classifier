"""Runtime configuration, read from environment variables."""

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    embed_model: str
    static_dir: Path | None


def get_settings() -> Settings:
    static = os.environ.get("SEMCLF_STATIC_DIR")
    return Settings(
        embed_model=os.environ.get("SEMCLF_EMBED_MODEL", "BAAI/bge-small-en-v1.5"),
        static_dir=Path(static) if static else None,
    )
