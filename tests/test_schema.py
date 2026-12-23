import pytest
from conftest import TREE, make_project
from pydantic import ValidationError

from semclf import Project, node_id


def test_valid_project(project):
    assert len(project.nodes) == 4
    assert ["significant", "order"] in project.leaf_paths()
    assert len(project.leaf_paths()) == 5


def test_node_id():
    assert node_id([]) == "root"
    assert node_id(["significant", "billing"]) == "significant/billing"


@pytest.mark.parametrize(
    "path, fragment",
    [
        (["significant"], "stops at node"),
        (["significant", "billing"], "stops at node"),
        (["significant", "order", "extra"], "past leaf"),
        (["nonsense"], "not a label"),
        (["significant", "refund"], "not a label"),
    ],
)
def test_bad_example_paths(path, fragment):
    with pytest.raises(ValidationError, match=fragment):
        make_project(examples=[{"text": "x", "path": path}])


def test_missing_root():
    with pytest.raises(ValidationError, match="root"):
        Project(nodes=[{"path": ["a"], "labels": ["x", "y"]}])


def test_orphan_node():
    nodes = [*TREE["nodes"], {"path": ["significant", "refund"], "labels": ["a", "b"]}]
    with pytest.raises(ValidationError, match="not a label of parent"):
        Project(nodes=nodes)


def test_duplicate_node():
    with pytest.raises(ValidationError, match="duplicate node"):
        Project(nodes=[*TREE["nodes"], TREE["nodes"][1]])


@pytest.mark.parametrize("labels", [["a", "a"], ["a/b", "c"], ["only"]])
def test_bad_labels(labels):
    with pytest.raises(ValidationError):
        Project(nodes=[{"path": [], "labels": labels}])


def test_threshold_range():
    with pytest.raises(ValidationError):
        Project(nodes=[{"path": [], "labels": ["a", "b"], "threshold": 1.5}])
