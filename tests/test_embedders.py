import numpy as np
import pytest

from semclf import CachedEmbedder, EmbedderConfig, FastEmbedEmbedder, HashingEmbedder, make_embedder


def test_hashing_normalized_and_deterministic():
    e = HashingEmbedder(256)
    a = e.embed(["I was charged twice", "hello"])
    b = HashingEmbedder(256).embed(["I was charged twice", "hello"])
    assert a.shape == (2, 256) and a.dtype == np.float32
    np.testing.assert_allclose(np.linalg.norm(a, axis=1), 1.0, rtol=1e-5)
    np.testing.assert_array_equal(a, b)


def test_hashing_similarity_is_lexical():
    e = HashingEmbedder()
    v = e.embed(["charged twice on my card", "my card was charged twice", "good morning"])
    assert v[0] @ v[1] > v[0] @ v[2]


def test_empty_input():
    assert HashingEmbedder(64).embed([]).shape == (0, 64)


def test_cache_hits_and_misses():
    c = CachedEmbedder(HashingEmbedder(64))
    first = c.embed(["a b", "c d", "a b"])
    assert c.misses == 2 and c.hits == 1
    second = c.embed(["c d"])
    assert c.hits == 2
    np.testing.assert_array_equal(first[1], second[0])


def test_cache_eviction():
    c = CachedEmbedder(HashingEmbedder(64), max_items=2)
    c.embed(["one", "two", "three"])
    assert len(c) == 2


def test_make_embedder():
    assert make_embedder(EmbedderConfig(kind="hashing", model="128")).dim == 128
    assert isinstance(make_embedder(EmbedderConfig(kind="local")), FastEmbedEmbedder)
    with pytest.raises(ValueError, match="api_key"):
        make_embedder(EmbedderConfig(kind="openai", model="text-embedding-3-small"))


@pytest.mark.slow
def test_fastembed_semantic():
    e = FastEmbedEmbedder()
    v = e.embed(["I was billed two times", "duplicate charge on my card", "good morning!"])
    assert v.shape == (3, 384)
    # Semantic, not lexical: no shared words, still closer than the greeting.
    assert v[0] @ v[1] > v[0] @ v[2]
