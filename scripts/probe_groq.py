"""Measure what a Groq model really allows, since the docs disagree on its limits.

Put GROQ_API_KEY=... in .env (never committed), then:

    .venv/Scripts/python scripts/probe_groq.py

Takes about two minutes and 10 requests. The key is never printed.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import httpx

URL = "https://api.groq.com/openai/v1"
MODEL = os.environ.get("GROQ_MODEL", "qwen/qwen3.8-27b")
ORIGIN = "http://localhost:8010"
TASK = """Write {n} messages a gym member would type to a chatbot for each label:
- bookings: book, cancel or move a class
- billing: failed or double charges, refunds, receipts

One message per line, no numbering. Put each label on its own line in square brackets first.
Finish with a line that says [end]."""


def read_key() -> str | None:
    if key := os.environ.get("GROQ_API_KEY"):
        return key
    env = Path(__file__).resolve().parents[1] / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8-sig").splitlines():
            name, _, value = line.partition("=")
            if name.strip() == "GROQ_API_KEY":
                return value.strip().strip("\"'") or None
    return None


def limits(r: httpx.Response) -> dict[str, str]:
    return {
        k.replace("x-ratelimit-", ""): v
        for k, v in r.headers.items()
        if k.startswith("x-ratelimit") or k == "retry-after"
    }


def chat(client: httpx.Client, title: str, content: str, **options) -> httpx.Response:
    body = {"model": MODEL, "messages": [{"role": "user", "content": content}], **options}
    start = time.perf_counter()
    r = client.post("/chat/completions", json=body)
    print(f"\n== {title}: HTTP {r.status_code} in {time.perf_counter() - start:.1f}s")
    print("   limits:", json.dumps(limits(r)))
    if r.is_success:
        data = r.json()
        choice = data["choices"][0]
        text = choice["message"].get("content") or ""
        print("   usage:", json.dumps(data.get("usage")), "finish:", choice["finish_reason"])
        print("   thinking in the answer:", "<think>" in text)
        print("   answer:", json.dumps(text[:500]))
    else:
        print("   error:", r.text[:500])
    return r


def without_key() -> None:
    with httpx.Client(base_url=URL, timeout=30) as client:
        r = client.options(
            "/chat/completions",
            headers={
                "Origin": ORIGIN,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
        cors = {k: v for k, v in r.headers.items() if k.startswith("access-control")}
        print(f"== Browser preflight: HTTP {r.status_code} {json.dumps(cors)}")
        r = client.get("/models", headers={"Authorization": "Bearer not-a-key"})
        print(f"== Bad key: HTTP {r.status_code} {r.text[:300]}")


def with_key(key: str) -> None:
    headers = {"Authorization": f"Bearer {key}"}
    with httpx.Client(base_url=URL, timeout=120, headers=headers) as client:
        r = client.get("/models")
        found = [m for m in r.json().get("data", []) if m["id"] == MODEL]
        print(f"\n== Model info: HTTP {r.status_code} {json.dumps(found)}")

        chat(client, "Small", "Say hi", reasoning_effort="none", max_completion_tokens=20)
        # If the remaining tokens drop by about 3000, unused output counts against the limit.
        chat(client, "Reserve 3000", "Say hi", reasoning_effort="none", max_completion_tokens=3000)
        chat(client, "Big input", "word " * 9000, reasoning_effort="none", max_completion_tokens=5)
        # Input and output have separate limits, which only the error text names.
        for i in range(3):
            options = {"reasoning_effort": "none", "max_completion_tokens": 4000}
            r = chat(client, f"Output limit {i + 1}", TASK.format(n=30), **options)
            if r.status_code == 429:
                break
        time.sleep(60)
        for effort in ("none", "low"):
            task = TASK.format(n=10)
            options = {"reasoning_effort": effort, "max_completion_tokens": 2500}
            chat(client, f"Real task, effort {effort}", task, **options)
        time.sleep(60)

        body = {
            "model": MODEL,
            "messages": [{"role": "user", "content": TASK.format(n=5)}],
            "reasoning_effort": "none",
            "max_completion_tokens": 800,
            "stream": True,
        }
        with client.stream("POST", "/chat/completions", json=body) as s:
            lines = [line for line in s.iter_lines() if line]
            print(f"\n== Streaming: HTTP {s.status_code}, {len(lines)} chunks")
            print("   end:", *lines[-2:], sep="\n   ")


if __name__ == "__main__":
    without_key()
    if key := read_key():
        with_key(key)
    else:
        sys.exit("\nNo GROQ_API_KEY in the environment or .env, so the rest was skipped.")
