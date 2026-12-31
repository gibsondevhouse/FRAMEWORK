"""Hermetic tests for offline regulatory figure storage, orientation detection, and routes."""
from __future__ import annotations

import os
import struct
import tempfile
import zlib
from pathlib import Path
from unittest import mock

import httpx
from fastapi.testclient import TestClient

from app import accounts, config, figures, render, store
from app.main import app
from fake_titles import FakeTitles
from tests.base import HermeticTestCase

REAL_DOWNLOAD_ONE = figures._download_one


def _make_1bit_png(width: int, height: int, *, stripe_axis: str = "vertical_text") -> bytes:
    """Build a minimal valid 1-bit grayscale PNG (matches Federal Register broadside tables)."""
    stride = (width + 7) // 8
    rows = bytearray()
    for y in range(height):
        rows.append(0)  # filter type 0 (None)
        row = bytearray([0xFF] * stride)
        for x in range(width):
            if stripe_axis == "vertical_text":
                # Scale-matched to real ~300dpi rotated broadside text so 3x3 box-averaging preserves line gaps.
                ink = (x % 48) < 22 and (x % 9) < 3 and (y % 30) < 24
            elif stripe_axis == "horizontal_text":
                ink = (y % 48) < 22 and (y % 9) < 3 and (x % 30) < 24
            else:
                ink = False
            if ink:
                row[x >> 3] &= ~(1 << (7 - (x & 7)))
        rows.extend(row)
    ihdr = struct.pack(">IIBBBBB", width, height, 1, 0, 0, 0, 0)

    def chunk(ctype: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(ctype + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", crc)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows))) + chunk(b"IEND", b"")


def _make_png(width: int, height: int, *, mode: str = "LA", stripe_axis: str = "none") -> bytes:
    """Build a minimal valid 8-bit PNG in pure stdlib (`LA` matches Federal Register figures)."""
    color_type = 4 if mode == "LA" else 0
    bpp = 2 if mode == "LA" else 1
    rows = bytearray()
    for y in range(height):
        rows.append(0)  # filter type 0 (None)
        for x in range(width):
            if stripe_axis == "vertical_text":
                # Horizontal text rotated 90° CCW has vertical columns of multi-stroke bands.
                ink = (x % 24) < 10 and (x % 3) == 0 and (y % 10) < 7
            elif stripe_axis == "horizontal_text":
                ink = (y % 24) < 10 and (y % 3) == 0 and (x % 10) < 7
            else:
                ink = False
            g = 20 if ink else 255
            rows.append(g)
            if bpp == 2:
                rows.append(255)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, color_type, 0, 0, 0)

    def chunk(ctype: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(ctype + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", crc)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(rows))) + chunk(b"IEND", b"")


class FigureUnitTests(HermeticTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = Path(tempfile.mkdtemp(prefix="fw-fig-"))
        self.p_data = mock.patch.object(config, "DATA_DIR", self.tmp)
        self.p_data.start()

    def tearDown(self):
        self.p_data.stop()
        import shutil
        shutil.rmtree(self.tmp, ignore_errors=True)
        super().tearDown()

    def test_figure_spec_mappings(self):
        fr = figures.figure_spec("/graphics/er20my24.234.gif")
        assert fr is not None
        self.assertEqual(fr.fig_id, "ER20MY24.234")
        self.assertIn("_original_size.png", fr.download_urls[0])
        self.assertIn("_large.png", fr.download_urls[1])

        legacy = figures.figure_spec("/graphics/51-855.eps.gif")
        assert legacy is not None
        self.assertEqual(legacy.fig_id, "ecfr-51-855.eps.gif")
        self.assertEqual(legacy.remote_show, "https://www.ecfr.gov/graphics/51-855.eps.gif")

        # Variant FR graphic IDs with trailing letter or prefix chars map to FR PNG host.
        for raw, expected in [
            ("/graphics/er22de11.011a.gif", "ER22DE11.011A"),
            ("/graphics/er27fe14cfr.007.gif", "ER27FE14CFR.007"),
            ("/graphics/ec01au913c.117.gif", "EC01AU913C.117"),
        ]:
            sp = figures.figure_spec(raw)
            assert sp is not None
            self.assertEqual(sp.fig_id, expected)
            self.assertIn(f"img.federalregister.gov/{expected}/", sp.download_urls[0])
            self.assertEqual(figures.spec_from_id(expected), sp)

        self.assertIsNone(figures.figure_spec(""))
        self.assertFalse(figures.valid_figure_id("../secret"))

    def test_rewrite_fr_body_figures_recovers_empty_anchors_and_standalone_imgs(self):
        raw = (
            '<p class="document-graphic"><a class="document-graphic-link" id="g-1"'
            ' href="https://img.federalregister.gov/EP28DE26.002/EP28DE26.002_original_size.png"'
            ' target="_blank" rel="noopener noreferrer"></a></p>'
            '<p><img src="https://img.federalregister.gov/EP28DE26.003/EP28DE26.003_large.png" alt="Chart"></p>'
        )
        out = figures.rewrite_fr_body_figures(raw)
        self.assertIn('id="g-1"', out)
        self.assertIn('data-uncached-fig="EP28DE26.002"', out)
        self.assertIn('data-uncached-fig="EP28DE26.003"', out)
        self.assertIn("not cached offline", out)
        # Re-running after caching swaps both to local `/api/figures/` with zero remote notes.
        png = _make_png(200, 420, stripe_axis="vertical_text")
        figures.put_figure("EP28DE26.002", png, "https://img.federalregister.gov/EP28DE26.002/EP28DE26.002_original_size.png")
        figures.put_figure("EP28DE26.003", png, "https://img.federalregister.gov/EP28DE26.003/EP28DE26.003_original_size.png")
        cached = figures.rewrite_fr_body_figures(raw)
        self.assertNotIn("not cached offline", cached)
        self.assertIn('src="/api/figures/EP28DE26.002"', cached)
        self.assertIn('data-fig-rot="90"', cached)
        self.assertIn('id="g-1"', cached)
        self.assertEqual([s.fig_id for s in figures.specs_from_fr_html(raw)], ["EP28DE26.002", "EP28DE26.003"])

    def test_analyze_image_bytes_orientation(self):
        upright = _make_png(400, 320, stripe_axis="horizontal_text")
        ct, w, h, rot = figures.analyze_image_bytes(upright)
        self.assertEqual((ct, w, h, rot), ("image/png", 400, 320, 0))

        sideways = _make_png(200, 420, stripe_axis="vertical_text")
        ct, w, h, rot = figures.analyze_image_bytes(sideways)
        self.assertEqual((ct, w, h, rot), ("image/png", 200, 420, 90))

        square = _make_png(200, 200, stripe_axis="vertical_text")
        ct, w, h, rot = figures.analyze_image_bytes(square)
        self.assertEqual((ct, w, h, rot), ("image/png", 200, 200, 0))

        one_bit_sideways = _make_1bit_png(400, 800, stripe_axis="vertical_text")
        ct, w, h, rot = figures.analyze_image_bytes(one_bit_sideways)
        self.assertEqual((ct, w, h, rot), ("image/png", 400, 800, 90))

        one_bit_upright = _make_1bit_png(400, 800, stripe_axis="horizontal_text")
        ct, w, h, rot = figures.analyze_image_bytes(one_bit_upright)
        self.assertEqual((ct, w, h, rot), ("image/png", 400, 800, 0))

    def test_reanalyze_rotations_updates_existing_rows(self):
        one_bit = _make_1bit_png(400, 800, stripe_axis="vertical_text")
        figures.put_figure("ER20MY24.234", one_bit, "https://img.federalregister.gov/ER20MY24.234/ER20MY24.234_original_size.png", rotation=0)
        self.assertEqual(figures.cached_meta("ER20MY24.234")["rotation"], 0)
        res = figures.reanalyze_rotations()
        self.assertEqual(res, {"scanned": 1, "updated": 1, "rotated_count": 1})
        self.assertEqual(figures.cached_meta("ER20MY24.234")["rotation"], 90)

    def test_readonly_access_never_creates_store(self):
        self.assertIsNone(figures.cached_meta("ER08JA26.000"))
        self.assertIsNone(figures.get_figure("ER08JA26.000"))
        self.assertEqual(figures.status()["installed"], False)
        self.assertFalse(figures.db_path().exists())


class FigureRouteTests(HermeticTestCase):
    @classmethod
    def setUpClass(cls):
        cls.ft = FakeTitles(titles=(29,))
        cls.ft.install()

    @classmethod
    def tearDownClass(cls):
        cls.ft.remove()

    def setUp(self):
        super().setUp()
        figures.db_path().unlink(missing_ok=True)
        store.clear_caches()
        self.client = TestClient(app)

    def test_render_switches_from_remote_note_to_cached_local_figure(self):
        xml = '<DIV8 N="1910.1"><P>See figure:</P><img src="/graphics/er08ja26.000.gif"/></DIV8>'
        doc = render.section_doc(xml, lambda _s: False, title=29)
        uncached_html = doc.full_html()
        self.assertIn("not cached offline", uncached_html)
        self.assertIn('data-uncached-fig="ER08JA26.000"', uncached_html)

        png = _make_png(200, 420, stripe_axis="vertical_text")
        figures.put_figure("ER08JA26.000", png, "https://img.federalregister.gov/ER08JA26.000/ER08JA26.000_original_size.png")
        cached_html = render.section_doc(xml, lambda _s: False, title=29).full_html()
        self.assertNotIn("not cached offline", cached_html)
        self.assertIn('src="/api/figures/ER08JA26.000"', cached_html)
        self.assertIn('data-fig-rot="90"', cached_html)

    def test_get_figure_etag_304_and_404(self):
        self.assertEqual(self.client.get("/api/figures/MISSING.001").status_code, 404)
        self.assertEqual(self.client.get("/api/figures/..bad").status_code, 404)

        png = _make_png(220, 420, stripe_axis="vertical_text")
        figures.put_figure("ER20MY24.234", png, "https://img.federalregister.gov/ER20MY24.234/ER20MY24.234_original_size.png")

        r1 = self.client.get("/api/figures/ER20MY24.234")
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.headers["content-type"], "image/png")
        self.assertEqual(r1.headers["x-figure-rotation"], "90")
        self.assertEqual(r1.content, png)
        etag = r1.headers["etag"]

        r2 = self.client.get("/api/figures/ER20MY24.234", headers={"If-None-Match": etag})
        self.assertEqual(r2.status_code, 304)

    def test_post_cache_downloads_and_clears_section_cache(self):
        png = _make_png(200, 420, stripe_axis="vertical_text")

        def handler(req: httpx.Request) -> httpx.Response:
            if req.url.host == "img.federalregister.gov":
                return httpx.Response(200, content=png, headers={"content-type": "image/png"})
            return httpx.Response(404)

        real_client = httpx.Client
        with (
            mock.patch.object(figures, "_download_one", wraps=REAL_DOWNLOAD_ONE),
            mock.patch("app.figures.httpx.Client", side_effect=lambda **kw: real_client(transport=httpx.MockTransport(handler))),
        ):
            r = self.client.post("/api/figures/cache", json={"title": 29, "section_id": "1910.1200"})
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body["cached"], 1)
        self.assertEqual(body["figures"]["ER08JA26.000"]["rotation"], 90)

        sec = self.client.get("/api/29/section/1910.1200").json()
        self.assertIn("/api/figures/ER08JA26.000", sec["html"])
        self.assertNotIn("not cached offline", sec["html"])

    def test_status_coverage_and_sync_job_execution(self):
        st = self.client.get("/api/figures/status?coverage=true").json()
        self.assertEqual(st["referenced_total"], 1)
        self.assertEqual(st["cached_referenced"], 0)
        self.assertEqual(st["missing_referenced"], 1)
        self.assertEqual(st["legacy_count"], 0)

        png = _make_png(200, 420, stripe_axis="vertical_text")

        def handler(req: httpx.Request) -> httpx.Response:
            if req.url.host == "img.federalregister.gov":
                return httpx.Response(200, content=png, headers={"content-type": "image/png"})
            return httpx.Response(404)

        real_client = httpx.Client
        phases: list[tuple] = []
        with (
            mock.patch.object(figures, "_download_one", wraps=REAL_DOWNLOAD_ONE),
            mock.patch("app.figures.httpx.Client", side_effect=lambda **kw: real_client(transport=httpx.MockTransport(handler))),
        ):
            r = self.client.post("/api/figures/sync", json={"title": 29})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.json()["job"]["kind"], "figures-sync")
            figures.run_job({"kind": "figures-sync", "target": {"title": 29}}, lambda p, d=None, t=None: phases.append((p, d, t)))
        self.assertTrue(any(p[0] == "Downloading figures" for p in phases))
        st_after = self.client.get("/api/figures/status?coverage=true").json()
        self.assertEqual(st_after["cached_referenced"], 1)
        self.assertEqual(st_after["missing_referenced"], 0)

    def test_hosted_subscriber_cannot_trigger_cache_mutation(self):
        with mock.patch.dict(os.environ, {"FRAMEWORK_HOSTED": "1", "PUBLIC_BASE_URL": "https://fw.example"}):
            user = accounts.create_user("sub@example.com", "correct horse battery staple", email_verified=True)
            accounts.update_user(user["id"], subscription_status="active")
            sess = accounts.create_session(user["id"])
            client = TestClient(app, base_url="https://fw.example")
            for ep, payload in [("/api/figures/cache", {"title": 29, "section_id": "1910.1200"}), ("/api/figures/sync", {})]:
                r = client.post(
                    ep,
                    json=payload,
                    cookies={"fw_session": sess["token"]},
                    headers={"X-CSRF-Token": sess["csrf"]},
                )
                self.assertEqual(r.status_code, 403)
