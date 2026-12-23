import numpy as np
import pytest

from semclf.embedders import l2_normalize
from semclf.methods import METHODS, make_method


def clusters(n_labels=3, per=20, dim=16, seed=0):
    rng = np.random.default_rng(seed)
    centers = l2_normalize(rng.normal(size=(n_labels, dim)))
    X = np.concatenate([centers[i] + 0.15 * rng.normal(size=(per, dim)) for i in range(n_labels)])
    y = np.repeat(np.arange(n_labels), per)
    return l2_normalize(X), y


@pytest.mark.parametrize("name", sorted(METHODS))
@pytest.mark.parametrize("n_labels", [2, 4])
def test_method_learns_clusters(name, n_labels):
    X, y = clusters(n_labels)
    m = make_method(name, n_labels)
    m.fit(X, y)
    P = m.predict_proba(X)
    assert P.shape == (len(X), n_labels)
    np.testing.assert_allclose(P.sum(axis=1), 1.0, rtol=1e-6)
    assert (P.argmax(axis=1) == y).mean() > 0.95


@pytest.mark.parametrize("name", sorted(METHODS))
def test_state_roundtrip(name):
    X, y = clusters(3)
    m = make_method(name, 3)
    m.fit(X, y)
    m2 = make_method(name, 3)
    m2.set_state(m.get_state())
    np.testing.assert_allclose(m.predict_proba(X), m2.predict_proba(X), rtol=1e-6)


def test_unknown_param_rejected():
    with pytest.raises(ValueError, match="unknown params"):
        make_method("centroid", 2, {"k": 3})


def test_unknown_method():
    with pytest.raises(ValueError, match="unknown method"):
        make_method("svm", 2)


def test_knn_k_larger_than_data():
    X, y = clusters(2, per=2)
    m = make_method("knn", 2, {"k": 50})
    m.fit(X, y)
    assert m.predict_proba(X).shape == (4, 2)
