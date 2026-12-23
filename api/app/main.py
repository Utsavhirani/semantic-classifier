"""FastAPI entry point.

- API routes live under /api.
- If SEMCLF_STATIC_DIR points to the built React app (as in the Docker image),
  it is served at / with an SPA fallback to index.html. In dev mode the Vite
  dev server serves the UI instead and proxies /api here.
"""

from pathlib import Path

from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.responses import FileResponse

import semclf

from .config import get_settings

settings = get_settings()

app = FastAPI(title="Semantic Classifier Workbench", version=semclf.__version__)

api = APIRouter(prefix="/api")


@api.get("/health")
def health() -> dict:
    return {"status": "ok", "version": semclf.__version__, "embed_model": settings.embed_model}


app.include_router(api)


if settings.static_dir and settings.static_dir.is_dir():
    static_root = settings.static_dir.resolve()
    index_file = static_root / "index.html"

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        if path.startswith("api/"):
            raise HTTPException(status_code=404)
        candidate = (static_root / path).resolve()
        # Serve real files (JS/CSS/assets); stay inside static_root.
        if path and candidate.is_file() and Path(candidate).is_relative_to(static_root):
            return FileResponse(candidate)
        # Everything else is a client-side route.
        return FileResponse(index_file)
