#!/usr/bin/env python3
"""Scan git-tracked files for committed credentials (standard library only, no network).

High-signal rules only, so the check stays quiet on docs and test fixtures:
  - provider-shaped tokens (Anthropic, GitHub, AWS, Google, Slack)
  - PEM private-key blocks
  - long values assigned to a secret-looking name (API key, token, password, secret)
  - tracked files that should never be committed (.env, access-token, data stores)
  - any configured secret env var's current value appearing in a tracked file

Findings print the file, line and rule, never the matched value. Exit 1 on findings.

Usage:
    python .github/scripts/scan_secrets.py [--root .]
"""
from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MAX_BYTES = 4 * 1024 * 1024

RULES: list[tuple[str, re.Pattern[str]]] = [
    ("anthropic-key", re.compile(r"sk-ant-(?:api|admin)\d+-[A-Za-z0-9_-]{20,}")),
    ("github-token", re.compile(r"\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{30,})\b")),
    ("aws-access-key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("google-api-key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("slack-token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{12,}")),
    ("private-key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("secret-assignment", re.compile(
        r"(?i)\b(?:DOL_API_KEY|ANTHROPIC_API_KEY|GOVINFO_API_KEY|api[_-]?key|access[_-]?token|"
        r"client[_-]?secret|secret[_-]?key|password)\b\s*[:=]\s*[\"']?([A-Za-z0-9/+=_-]{28,})[\"']?"
    )),
]
PLACEHOLDER = re.compile(r"(?i)[a-z]*(?:example|sample|placeholder|redacted|dummy|fake|changeme|x{8,}|\*{3,})")
SECRET_ENV_VARS = ("ANTHROPIC_API_KEY", "DOL_API_KEY", "GOVINFO_API_KEY")
FORBIDDEN_NAMES = re.compile(r"(?:^|/)(?:\.env(?:\.[^/]+)?|access-token)$")
FORBIDDEN_SUFFIXES = (".sqlite3", ".pem", ".key", ".p12", ".pfx")


def scan_text(text: str, path: str = "") -> list[tuple[str, str, int, str]]:
    """(path, rule, line number, file line) findings for one file's text."""
    out: list[tuple[str, str, int, str]] = []
    for lineno, line in enumerate(text.splitlines(), 1):
        if "SENTINEL" in line:          # tests/test_secrets.py's fake key convention
            continue
        for rule, pattern in RULES:
            m = pattern.search(line)
            if not m:
                continue
            if rule == "secret-assignment":
                value = m.group(1)
                if PLACEHOLDER.search(value):
                    continue
            out.append((path, rule, lineno, line.strip()[:160]))
    return out


def forbidden_path(path: str) -> bool:
    """A tracked path that must never be in the repository."""
    if FORBIDDEN_NAMES.search(path) and not path.endswith(".env.example"):
        return True
    if path.startswith("reader/data/"):
        return True
    return path.lower().endswith(FORBIDDEN_SUFFIXES)


def tracked_files(root: Path) -> list[str]:
    """Tracked files plus untracked files that are not gitignored (so a local run before
    committing sees new files too; in CI every file is tracked)."""
    res = subprocess.run(
        ["git", "-C", str(root), "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        capture_output=True, check=True,
    )
    seen: dict[str, None] = {}
    for p in res.stdout.decode("utf-8").split("\0"):
        if p:
            seen.setdefault(p, None)
    return list(seen)


def scan_repo(root: Path, files: list[str] | None = None) -> list[tuple[str, str, int, str]]:
    """Findings for every tracked text file under `root` plus forbidden tracked paths."""
    findings: list[tuple[str, str, int, str]] = []
    env_values = {name: (os.environ.get(name) or "").strip() for name in SECRET_ENV_VARS}
    env_values = {name: value for name, value in env_values.items() if len(value) >= 8}
    for rel in tracked_files(root) if files is None else files:
        if forbidden_path(rel):
            findings.append((rel, "tracked-secret-file", 0, rel))
        target = root / rel
        try:
            if not target.is_file() or target.stat().st_size > MAX_BYTES:
                continue
            data = target.read_bytes()
        except OSError:
            continue
        if b"\0" in data:
            continue
        text = data.decode("utf-8", errors="replace")
        findings.extend(scan_text(text, rel))
        for name, value in env_values.items():
            if value in text:
                line = next((i for i, ln in enumerate(text.splitlines(), 1) if value in ln), 0)
                findings.append((rel, f"env-value:{name}", line, text.splitlines()[line - 1].strip()[:160] if line else ""))
    return findings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Scan git-tracked files for committed credentials.")
    parser.add_argument("--root", type=Path, default=REPO, help="repository root (default: this repo)")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    findings = scan_repo(root)
    files = len(tracked_files(root))
    if findings:
        for path, rule, lineno, _detail in findings:
            where = f"{path}:{lineno}" if lineno else path
            print(f"SECRET? {where}: {rule}")
        print(f"Found {len(findings)} potential secret(s) in tracked files.", file=sys.stderr)
        print("Remove the value from the file and rotate the credential; never commit real keys.", file=sys.stderr)
        return 1
    print(f"No secrets found in {files} tracked files.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
