"""Save/load a trained classifier as a ``.semclf`` file.

A ``.semclf`` file is a zip archive with:

- ``manifest.json``: tree config, thresholds, training texts, embedder identity
- ``arrays.npz``: training embeddings, label ids and learned method weights

No pickle is used, so loading a file never executes code from it.
"""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

import numpy as np

from . import __version__
from .block import ClassifierBlock
from .embedders import Embedder, make_embedder
from .methods import make_method
from .schema import EmbedderConfig, NodeConfig
from .tree import HierarchicalClassifier

FORMAT_VERSION = 1


def to_bytes(clf: HierarchicalClassifier) -> bytes:
    arrays: dict[str, np.ndarray] = {}
    nodes = []
    for i, (nid, block) in enumerate(clf.blocks.items()):
        config = block.config.model_copy(update={"threshold": clf.thresholds[nid]})
        state = block.method.get_state()
        arrays[f"n{i}_X"] = block.X
        arrays[f"n{i}_y"] = block.y
        for key, value in state.items():
            arrays[f"n{i}_m_{key}"] = value
        nodes.append(
            {"config": config.model_dump(), "texts": block.texts, "state_keys": sorted(state)}
        )

    manifest = {
        "format_version": FORMAT_VERSION,
        "semclf_version": __version__,
        "name": clf.name,
        "embedder": clf.embedder_config.model_dump(),
        "embedder_name": clf.embedder.name if clf.embedder else None,
        "nodes": nodes,
    }
    npz = io.BytesIO()
    np.savez_compressed(npz, **arrays)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest))
        zf.writestr("arrays.npz", npz.getvalue())
    return out.getvalue()


def from_bytes(
    data: bytes, embedder: Embedder | None = None, api_key: str | None = None
) -> HierarchicalClassifier:
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        manifest = json.loads(zf.read("manifest.json"))
        arrays = np.load(io.BytesIO(zf.read("arrays.npz")), allow_pickle=False)

        if manifest.get("format_version") != FORMAT_VERSION:
            raise ValueError(f"unsupported .semclf format {manifest.get('format_version')}")

        embedder_config = EmbedderConfig(**manifest["embedder"])
        if embedder is None:
            embedder = make_embedder(embedder_config, api_key=api_key)
        expected = manifest.get("embedder_name")
        if expected and embedder.name != expected:
            raise ValueError(
                f"classifier was trained with embedder {expected!r}, got {embedder.name!r}"
            )

        blocks: dict[str, ClassifierBlock] = {}
        for i, node in enumerate(manifest["nodes"]):
            config = NodeConfig(**node["config"])
            method = make_method(config.method, len(config.labels), config.params)
            method.set_state({k: arrays[f"n{i}_m_{k}"] for k in node["state_keys"]})
            blocks[config.id] = ClassifierBlock(
                config, method, arrays[f"n{i}_X"], arrays[f"n{i}_y"], node["texts"]
            )
    return HierarchicalClassifier(manifest["name"], embedder_config, blocks, embedder)


def save(clf: HierarchicalClassifier, path: str | Path) -> Path:
    path = Path(path)
    path.write_bytes(to_bytes(clf))
    return path


def load(
    path: str | Path, embedder: Embedder | None = None, api_key: str | None = None
) -> HierarchicalClassifier:
    return from_bytes(Path(path).read_bytes(), embedder=embedder, api_key=api_key)
