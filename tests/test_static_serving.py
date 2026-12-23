"""Production mode: FastAPI serves the built UI from the static dir (as in Docker)."""

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture
def client(tmp_path):
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<html>INDEX</html>")
    (static / "assets" / "app.js").write_text("console.log('app')")
    (tmp_path / "secret.txt").write_text("SECRET")
    return TestClient(create_app(Settings(static_dir=static)))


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


def test_no_static_dir_means_api_only(tmp_path):
    c = TestClient(create_app(Settings(static_dir=None)))
    assert c.get("/").status_code == 404
    assert c.get("/api/health").status_code == 200
