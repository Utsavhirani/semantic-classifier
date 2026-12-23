"""semclf: hierarchical semantic classifier with simulated LLM escalation.

Typical use::

    from semclf import HierarchicalClassifier

    clf = HierarchicalClassifier.load("support_bot.semclf")
    pred = clf.predict("I was charged twice")
    pred.path, pred.escalated, pred.escalated_at
"""

__version__ = "0.1.0"

from .block import ClassifierBlock, Neighbor  # noqa: E402
from .embedders import (  # noqa: E402
    CachedEmbedder,
    Embedder,
    FastEmbedEmbedder,
    HashingEmbedder,
    make_embedder,
)
from .evaluate import (  # noqa: E402
    EvalReport,
    SweepPoint,
    evaluate,
    measure_latency,
    threshold_sweep,
    tune_threshold,
)
from .schema import EmbedderConfig, Example, NodeConfig, Project, node_id  # noqa: E402
from .tree import HierarchicalClassifier, Prediction, Step, TrainingError  # noqa: E402

__all__ = [
    "CachedEmbedder",
    "ClassifierBlock",
    "EmbedderConfig",
    "Embedder",
    "EvalReport",
    "Example",
    "FastEmbedEmbedder",
    "HashingEmbedder",
    "HierarchicalClassifier",
    "Neighbor",
    "NodeConfig",
    "Prediction",
    "Project",
    "Step",
    "SweepPoint",
    "TrainingError",
    "__version__",
    "evaluate",
    "make_embedder",
    "measure_latency",
    "node_id",
    "threshold_sweep",
    "tune_threshold",
]
