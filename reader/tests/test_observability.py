"""Server observability: `/healthz` facts, the build stamp, log level, request ids and the
unhandled-error log line, plus the OpenAPI response schemas of the core read routes."""
import io
import json
import logging
import logging.handlers
import os
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import config, observability, store
from app.main import app
from tests.base import HermeticTestCase


class _Capture(logging.Handler):
    def __init__(self):
        super().__init__()
        self.records: list[logging.LogRecord] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.records.append(record)


class HealthzTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.static = self.tmp / "static"
        (self.static / "dist").mkdir(parents=True)
        (self.static / "dist" / "build-stamp.json").write_text(
            json.dumps({"sha256": "a" * 64, "files": ["src/main.js"]}), encoding="utf-8")
        (self.tmp / "data").mkdir()
        os.environ["NEWS_SYNC"] = "0"          # keep lifespan from starting news-worker under test
        for patch in (mock.patch.object(config, "DATA_DIR", self.tmp / "data"),
                      mock.patch.object(config, "STATIC_DIR", self.static)):
            patch.start()
            self.addCleanup(patch.stop)
        store.reset_connections()
        self.addCleanup(store.reset_connections)

    def test_healthz_reports_build_data_dir_and_titles(self):
        with TestClient(app) as client:
            r = client.get("/healthz")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        from app import __version__ as app_version
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["version"], app_version)
        self.assertEqual(body["installed_titles"], [])
        self.assertEqual(body["data_dir"], str(self.tmp / "data"))
        self.assertTrue(body["data_dir_exists"])
        self.assertEqual(body["build"], {"sha256": "a" * 64, "source_files": 1})
        self.assertEqual(body["log_level"], "INFO")
        self.assertIsNone(body["log_file"])

    def test_log_file_writes_rotating_lines_next_to_stderr(self):
        root = logging.getLogger()
        saved_level, saved_handlers = root.level, list(root.handlers)

        def restore():
            for handler in list(root.handlers):
                if handler not in saved_handlers:
                    handler.close()
            root.setLevel(saved_level)
            root.handlers[:] = saved_handlers

        self.addCleanup(restore)
        log_path = self.tmp / "logs" / "framework.log"
        os.environ["FRAMEWORK_LOG_FILE"] = str(log_path)
        observability.configure_logging()
        observability.logger.info("hello from the log file test")
        observability.configure_logging()                     # a second call must not add a handler twice
        files = [h for h in root.handlers
                 if isinstance(h, logging.handlers.RotatingFileHandler) and Path(h.baseFilename) == log_path.resolve()]
        self.assertEqual(len(files), 1)
        self.assertIn("hello from the log file test", log_path.read_text(encoding="utf-8"))
        self.assertEqual(observability.log_file_path(), log_path.resolve())

    def test_data_dir_can_be_moved_by_environment(self):
        target = self.tmp / "elsewhere"
        with mock.patch.dict(os.environ, {"FRAMEWORK_DATA_DIR": str(target)}):
            self.assertEqual(config._resolve_data_dir(), target.resolve())
        os.environ["FRAMEWORK_DATA_DIR"] = "   "
        self.assertEqual(config._resolve_data_dir(), config.ROOT_DIR / "data")

    def test_python_m_app_version_prints_version_and_build(self):
        from app import __version__ as app_version
        from app.__main__ import main as app_main
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(app_main(["--version"]), 0)
        self.assertIn(f"FRAMEWORK {app_version} (build ", out.getvalue())

    def test_app_version_matches_the_frontend_package_version(self):
        from app import __version__
        pkg = json.loads((config.ROOT_DIR / "frontend" / "package.json").read_text(encoding="utf-8"))
        self.assertEqual(pkg["version"], __version__)

    def test_every_response_carries_a_fresh_request_id(self):
        with TestClient(app) as client:
            a = client.get("/healthz")
            b = client.get("/healthz")
        self.assertRegex(a.headers["x-request-id"], r"^[0-9a-f]{12}$")
        self.assertNotEqual(a.headers["x-request-id"], b.headers["x-request-id"])

    def test_build_info_is_none_without_a_stamp(self):
        (self.static / "dist" / "build-stamp.json").unlink()
        self.assertIsNone(observability.build_info())

    def test_log_level_comes_from_the_environment(self):
        os.environ["FRAMEWORK_LOG_LEVEL"] = "debug"
        self.assertEqual(observability.log_level_name(), "DEBUG")
        os.environ["FRAMEWORK_LOG_LEVEL"] = "not-a-level"
        self.assertEqual(observability.log_level_name(), "INFO")

    def test_logging_setup_installs_one_handler_and_sets_the_level(self):
        root = logging.getLogger()
        saved_level, saved_handlers = root.level, list(root.handlers)

        def restore():
            root.setLevel(saved_level)
            root.handlers[:] = saved_handlers

        self.addCleanup(restore)
        os.environ["FRAMEWORK_LOG_LEVEL"] = "WARNING"
        observability.configure_logging()
        self.assertEqual(root.level, logging.WARNING)
        count = len(root.handlers)
        observability.configure_logging()
        self.assertEqual(len(root.handlers), count)


class ErrorLoggingTests(HermeticTestCase):
    def test_an_unhandled_error_is_logged_with_method_path_and_request_id(self):
        mini = FastAPI()
        mini.add_middleware(observability.RequestLogMiddleware)

        @mini.get("/boom")
        def boom() -> dict:
            raise RuntimeError("kaboom")

        capture = _Capture()
        capture.setLevel(logging.INFO)
        observability.logger.addHandler(capture)
        self.addCleanup(observability.logger.removeHandler, capture)
        saved_level = observability.logger.level
        observability.logger.setLevel(logging.INFO)
        self.addCleanup(observability.logger.setLevel, saved_level)

        r = TestClient(mini, raise_server_exceptions=False).get("/boom")
        self.assertEqual((r.status_code, r.text), (500, "Internal Server Error"))
        self.assertEqual(len(capture.records), 1)
        record = capture.records[0]
        self.assertIn("GET /boom", record.getMessage())
        self.assertRegex(record.getMessage(), r"request_id=[0-9a-f]{12}")
        self.assertIsNotNone(record.exc_info)


class OpenApiResponseModelTests(HermeticTestCase):
    def test_core_read_routes_document_their_response_schemas(self):
        schema = app.openapi()
        components = schema["components"]["schemas"]
        self.assertIn("TitleSummary", components)
        self.assertIn("SearchResponse", components)
        self.assertIn("SectionResponse", components)
        self.assertIn("html", components["SectionResponse"]["properties"])

        def schema_of(method: str, path: str) -> str:
            return json.dumps(schema["paths"][path][method]["responses"]["200"])

        self.assertIn("TitleSummary", schema_of("get", "/api/titles"))
        self.assertIn("SearchResponse", schema_of("get", "/api/search"))
        self.assertIn("SearchResponse", schema_of("get", "/api/{title}/search"))
        section_path = next(p for p in schema["paths"] if p.startswith("/api/{title}/section/"))
        self.assertIn("SectionResponse", schema_of("get", section_path))
        self.assertIn("SectionResponse", schema_of("get", "/api/section/{section_id}"))


if __name__ == "__main__":
    unittest.main()
