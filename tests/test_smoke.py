from fastapi.testclient import TestClient

import semclf
from app.main import app


def test_core_importable():
    assert semclf.__version__


def test_health():
    r = TestClient(app).get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
