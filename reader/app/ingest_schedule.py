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

import json
import logging
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterator

from . import (
    agenda,
    config,
    constitution,
    fr_store,
    gov_http,
    library,
    plaw,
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
