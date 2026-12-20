"""Entry point for `python -m app`: version and build identity.

    python -m app --version     # FRAMEWORK 1.0.0 (build <sha256|unknown>)
    python -m app               # this help

Every other `python -m app.<module>` command stays on its own module (build, migrate, backup,
integrity, …).
"""
from __future__ import annotations

import argparse

from . import __version__, observability


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app",
        description="FRAMEWORK server utilities. Run a specific command as `python -m app.<name>`.",
    )
    parser.add_argument("--version", action="store_true", help="print the version and frontend build stamp")
    args = parser.parse_args(argv)
    if args.version:
        build = observability.build_info() or {}
        print(f"FRAMEWORK {__version__} (build {build.get('sha256') or 'unknown'})")
        return 0
    parser.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
