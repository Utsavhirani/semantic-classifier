"""Configuration models: embedder, tree nodes, examples, project.

A tree node is identified by its *label path*: the root is ``[]``, the block that
refines ``significant`` is ``["significant"]``, and so on. An example carries the
full label path down to a leaf, e.g. ``["significant", "billing", "double_charge"]``.
Each block's training data is derived from those paths.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

ROOT_ID = "root"
PATH_SEP = "/"

MethodName = Literal["centroid", "knn", "logreg"]
ConfidenceMode = Literal["prob", "margin"]


def node_id(path: list[str] | tuple[str, ...]) -> str:
    """Stable string id for a node path: ``root`` or ``significant/billing``."""
    return PATH_SEP.join(path) if path else ROOT_ID


class EmbedderConfig(BaseModel):
    kind: Literal["local", "openai", "hashing"] = "local"
    model: str = "BAAI/bge-small-en-v1.5"


class NodeConfig(BaseModel):
    """One classifier block in the tree."""

    path: list[str] = Field(default_factory=list)
    labels: list[str] = Field(min_length=2)
    method: MethodName = "centroid"
    threshold: float = Field(default=0.5, ge=0.0, le=1.0)
    confidence: ConfidenceMode = "prob"
    params: dict[str, Any] = Field(default_factory=dict)

    @field_validator("labels")
    @classmethod
    def _check_labels(cls, labels: list[str]) -> list[str]:
        if len(set(labels)) != len(labels):
            raise ValueError(f"duplicate labels: {labels}")
        for label in labels:
            if not label.strip():
                raise ValueError("labels must be non-empty")
            if PATH_SEP in label:
                raise ValueError(f"label {label!r} must not contain {PATH_SEP!r}")
        return labels

    @property
    def id(self) -> str:
        return node_id(self.path)


class Example(BaseModel):
    text: str = Field(min_length=1)
    path: list[str] = Field(min_length=1)
    #: Optional labels for slicing evals, e.g. ["hard", "typo"]. Not used for training.
    tags: list[str] = Field(default_factory=list)


class Project(BaseModel):
    """Everything needed to train a classifier tree."""

    name: str = "untitled"
    embedder: EmbedderConfig = Field(default_factory=EmbedderConfig)
    nodes: list[NodeConfig]
    examples: list[Example] = Field(default_factory=list)
    test_set: list[Example] = Field(default_factory=list)

    @model_validator(mode="after")
    def _check_tree(self) -> Project:
        by_path: dict[tuple[str, ...], NodeConfig] = {}
        for node in self.nodes:
            key = tuple(node.path)
            if key in by_path:
                raise ValueError(f"duplicate node {node.id!r}")
            by_path[key] = node

        if () not in by_path:
            raise ValueError("tree needs a root node (path [])")
        if ROOT_ID in by_path[()].labels:
            raise ValueError(f"top-level label must not be named {ROOT_ID!r}")

        for key, node in by_path.items():
            if not key:
                continue
            parent = by_path.get(key[:-1])
            if parent is None:
                raise ValueError(f"node {node.id!r} has no parent node {node_id(key[:-1])!r}")
            if key[-1] not in parent.labels:
                raise ValueError(
                    f"node {node.id!r}: {key[-1]!r} is not a label of parent {parent.id!r}"
                )

        for field_name in ("examples", "test_set"):
            for i, ex in enumerate(getattr(self, field_name)):
                problem = self.path_problem(ex.path)
                if problem:
                    raise ValueError(f"{field_name}[{i}] ({ex.text[:40]!r}): {problem}")
        return self

    # ---- tree helpers -------------------------------------------------------

    def node_map(self) -> dict[tuple[str, ...], NodeConfig]:
        return {tuple(n.path): n for n in self.nodes}

    def path_problem(self, path: list[str]) -> str | None:
        """Return why ``path`` is not a valid root-to-leaf path, or None if it is."""
        nodes = self.node_map()
        node = nodes.get(())
        for i, label in enumerate(path):
            if node is None:
                return f"path continues past leaf {node_id(path[:i])!r}"
            if label not in node.labels:
                return (
                    f"{label!r} is not a label of node {node.id!r} (expected one of {node.labels})"
                )
            node = nodes.get(tuple(path[: i + 1]))
        if node is not None:
            return f"path stops at node {node.id!r}; add one of {node.labels}"
        return None

    def leaf_paths(self) -> list[list[str]]:
        """All root-to-leaf label paths in tree order."""
        nodes = self.node_map()
        out: list[list[str]] = []

        def walk(prefix: list[str]) -> None:
            for label in nodes[tuple(prefix)].labels:
                path = [*prefix, label]
                if tuple(path) in nodes:
                    walk(path)
                else:
                    out.append(path)

        walk([])
        return out
