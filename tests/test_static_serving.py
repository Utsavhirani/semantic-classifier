"""Production mode: FastAPI serves the built UI from SEMCLF_STATIC_DIR (as in Docker)."""

import importlib

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path, monkeypatch):
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<html>INDEX</html>")
    (static / "assets" / "app.js").write_text("console.log('app')")
    (tmp_path / "secret.txt").write_text("SECRET")

    monkeypatch.setenv("SEMCLF_STATIC_DIR", str(static))
    import app.main

    reloaded = importlib.reload(app.main)
    yield TestClient(reloaded.app)

    monkeypatch.delenv("SEMCLF_STATIC_DIR")
    importlib.reload(app.main)


def test_root_serves_index(client):
    r = client.get("/")
    assert r.status_code == 200 and "INDEX" in r.text


def test_client_route_falls_back_to_index(client):
    r = client.get("/evals/run/3")
    assert r.status_code == 200 and "INDEX" in r.text


def test_asset_served(client):
    r = client.get("/assets/app.js")
    assert r.status_code == 200 and "console.log" in r.text


def test_api_still_works(client):
    assert client.get("/api/health").json()["status"] == "ok"


def test_unknown_api_path_is_404_not_index(client):
    assert client.get("/api/does-not-exist").status_code == 404


def test_path_traversal_blocked(client):
    r = client.get("/..%2Fsecret.txt")
    assert "SECRET" not in r.text
