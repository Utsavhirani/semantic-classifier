from __future__ import annotations

from typing import Any

from .base import Method, softmax
from .centroid import CentroidMethod
from .knn import KNNMethod
from .logreg import LogRegMethod

METHODS: dict[str, type[Method]] = {m.name: m for m in (CentroidMethod, KNNMethod, LogRegMethod)}


def make_method(name: str, n_labels: int, params: dict[str, Any] | None = None) -> Method:
    try:
        cls = METHODS[name]
    except KeyError:
        raise ValueError(f"unknown method {name!r}; choose from {sorted(METHODS)}") from None
    return cls(n_labels, **(params or {}))


__all__ = [
    "METHODS",
    "CentroidMethod",
    "KNNMethod",
    "LogRegMethod",
    "Method",
    "make_method",
    "softmax",
]
