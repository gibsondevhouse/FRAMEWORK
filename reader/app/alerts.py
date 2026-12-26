"""Out-of-band alerting for a deployment (register OPS-005).

`notify(event, detail)` posts `{event, detail, at}` to `ALERT_WEBHOOK_URL` when it is set -
rate-limited per event key and delivered on a background thread, so an alert never delays a
request or the news worker and a failing webhook never reaches the caller. Details are
redacted through `config.redact_secrets` before anything leaves the process. With no webhook
configured everything is a no-op, so local mode and the test suite pay nothing.

`worker_tick()` is the news worker's once-per-wake housekeeping: the `HEARTBEAT_URL`
dead-man ping and the low-disk check against `ALERT_DISK_MIN_FREE_MB` (which also drives
`/healthz` `status: degraded` in hosted mode).
"""
from __future__ import annotations

import json
import logging
import os
import queue
import shutil
import threading
import time
import urllib.request
from datetime import datetime, timezone

from . import config

logger = logging.getLogger("framework.alerts")

_MIN_INTERVAL_SEC = 300.0     # one alert per event key per window
_TIMEOUT_SEC = 5.0            # webhook / heartbeat timeouts
_MAX_DETAIL = 2000
_QUEUE_MAX = 64

_queue: queue.Queue[tuple[str, str]] = queue.Queue(maxsize=_QUEUE_MAX)
_lock = threading.Lock()
_last: dict[str, float] = {}
_worker_started = False
_worker_lock = threading.Lock()


def _webhook_url() -> str:
    return config.alert_webhook_url()


def _send(event: str, detail: str) -> None:
    """One best-effort POST; failures go to the log, never back to the caller."""
    url = _webhook_url()
    if not url:
        return
    payload = json.dumps(
        {"event": event, "detail": detail, "at": datetime.now(timezone.utc).isoformat()}
    ).encode("utf-8")
    req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=_TIMEOUT_SEC) as resp:
            if resp.status >= 400:
                logger.warning("alert %s was refused (HTTP %s)", event, resp.status)
    except OSError as exc:
        logger.warning("alert %s could not be delivered: %s", event, type(exc).__name__)


def _worker() -> None:
    while True:
        try:
            event, detail = _queue.get(timeout=30)
        except queue.Empty:
            continue
        try:
            _send(event, detail)
        except Exception:
            logger.exception("alert delivery failed")
        finally:
            _queue.task_done()


def _ensure_worker() -> None:
    global _worker_started
    with _worker_lock:
        if not _worker_started:
            _worker_started = True
            threading.Thread(target=_worker, name="fw-alerts", daemon=True).start()


def notify(event: str, detail: str) -> None:
    """Queue a rate-limited alert. Returns immediately and never raises."""
    try:
        if not _webhook_url() or not event:
            return
        detail = config.redact_secrets(str(detail)[:_MAX_DETAIL])
        with _lock:
            now = time.monotonic()
            prev = _last.get(event)
            if prev is not None and now - prev < _MIN_INTERVAL_SEC:
                return
            _last[event] = now
        try:
            _queue.put_nowait((event, detail))
        except queue.Full:
            return
        _ensure_worker()
    except Exception:  # pragma: no cover - an alert must never break its caller
        pass


def flush(timeout_sec: float = 5.0) -> None:
    """Wait (bounded) for already-queued alerts to finish delivering. Never raises.

    Alerts are posted on a daemon thread, so a one-shot CLI (`python -m app.ingest_schedule
    --once`) can exit before its `ingest_failed` / `ingest_ok` webhook POST completes. A
    no-op when no webhook is configured or nothing is queued."""
    try:
        if not _webhook_url() or not _worker_started or not _queue.unfinished_tasks:
            return
        joining = threading.Thread(target=_queue.join, name="fw-alerts-flush", daemon=True)
        joining.start()
        joining.join(max(0.0, float(timeout_sec)))
    except Exception:  # pragma: no cover - an alert must never break its caller
        pass


def _disk_mb() -> tuple[int, int]:
    """(free, total) megabytes on the data disk, or (-1, -1) when it cannot be read."""
    try:
        usage = shutil.disk_usage(config.DATA_DIR)
    except OSError:
        return (-1, -1)
    return (usage.free // (1024 * 1024), usage.total // (1024 * 1024))


def disk_report() -> dict:
    """The public, non-sensitive disk figures `/healthz` may add in hosted mode."""
    free_mb, total_mb = _disk_mb()
    if free_mb < 0:
        return {}
    return {"disk_free_mb": free_mb, "disk_total_mb": total_mb}


def disk_degraded() -> bool:
    """True when the data disk is below the operator's `ALERT_DISK_MIN_FREE_MB`."""
    minimum = config.alert_disk_min_free_mb()
    if minimum <= 0:
        return False
    free_mb, _ = _disk_mb()
    return 0 <= free_mb < minimum


def worker_tick() -> None:
    """The news worker's once-per-wake housekeeping: heartbeat ping, then the disk check."""
    heartbeat = config.heartbeat_url()
    if heartbeat:
        try:
            with urllib.request.urlopen(heartbeat, timeout=_TIMEOUT_SEC):
                pass
        except OSError as exc:
            logger.warning("heartbeat ping failed: %s", type(exc).__name__)
    minimum = config.alert_disk_min_free_mb()
    if minimum > 0:
        free_mb, _ = _disk_mb()
        if 0 <= free_mb < minimum:
            notify("disk_low", f"{free_mb} MB free on the data disk (below the {minimum} MB threshold)")


def _reset_for_tests() -> None:
    """Empty the rate-limit map and queue (test hook; production never calls it)."""
    global _worker_started
    with _lock:
        _last.clear()
    try:
        while True:
            _queue.get_nowait()
    except queue.Empty:
        pass
    with _worker_lock:
        _worker_started = False
    os.environ.pop("ALERT_WEBHOOK_URL", None)
