"""FastAPI entry point.

- API routes live under /api (see routes.py).
- If a static dir is configured (the Docker image sets SEMCLF_STATIC_DIR to the built
  React app), it is served at / with an SPA fallback to index.html. In dev mode the
  Vite dev server serves the UI instead and proxies /api here.
"""

from __future__ import annotations

import logging
import threading
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse

import semclf
from semclf import EmbedderConfig

from .config import Settings, get_settings
from .routes import router
from .services import ApiError, EmbedderPool, ModelCache

log = logging.getLogger("semclf.api")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if settings.preload:
            # Load the default model in the background so the first request is fast
            # without delaying startup (health checks pass immediately).
            def warm() -> None:
                try:
                    cfg = EmbedderConfig(kind="local", model=settings.embed_model)
                    app.state.embedders.get(cfg).embed(["warm-up"])
                    log.info("preloaded %s", settings.embed_model)
                except Exception:  # pragma: no cover - best effort
                    log.exception("model preload failed")

            threading.Thread(target=warm, daemon=True).start()
        yield

    app = FastAPI(
        title="Semantic Classifier Workbench",
        version=semclf.__version__,
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.embedders = EmbedderPool(settings)
    app.state.models = ModelCache(settings.max_models)

    @app.exception_handler(ApiError)
    async def api_error(_: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content={"detail": {"message": exc.message, "problems": exc.problems}},
        )

    @app.exception_handler(KeyError)
    async def key_error(_: Request, exc: KeyError) -> JSONResponse:
        return JSONResponse(
            status_code=400, content={"detail": {"message": str(exc), "problems": []}}
        )

    app.include_router(router)

    if settings.static_dir and settings.static_dir.is_dir():
        _mount_spa(app, settings.static_dir.resolve())
    return app


def _mount_spa(app: FastAPI, static_root: Path) -> None:
    index_file = static_root / "index.html"

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        if path.startswith("api/") or path == "api":
            raise HTTPException(status_code=404)
        candidate = (static_root / path).resolve()
        # Serve real files (JS/CSS/assets), but never anything outside static_root.
        if path and candidate.is_file() and candidate.is_relative_to(static_root):
            return FileResponse(candidate)
        # Everything else is a client-side route.
        return FileResponse(index_file)


app = create_app()
