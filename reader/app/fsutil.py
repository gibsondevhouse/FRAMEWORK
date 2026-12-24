"""Filesystem helpers shared by stores, the library and build modules."""
from __future__ import annotations

import time
from pathlib import Path

SQLITE_SIDECARS = ("-wal", "-shm", "-journal")


def unlink_retry(path: Path, attempts: int = 40, delay: float = 0.25, on_retry=None) -> bool:
    """Delete `path` (missing is fine), retrying PermissionError for Windows open handles.
    `on_retry` runs before each wait so callers can release their own handles."""
    for i in range(attempts):
        try:
            path.unlink(missing_ok=True)
            return True
        except PermissionError:
            if i == attempts - 1:
                raise
            if on_retry is not None:
                on_retry()
            time.sleep(delay)
    return True


def sidecar_paths(db_path: Path) -> list[Path]:
    return [db_path.with_name(db_path.name + s) for s in SQLITE_SIDECARS]


def remove_sidecars(db_path: Path) -> None:
    """Remove `-wal` / `-shm` / `-journal` beside a SQLite database."""
    for p in sidecar_paths(db_path):
        try:
            p.unlink(missing_ok=True)
        except OSError:
            pass


def remove_sqlite(db_path: Path, on_retry=None) -> bool:
    """Delete a SQLite database and its sidecars; returns whether the database existed."""
    existed = db_path.exists()
    if existed:
        unlink_retry(db_path, on_retry=on_retry)
    remove_sidecars(db_path)
    return existed


def remove_files(*paths: Path) -> bool:
    """Delete several files (missing ones ignored) and their SQLite sidecars; returns
    whether any listed file existed."""
    gone = False
    for p in paths:
        if p.exists():
            gone = True
        unlink_retry(p)
        if p.suffix == ".sqlite3":
            remove_sidecars(p)
    return gone
