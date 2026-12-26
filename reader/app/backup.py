"""Backup, verify and restore the local data folder.

Usage (run from reader/):
    python -m app.backup create [--out FILE]
    python -m app.backup list ARCHIVE
    python -m app.backup verify ARCHIVE
    python -m app.backup restore ARCHIVE --yes

A backup is a zip holding `manifest.json` plus one consistent copy of every known store —
made with SQLite's online backup API, so WAL content is included — and the generated tree
JSON files (`tree*.json`, `usc-tree-*.json`). `reader/.env` (API keys) and the access token
are never included: a backup is data, not credentials. `verify` and `restore` accept only
those exact store and tree file names, each with the database kind its name implies, so a
hand-made manifest cannot write any other file into the data folder.

`verify` checks the manifest, every file's size and SHA-256, and runs SQLite's
`PRAGMA quick_check` on each database. `restore` verifies first, writes a safety backup of
the current data folder next to the archive (`pre-restore-*.zip`), then replaces the files
atomically (removing stale `-wal`/`-shm`/`-journal` sidecars). Stop the server before
restoring; files that are not in the archive are left as they are.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from . import __version__, config, migrate, store

FORMAT = "framework-backup"
FORMAT_VERSION = 1
MANIFEST = "manifest.json"
MAX_MANIFEST_BYTES = 8 * 1024 * 1024
# `--only critical`: the small stores that matter most for a hosted deployment - accounts
# (credentials can be rebuilt, subscribers cannot), workspaces, and the source selection.
CRITICAL_KINDS = frozenset({"accounts", "workspaces", "sources", "chats", "follows"})
# Matched with fullmatch and [0-9]: `$` accepts a trailing newline and `\d` any Unicode digit.
_HEX64 = re.compile(r"[0-9a-f]{64}")
_TREE_FILES = re.compile(r"(?:tree|tree-[0-9]+|usc-tree-[0-9]+)\.json")
_NUMBERED_STORES = (
    (re.compile(r"title-[0-9]+\.sqlite3"), "cfr"),
    (re.compile(r"title29\.sqlite3"), "cfr"),            # legacy Title 29 name (config.db_path)
    (re.compile(r"usc-[0-9]+\.sqlite3"), "usc"),
)


class BackupError(Exception):
    """A backup cannot be made, read, verified or restored."""


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def store_kind(name: str) -> str | None:
    """The store kind a data-folder file name belongs to, "tree" for a tree JSON file, or None
    for anything a backup never holds (keys, the access token, scratch files…)."""
    for pattern, kind in _NUMBERED_STORES:
        if pattern.fullmatch(name):
            return kind
    for kind, spec in migrate.KINDS.items():
        if "{N}" not in spec.file and name == spec.file:
            return kind
    if _TREE_FILES.fullmatch(name):
        return "tree"
    return None


def _snapshot_sqlite(src: Path, dest: Path) -> None:
    """A consistent copy of a database that may be open elsewhere (SQLite online backup)."""
    journal = src.with_name(src.name + "-journal")
    wal = src.with_name(src.name + "-wal")
    if journal.exists() and journal.stat().st_size > 0:
        # An unrecovered hot journal makes a read-only open fail; recover a private copy of
        # the database + journal/WAL and snapshot that instead of touching the live files.
        with tempfile.TemporaryDirectory(prefix="fw-backup-hot-") as td:
            copy = Path(td) / src.name
            shutil.copy2(src, copy)
            shutil.copy2(journal, copy.with_name(copy.name + "-journal"))
            if wal.exists():
                shutil.copy2(wal, copy.with_name(copy.name + "-wal"))
            with closing(sqlite3.connect(copy, timeout=10.0)) as s:
                s.execute("PRAGMA busy_timeout=10000")
                s.execute("SELECT count(*) FROM sqlite_master").fetchone()   # rolls journal back
                with closing(sqlite3.connect(dest)) as d:
                    s.backup(d)
        return
    with closing(sqlite3.connect(f"{src.resolve().as_uri()}?mode=ro", uri=True, timeout=10.0)) as s:
        s.execute("PRAGMA busy_timeout=10000")
        with closing(sqlite3.connect(dest)) as d:
            s.backup(d)


def _data_files(kinds: frozenset[str] | None = None) -> list[tuple[Path, dict]]:
    """(path, manifest metadata) for everything a backup includes. `kinds` restricts the
    store kinds to include (tree JSON files have no kind and are included only without it)."""
    out: list[tuple[Path, dict]] = []
    seen: set[Path] = set()
    for s in migrate.stores():
        if s.path.exists() and s.path not in seen and store_kind(s.path.name) == s.kind:
            if kinds is not None and s.kind not in kinds:
                continue
            seen.add(s.path)
            out.append((s.path, {"kind": s.kind, "target": s.target, "sqlite": True}))
    if kinds is not None:
        return out
    data_dir = config.DATA_DIR
    if data_dir.exists():
        for p in sorted(data_dir.iterdir()):
            if not p.is_file() or p in seen or not _TREE_FILES.fullmatch(p.name):
                continue
            seen.add(p)
            out.append((p, {"sqlite": False}))
    return out


def create(out: Path | None = None, only: str | None = None) -> dict:
    """Write a backup archive; returns {path, files, bytes, created_at}."""
    if only not in (None, "critical"):
        raise BackupError(f"unknown --only selector: {only!r}")
    out = Path(out) if out is not None else Path.cwd() / f"framework-backup-{_stamp()}.zip"
    if out.exists():
        raise BackupError(f"{out} already exists")
    out.parent.mkdir(parents=True, exist_ok=True)
    files = _data_files(CRITICAL_KINDS if only == "critical" else None)
    entries: list[dict] = []
    partial = out.with_name(out.name + ".partial")
    try:
        with tempfile.TemporaryDirectory(prefix="fw-backup-") as td, \
                zipfile.ZipFile(partial, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            tmpdir = Path(td)
            for path, meta in files:
                snap = tmpdir / path.name
                if meta["sqlite"]:
                    _snapshot_sqlite(path, snap)
                else:
                    shutil.copyfile(path, snap)
                entry: dict = {"name": path.name, "sha256": _sha256(snap), "bytes": snap.stat().st_size, **meta}
                if meta["sqlite"]:
                    try:
                        entry["schema_version"] = migrate.read_version(snap)
                    except sqlite3.Error:
                        entry["schema_version"] = None
                entries.append(entry)
                zf.write(snap, arcname=path.name)
            manifest = {
                "format": FORMAT, "format_version": FORMAT_VERSION, "app_version": __version__,
                "created_at": _now(), "data_dir": str(config.DATA_DIR), "files": entries,
            }
            zf.writestr(MANIFEST, json.dumps(manifest, indent=2, sort_keys=True) + "\n")
        os.replace(partial, out)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    return {"path": str(out), "files": len(entries), "bytes": out.stat().st_size,
            "created_at": manifest["created_at"]}


def _manifest(zf: zipfile.ZipFile) -> dict:
    """Read and validate the manifest inside an open archive."""
    try:
        info = zf.getinfo(MANIFEST)
    except KeyError as exc:
        raise BackupError(f"archive has no {MANIFEST}") from exc
    if info.file_size > MAX_MANIFEST_BYTES:
        raise BackupError("manifest.json is unexpectedly large")
    try:
        manifest = json.loads(zf.read(MANIFEST).decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as exc:
        raise BackupError(f"manifest.json is not valid JSON: {exc}") from exc
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
        raise BackupError("not a FRAMEWORK backup archive (bad format)")
    if manifest.get("format_version") != FORMAT_VERSION:
        raise BackupError(f"unsupported backup format version {manifest.get('format_version')!r}")
    files = manifest.get("files")
    if not isinstance(files, list):
        raise BackupError("manifest.json has no files list")
    seen: set[str] = set()
    for entry in files:
        if not isinstance(entry, dict):
            raise BackupError("manifest.json has a malformed file entry")
        name = entry.get("name")
        kind = store_kind(name) if isinstance(name, str) else None
        if not isinstance(name, str) or kind is None or name in seen:
            raise BackupError(f"manifest.json has an unsafe or duplicate file name: {name!r}")
        is_sqlite = entry.get("sqlite")
        if kind == "tree":
            if is_sqlite is not False or entry.get("kind") is not None:
                raise BackupError(f"manifest.json describes {name} as a database; it is a tree file")
        elif is_sqlite is not True or entry.get("kind") != kind:
            raise BackupError(f"manifest.json has the wrong kind for {name}: expected a {kind} database")
        if not isinstance(entry.get("bytes"), int) or entry["bytes"] < 0:
            raise BackupError(f"manifest.json has a bad byte count for {name}")
        if not isinstance(entry.get("sha256"), str) or not _HEX64.fullmatch(entry["sha256"]):
            raise BackupError(f"manifest.json has a bad SHA-256 for {name}")
        seen.add(name)
    return manifest


def _open(archive: Path) -> zipfile.ZipFile:
    archive = Path(archive)
    if not archive.exists():
        raise BackupError(f"{archive} does not exist")
    try:
        return zipfile.ZipFile(archive)
    except (zipfile.BadZipFile, OSError) as exc:
        raise BackupError(f"not a readable zip archive: {exc}") from exc


def read_manifest(archive: Path) -> dict:
    """The validated manifest of a backup archive (no file contents are checked)."""
    with _open(archive) as zf:
        return _manifest(zf)


def verify(archive: Path) -> dict:
    """Check the archive structure, every file's size/SHA-256 and each SQLite database."""
    archive = Path(archive)
    with _open(archive) as zf, tempfile.TemporaryDirectory(prefix="fw-verify-") as td:
        manifest = _manifest(zf)
        names = set(zf.namelist())
        listed = {entry["name"] for entry in manifest["files"]}
        extra = names - listed - {MANIFEST}
        missing = listed - names
        if extra:
            raise BackupError(f"archive has files not in its manifest: {sorted(extra)}")
        if missing:
            raise BackupError(f"archive is missing files listed in its manifest: {sorted(missing)}")
        tmpdir = Path(td)
        checks: list[dict] = []
        for entry in manifest["files"]:
            name = entry["name"]
            target = tmpdir / name if entry.get("sqlite") else None
            digest = hashlib.sha256()
            size = 0
            with zf.open(entry["name"]) as src:
                sink = target.open("wb") if target is not None else None
                try:
                    for chunk in iter(lambda: src.read(1 << 20), b""):
                        digest.update(chunk)
                        size += len(chunk)
                        if sink is not None:
                            sink.write(chunk)
                finally:
                    if sink is not None:
                        sink.close()
            if size != entry["bytes"]:
                raise BackupError(f"{name}: size is {size} bytes, manifest says {entry['bytes']}")
            if digest.hexdigest() != entry["sha256"]:
                raise BackupError(f"{name}: SHA-256 does not match the manifest")
            detail = "sha256 ok"
            if target is not None:
                try:
                    with closing(sqlite3.connect(f"{target.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0)) as con:
                        row = con.execute("PRAGMA quick_check").fetchone()
                except sqlite3.Error as exc:
                    raise BackupError(f"{name}: not a readable SQLite database ({type(exc).__name__}: {exc})") from None
                result = row[0] if row else ""
                if result != "ok":
                    raise BackupError(f"{name}: SQLite quick_check failed: {result or 'no result'}")
                detail = "sha256 ok, sqlite quick_check ok"
            checks.append({"name": name, "bytes": size, "check": detail})
        return {"ok": True, "archive": str(archive), "created_at": manifest.get("created_at"),
                "app_version": manifest.get("app_version"), "files": len(checks), "checks": checks}


def restore(archive: Path, confirm: bool = False) -> dict:
    """Replace the data folder's backed-up files with the archive's, after a safety backup."""
    archive = Path(archive)
    if not confirm:
        raise BackupError("restore replaces the files in the data folder; pass --yes to proceed")
    verify(archive)
    safety: str | None = None
    if _data_files():
        safety = create(archive.parent / f"pre-restore-{_stamp()}.zip")["path"]
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    # Close this process's read handles before any file is replaced (Windows refuses to
    # replace an open file), and strip sidecars before/after each swap so an old journal or
    # WAL can never be replayed into the restored database.
    store.reset_connections()
    with _open(archive) as zf:
        manifest = _manifest(zf)
        for entry in manifest["files"]:
            name = entry["name"]
            target = config.DATA_DIR / name
            fd, tmp_name = tempfile.mkstemp(prefix=f".{name}.", dir=config.DATA_DIR)
            try:
                with os.fdopen(fd, "wb") as fh, zf.open(name) as src:
                    shutil.copyfileobj(src, fh, length=1 << 20)
                for suffix in ("-wal", "-shm", "-journal"):
                    target.with_name(target.name + suffix).unlink(missing_ok=True)
                os.replace(tmp_name, target)
            except BaseException:
                Path(tmp_name).unlink(missing_ok=True)
                raise
            for suffix in ("-wal", "-shm", "-journal"):
                target.with_name(target.name + suffix).unlink(missing_ok=True)
    store.reset_connections()
    return {"archive": str(archive), "restored": len(manifest["files"]), "safety_backup": safety}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.backup",
        description="Back up, verify and restore the FRAMEWORK data folder (reader/data).",
    )
    sub = parser.add_subparsers(dest="command", required=True)
    p_create = sub.add_parser("create", help="write a backup zip")
    p_create.add_argument("--out", type=Path, help="archive path (default: ./framework-backup-<stamp>.zip)")
    p_create.add_argument("--only", choices=("critical",), metavar="KIND",
                          help="only the critical stores (accounts, workspaces, sources)")
    p_list = sub.add_parser("list", help="print an archive's manifest")
    p_list.add_argument("archive", type=Path)
    p_verify = sub.add_parser("verify", help="check an archive's files and databases")
    p_verify.add_argument("archive", type=Path)
    p_restore = sub.add_parser("restore", help="replace the data folder with an archive's files")
    p_restore.add_argument("archive", type=Path)
    p_restore.add_argument("--yes", action="store_true", help="confirm replacing files in the data folder")
    args = parser.parse_args(argv)
    try:
        if args.command == "create":
            res = create(args.out, only=getattr(args, "only", None))
            print(f"Wrote {res['path']} ({res['files']} files, {res['bytes']} bytes)")
        elif args.command == "list":
            manifest = read_manifest(args.archive)
            print(f"FRAMEWORK backup {manifest.get('created_at')} (app {manifest.get('app_version')}, "
                  f"{len(manifest['files'])} files)")
            for entry in manifest["files"]:
                version = entry.get("schema_version")
                extra = f", schema {version}" if entry.get("sqlite") else ""
                print(f"  {entry['name']}  {entry['bytes']} bytes{extra}")
        elif args.command == "verify":
            res = verify(args.archive)
            print(f"OK: {res['files']} files verified in {res['archive']} "
                  f"(backup from {res['created_at']}, app {res['app_version']})")
        elif args.command == "restore":
            res = restore(args.archive, confirm=args.yes)
            saved = f"; previous data saved to {res['safety_backup']}" if res["safety_backup"] else ""
            print(f"Restored {res['restored']} files to {config.DATA_DIR}{saved}")
    except BackupError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
