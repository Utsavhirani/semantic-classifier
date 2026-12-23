"""HTTP API tests. Projects use the hashing embedder, so no model download is needed."""

import pytest
from conftest import make_project
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from semclf import HierarchicalClassifier
from semclf.io import from_bytes

TEST_SET = [
    {"text": "hello good morning", "path": ["insignificant", "greeting"]},
    {"text": "thanks so much", "path": ["insignificant", "thanks"]},
    {"text": "charged twice on card", "path": ["significant", "billing", "double_charge"]},
    {"text": "invoice copy please", "path": ["significant", "billing", "invoice"]},
    {"text": "track my order", "path": ["significant", "order"]},
]


@pytest.fixture
def client():
    return TestClient(create_app(Settings(static_dir=None)))


@pytest.fixture
def project():
    return make_project().model_dump()


def zero_thresholds(project):
    for node in project["nodes"]:
        node["threshold"] = 0.0
    return project


# ---- info endpoints ---------------------------------------------------------------


def test_health(client):
    body = client.get("/api/health").json()
    assert body["status"] == "ok" and body["models_cached"] == 0


def test_embedders(client):
    kinds = {e["kind"] for e in client.get("/api/embedders").json()}
    assert kinds == {"local", "hashing", "openai"}


def test_embedders_without_api(client):
    c = TestClient(create_app(Settings(allow_api_embedders=False)))
    assert "openai" not in {e["kind"] for e in c.get("/api/embedders").json()}


def test_sample_project(client):
    p = client.get("/api/sample-project").json()
    assert p["name"] == "support-bot"
    assert len(p["examples"]) == 455 and len(p["test_set"]) == 185


def test_sample_project_missing(tmp_path):
    c = TestClient(create_app(Settings(sample_dir=tmp_path)))
    assert c.get("/api/sample-project").status_code == 404


# ---- train ---------------------------------------------------------------------------


def test_train_then_cache_hit(client, project):
    first = client.post("/api/train", json={"project": project}).json()
    assert first["cached"] is False and first["embedder"] == "hashing:512"
    assert first["summary"]["nodes"]["significant/billing"]["examples"] == {
        "double_charge": 5,
        "invoice": 5,
    }

    # Changing only thresholds must not retrain.
    project["nodes"][0]["threshold"] = 0.9
    second = client.post("/api/train", json={"project": project}).json()
    assert second["cached"] is True and second["model_id"] == first["model_id"]

    # Changing a training example must retrain.
    project["examples"][0]["text"] = "hey hey hey"
    third = client.post("/api/train", json={"project": project}).json()
    assert third["cached"] is False and third["model_id"] != first["model_id"]


def test_method_change_retrains(client, project):
    a = client.post("/api/train", json={"project": project}).json()["model_id"]
    project["nodes"][0]["method"] = "knn"
    b = client.post("/api/train", json={"project": project}).json()["model_id"]
    assert a != b


def test_train_error_lists_problems(client, project):
    project["examples"] = [e for e in project["examples"] if e["path"][-1] != "invoice"]
    r = client.post("/api/train", json={"project": project})
    assert r.status_code == 422
    detail = r.json()["detail"]
    assert detail["message"] == "cannot train this project"
    assert any("invoice" in p for p in detail["problems"])


def test_invalid_project_rejected(client, project):
    project["examples"].append({"text": "x", "path": ["significant"]})
    r = client.post("/api/train", json={"project": project})
    assert r.status_code == 422 and "stops at node" in r.text


def test_model_cache_evicts(project):
    c = TestClient(create_app(Settings(max_models=1)))
    c.post("/api/train", json={"project": project})
    project["examples"][0]["text"] = "hey hey hey"
    c.post("/api/train", json={"project": project})
    assert c.get("/api/health").json()["models_cached"] == 1


# ---- embedder guardrails ---------------------------------------------------------------


def test_unlisted_local_model_rejected(client, project):
    project["embedder"] = {"kind": "local", "model": "some/random-model"}
    r = client.post("/api/train", json={"project": project})
    assert r.status_code == 400 and "not enabled" in r.json()["detail"]["message"]


def test_api_embedder_needs_key(client, project):
    project["embedder"] = {"kind": "openai", "model": "text-embedding-3-small"}
    r = client.post("/api/train", json={"project": project})
    assert r.status_code == 400 and "X-Embedder-Key" in r.json()["detail"]["message"]


def test_api_embedder_disabled(project):
    c = TestClient(create_app(Settings(allow_api_embedders=False)))
    project["embedder"] = {"kind": "openai", "model": "text-embedding-3-small"}
    r = c.post("/api/train", json={"project": project}, headers={"X-Embedder-Key": "sk-x"})
    assert r.status_code == 400 and "disabled" in r.json()["detail"]["message"]


# ---- predict ---------------------------------------------------------------------------


def test_predict_full_path(client, project):
    zero_thresholds(project)
    r = client.post("/api/predict", json={"project": project, "text": "I was charged twice"})
    pred = r.json()["prediction"]
    assert pred["path"] == ["significant", "billing", "double_charge"]
    assert pred["escalated"] is False
    assert [s["node_id"] for s in pred["trace"]] == ["root", "significant", "significant/billing"]
    assert len(pred["trace"][0]["neighbors"]) == 3
    assert pred["latency_ms"] > 0


def test_predict_threshold_override_escalates(client, project):
    zero_thresholds(project)
    body = {"project": project, "text": "I was charged twice", "thresholds": {"significant": 1.0}}
    pred = client.post("/api/predict", json=body).json()["prediction"]
    assert pred["escalated"] and pred["escalated_at"] == "significant"
    assert pred["path"] == ["significant"]
    assert pred["trace"][-1]["escalated"] is True


def test_predict_uses_project_thresholds(client, project):
    project["nodes"][0]["threshold"] = 1.0  # root
    pred = client.post("/api/predict", json={"project": project, "text": "hello"}).json()
    assert pred["prediction"]["escalated_at"] == "root"


@pytest.mark.parametrize(
    "thresholds, fragment", [({"nope": 0.5}, "unknown node"), ({"root": 1.5}, "between 0 and 1")]
)
def test_predict_bad_thresholds(client, project, thresholds, fragment):
    body = {"project": project, "text": "hi", "thresholds": thresholds}
    r = client.post("/api/predict", json=body)
    assert r.status_code == 400 and fragment in r.json()["detail"]["message"]


def test_predict_text_limits(client, project):
    assert client.post("/api/predict", json={"project": project, "text": ""}).status_code == 422
    long = {"project": project, "text": "x" * 1001}
    assert client.post("/api/predict", json=long).status_code == 422


# ---- evaluate / sweep / tune -------------------------------------------------------------


def test_evaluate_with_request_test_set(client, project):
    body = {"project": project, "test_set": TEST_SET, "cost_per_call": 0.01, "latency_samples": 2}
    r = client.post("/api/evaluate", json=body).json()
    assert r["test_source"] == "request"
    rep = r["report"]
    e = rep["end_to_end"]
    assert e["n"] == 5 and e["correct"] + e["wrong"] + e["escalated"] == 5
    assert set(rep["per_node"]) >= {"root", "significant"}
    assert rep["latency"]["n"] == 2
    assert rep["cost"]["cost_per_call"] == 0.01


def test_evaluate_uses_project_test_set(client, project):
    project["test_set"] = TEST_SET
    r = client.post("/api/evaluate", json={"project": project}).json()
    assert r["test_source"] == "project" and r["report"]["n"] == 5


def test_evaluate_split_trains_on_the_rest(client, project):
    r = client.post("/api/evaluate", json={"project": project, "split_fraction": 0.2}).json()
    assert r["test_source"] == "split"
    assert r["report"]["n"] == 5  # one held out from each of the 5 leaves
    full = client.post("/api/train", json={"project": project}).json()
    assert full["model_id"] != r["model_id"]  # trained without the held-out examples


def test_evaluate_rejects_invalid_test_paths(client, project):
    bad = [{"text": "x", "path": ["significant", "refund"]}]
    r = client.post("/api/evaluate", json={"project": project, "test_set": bad})
    assert r.status_code == 422 and r.json()["detail"]["message"] == "invalid test set"


def test_sweep(client, project):
    body = {"project": project, "test_set": TEST_SET, "grid": [0.0, 0.5, 1.0]}
    r = client.post("/api/sweep", json=body).json()
    rates = [p["escalation_rate"] for p in r["points"]]
    assert rates == sorted(rates) and rates[0] == 0.0 and rates[-1] == 1.0


def test_sweep_single_node(client, project):
    zero_thresholds(project)
    body = {
        "project": project,
        "test_set": TEST_SET,
        "node": "significant/billing",
        "grid": [0.0, 1.0],
    }
    points = client.post("/api/sweep", json=body).json()["points"]
    assert points[0]["llm_calls"] == 0 and points[1]["llm_calls"] == 2


def test_sweep_bad_input(client, project):
    r = client.post("/api/sweep", json={"project": project, "node": "nope"})
    assert r.status_code == 400
    r = client.post("/api/sweep", json={"project": project, "grid": [2.0]})
    assert r.status_code == 400


def test_tune(client, project):
    body = {"project": project, "target_accuracy": 0.8}
    r = client.post("/api/tune", json=body).json()
    assert 0 <= r["threshold"] <= 1
    assert r["validation_size"] == 5
    if r["reached_target"]:
        assert r["validation"]["accuracy_on_handled"] >= 0.8


def test_tune_single_node(client, project):
    body = {"project": project, "node": "significant/billing", "target_accuracy": 0.5}
    r = client.post("/api/tune", json=body)
    assert r.status_code == 200 and r.json()["node"] == "significant/billing"


# ---- export ------------------------------------------------------------------------------


def test_export_roundtrip(client, project):
    zero_thresholds(project)
    r = client.post("/api/export", json={"project": project, "thresholds": {"root": 0.33}})
    assert r.status_code == 200
    assert r.headers["content-disposition"] == 'attachment; filename="fixture.semclf"'
    clf = from_bytes(r.content)
    assert isinstance(clf, HierarchicalClassifier)
    assert clf.thresholds["root"] == 0.33 and clf.thresholds["significant"] == 0.0
    assert clf.predict("I was charged twice").path == ["significant", "billing", "double_charge"]


def test_export_does_not_change_cached_thresholds(client, project):
    zero_thresholds(project)
    client.post("/api/export", json={"project": project, "thresholds": {"root": 1.0}})
    pred = client.post("/api/predict", json={"project": project, "text": "hello"}).json()
    assert pred["prediction"]["escalated"] is False
