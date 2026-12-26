"""Scheduled hosted ingest: refresh served federal corpora behind an integrity gate.

A deployable, process-external runner for hosted FRAMEWORK servers (docker compose `ingest`
sidecar, host cron or systemd timer):

    python -m app.ingest_schedule --once            # one cycle, then exit
    python -m app.ingest_schedule --loop            # cycles every INGEST_INTERVAL (default 86400 s)
    python -m app.ingest_schedule --dry-run         # report what is due; write nothing
    python -m app.ingest_schedule --corpus cfr,fr   # limit a cycle to named corpora

What it does each cycle:
- discovers the installed corpora the source selection has switched on (`sources/selection.py`);
- Federal Register and Public Laws refresh incrementally; CFR, U.S. Code, Constitution and
  Unified Agenda rebuild only when upstream publishes a newer edition than the installed one;
- snapshots the single corpus unit about to change, runs its builder, then runs
  `app.integrity.run(corpus=..., title=..., online=False)`; any failing or error check (or a
  builder exception) restores the snapshot, never promotes, and raises an `ingest_failed` alert;
- on a promotion, writes `DATA_DIR/ingest-status.json` and bumps `DATA_DIR/ingest-reload.stamp`
  so the serving app reloads stores without a restart (see `ReloadWatcher` in `app/main.py`).

An exclusive non-blocking lock (`DATA_DIR/ingest.lock`) keeps concurrent runs from racing.
No HTTP routes, no schema changes; every outbound request goes through the existing sanctioned
federal clients with the FRAMEWORK User-Agent.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import shutil
import signal
import sqlite3
import sys
import tempfile
import threading
import time
import urllib.request
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterator

from . import (
    agenda,
    alerts,
    build,
    changes,
    config,
    constitution,
    fr_build,
    fr_store,
    fsutil,
    gov_http,
    integrity,
    library,
    plaw,
    store,
    usc_build,
    usc_client,
    usc_store,
)

logger = logging.getLogger("framework.ingest")

CORPORA = ("cfr", "fr", "usc", "constitution", "plaw", "agenda")
DEFAULT_INTERVAL = 86400
LOCK_NAME = "ingest.lock"
STATUS_NAME = "ingest-status.json"
STAMP_NAME = "ingest-reload.stamp"
ROLLBACK_NAME = ".ingest-rollback"
POLL_INTERVAL_SEC = 30.0

try:
    import fcntl
except ImportError:                      # Windows
    fcntl = None                         # type: ignore[assignment]
try:
    import msvcrt
except ImportError:                      # POSIX
    msvcrt = None                        # type: ignore[assignment]


# ---------------------------------------------------------------------------
# Runtime files (all inside DATA_DIR, computed at call time so tests can patch it)
# ---------------------------------------------------------------------------

def lock_path() -> Path:
    return Path(config.DATA_DIR) / LOCK_NAME


def status_path() -> Path:
    return Path(config.DATA_DIR) / STATUS_NAME


def stamp_path() -> Path:
    return Path(config.DATA_DIR) / STAMP_NAME


def rollback_root() -> Path:
    return Path(config.DATA_DIR) / ROLLBACK_NAME


def _iso(now: datetime | None = None) -> str:
    dt = now or datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat()


def _err(exc: BaseException) -> str:
    return str(exc) or type(exc).__name__


# ---------------------------------------------------------------------------
# Exclusive file lock (single writer)
# ---------------------------------------------------------------------------

class LockBusy(RuntimeError):
    """Another ingest run holds DATA_DIR/ingest.lock."""


@contextmanager
def cycle_lock() -> Iterator[None]:
    """Hold an exclusive non-blocking lock on `DATA_DIR/ingest.lock`; raises `LockBusy` if held."""
    path = lock_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fh = open(path, "a+b")               # noqa: SIM115 - held for the whole cycle
    try:
        if fcntl is not None:
            try:
                fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as exc:
                raise LockBusy("another ingest run is active") from exc
        elif msvcrt is not None:
            if path.stat().st_size == 0:
                fh.write(b"\0")
                fh.flush()
            fh.seek(0)
            try:
                msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as exc:
                raise LockBusy("another ingest run is active") from exc
        yield
    finally:
        try:
            if fcntl is not None:
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
            elif msvcrt is not None:
                fh.seek(0)
                msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
        except OSError:
            pass
        fh.close()


# ---------------------------------------------------------------------------
# Targets, discovery and schedule gating
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class CorpusTarget:
    corpus: str
    title: int | None = None

    @property
    def key(self) -> str:
        return f"{self.corpus}:{self.title}" if self.title is not None else self.corpus


@dataclass
class Check:
    """Result of comparing an installed corpus with its upstream edition."""

    due: bool
    edition: str | None = None
    error: str | None = None
    note: str | None = None
    upstream: dict | None = None


def _source_id(corpus: str) -> str:
    return {"plaw": "public_laws", "agenda": "unified_agenda"}.get(corpus, corpus)


def discover_served_corpora() -> list[CorpusTarget]:
    """Installed corpora and titles the source selection has switched on.

    Never downloads or installs anything: only stores that already exist on disk and are
    enabled in the effective selection (saved selection, else the derived default) are
    returned. A title removed from a saved selection's scope is left alone."""
    from .sources import selection

    sel, _saved = selection.current()
    src = sel["sources"]
    targets: list[CorpusTarget] = []
    if src["cfr"]["enabled"]:
        want_cfr = set(selection.cfr_titles_of(sel))
        targets += [CorpusTarget("cfr", t) for t in config.installed_titles() if t in want_cfr]
    if src["fr"]["enabled"] and fr_store.exists():
        targets.append(CorpusTarget("fr"))
    if src["usc"]["enabled"]:
        want_usc = set(selection.usc_titles_of(sel))
        targets += [CorpusTarget("usc", t) for t in usc_store.installed_titles() if t in want_usc]
    if src["constitution"]["enabled"] and constitution.exists():
        targets.append(CorpusTarget("constitution"))
    if src["public_laws"]["enabled"] and plaw.exists():
        targets.append(CorpusTarget("plaw"))
    if src["unified_agenda"]["enabled"] and agenda.exists():
        targets.append(CorpusTarget("agenda"))
    return targets


def _manual_schedule_skip(corpus: str) -> str | None:
    """A saved selection may set a source's schedule to "manual" (never refresh on its own)."""
    from .sources import selection

    sel, is_saved = selection.current()
    if not is_saved:
        return None
    entry = sel["sources"].get(_source_id(corpus))
    if entry and entry.get("schedule") == "manual":
        return "manual schedule in the saved source selection"
    return None


# ---------------------------------------------------------------------------
# Upstream edition checks (read-only: no store is modified here)
# ---------------------------------------------------------------------------

def check_cfr(target: CorpusTarget, now: datetime) -> Check:
    title = int(target.title or 0)
    inst = library.installed(title)
    if inst is None:
        return Check(False, note="not installed")
    installed_edition = inst.get("edition")
    try:
        titles = library.ecfr_titles(refresh=True)
    except Exception as exc:
        return Check(False, edition=installed_edition, error=f"eCFR: {_err(exc)}")
    info = next((t for t in titles if int(t.get("number", 0) or 0) == title), None)
    latest = (info or {}).get("up_to_date_as_of")
    if not latest:
        return Check(False, edition=installed_edition, error=f"eCFR lists no edition for Title {title}")
    return Check(bool(latest > (installed_edition or "")), edition=latest)


def check_usc(target: CorpusTarget, now: datetime) -> Check:
    title = int(target.title or 0)
    inst = usc_store.title_summary(title)
    if inst is None:
        return Check(False, note="not installed")
    installed_rp = inst.get("release_point")
    try:
        release = usc_client.current_release()
    except Exception as exc:
        return Check(False, edition=installed_rp, error=f"OLRC: {_err(exc)}")
    latest = release.get("release_point")
    return Check(latest != installed_rp, edition=latest, upstream=release)


def check_fr(target: CorpusTarget, now: datetime) -> Check:
    if not fr_store.exists():
        return Check(False, note="not built")
    meta = fr_store.read_meta()
    return Check(True, edition=meta.get("window_end") or meta.get("last_ok_at"))


def check_constitution(target: CorpusTarget, now: datetime) -> Check:
    if not constitution.exists():
        return Check(False, note="not installed")
    have = constitution.status()["meta"].get("edition")
    try:
        with gov_http.client() as c:
            ed = constitution.latest_edition(c)
    except Exception as exc:
        return Check(False, edition=have, error=f"GovInfo: {_err(exc)}")
    want = f"HMAN-{ed['congress']}"
    return Check(want != have, edition=want)


def check_plaw(target: CorpusTarget, now: datetime) -> Check:
    if not plaw.exists():
        return Check(False, note="not installed")
    st = plaw.status()
    try:
        scope = json.loads(st["meta"].get("scope") or "{}")
    except ValueError:
        scope = {}
    have = max(scope.get("congresses") or [0])
    try:
        with gov_http.client() as c:
            latest = max(plaw.available_congresses(c))
    except Exception as exc:
        return Check(False, edition=str(have) if have else None, error=f"GovInfo: {_err(exc)}")
    # A scope pinned to older Congresses has nothing `update()` would rewrite; the newest
    # Congress is re-read each cycle because laws are added to it as they are signed.
    due = bool(scope.get("follow")) or latest == have
    return Check(due, edition=str(latest))


def _agenda_edition() -> str | None:
    eds = agenda.status().get("editions") or []
    return str(eds[0]["edition"]) if eds else None


def check_agenda(target: CorpusTarget, now: datetime) -> Check:
    if not agenda.exists():
        return Check(False, note="not installed")
    have = _agenda_edition()
    try:
        with gov_http.client() as c:
            eds = agenda.parse_edition_list(gov_http.request(c, agenda.LIST_URL).text)
    except Exception as exc:
        return Check(False, edition=have, error=f"reginfo.gov: {_err(exc)}")
    latest = eds[0]["edition"] if eds else None
    if not latest:
        return Check(False, edition=have)
    return Check(have is None or latest > have, edition=str(latest))


CHECKERS: dict[str, Callable[[CorpusTarget, datetime], Check]] = {
    "cfr": check_cfr,
    "fr": check_fr,
    "usc": check_usc,
    "constitution": check_constitution,
    "plaw": check_plaw,
    "agenda": check_agenda,
}


def check_target(target: CorpusTarget, now: datetime) -> Check:
    checker = CHECKERS.get(target.corpus)
    if checker is None:
        raise ValueError(f"unknown corpus {target.corpus!r}")
    return checker(target, now)


# ---------------------------------------------------------------------------
# Snapshot, integrity gate and rollback (one corpus unit at a time)
# ---------------------------------------------------------------------------

_ERR_MAX = 600


def _clean(text: object) -> str:
    return config.redact_secrets(str(text))[: _ERR_MAX]


def _noop(*_args: object, **_kwargs: object) -> None:
    return None


@dataclass
class TargetResult:
    key: str
    corpus: str
    title: int | None
    outcome: str                    # updated | unchanged | failed | skipped | would_update
    edition: str | None = None
    error: str | None = None
    note: str | None = None
    at: str = ""
    elapsed_sec: float = 0.0

    def to_dict(self) -> dict:
        return asdict(self)


def _snapshot_files(target: CorpusTarget) -> list[Path]:
    title = int(target.title or 0)
    if target.corpus == "cfr":
        return [config.db_path(title), config.tree_path(title)]
    if target.corpus == "usc":
        return [usc_store.db_path(title), usc_store.tree_path(title)]
    if target.corpus == "fr":
        return [fr_store.db_path()]
    if target.corpus == "constitution":
        return [constitution.db_path()]
    if target.corpus == "plaw":
        return [plaw.db_path()]
    if target.corpus == "agenda":
        return [agenda.db_path()]
    return []


def _tmp_patterns(target: CorpusTarget) -> list[str]:
    t = target.title
    if target.corpus == "cfr":
        return [f"title-{t}.tmp*", f"title-{t}.xml.tmp*", f"title-{t}.piece*.xml.tmp*",
                f"tree-{t}.json.tmp*"]
    if target.corpus == "usc":
        return [f"usc-{t}.zip.tmp*", f"usc-{t}.xml.tmp*", f"usc-{t}.sqlite3.tmp*",
                f"usc-tree-{t}.json.tmp*"]
    if target.corpus == "fr":
        return ["fr.sqlite3.tmp*"]
    if target.corpus == "plaw":
        return ["plaw.sqlite3.tmp*", "plaw-*.zip.tmp*"]
    if target.corpus == "agenda":
        return ["agenda.sqlite3.tmp*", "agenda-*.xml.tmp*", "agenda-*.zip.tmp*"]
    if target.corpus == "constitution":
        return ["constitution.sqlite3.tmp*", "constitution.zip.tmp*"]
    return []


def _cleanup_tmp(target: CorpusTarget) -> None:
    """Delete partial staging files a failed build or update left behind."""
    data_dir = Path(config.DATA_DIR)
    if not data_dir.exists():
        return
    for pattern in _tmp_patterns(target):
        for path in data_dir.glob(pattern):
            try:
                if path.is_file():
                    path.unlink(missing_ok=True)
            except OSError:
                pass


def _sqlite_backup(src_path: Path, dst_path: Path) -> None:
    """A consistent snapshot of a live SQLite store (WAL included) via the backup API."""
    src = sqlite3.connect(f"{src_path.resolve().as_uri()}?mode=ro", uri=True, timeout=5.0)
    try:
        dst = sqlite3.connect(str(dst_path))
        try:
            with dst:
                src.backup(dst)
        finally:
            dst.close()
    finally:
        src.close()


def _snapshot_root(target: CorpusTarget) -> Path:
    return rollback_root() / target.key.replace(":", "-")


def snapshot_target(target: CorpusTarget) -> list[tuple[Path, Path]]:
    """Copy the single corpus unit's live files into `.ingest-rollback/<key>/`."""
    root = _snapshot_root(target)
    shutil.rmtree(root, ignore_errors=True)
    root.mkdir(parents=True, exist_ok=True)
    pairs: list[tuple[Path, Path]] = []
    for live in _snapshot_files(target):
        if not live.exists():
            continue
        snap = root / live.name
        if live.suffix == ".sqlite3":
            _sqlite_backup(live, snap)
        else:
            shutil.copy2(live, snap)
        pairs.append((live, snap))
    return pairs


def _release_handles(target: CorpusTarget) -> None:
    """Close this process's cached handles on the corpus being replaced (Windows swap retry)."""
    try:
        if target.title is not None and target.corpus in ("cfr", "usc"):
            store.release_title(int(target.title))
        store.clear_caches()
        if target.corpus == "usc":
            usc_store.clear_caches()
    except Exception:
        pass


def restore_snapshot(target: CorpusTarget, pairs: list[tuple[Path, Path]]) -> None:
    """Put the snapshotted files back (stale `-wal`/`-shm` removed first) and drop the copies."""
    try:
        library.reload_installed()
    except Exception:
        pass
    for live, snap in pairs:
        if not snap.exists():
            continue
        if live.suffix == ".sqlite3":
            fsutil.remove_sidecars(live)
        build._replace_with_retry(snap, live, before=lambda t=target: _release_handles(t))
    discard_snapshots(target)
    try:
        library.reload_installed()
    except Exception:
        pass


def discard_snapshots(target: CorpusTarget) -> None:
    shutil.rmtree(_snapshot_root(target), ignore_errors=True)


def integrity_gate(target: CorpusTarget) -> str | None:
    """Run the offline integrity report for the rebuilt unit; a fail/error status is a veto."""
    try:
        report = integrity.run(corpus=target.corpus, title=target.title, online=False)
    except Exception as exc:
        return f"integrity check raised {_err(exc)}"
    bad = [i for i in report.get("items", []) if str(i.get("status", "")).lower() in ("fail", "error")]
    if not bad:
        return None
    return "; ".join(
        f"{i.get('target')}:{i.get('check')} {i.get('detail')}" for i in bad[:3]
    )


# ---------------------------------------------------------------------------
# Builders
# ---------------------------------------------------------------------------

def build_target(target: CorpusTarget, check: Check, now: datetime) -> tuple[str | None, bool]:
    """Run the corpus's own builder/updater. Returns (edition after, whether it changed)."""
    t = target.title
    if target.corpus == "cfr":
        title = int(t or 0)
        inst = library.installed(title)
        if inst is None:
            raise ValueError(f"Title {title} isn't installed")
        try:
            build.build(title=title, force=True, scope=inst["scope"], progress=_noop,
                        before_install=lambda t=title: store.begin_swap(t), edition=check.edition,
                        record_changes=False)
        finally:
            store.end_swap(title)
        return check.edition, True
    if target.corpus == "usc":
        title = int(t or 0)
        release: dict = check.upstream if isinstance(check.upstream, dict) else usc_client.current_release()
        res = usc_build.build(title, force=True, release=release, progress=_noop, record_changes=False)
        return str(res.get("release_point") or release.get("release_point") or "") or None, True
    if target.corpus == "fr":
        res = fr_build.update(now=now, progress=_noop, record_changes=False)
        changed = bool((res.get("inserted") or 0) + (res.get("changed") or 0))
        return fr_store.read_meta().get("window_end"), changed
    if target.corpus == "constitution":
        constitution.build(force=True, progress=_noop, record_changes=False)
        return constitution.status()["meta"].get("edition"), True
    if target.corpus == "plaw":
        before = int(plaw.status().get("law_count") or 0)
        res = plaw.update(progress=_noop, record_changes=False)
        after = int(res.get("law_count") or 0) if isinstance(res, dict) else before
        meta = res.get("meta") if isinstance(res, dict) else None
        edition = str(meta.get("latest_congress")) if isinstance(meta, dict) and meta.get("latest_congress") else None
        return edition, after != before
    if target.corpus == "agenda":
        res = agenda.update(progress=_noop, record_changes=False)
        new_eds = res.get("new_editions") or [] if isinstance(res, dict) else []
        return _agenda_edition(), bool(new_eds)
    raise ValueError(f"unknown corpus {target.corpus!r}")


# ---------------------------------------------------------------------------
# One target, one cycle
# ---------------------------------------------------------------------------

def process_target(target: CorpusTarget, now: datetime, dry_run: bool = False) -> TargetResult:
    started = time.perf_counter()
    at = _iso(now)

    def _result(outcome: str, **extra: object) -> TargetResult:
        return TargetResult(target.key, target.corpus, target.title, outcome, at=at,
                            elapsed_sec=round(time.perf_counter() - started, 3), **extra)  # type: ignore[arg-type]

    skip = _manual_schedule_skip(target.corpus)
    if skip:
        return _result("skipped", note=skip)
    try:
        check = check_target(target, now)
    except Exception as exc:
        return _result("failed", error=_clean(_err(exc)))
    if check.error:
        return _result("failed", edition=check.edition, error=_clean(check.error))
    if not check.due:
        return _result("unchanged", edition=check.edition, note=check.note)
    if dry_run:
        return _result("would_update", edition=check.edition)
    try:
        pairs = snapshot_target(target)
    except Exception as exc:
        _cleanup_tmp(target)
        return _result("failed", edition=check.edition, error=_clean(f"snapshot failed: {_err(exc)}"))
    try:
        edition_after, changed = build_target(target, check, now)
    except Exception as exc:
        restore_snapshot(target, pairs)
        _cleanup_tmp(target)
        return _result("failed", edition=check.edition, error=_clean(_err(exc)))
    gate = integrity_gate(target)
    if gate:
        restore_snapshot(target, pairs)
        _cleanup_tmp(target)
        return _result("failed", edition=edition_after or check.edition,
                       error=_clean(f"integrity gate: {gate}"))
    discard_snapshots(target)
    try:
        changes.record_target(target.corpus, target.title, edition_after or check.edition)
    except Exception as exc:
        logger.exception("change recording failed for %s", target.key)
        alerts.notify("ingest_changes_failed", _clean(f"{target.key}: {exc}"))
    return _result("updated" if changed else "unchanged", edition=edition_after or check.edition)


def _emit_alerts(results: list[TargetResult]) -> None:
    failed = [r for r in results if r.outcome == "failed"]
    updated = [r for r in results if r.outcome == "updated"]
    if failed:
        detail = "; ".join(f"{r.key}: {r.error or 'failed'}" for r in failed)
        alerts.notify("ingest_failed", _clean(f"Hosted ingest failed: {detail}"))
    elif updated:
        detail = ", ".join(f"{r.key} -> {r.edition or 'updated'}" for r in updated)
        alerts.notify("ingest_ok", _clean(f"Hosted ingest updated {len(updated)} corpus item(s): {detail}"))


def run_cycle(targets: list[CorpusTarget] | None = None, *, now: datetime | None = None,
              dry_run: bool = False) -> dict:
    """Check and refresh every target once. Never raises for a single corpus failure."""
    moment = now or datetime.now(timezone.utc)
    if targets is None:
        targets = discover_served_corpora()
    if not dry_run:
        shutil.rmtree(rollback_root(), ignore_errors=True)
    results = [process_target(target, moment, dry_run) for target in targets]
    counts: dict[str, int] = {}
    for r in results:
        counts[r.outcome] = counts.get(r.outcome, 0) + 1
    failed = [r for r in results if r.outcome == "failed"]
    cycle = {
        "started_at": _iso(moment),
        "finished_at": _iso(),
        "dry_run": dry_run,
        "outcome": "failed" if failed else "ok",
        "counts": counts,
        "results": [r.to_dict() for r in results],
    }
    if not dry_run:
        write_status(cycle)
        if any(r.outcome == "updated" for r in results):
            write_reload_stamp(moment)
        _emit_alerts(results)
        _ping_heartbeat()
        if any(r.outcome == "updated" for r in results):
            try:
                library.reload_installed()
            except Exception:
                pass
    return cycle


# ---------------------------------------------------------------------------
# Status file, reload stamp, heartbeat
# ---------------------------------------------------------------------------

def _atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.replace(tmp, path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def _read_status() -> dict:
    try:
        data = json.loads(status_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def write_status(cycle: dict) -> dict:
    """Write ingest-status.json atomically, preserving each corpus's last_success_at."""
    prev = _read_status()
    raw_corpora = prev.get("corpora")
    prev_corpora: dict = raw_corpora if isinstance(raw_corpora, dict) else {}
    corpora: dict[str, dict] = {str(k): dict(v) for k, v in prev_corpora.items() if isinstance(v, dict)}
    for r in cycle.get("results", []):
        prev_entry = corpora.get(r["key"], {})
        entry = {
            "outcome": r["outcome"],
            "edition": r.get("edition"),
            "last_attempt_at": r.get("at"),
            "error": r.get("error"),
            "note": r.get("note"),
            "last_success_at": (r.get("at") if r["outcome"] in ("updated", "unchanged")
                                else prev_entry.get("last_success_at")),
        }
        corpora[r["key"]] = entry
    status = {
        "updated_at": _iso(),
        "cycle": {"started_at": cycle.get("started_at"), "finished_at": cycle.get("finished_at"),
                  "outcome": cycle.get("outcome"), "dry_run": bool(cycle.get("dry_run"))},
        "counts": cycle.get("counts") or {},
        "corpora": corpora,
        "results": cycle.get("results") or [],
    }
    _atomic_write(status_path(), json.dumps(status, indent=2, sort_keys=True) + "\n")
    return status


def write_reload_stamp(now: datetime | None = None) -> str:
    """Bump DATA_DIR/ingest-reload.stamp so the serving app calls library.reload_installed()."""
    token = f"{_iso(now)}#{time.time_ns()}"
    _atomic_write(stamp_path(), token + "\n")
    return token


def _ping_heartbeat() -> None:
    url = config.ingest_heartbeat_url()
    if not url:
        return
    try:
        with urllib.request.urlopen(url, timeout=5.0):
            pass
    except Exception as exc:
        logger.warning("ingest heartbeat ping failed: %s", type(exc).__name__)


# ---------------------------------------------------------------------------
# Reload watcher (used by app/main.py so a running server sees promoted stores)
# ---------------------------------------------------------------------------

class ReloadWatcher:
    """Poll DATA_DIR/ingest-reload.stamp; call `library.reload_installed()` when it advances.

    A stamp that already existed when the watcher started is the baseline (no reload on
    startup); only a new value triggers the reload. Disabled in tests by the caller."""

    def __init__(self, path: Path | None = None, poll_interval: float = POLL_INTERVAL_SEC) -> None:
        self._path = path
        self.poll_interval = poll_interval
        self._seen: str | None = None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.reloads = 0

    def _stamp(self) -> str:
        path = self._path or stamp_path()
        try:
            return path.read_text(encoding="utf-8").strip()
        except OSError:
            return ""

    def baseline(self) -> None:
        self._seen = self._stamp()

    def poll(self) -> bool:
        text = self._stamp()
        if self._seen is None:
            self._seen = text
            return False
        if not text or text == self._seen:
            return False
        self._seen = text
        try:
            library.reload_installed()
        except Exception:
            logger.exception("ingest reload failed")
            return False
        self.reloads += 1
        return True

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self.baseline()
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, name="ingest-reload-watch", daemon=True)
        self._thread.start()

    def _loop(self) -> None:
        while not self._stop.wait(self.poll_interval):
            self.poll()

    def stop(self) -> None:
        self._stop.set()
        thread = self._thread
        self._thread = None
        if thread is not None and thread.is_alive():
            thread.join(timeout=5)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _parse_corpora(raw: str | None) -> list[str] | None:
    if not raw:
        return None
    out: list[str] = []
    for tok in raw.split(","):
        tok = tok.strip()
        if tok not in CORPORA:
            raise argparse.ArgumentTypeError(
                f"unknown corpus {tok!r} (choose from {', '.join(CORPORA)})")
        if tok not in out:
            out.append(tok)
    return out


def run_once(only: list[str] | None = None, *, dry_run: bool = False,
             now: datetime | None = None) -> tuple[int, dict]:
    """Run one cycle under the ingest lock. Returns (exit code, report/status dict).

    `dry_run` takes no lock and writes nothing. Contended locks return exit code 0 with
    `{"locked": true}` without touching the status file."""
    if dry_run:
        targets = discover_served_corpora()
        if only:
            targets = [t for t in targets if t.corpus in only]
        cycle = run_cycle(targets, now=now, dry_run=True)
        return (1 if cycle.get("outcome") == "failed" else 0), cycle
    try:
        with cycle_lock():
            targets = discover_served_corpora()
            if only:
                targets = [t for t in targets if t.corpus in only]
            cycle = run_cycle(targets, now=now, dry_run=False)
    except LockBusy:
        return 0, {"locked": True, "outcome": "locked", "results": []}
    return (1 if cycle.get("outcome") == "failed" else 0), cycle


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.ingest_schedule",
        description="Refresh served federal corpora on a schedule, promote only editions that "
                    "pass the offline integrity gate, and alert on failures.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true", help="run one cycle and exit (default)")
    mode.add_argument("--loop", action="store_true",
                      help="run a cycle every --interval seconds until SIGTERM/SIGINT")
    parser.add_argument("--interval", type=int, default=None,
                        help=f"seconds between cycles in --loop mode (default INGEST_INTERVAL or {DEFAULT_INTERVAL})")
    parser.add_argument("--dry-run", action="store_true",
                        help="check what is due without building or writing anything")
    parser.add_argument("--corpus", help="comma-separated corpora to include: " + ", ".join(CORPORA))
    args = parser.parse_args(argv)
    try:
        only = _parse_corpora(args.corpus)
    except argparse.ArgumentTypeError as exc:
        parser.error(str(exc))
    interval = args.interval if args.interval is not None else config.ingest_interval()
    if interval <= 0:
        parser.error("--interval must be positive")

    if not args.loop:
        try:
            code, cycle = run_once(only, dry_run=args.dry_run)
        finally:
            alerts.flush()
        print(json.dumps(cycle, indent=2, sort_keys=True))
        return code

    stop = threading.Event()

    def _on_signal(_signum: int, _frame: object) -> None:
        stop.set()

    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)
    try:
        while not stop.is_set():
            try:
                _code, cycle = run_once(only, dry_run=args.dry_run)
                print(json.dumps(cycle, sort_keys=True), flush=True)
            except Exception as exc:            # a cycle must never kill the loop
                logger.exception("ingest cycle failed")
                print(json.dumps({"outcome": "failed", "error": config.redact_secrets(str(exc))}),
                      flush=True)
            alerts.flush()
            stop.wait(interval)
    finally:
        alerts.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
