"""Server-side observability: logging setup, request error logging and `/healthz` facts.

`configure_logging()` installs one readable handler on the root logger for the app's own
loggers (the process starts with none, so `logger.info` calls went nowhere). With
`FRAMEWORK_LOG_FILE` set it also writes the same lines to a rotating file (5 MB × 3), which
is what an operator attaches to a support request. `build.log` keeps printing for CLI
builds when no handler exists. Secret redaction is already installed by `config.py` on the
log-record factory, so every line here is cleaned the same way.

`RequestLogMiddleware` gives each HTTP request a short id, logs unhandled exceptions with
the method, path and id, and returns the id in `X-Request-ID` so a reported failure can be
found in the log. The exception is re-raised: FastAPI's own 500 handling is unchanged.
"""
from __future__ import annotations

import json
import logging
import os
import secrets
from logging.handlers import RotatingFileHandler
from pathlib import Path

from . import __version__, alerts, config

logger = logging.getLogger("framework.server")

LOG_LEVEL_ENV = "FRAMEWORK_LOG_LEVEL"
LOG_FILE_ENV = "FRAMEWORK_LOG_FILE"
_DEFAULT_LEVEL = "INFO"
LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"
LOG_DATEFMT = "%Y-%m-%dT%H:%M:%S%z"
LOG_FILE_MAX_BYTES = 5_000_000
LOG_FILE_BACKUPS = 3


def log_level_name() -> str:
    """The configured level (`FRAMEWORK_LOG_LEVEL`), or INFO when unset or unrecognised."""
    name = os.getenv(LOG_LEVEL_ENV, _DEFAULT_LEVEL).strip().upper()
    return name if name in ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL") else _DEFAULT_LEVEL


def log_file_path() -> Path | None:
    """The rotating log file (`FRAMEWORK_LOG_FILE`), or None when logging to stderr only."""
    raw = os.getenv(LOG_FILE_ENV, "").strip()
    return Path(raw).expanduser().resolve() if raw else None


def configure_logging() -> None:
    """Send the app's INFO-and-up logs to stderr in one format, at `FRAMEWORK_LOG_LEVEL`,
    and to `FRAMEWORK_LOG_FILE` (rotating) when set. Safe to call more than once; uvicorn's
    own access/error loggers keep their handlers."""
    level = log_level_name()
    root = logging.getLogger()
    if not root.handlers:
        logging.basicConfig(level=level, format=LOG_FORMAT, datefmt=LOG_DATEFMT)
    target = log_file_path()
    if target is not None:
        already = any(
            isinstance(h, RotatingFileHandler) and Path(h.baseFilename) == target
            for h in root.handlers
        )
        if not already:
            target.parent.mkdir(parents=True, exist_ok=True)
            handler = RotatingFileHandler(
                target, maxBytes=LOG_FILE_MAX_BYTES, backupCount=LOG_FILE_BACKUPS, encoding="utf-8"
            )
            handler.setFormatter(logging.Formatter(LOG_FORMAT, datefmt=LOG_DATEFMT))
            handler.setLevel(level)
            root.addHandler(handler)
    root.setLevel(level)


def build_info() -> dict | None:
    """The committed bundle's build stamp (reader/static/dist/build-stamp.json), or None."""
    try:
        stamp = json.loads((config.STATIC_DIR / "dist" / "build-stamp.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    files = stamp.get("files")
    sha = stamp.get("sha256")
    if not isinstance(sha, str):
        return None
    return {"sha256": sha, "source_files": len(files) if isinstance(files, list) else None}


def health() -> dict:
    """What `/healthz` reports: liveness, version, installed titles, data folder and build.
    In hosted mode it leaves out paths on disk (data dir, log file) and adds the public
    disk figures, with `status: degraded` under `ALERT_DISK_MIN_FREE_MB`."""
    data_dir = config.DATA_DIR
    log_file = log_file_path()
    if config.hosted_mode():
        payload = {
            "status": "ok",
            "version": __version__,
            "installed_titles": config.installed_titles(),
            "build": build_info(),
            **alerts.disk_report(),
        }
        if alerts.disk_degraded():
            payload["status"] = "degraded"
        return payload
    return {
        "status": "ok",
        "version": __version__,
        "installed_titles": config.installed_titles(),
        "data_dir": str(data_dir),
        "data_dir_exists": data_dir.is_dir(),
        "build": build_info(),
        "log_level": log_level_name(),
        "log_file": str(log_file) if log_file else None,
    }


class RequestLogMiddleware:
    """Per-request id in `X-Request-ID`; unhandled exceptions logged with method/path/id."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return
        request_id = secrets.token_hex(6)
        state = scope.setdefault("state", {})
        state["request_id"] = request_id

        async def send_with_id(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                headers.append((b"x-request-id", request_id.encode("ascii")))
                message = {**message, "headers": headers}
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        except Exception:
            logger.exception("unhandled error on %s %s (request_id=%s)",
                             scope.get("method"), scope.get("path"), request_id)
            alerts.notify("server_error",
                          f"{scope.get('method')} {scope.get('path')} (request_id={request_id})")
            raise
