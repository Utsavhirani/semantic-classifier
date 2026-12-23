"""Check a running server end to end, including the quality of the shipped classifier.

    python scripts/smoke.py [http://localhost:8010]

Uses only the standard library, so CI can also pipe it into the container:
``docker exec -i app python - < scripts/smoke.py``.
"""

import json
import sys
import time
import urllib.error
import urllib.request

# A little under the README baseline (75.7% handled, 100% right), so that only a real
# regression fails and not a rounding difference between CPUs.
MIN_COVERAGE = 0.72
MIN_ACCURACY = 0.98


def call(base: str, path: str, body: dict | None = None) -> bytes:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(base + path, data, {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read()


def wait_until_up(base: str, seconds: int = 60) -> None:
    deadline = time.monotonic() + seconds
    while True:
        try:
            call(base, "/api/health")
            return
        except (urllib.error.URLError, OSError):
            if time.monotonic() > deadline:
                raise
            time.sleep(1)


def main(base: str) -> int:
    failures = 0

    def check(name: str, ok: bool, detail: object = "") -> None:
        nonlocal failures
        failures += not ok
        print("ok  " if ok else "FAIL", name, detail)

    wait_until_up(base)
    check("serves the web app", b'id="root"' in call(base, "/"))

    project = json.loads(call(base, "/api/sample-project"))
    body = {"project": project, "text": "I was charged twice"}
    prediction = json.loads(call(base, "/api/predict", body))["prediction"]
    check(
        "routes a message",
        prediction["path"] == ["significant", "billing", "double_charge"],
        prediction["path"],
    )

    result = json.loads(call(base, "/api/evaluate", {"project": project}))["report"]["end_to_end"]
    coverage, accuracy = result["coverage"], result["accuracy_on_handled"] or 0
    check(f"handles at least {MIN_COVERAGE:.0%}", coverage >= MIN_COVERAGE, f"{coverage:.1%}")
    check(f"at least {MIN_ACCURACY:.0%} right", accuracy >= MIN_ACCURACY, f"{accuracy:.1%}")

    exported = call(base, "/api/export", {"project": project})
    check("exports a classifier", len(exported) > 1000, f"{len(exported)} bytes")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "http://127.0.0.1:8000"))
