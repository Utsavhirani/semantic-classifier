"""Shared server state: embedder pool and trained-model cache.

The server keeps no data. Clients send the whole project with each request. To keep
that fast, two in-memory LRU caches sit behind the API:

- **EmbedderPool**: one ``CachedEmbedder`` per embedding model, so a text is embedded
  once no matter how often it is sent.
- **ModelCache**: trained classifiers keyed by a hash of everything that affects
  training. Thresholds are excluded, so moving a threshold never retrains.

Losing either cache (restart, eviction) costs time, not correctness.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass

from semclf import (
    CachedEmbedder,
    Embedder,
    EmbedderConfig,
    Example,
    HierarchicalClassifier,
    Project,
    make_embedder,
)
from semclf.data import stratified_split

from .config import Settings


class ApiError(Exception):
    def __init__(self, status: int, message: str, problems: list[str] | None = None):
        self.status = status
        self.message = message
        self.problems = problems or []
        super().__init__(message)


class EmbedderPool:
    def __init__(self, settings: Settings):
        self.settings = settings
        self._pool: dict[tuple[str, ...], CachedEmbedder] = {}
        self._lock = threading.Lock()

    def get(self, config: EmbedderConfig, api_key: str | None = None) -> Embedder:
        if config.kind == "local" and config.model not in self.settings.local_models:
            raise ApiError(
                400,
                f"local model {config.model!r} is not enabled on this server",
                [f"available: {', '.join(self.settings.local_models)}"],
            )
        if config.kind == "openai":
            if not self.settings.allow_api_embedders:
                raise ApiError(400, "API embedders are disabled on this server")
            if not api_key:
                raise ApiError(400, "API embeddings need an X-Embedder-Key header")
            # Key the pool by a hash so the raw key is never used as a dict key or logged.
            key = ("openai", config.model, hashlib.sha256(api_key.encode()).hexdigest())
        else:
            key = (config.kind, config.model)

        with self._lock:
            if key not in self._pool:
                try:
                    inner = make_embedder(config, api_key=api_key)
                except ImportError as e:
                    raise ApiError(400, str(e)) from e
                self._pool[key] = CachedEmbedder(
                    inner, max_items=self.settings.max_cached_embeddings
                )
            return self._pool[key]


@dataclass
class TrainResult:
    clf: HierarchicalClassifier
    model_id: str
    cached: bool
    train_ms: float


def model_key(project: Project) -> str:
    """Hash of everything that changes the trained model. Thresholds are excluded."""
    payload = {
        "embedder": project.embedder.model_dump(),
        "nodes": sorted(
            (n.model_dump(exclude={"threshold"}) for n in project.nodes),
            key=lambda n: n["path"],
        ),
        "examples": [[e.text, e.path] for e in project.examples],
    }
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode()
    return hashlib.sha256(raw).hexdigest()[:16]


class ModelCache:
    def __init__(self, max_models: int):
        self.max_models = max_models
        self._models: OrderedDict[str, HierarchicalClassifier] = OrderedDict()
        self._lock = threading.Lock()
        self._key_locks: dict[str, threading.Lock] = {}

    def __len__(self) -> int:
        return len(self._models)

    def get_or_train(self, project: Project, embedder: Embedder) -> TrainResult:
        from semclf import TrainingError

        key = model_key(project)
        with self._lock:
            if key in self._models:
                self._models.move_to_end(key)
                return TrainResult(self._models[key], key, True, 0.0)
            key_lock = self._key_locks.setdefault(key, threading.Lock())

        # One training per key at a time; concurrent requests for the same project wait.
        with key_lock:
            with self._lock:
                if key in self._models:
                    return TrainResult(self._models[key], key, True, 0.0)
            start = time.perf_counter()
            try:
                clf = HierarchicalClassifier.train(project, embedder)
            except TrainingError as e:
                raise ApiError(422, "cannot train this project", e.problems) from e
            train_ms = (time.perf_counter() - start) * 1000
            with self._lock:
                self._models[key] = clf
                while len(self._models) > self.max_models:
                    old, _ = self._models.popitem(last=False)
                    self._key_locks.pop(old, None)
            return TrainResult(clf, key, False, train_ms)


def project_thresholds(project: Project, overrides: dict[str, float] | None) -> dict[str, float]:
    """The project's node thresholds, with request overrides on top."""
    thresholds = {n.id: n.threshold for n in project.nodes}
    for nid, value in (overrides or {}).items():
        if nid not in thresholds:
            raise ApiError(400, f"unknown node {nid!r} in thresholds")
        if not 0.0 <= value <= 1.0:
            raise ApiError(400, f"threshold for {nid!r} must be between 0 and 1")
        thresholds[nid] = value
    return thresholds


def resolve_test_set(
    project: Project,
    test_set: list[Example] | None,
    split_fraction: float,
    seed: int,
) -> tuple[Project, list[Example], str]:
    """Return (project to train on, test examples, where the test set came from)."""
    if test_set:
        _validate_paths(project, test_set)
        return project, test_set, "request"
    if project.test_set:
        return project, project.test_set, "project"
    train, test = stratified_split(project.examples, split_fraction, seed)
    if not test:
        raise ApiError(422, "not enough examples to hold out a test set")
    return project.model_copy(update={"examples": train}), test, "split"


def _validate_paths(project: Project, examples: list[Example]) -> None:
    problems = [
        f"{ex.text[:40]!r}: {problem}"
        for ex in examples
        if (problem := project.path_problem(ex.path))
    ]
    if problems:
        raise ApiError(422, "invalid test set", problems[:20])
