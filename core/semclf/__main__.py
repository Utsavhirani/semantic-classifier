"""Command line interface.

python -m semclf eval DATA_DIR [--embedder local|hashing] [--save out.semclf] ...
python -m semclf predict MODEL.semclf "message text"
"""

from __future__ import annotations

import argparse
import sys
import time

from .data import load_project_dir, stratified_split
from .embedders import CachedEmbedder, make_embedder
from .evaluate import EvalReport, evaluate, threshold_sweep
from .schema import EmbedderConfig
from .tree import HierarchicalClassifier, TrainingError


def _pct(x: float | None) -> str:
    return "  -  " if x is None else f"{100 * x:5.1f}%"


def _print_report(report: EvalReport, train_s: float) -> None:
    e = report.end_to_end
    print(f"\n== End-to-end ({e.n} test messages, trained in {train_s:.1f}s) ==")
    print(f"  path accuracy        {_pct(e.path_accuracy)}   (correct / all)")
    print(f"  coverage             {_pct(e.coverage)}   (answered without LLM)")
    print(f"  accuracy on handled  {_pct(e.accuracy_on_handled)}")
    print(
        f"  escalated            {e.escalated:5d}    "
        f"would-be-correct {e.escalated_would_be_correct}, "
        f"would-be-wrong {e.escalated_would_be_wrong}"
    )
    print(f"  wrong (not caught)   {e.wrong:5d}")
    if e.escalations_by_node:
        print(
            "  escalations by node  "
            + ", ".join(f"{k}: {v}" for k, v in e.escalations_by_node.items())
        )
    if e.errors_by_node:
        print(
            "  errors start at      " + ", ".join(f"{k}: {v}" for k, v in e.errors_by_node.items())
        )

    print("\n== Per block (given the correct parent) ==")
    print(
        f"  {'node':<28} {'n':>4} {'acc':>7} {'macroF1':>8} {'thr':>5} {'esc':>7} {'acc|kept':>9}"
    )
    for nid, r in report.per_node.items():
        print(
            f"  {nid:<28} {r.support:>4} {_pct(r.accuracy):>7} {_pct(r.macro_f1):>8} "
            f"{r.threshold:>5.2f} {_pct(r.escalation_rate):>7} {_pct(r.accuracy_on_handled):>9}"
        )

    if len(report.by_tag) > 1:
        print("\n== By tag (end-to-end) ==")
        print(f"  {'tag':<14} {'n':>4} {'path acc':>9} {'escalated':>10} {'acc|kept':>9}")
        for tag, t in report.by_tag.items():
            print(
                f"  {tag:<14} {t.n:>4} {_pct(t.path_accuracy):>9} "
                f"{_pct(t.escalated / t.n):>10} {_pct(t.accuracy_on_handled):>9}"
            )

    c = report.cost
    print(f"\n== Simulated LLM usage ==\n  {c.calls_per_1k:.0f} calls per 1k messages", end="")
    print(
        f"  ->  ${c.cost_per_1k:.3f} per 1k at ${c.cost_per_call}/call" if c.cost_per_call else ""
    )
    if report.latency:
        lat = report.latency
        print(
            f"\n== Latency ({lat.n} msgs, uncached) ==  "
            f"p50 {lat.p50_ms:.1f} ms, p95 {lat.p95_ms:.1f} ms"
        )


def cmd_eval(args: argparse.Namespace) -> int:
    project = load_project_dir(args.data)
    if args.embedder:
        project.embedder = EmbedderConfig(
            kind=args.embedder, model=args.model or project.embedder.model
        )
    if args.method:
        for node in project.nodes:
            node.method = args.method
    train, test = project.examples, project.test_set
    if not test or args.split:
        train, test = stratified_split(project.examples, args.split or 0.2, args.seed)
        print(f"using stratified split: {len(train)} train / {len(test)} test")
    project.examples = train

    embedder = CachedEmbedder(make_embedder(project.embedder))
    print(f"embedder: {embedder.name}")
    start = time.perf_counter()
    try:
        clf = HierarchicalClassifier.train(project, embedder)
    except TrainingError as e:
        print("training failed:\n  " + "\n  ".join(e.problems), file=sys.stderr)
        return 1
    train_s = time.perf_counter() - start

    report = evaluate(clf, test, cost_per_call=args.cost_per_call, latency_samples=args.latency)
    _print_report(report, train_s)

    if args.sweep is not None:
        node = args.sweep or None
        print(f"\n== Threshold sweep ({node or 'all blocks'}) ==")
        print(f"  {'thr':>5} {'escalate':>9} {'path acc':>9} {'acc|kept':>9}")
        for p in threshold_sweep(clf, test, node=node):
            print(
                f"  {p.threshold:>5.2f} {_pct(p.escalation_rate):>9} {_pct(p.path_accuracy):>9} "
                f"{_pct(p.accuracy_on_handled):>9}"
            )

    if args.save:
        clf.save(args.save)
        print(f"\nsaved {args.save}")
    return 0


def cmd_predict(args: argparse.Namespace) -> int:
    clf = HierarchicalClassifier.load(args.model)
    clf.embed(["warm-up"])  # load the model first so the reported latency is per-message
    pred = clf.predict(args.text)
    for step in pred.trace:
        mark = "  -> ESCALATE to LLM" if step.escalated else ""
        print(
            f"  [{step.node_id}] {step.label}  "
            f"conf {step.confidence:.2f} (thr {step.threshold:.2f}){mark}"
        )
        for nb in step.neighbors:
            print(f"        ~ {nb.similarity:.2f}  {nb.label:<16} {nb.text}")
    result = "ESCALATED at " + str(pred.escalated_at) if pred.escalated else " / ".join(pred.path)
    print(f"result: {result}   ({pred.latency_ms:.1f} ms)")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="semclf")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("eval", help="train on a project folder and print evals")
    p.add_argument("data", help="folder with tree.json, train.jsonl and optional test.jsonl")
    p.add_argument("--embedder", choices=["local", "hashing", "openai"])
    p.add_argument("--model", help="embedding model name")
    p.add_argument("--method", choices=["centroid", "knn", "logreg"], help="override all blocks")
    p.add_argument("--split", type=float, help="ignore test.jsonl; hold out this fraction of train")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--cost-per-call", type=float, default=0.0, help="assumed $ per LLM call")
    p.add_argument("--latency", type=int, default=0, metavar="N", help="time N single predictions")
    p.add_argument("--sweep", nargs="?", const="", metavar="NODE", help="threshold sweep")
    p.add_argument("--save", help="write the trained classifier to this .semclf file")
    p.set_defaults(func=cmd_eval)

    p = sub.add_parser("predict", help="classify one message with a saved classifier")
    p.add_argument("model")
    p.add_argument("text")
    p.set_defaults(func=cmd_predict)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
