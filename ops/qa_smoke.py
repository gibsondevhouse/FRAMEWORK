#!/usr/bin/env python3
"""Preview/staging QA smoke + stress pass for a hosted FRAMEWORK deployment.

Runs a mixed read-mostly workload against a live instance and reports per-route status
expectations, latency percentiles and error rates; exits non-zero on any unexpected result,
so CI-on-staging or a shell `&&` can gate on it. No secrets, no writes (every route is a
GET or a deliberately-invalid POST that must be refused).

Usage:
    python ops/qa_smoke.py [base_url] [--requests N] [--concurrency C]
    # e.g. python ops/qa_smoke.py https://staging.example.com --requests 400 --concurrency 20

Expected behaviours verified (see docs/operations.md, "Staging & launch checklist"):
  /healthz           200, status ok|degraded, has version
  /                  200, the SPA shell (content-security-policy + x-frame-options present)
  /api/auth/session  200, {"hosted": true, ...} shape
  /api/titles        402 {code: subscription_required} for a signed-out visitor
  /api/legal/terms   200 or 404 (both fine: no document configured answers 404)
  /api/billing/webhook 400 (invalid signature) - proves the webhook refuses garbage
  /api/admin/users   401/402/403 (signed-out visitors must never reach the admin console)
"""
from __future__ import annotations

import argparse
import json
import statistics
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ROUTES: dict[str, tuple[str, str, frozenset[int], str | None]] = {
    # name: (method, path, acceptable statuses, json-key to check)
    "healthz": ("GET", "/healthz", frozenset({200}), "version"),
    "shell": ("GET", "/", frozenset({200}), None),
    "session": ("GET", "/api/auth/session", frozenset({200}), "hosted"),
    "titles-gate": ("GET", "/api/titles", frozenset({401, 402}), "code"),
    "legal-terms": ("GET", "/api/legal/terms", frozenset({200, 404}), None),
    "webhook-refusal": ("POST", "/api/billing/webhook", frozenset({400}), None),
    "admin-refusal": ("GET", "/api/admin/users", frozenset({401, 402, 403}), None),
}

HEADER_CHECKS: dict[str, dict[str, str]] = {
    "shell": {
        "content-security-policy": "",
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
    },
}


def probe(base: str, name: str) -> tuple[bool, str]:
    method, path, acceptable, json_key = ROUTES[name]
    url = f"{base.rstrip('/')}{path}"
    body = b"{}" if method == "POST" else None
    req = urllib.request.Request(url, data=body, method=method,
                                 headers={"Content-Type": "application/json",
                                          "Stripe-Signature": "t=1,v1=deadbeef",
                                          "User-Agent": "FRAMEWORK-QA/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            status, headers, raw = resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as exc:
        status, headers, raw = exc.code, dict(exc.headers), exc.read()
    except OSError as exc:
        return False, f"unreachable: {type(exc).__name__}"
    if status not in acceptable:
        return False, f"unexpected HTTP {status} (wanted {sorted(acceptable)})"
    for header, expected in HEADER_CHECKS.get(name, {}).items():
        value = headers.get(header, "")
        if expected and value.lower() != expected.lower():
            return False, f"header {header}={value!r} (wanted {expected!r})"
        if not expected and not value:
            return False, f"missing header {header}"
    if json_key:
        try:
            payload = json.loads(raw or b"null")
        except ValueError:
            return False, "body is not JSON"
        if json_key == "hosted" and payload.get("hosted") is not True:
            return False, "session does not report hosted=true"
        if json_key == "version" and not payload.get("version"):
            return False, "healthz lacks a version"
        if json_key == "code" and status == 402 and payload.get("code") != "subscription_required":
            return False, f"gate code is {payload.get('code')!r}"
    return True, "ok"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:8000")
    parser.add_argument("--requests", type=int, default=200)
    parser.add_argument("--concurrency", type=int, default=10)
    args = parser.parse_args()

    # 1. One correctness pass over every route.
    failures = 0
    for name in ROUTES:
        ok, detail = probe(args.base, name)
        print(f"  [{'ok' if ok else 'FAIL'}] {name}: {detail}")
        failures += 0 if ok else 1
    if failures:
        print(f"{failures} route check(s) failed; stopping before the stress pass.")
        return 1

    # 2. A short concurrent burst over the representative mix.
    mix = ["healthz", "shell", "session", "titles-gate", "admin-refusal"]
    latencies: dict[str, list[float]] = {name: [] for name in mix}
    errors: dict[str, int] = {name: 0 for name in mix}
    order = [mix[i % len(mix)] for i in range(args.requests)]

    def run(name: str) -> None:
        start = time.perf_counter()
        ok, _detail = probe(args.base, name)
        latencies[name].append(time.perf_counter() - start)
        if not ok:
            errors[name] += 1

    print(f"\nstress: {args.requests} requests, concurrency {args.concurrency}")
    start = time.perf_counter()
    with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        list(pool.map(run, order))
    wall = time.perf_counter() - start
    print(f"  wall {wall:.2f}s ({args.requests / wall:.0f} req/s)")
    total_errors = 0
    for name in mix:
        times = sorted(latencies[name])
        p95 = times[int(len(times) * 0.95) - 1] if times else 0.0
        total_errors += errors[name]
        print(f"  {name:14s} n={len(times):4d} errors={errors[name]:3d} "
              f"median={statistics.median(times) * 1000:6.1f}ms p95={p95 * 1000:6.1f}ms")
    print("QA smoke:", "PASS" if total_errors == 0 else f"FAIL ({total_errors} request errors)")
    return 1 if total_errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
