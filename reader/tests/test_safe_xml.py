"""Tests for safe XML parsing and size-capped ZIP extraction (SEC-006 / DEV-70)."""
from __future__ import annotations

import io
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from app import safe_xml
from tests.base import HermeticTestCase

BILLION_LAUGHS = b"""<?xml version="1.0"?>
<!DOCTYPE lolz [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<root>&lol3;</root>
"""

EXTERNAL_ENTITY = b"""<?xml version="1.0"?>
<!DOCTYPE foo [
  <!ENTITY xxe SYSTEM "file:///etc/passwd">
]>
<root>&xxe;</root>
"""

BARE_DOCTYPE = b"""<?xml version="1.0"?>
<!DOCTYPE root>
<root><item>ok</item></root>
"""

VALID_XML = b"""<?xml version="1.0"?>
<root><item id="1">Hello &amp; welcome</item><item id="2">Law</item></root>
"""


class SafeXMLTests(HermeticTestCase):
    def test_valid_xml_fromstring_and_iterparse(self) -> None:
        root = safe_xml.fromstring(VALID_XML)
        items = [el.text for el in root.findall("item")]
        self.assertEqual(items, ["Hello & welcome", "Law"])

        seen = [el.text for _ev, el in safe_xml.iterparse(io.BytesIO(VALID_XML), events=("end",)) if el.tag == "item"]
        self.assertEqual(seen, ["Hello & welcome", "Law"])

    def test_fromstring_rejects_hostile_xml(self) -> None:
        for name, payload in (
            ("billion_laughs", BILLION_LAUGHS),
            ("external_entity", EXTERNAL_ENTITY),
            ("bare_doctype", BARE_DOCTYPE),
        ):
            with self.subTest(name=name):
                with self.assertRaises(safe_xml.UnsafeXMLError):
                    safe_xml.fromstring(payload)
                self.assertTrue(issubclass(safe_xml.UnsafeXMLError, ET.ParseError))

    def test_iterparse_rejects_hostile_xml(self) -> None:
        for name, payload in (
            ("billion_laughs", BILLION_LAUGHS),
            ("external_entity", EXTERNAL_ENTITY),
            ("bare_doctype", BARE_DOCTYPE),
        ):
            with self.subTest(name=name):
                with self.assertRaises(safe_xml.UnsafeXMLError):
                    list(safe_xml.iterparse(io.BytesIO(payload), events=("start", "end")))

    def test_read_and_extract_zip_member_enforce_limit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            zip_path = Path(tmp) / "test.zip"
            big = b"A" * (200 * 1024)
            small = b"<ok/>"
            with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("small.xml", small)
                zf.writestr("big.xml", big)

            with zipfile.ZipFile(zip_path) as zf:
                self.assertEqual(safe_xml.read_zip_member(zf, "small.xml", max_bytes=1024), small)
                with self.assertRaises(safe_xml.ArchiveLimitError):
                    safe_xml.read_zip_member(zf, "big.xml", max_bytes=64 * 1024)

                # Simulate a forged ZIP header claiming a tiny file_size while the
                # decompressed stream actually delivers more than max_bytes.
                fake_info = zipfile.ZipInfo("forged.xml")
                fake_info.file_size = 10

                class _FakeZip:
                    def open(self, _info):
                        return io.BytesIO(big)

                with self.assertRaises(safe_xml.ArchiveLimitError):
                    safe_xml.read_zip_member(_FakeZip(), fake_info, max_bytes=64 * 1024)  # type: ignore[arg-type]
                dest = Path(tmp) / "out.xml"
                with self.assertRaises(safe_xml.ArchiveLimitError):
                    safe_xml.extract_zip_member(_FakeZip(), fake_info, dest, max_bytes=64 * 1024)  # type: ignore[arg-type]

                # Valid extraction matches SHA-256 of payload.
                import hashlib
                out_ok = Path(tmp) / "small.xml"
                sha = safe_xml.extract_zip_member(zf, "small.xml", out_ok, max_bytes=1024)
                self.assertEqual(sha, hashlib.sha256(small).hexdigest())
                self.assertEqual(out_ok.read_bytes(), small)
