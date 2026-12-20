"""Hand-checked real-XML regression fixtures (Phase 3).

The fixtures under `tests/fixtures/` model the quirks logged in `docs/bugs,quirks/` — nested
exceptions with `(i)`/`(v)` roman-numeral lookahead, a multi-row table with `scope`/`headers`,
qualifying footnotes, an unfamiliar tag, and U.S.C. statutory vs editorial notes. They pin the
renderers' behaviour: unknown tags are flagged (not silently flattened), table semantics are
preserved, footnotes keep their qualifying text, and hierarchy levels resolve.
"""
from __future__ import annotations

import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

from app.render import html as render_html
from app.render import uslm_html

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def _read(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


class CfrFixtureTests(unittest.TestCase):
    def setUp(self):
        self.xml = _read("cfr_nested_exceptions.xml")

    def test_unknown_tags_flags_the_unfamiliar_tag(self):
        self.assertEqual(render_html.unknown_tags(self.xml), {"UNKNOWNQUIRKTAG": 1})

    def test_renders_table_scope_and_headers(self):
        out = render_html.render_leaf_html(self.xml, lambda s: False)
        self.assertIn('scope="col"', out)
        self.assertIn('scope="row"', out)
        self.assertIn('headers="hazard-class"', out)
        self.assertIn('rowspan="2"', out)

    def test_footnote_reference_and_qualifying_text_survive(self):
        out = render_html.render_leaf_html(self.xml, lambda s: False)
        self.assertIn('class="ftref"', out)                 # the inline marker is a real reference
        self.assertIn("This note qualifies the treatment of imported chemicals.", out)
        self.assertIn('class="reg-footnote"', out)

    def test_roman_numerals_nest_deeper_than_the_paragraph(self):
        out = render_html.render_leaf_html(self.xml, lambda s: False)
        # (a) is level 1, (1) level 2, (i)/(v) resolve as roman level 3.
        self.assertIn("lvl-1", out)
        self.assertIn("lvl-2", out)
        self.assertIn("lvl-3", out)

    def test_unknown_tag_still_renders_its_text_in_a_span(self):
        out = render_html.render_leaf_html(self.xml, lambda s: False)
        # flagged for review, but the text is never dropped.
        self.assertIn("An unfamiliar tag that should be flagged, not silently flattened.", out)


class UscFixtureTests(unittest.TestCase):
    def setUp(self):
        self.xml = _read("usc_statutory_notes.xml")

    def test_unknown_tags_flags_the_unfamiliar_uslm_tag(self):
        self.assertEqual(uslm_html.unknown_tags(self.xml), {"unknownuslmtag": 1})

    def test_statutory_and_editorial_notes_render_as_note_blocks(self):
        out = uslm_html.render_element(ET.fromstring(self.xml))
        self.assertIn("usc-note-statutory", out)
        self.assertIn("usc-note-editorial", out)
        self.assertIn("84 Stat. 1593", out)


if __name__ == "__main__":
    unittest.main()
