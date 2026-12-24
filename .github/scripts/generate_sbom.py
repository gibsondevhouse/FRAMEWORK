#!/usr/bin/env python3
"""Generate a CycloneDX 1.5 SBOM (JSON) for what FRAMEWORK ships at runtime.

Sources, no network, standard library only:
  - reader/requirements.txt        the hashed Python runtime lock (sha256 hashes included)
  - reader/frontend/package.json   the frontend's runtime dependencies
  - reader/frontend/package-lock.json   their locked versions + integrity
  - reader/app/__init__.py         the application version

Dev tooling (pytest, ruff, mypy, Vite, TypeScript, oxlint) and fonts are not in the SBOM:
they are not installed as Python/npm runtime packages. Bundled fonts are listed in
THIRD_PARTY_NOTICES.md.

Usage:
    python .github/scripts/generate_sbom.py [--output sbom.cdx.json] [--reader reader]
"""
from __future__ import annotations

import argparse
import base64
import json
import re
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
_HASH_LINE = re.compile(r"--hash=sha256:([0-9a-f]{64})")
_PIN = re.compile(r"^([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?==([^\s;]+)(?:\s*;\s*(.+))?$")
_VERSION = re.compile(r'__version__\s*=\s*"([^"]+)"')


def app_version(reader: Path) -> str:
    m = _VERSION.search((reader / "app" / "__init__.py").read_text(encoding="utf-8"))
    return m.group(1) if m else "0.0.0"


def python_components(lock_path: Path) -> list[dict]:
    """Every pinned runtime package in a hashed uv lock (deduplicated by name+version+marker)."""
    components: list[dict] = []
    seen: set[tuple[str, str, str]] = set()
    current: dict | None = None

    def flush() -> None:
        nonlocal current
        if current is None:
            return
        head = current["head"]
        m = _PIN.match(head)
        if m:
            name, version, marker = m.group(1), m.group(2), (m.group(3) or "").strip()
            key = (name.lower(), version, marker)
            if key not in seen:
                seen.add(key)
                canonical = name.lower().replace("_", "-")
                component: dict = {
                    "type": "library", "name": name, "version": version,
                    "bom-ref": f"pkg:pypi/{canonical}@{version}" + (f"?marker={marker}" if marker else ""),
                    "purl": f"pkg:pypi/{canonical}@{version}",
                    "hashes": [{"alg": "SHA-256", "content": h} for h in current["hashes"]],
                }
                if marker:
                    component["properties"] = [{"name": "framework:python-marker", "value": marker}]
                components.append(component)
        elif not head.startswith("-"):
            raise ValueError(f"Unparsed runtime lock line: {head!r}")
        current = None

    for raw in lock_path.read_text(encoding="utf-8").splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if not raw[:1].isspace():
            flush()
            current = {"head": raw.rstrip().removesuffix("\\").strip(), "hashes": []}
        elif current is not None:
            hm = _HASH_LINE.search(raw)
            if hm:
                current["hashes"].append(hm.group(1))
    flush()
    return components


def _npm_hashes(integrity: object) -> list[dict]:
    """CycloneDX hashes from an npm `integrity` string (`sha512-<base64> ...`)."""
    out: list[dict] = []
    if not isinstance(integrity, str):
        return out
    for part in integrity.split():
        alg, sep, b64 = part.partition("-")
        if not sep:
            continue
        try:
            digest = base64.b64decode(b64, validate=True)
        except ValueError:
            continue
        name = {"sha512": "SHA-512", "sha256": "SHA-256", "sha1": "SHA-1"}.get(alg.lower())
        if name:
            out.append({"alg": name, "content": digest.hex()})
    return out


def npm_components(frontend: Path) -> list[dict]:
    """Every runtime npm package in the lock (direct and transitive): package entries not
    marked `dev` (a package needed by any runtime dependency is not dev-only), with their
    locked version, integrity hashes and license."""
    lock = json.loads((frontend / "package-lock.json").read_text(encoding="utf-8"))["packages"]
    out: list[dict] = []
    for path, locked in sorted(lock.items()):
        if not path.startswith("node_modules/") or locked.get("dev") or locked.get("link"):
            continue
        version = locked.get("version")
        if not version:
            continue
        name = locked.get("name") or path.rsplit("node_modules/", 1)[-1]
        component: dict = {
            "type": "library", "name": name, "version": version,
            "bom-ref": f"pkg:npm/{name}@{version}", "purl": f"pkg:npm/{name}@{version}",
        }
        hashes = _npm_hashes(locked.get("integrity"))
        if hashes:
            component["hashes"] = hashes
        license_value = locked.get("license")
        if isinstance(license_value, str) and license_value.strip():
            if any(ch in license_value for ch in " ()|"):
                component["licenses"] = [{"expression": license_value.strip()}]
            else:
                component["licenses"] = [{"license": {"id": license_value.strip()}}]
        out.append(component)
    return out


def build_sbom(reader: Path = REPO / "reader") -> dict:
    version = app_version(reader)
    components = python_components(reader / "requirements.txt") + npm_components(reader / "frontend")
    components.sort(key=lambda c: (c["purl"], c["bom-ref"]))
    return {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "serialNumber": f"urn:uuid:{uuid.uuid4()}",
        "version": 1,
        "metadata": {
            "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "tools": {"components": [{"type": "application", "name": "framework-sbom", "version": "1.0"}]},
            "component": {
                "type": "application", "bom-ref": f"framework@{version}", "name": "FRAMEWORK",
                "version": version, "licenses": [{"license": {"id": "AGPL-3.0-only"}}],
            },
        },
        "components": components,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate a CycloneDX SBOM for FRAMEWORK's runtime dependencies.")
    parser.add_argument("--reader", type=Path, default=REPO / "reader", help="path to the reader/ folder")
    parser.add_argument("--output", type=Path, help="write the SBOM here (default: stdout)")
    args = parser.parse_args(argv)
    sbom = build_sbom(args.reader)
    text = json.dumps(sbom, indent=2, sort_keys=False) + "\n"
    if args.output:
        args.output.write_text(text, encoding="utf-8")
        print(f"Wrote {args.output} ({len(sbom['components'])} components, FRAMEWORK {sbom['metadata']['component']['version']})")
    else:
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
