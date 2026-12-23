"""HTTP endpoints under /api."""

from __future__ import annotations

import re

from fastapi import APIRouter, Header, Request
from fastapi.responses import Response

import semclf
from semclf import evaluate, threshold_sweep, tune_threshold
from semclf.data import load_project_dir, stratified_split
from semclf.io import to_bytes
from semclf.tree import HierarchicalClassifier

from .schemas import (
    EmbedderInfo,
    EvaluateRequest,
    EvaluateResponse,
    ExportRequest,
    PredictRequest,
    PredictResponse,
    SweepRequest,
    SweepResponse,
    TrainRequest,
    TrainResponse,
    TuneRequest,
    TuneResponse,
)
from .services import ApiError, TrainResult, project_thresholds, resolve_test_set

router = APIRouter(prefix="/api")

KeyHeader = Header(default=None, alias="X-Embedder-Key")


def _state(request: Request):
    return request.app.state


def _train(request: Request, project: semclf.Project, api_key: str | None) -> TrainResult:
    state = _state(request)
    embedder = state.embedders.get(project.embedder, api_key)
    return state.models.get_or_train(project, embedder)


@router.get("/health")
def health(request: Request) -> dict:
    s = _state(request)
    return {
        "status": "ok",
        "version": semclf.__version__,
        "embed_model": s.settings.embed_model,
        "models_cached": len(s.models),
    }


@router.get("/embedders", response_model=list[EmbedderInfo])
def embedders(request: Request) -> list[EmbedderInfo]:
    settings = _state(request).settings
    out = [
        EmbedderInfo(kind="local", model=m, description="Local ONNX model (fastembed), CPU")
        for m in settings.local_models
    ]
    out.append(
        EmbedderInfo(
            kind="hashing",
            model="512",
            description="Lexical hashing baseline: no model, matches words not meaning",
        )
    )
    if settings.allow_api_embedders:
        out.append(
            EmbedderInfo(
                kind="openai",
                model="text-embedding-3-small",
                description="OpenAI embeddings API (bring your own key)",
                needs_key=True,
            )
        )
    return out


@router.get("/sample-project", response_model=semclf.Project)
def sample_project(request: Request) -> semclf.Project:
    folder = _state(request).settings.sample_dir
    if not folder or not (folder / "tree.json").exists():
        raise ApiError(404, "no sample project on this server")
    return load_project_dir(folder)


@router.post("/train", response_model=TrainResponse)
def train(req: TrainRequest, request: Request, api_key: str | None = KeyHeader):
    result = _train(request, req.project, api_key)
    return TrainResponse(
        model_id=result.model_id,
        cached=result.cached,
        train_ms=result.train_ms,
        embedder=result.clf.embedder.name if result.clf.embedder else "",
        summary=result.clf.summary(),
    )


@router.post("/predict", response_model=PredictResponse)
def predict(req: PredictRequest, request: Request, api_key: str | None = KeyHeader):
    result = _train(request, req.project, api_key)
    thresholds = project_thresholds(req.project, req.thresholds)
    prediction = result.clf.predict(req.text, thresholds=thresholds, neighbors=req.neighbors)
    return PredictResponse(model_id=result.model_id, prediction=prediction)


@router.post("/evaluate", response_model=EvaluateResponse)
def evaluate_project(req: EvaluateRequest, request: Request, api_key: str | None = KeyHeader):
    train_project, test, source = resolve_test_set(
        req.project, req.test_set, req.split_fraction, req.seed
    )
    result = _train(request, train_project, api_key)
    report = evaluate(
        result.clf,
        test,
        thresholds=project_thresholds(req.project, req.thresholds),
        cost_per_call=req.cost_per_call,
        latency_samples=req.latency_samples,
    )
    return EvaluateResponse(model_id=result.model_id, test_source=source, report=report)


@router.post("/sweep", response_model=SweepResponse)
def sweep(req: SweepRequest, request: Request, api_key: str | None = KeyHeader):
    train_project, test, source = resolve_test_set(
        req.project, req.test_set, req.split_fraction, req.seed
    )
    thresholds = project_thresholds(req.project, req.thresholds)
    if req.node is not None and req.node not in thresholds:
        raise ApiError(400, f"unknown node {req.node!r}")
    if req.grid and any(not 0 <= t <= 1 for t in req.grid):
        raise ApiError(400, "grid values must be between 0 and 1")
    result = _train(request, train_project, api_key)
    points = threshold_sweep(result.clf, test, node=req.node, grid=req.grid, thresholds=thresholds)
    return SweepResponse(model_id=result.model_id, test_source=source, node=req.node, points=points)


@router.post("/tune", response_model=TuneResponse)
def tune(req: TuneRequest, request: Request, api_key: str | None = KeyHeader):
    """Recommend a threshold using a validation split of the *training* examples."""
    if req.node is not None and req.node not in {n.id for n in req.project.nodes}:
        raise ApiError(400, f"unknown node {req.node!r}")
    fit, val = stratified_split(req.project.examples, req.validation_fraction, req.seed)
    if not val:
        raise ApiError(422, "not enough examples for a validation split")
    result = _train(request, req.project.model_copy(update={"examples": fit}), api_key)
    if req.node is not None:
        # Other nodes keep their project thresholds while this one is tuned.
        result.clf = _with_thresholds(result.clf, project_thresholds(req.project, None))
    best = tune_threshold(result.clf, val, target_accuracy=req.target_accuracy, node=req.node)
    return TuneResponse(
        node=req.node,
        threshold=best.threshold,
        target_accuracy=req.target_accuracy,
        reached_target=(best.accuracy_on_handled or 0) >= req.target_accuracy,
        validation_size=len(val),
        validation=best,
    )


@router.post("/export")
def export(req: ExportRequest, request: Request, api_key: str | None = KeyHeader):
    result = _train(request, req.project, api_key)
    clf = _with_thresholds(result.clf, project_thresholds(req.project, req.thresholds))
    name = re.sub(r"[^A-Za-z0-9_.-]+", "_", req.project.name).strip("_") or "classifier"
    return Response(
        content=to_bytes(clf),
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{name}.semclf"'},
    )


def _with_thresholds(
    clf: HierarchicalClassifier, thresholds: dict[str, float]
) -> HierarchicalClassifier:
    """A view of a cached classifier with different thresholds (the cache is never mutated)."""
    view = HierarchicalClassifier(clf.name, clf.embedder_config, clf.blocks, clf.embedder)
    view.thresholds = dict(thresholds)
    return view
