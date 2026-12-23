import json

import pytest
from conftest import TREE, make_project

from semclf import HashingEmbedder, HierarchicalClassifier
from semclf.__main__ import main
from semclf.data import dump_jsonl, load_jsonl, load_project_dir, stratified_split

TEXTS = ["hello", "charged twice", "invoice please", "where is my order", "thanks"]


def test_save_load_roundtrip(clf, tmp_path):
    clf.set_threshold("significant", 0.42)
    path = clf.save(tmp_path / "m.semclf")
    loaded = HierarchicalClassifier.load(path)  # rebuilds the hashing embedder from config
    assert loaded.thresholds == clf.thresholds
    for a, b in zip(
        clf.predict_batch(TEXTS, neighbors=2), loaded.predict_batch(TEXTS, neighbors=2), strict=True
    ):
        assert (a.path, a.escalated_at) == (b.path, b.escalated_at)
        for sa, sb in zip(a.trace, b.trace, strict=True):
            assert sa.confidence == pytest.approx(sb.confidence)
            assert [n.text for n in sa.neighbors] == [n.text for n in sb.neighbors]


@pytest.mark.parametrize("method", ["knn", "logreg"])
def test_roundtrip_other_methods(project, embedder, tmp_path, method):
    for node in project.nodes:
        node.method = method
    clf = HierarchicalClassifier.train(project, embedder)
    loaded = HierarchicalClassifier.load(clf.save(tmp_path / "m.semclf"))
    assert [p.path for p in clf.predict_batch(TEXTS)] == [
        p.path for p in loaded.predict_batch(TEXTS)
    ]


def test_load_rejects_wrong_embedder(clf, tmp_path):
    path = clf.save(tmp_path / "m.semclf")
    with pytest.raises(ValueError, match="trained with embedder"):
        HierarchicalClassifier.load(path, embedder=HashingEmbedder(128))


def test_jsonl_roundtrip(project, tmp_path):
    dump_jsonl(project.examples, tmp_path / "x.jsonl")
    assert load_jsonl(tmp_path / "x.jsonl") == project.examples


def test_jsonl_reports_line(tmp_path):
    (tmp_path / "bad.jsonl").write_text('{"text": "ok", "path": ["a"]}\n{"text": ""}\n')
    with pytest.raises(ValueError, match=r"bad.jsonl:2"):
        load_jsonl(tmp_path / "bad.jsonl")


def test_stratified_split(project):
    train, test = stratified_split(project.examples, 0.2, seed=1)
    assert len(train) + len(test) == len(project.examples)
    assert {tuple(e.path) for e in test} == {tuple(e.path) for e in project.examples}
    assert not {e.text for e in train} & {e.text for e in test}
    assert stratified_split(project.examples, 0.2, seed=1) == (train, test)


def _write_project_dir(folder, with_test=True):
    project = make_project()
    (folder / "tree.json").write_text(json.dumps(TREE))
    train, test = stratified_split(project.examples, 0.2)
    dump_jsonl(train, folder / "train.jsonl")
    if with_test:
        dump_jsonl(test, folder / "test.jsonl")


def test_load_project_dir(tmp_path):
    _write_project_dir(tmp_path)
    p = load_project_dir(tmp_path)
    assert p.test_set and p.examples


def test_cli_eval_and_predict(tmp_path, capsys):
    _write_project_dir(tmp_path)
    model = tmp_path / "out.semclf"
    assert (
        main(
            [
                "eval",
                str(tmp_path),
                "--sweep",
                "--latency",
                "2",
                "--save",
                str(model),
                "--cost-per-call",
                "0.002",
            ]
        )
        == 0
    )
    out = capsys.readouterr().out
    assert "End-to-end" in out and "Threshold sweep" in out and model.exists()

    assert main(["predict", str(model), "I was charged twice"]) == 0
    assert "[root]" in capsys.readouterr().out


def test_cli_reports_training_errors(tmp_path, capsys):
    _write_project_dir(tmp_path, with_test=False)
    lines = (tmp_path / "train.jsonl").read_text().splitlines()
    (tmp_path / "train.jsonl").write_text("\n".join(x for x in lines if "invoice" not in x))
    assert main(["eval", str(tmp_path)]) == 1
    assert "invoice" in capsys.readouterr().err
