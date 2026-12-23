"""Request and response models for the HTTP API."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from semclf import EvalReport, Example, Prediction, Project, SweepPoint

MAX_EXAMPLES = 20_000
MAX_TEXT_CHARS = 1_000
MAX_NODES = 200

TestSource = Literal["request", "project", "split"]


class ProjectRequest(BaseModel):
    project: Project

    @model_validator(mode="after")
    def _limits(self) -> ProjectRequest:
        p = self.project
        extra = getattr(self, "test_set", None) or []
        if len(p.examples) + len(p.test_set) + len(extra) > MAX_EXAMPLES:
            raise ValueError(f"too many examples (max {MAX_EXAMPLES})")
        if len(p.nodes) > MAX_NODES:
            raise ValueError(f"too many nodes (max {MAX_NODES})")
        for ex in [*p.examples, *p.test_set, *extra]:
            if len(ex.text) > MAX_TEXT_CHARS:
                raise ValueError(f"example longer than {MAX_TEXT_CHARS} chars: {ex.text[:40]!r}")
        return self


Thresholds = dict[str, float] | None


class TrainRequest(ProjectRequest):
    pass


class TrainResponse(BaseModel):
    model_id: str
    cached: bool
    train_ms: float
    embedder: str
    summary: dict[str, Any]


class PredictRequest(ProjectRequest):
    text: str = Field(min_length=1, max_length=MAX_TEXT_CHARS)
    #: per-node overrides on top of the project's node thresholds
    thresholds: Thresholds = None
    neighbors: int = Field(default=3, ge=0, le=10)


class PredictResponse(BaseModel):
    model_id: str
    prediction: Prediction


class EvalSource(ProjectRequest):
    """Where the test messages come from, in order of preference:

    1. ``test_set`` in the request
    2. the project's own ``test_set``
    3. a stratified split of the project's examples (the model trains on the rest)
    """

    test_set: list[Example] | None = None
    split_fraction: float = Field(default=0.2, gt=0, lt=1)
    seed: int = 42
    thresholds: Thresholds = None


class EvaluateRequest(EvalSource):
    cost_per_call: float = Field(default=0.0, ge=0)
    latency_samples: int = Field(default=0, ge=0, le=100)


class EvaluateResponse(BaseModel):
    model_id: str
    test_source: TestSource
    report: EvalReport


class SweepRequest(EvalSource):
    #: node to vary; None varies every node together
    node: str | None = None
    grid: list[float] | None = Field(default=None, max_length=201)


class SweepResponse(BaseModel):
    model_id: str
    test_source: TestSource
    node: str | None
    points: list[SweepPoint]


class TuneRequest(ProjectRequest):
    target_accuracy: float = Field(default=0.97, gt=0, le=1)
    node: str | None = None
    validation_fraction: float = Field(default=0.2, gt=0, lt=1)
    seed: int = 42


class TuneResponse(BaseModel):
    node: str | None
    threshold: float
    target_accuracy: float
    reached_target: bool
    validation_size: int
    validation: SweepPoint


class ExportRequest(ProjectRequest):
    thresholds: Thresholds = None


class EmbedderInfo(BaseModel):
    kind: Literal["local", "hashing", "openai"]
    model: str
    description: str
    needs_key: bool = False


class ErrorDetail(BaseModel):
    message: str
    problems: list[str] = []
