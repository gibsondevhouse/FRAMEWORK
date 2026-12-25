"""A fresh install: the server starts with no title installed, builds nothing on its own, and
reports an empty title list so the frontend can show the first-run profile picker."""
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from app import build, config, store
from app.main import app
from tests.base import HermeticTestCase


class EmptyServerTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        os.environ["NEWS_SYNC"] = "0"  # keep lifespan from starting news-worker under test
        self.tmp = Path(tempfile.mkdtemp())  # an empty DATA_DIR: nothing installed
        self.patches = [
            mock.patch.object(config, "DATA_DIR", self.tmp),
            mock.patch.object(build, "build", side_effect=AssertionError("startup must not build a title")),
        ]
        for p in self.patches:
            p.start()
        store.reset_connections()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        store.reset_connections()
        shutil.rmtree(self.tmp, ignore_errors=True)
        super().tearDown()

    def test_starts_empty_without_building(self):
        with TestClient(app) as client:  # `with` runs the lifespan
            self.assertEqual(config.installed_titles(), [])
            res = client.get("/api/titles")
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json(), [])
            self.assertEqual(client.get("/api/29/meta").status_code, 404)
            self.assertEqual(client.get("/api/meta").status_code, 404)
            self.assertEqual(client.get("/api/tree").status_code, 404)
            # The chat routes do not require an installed CFR title; without a key they answer
            # "not configured" (models) and 400 (chat), not 404.
            models = client.get("/api/models")
            self.assertEqual(models.status_code, 200)
            self.assertEqual(models.json(), {"configured": False, "models": [], "default": None})
            self.assertEqual(client.get("/api/29/models").status_code, 200)
            self.assertEqual(
                client.post("/api/chat", json={"messages": [{"role": "user", "content": "hi"}], "model": "x"}).status_code,
                400,
            )
            everywhere = client.get("/api/search", params={"q": "safety"}).json()
            self.assertEqual(everywhere["title"], "all")
            self.assertEqual(everywhere["results"], [])
            cov = everywhere["coverage"]
            self.assertEqual(cov["searched"], [])
            self.assertEqual(cov["cfr_titles"], [])
            self.assertTrue(any("No CFR titles are installed" in n for n in cov["notes"]))
            self.assertEqual(cov["official_sources"][0]["url"], "https://www.ecfr.gov/")
            # The picker's data needs no title and no network.
            self.assertTrue(client.get("/api/profiles").json()["profiles"])
            fw = client.get("/api/frameworks")
            self.assertEqual(fw.status_code, 200)
            self.assertEqual(fw.headers.get("cache-control"), "no-store")
            self.assertEqual(fw.json(), {
                "cfr": 0, "usc": 0, "constitution": False, "plaw": False, "agenda": False, "fr": False,
            })
        build.build.assert_not_called()
        self.assertEqual(list(self.tmp.iterdir()), [])

    def test_frameworks_without_cfr(self):
        """Zero-byte leftovers are not installed frameworks; real stores (even minimal ones)
        are reported, so the frontend keeps Home and search open; CFR-wide search stays empty
        rather than failing."""
        import sqlite3
        from app import usc_store
        for name in ("constitution.sqlite3", "fr.sqlite3", "usc-4.sqlite3"):
            (self.tmp / name).write_bytes(b"")
        with TestClient(app) as client:
            self.assertEqual(client.get("/api/frameworks").json(), {
                "cfr": 0, "usc": 0, "constitution": False, "plaw": False, "agenda": False, "fr": False,
            })
        for name in ("constitution.sqlite3", "fr.sqlite3", "usc-4.sqlite3"):
            con = sqlite3.connect(self.tmp / name)
            con.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
            con.execute("PRAGMA user_version = 1")
            con.commit()
            con.close()
        usc_store.clear_caches()
        with TestClient(app) as client:
            self.assertEqual(client.get("/api/frameworks").json(), {
                "cfr": 0, "usc": 1, "constitution": True, "plaw": False, "agenda": False, "fr": True,
            })
            self.assertEqual(client.get("/api/titles").json(), [])
        self.assertEqual(sorted(p.name for p in self.tmp.iterdir()),
                         ["constitution.sqlite3", "fr.sqlite3", "usc-4.sqlite3"])

    def test_integrity_survives_zero_byte_stores(self):
        """A leftover empty store file must not 500 /api/integrity (or the Data integrity page)."""
        for name in ("fr.sqlite3", "constitution.sqlite3", "plaw.sqlite3", "agenda.sqlite3"):
            (self.tmp / name).write_bytes(b"")
        with TestClient(app) as client:
            r = client.get("/api/integrity", params={"offline": "true"})
            self.assertEqual(r.status_code, 200)
            schema = [i for i in r.json()["items"] if i["check"] == "schema"]
            self.assertEqual({i["corpus"] for i in schema},
                             {"fr", "constitution", "plaw", "agenda"})
            self.assertTrue(all(i["status"] == "FAIL" for i in schema))


if __name__ == "__main__":
    unittest.main()
