"""Render stored (namespace-free) USLM XML to safe HTML.

Allowlist renderer: every element maps to a fixed tag + class, text is escaped, and the
only attribute ever emitted from source data is an `href` built here from a USLM
`/us/usc/t{N}/s{X}` reference. Everything else (`/us/pl/…`, `/us/stat/…`) renders as
plain text in a `span.usc-ref`.

`usc_href(title, section)` is shared with the CFR linkifier: the local copy
(`/usc/{t}/{s}`) when that title is installed and the section exists, else Cornell LII.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from collections import Counter
from html import escape
from urllib.parse import quote

_USC_REF = re.compile(r"^/us/usc/t(\d+)/s([0-9A-Za-z.\-–]+)")
_PL_REF = re.compile(r"^/us/pl/(\d+)/(?:(pvt))?(\d+)")
_LEVEL_TAGS = ("subsection", "paragraph", "subparagraph", "clause", "subclause", "item", "subitem", "subsubitem")
_BLOCK = {"content": "div", "chapeau": "p", "continuation": "p", "p": "p", "sourceCredit": "p",
          "quotedContent": "blockquote", "note": "section", "notes": "div", "level": "div"}
_INLINE = {"b": "b", "i": "i", "sup": "sup", "sub": "sub", "inline": "span", "date": "span",
           "span": "span", "term": "dfn", "shortTitle": "span", "del": "del", "ins": "ins", "em": "em",
           "strong": "strong", "br": "br",
           # Amending-language runs that sit inside a section's sentence: keep them in the
           # paragraph flow instead of flushing them as blocks (QUIRK: "is amended / by / adding").
           "amendingAction": "span", "quotedText": "span", "page": "span"}
_TABLE = {"table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup", "col"}
_SKIP = {"toc", "layout", "meta"}
_SPAN_ATTRS = ("colspan", "rowspan")
_SAFE_SCOPE = ("col", "row", "colgroup", "rowgroup")
_ID_TOKEN_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*\Z")

# Every tag this renderer maps to something other than the `<span class="usc-…">` fallback.
# `section`/`courtRule`/`reorganizationPlan`/`compiledAct` are the roots a stored section's XML
# keeps (ingest.uslm LEAVES), so the scan doesn't flag every section's own root.
_KNOWN_TAGS = (frozenset(_LEVEL_TAGS) | set(_BLOCK) | set(_INLINE) | _TABLE | _SKIP
               | {"ref", "num", "heading", "section", "courtRule", "reorganizationPlan", "compiledAct"})


def unknown_tags(xml: str) -> dict[str, int]:
    """`{tag: count}` of USLM elements this renderer has no mapping for (its `<span>` fallback),
    so a structural surprise is visible for review instead of silently flattened."""
    counts: Counter[str] = Counter()
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return {}
    for el in root.iter():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag not in _KNOWN_TAGS:
            counts[tag] += 1
    return dict(counts.most_common())


def usc_href(title: int | str, section: str) -> tuple[str, bool]:
    """(href, is_local) for a U.S.C. section."""
    from .. import ids, usc_store
    sec = ids.canon_section(section)
    if usc_store.has_section(int(title), sec):
        return f"/usc/{int(title)}/{quote(sec, safe='-.')}", True
    return f"https://www.law.cornell.edu/uscode/text/{int(title)}/{quote(sec, safe='-.')}", False


def _ref(el: ET.Element, inner: str) -> str:
    href_raw = el.get("href") or ""
    m = _USC_REF.match(href_raw)
    if m:
        href, local = usc_href(m.group(1), m.group(2))
        cls = "xref xref-usc xref-usc-local" if local else "xref xref-usc"
        return f'<a class="{cls}" target="_blank" rel="noopener noreferrer" href="{escape(href, quote=True)}">{inner}</a>'
    pm = _PL_REF.match(href_raw)
    if pm:
        from .. import plaw
        lid = plaw.law_id(int(pm.group(1)), "private" if pm.group(2) else "public", int(pm.group(3)))
        if plaw.has_law(lid):
            return f'<a class="xref xref-plaw" href="#/law/{escape(lid, quote=True)}">{inner}</a>'
    return f'<span class="usc-ref">{inner}</span>'


def _children(el: ET.Element) -> str:
    out = [escape(el.text or "", quote=False)]
    for c in el:
        out.append(render_element(c))
        out.append(escape(c.tail or "", quote=False))
    return "".join(out)


def _heading_children(el: ET.Element) -> str:
    """Heading/num children without Public Law margin notes: a `plawSidenote` inside a
    heading is the codification cite ("41 USC 3313.") printed in the margin, not part of
    the heading text — inlining it reads as a duplicated section number."""
    out = [escape(el.text or "", quote=False)]
    for c in el:
        tag = c.tag.rsplit("}", 1)[-1]
        if tag != "plawSidenote":
            out.append(render_element(c))
        out.append(escape(c.tail or "", quote=False))
    return "".join(out)


def render_element(el: ET.Element) -> str:
    tag = el.tag.rsplit("}", 1)[-1]
    if tag in _SKIP:
        return ""
    if tag == "ref":
        return _ref(el, _children(el))
    if tag in ("num", "heading"):
        return f'<span class="usc-{tag}">{_heading_children(el)}</span> '
    if tag in _LEVEL_TAGS:
        return f'<div class="usc-level usc-{tag}">{_children(el)}</div>'
    if tag in _BLOCK:
        cls = "usc-note-" + escape(el.get("topic") or "", quote=True) if tag == "note" else f"usc-{tag}"
        return f'<{_BLOCK[tag]} class="{cls}">{_children(el)}</{_BLOCK[tag]}>'
    if tag in _INLINE:
        t = _INLINE[tag]
        if t == "br":
            return "<br>"
        return f"<{t}>{_children(el)}</{t}>"
    if tag in _TABLE:
        attrs = "".join(f' {a}="{escape(v, quote=True)}"' for a in _SPAN_ATTRS
                        if (v := el.get(a)) and v.isdigit())
        scope = el.get("scope")
        if scope in _SAFE_SCOPE:
            attrs += f' scope="{scope}"'
        headers = el.get("headers")
        if headers and all(_ID_TOKEN_RE.fullmatch(tok) for tok in headers.split()):
            attrs += f' headers="{escape(headers, quote=True)}"'
        if tag == "col":
            return "<col>"
        if tag == "table":
            return f'<div class="table-wrap"><table class="reg-table"{attrs}>{_children(el)}</table></div>'
        return f"<{tag}{attrs}>{_children(el)}</{tag}>"
    return f'<span class="usc-{escape(tag, quote=True)}">{_children(el)}</span>'


def _local(el: ET.Element) -> str:
    return el.tag.rsplit("}", 1)[-1]


def _block_html(el: ET.Element) -> str:
    """A block that interrupts the paragraph flow (table, quoted text, source credit…)."""
    return render_element(el)


class _FlatBody:
    """Flattens a section's nested USLM levels into the CFR reader's paragraph stream.

    Every level (subsection (a) → paragraph (1) → subparagraph (A) → clause (i) …) becomes one
    `<p class="reg-p lvl-N" id="pN">` with its number in `span.pmark` and its heading as a
    `strong.runin`, exactly the shape `render/html.Renderer.paragraph` gives CFR text — so the
    reader's measure, indents, hierarchy guides, deep links and Cite/Clip tools apply as-is.
    Quoted (amending) text and tables stay blocks; nothing inside quotedContent is flattened.
    """

    def __init__(self) -> None:
        self.out: list[str] = []
        self.n = 0
        self.run: list[str] = []
        self.mark = ""
        self.heading = ""
        self.carry = ""   # a bare number ("(5)" with no text) folds into its first child: "(5)(A)"
        self.lift = 0     # …and that paragraph keeps the outermost folded level's indent
        self.unit_starts: list[tuple[int, str, str]] = []   # (index into out, mark, heading) per top-level number

    def flush(self, depth: int, extra: str = "") -> None:
        inner = "".join(self.run).strip()
        if self.heading:
            inner = f'<strong class="runin">{self.heading}</strong> {inner}'.rstrip()
        mark = (self.carry + self.mark) if (inner or self.mark) else ""
        if inner or mark:
            self.n += 1
            depth -= self.lift
            cls = "reg-p" + (f" lvl-{min(depth, 6)}" if depth else "") + extra
            mark_html = f'<span class="pmark">{mark}</span> ' if mark else ""
            if depth == 1 and mark:
                self.unit_starts.append((len(self.out), mark, self.heading))
            self.out.append(f'<p class="{cls}" id="p{self.n}">{(mark_html + inner).rstrip()}</p>')
        self.run, self.mark, self.heading, self.lift, self.carry = [], "", "", 0, ""

    def flow(self, el: ET.Element, depth: int) -> None:
        """Inline text of a content/chapeau/continuation; its own <p>s become paragraphs."""
        self.run.append(escape(el.text or "", quote=False))
        for c in el:
            tag = _local(c)
            if tag in _SKIP:
                pass
            elif tag == "p":
                if "".join(self.run).strip():
                    self.flush(depth)
                self.flow(c, depth)
                self.flush(depth)
            elif tag in _LEVEL_TAGS:
                self.flush(depth)
                self.level(c, depth + 1)
            elif tag in ("num", "heading", "headingText"):
                # A heading inside the paragraph stream becomes its own subhead block,
                # not a bare span stranded between two paragraphs.
                self.flush(depth)
                self.out.append(f'<p class="reg-p usc-heading-run">{render_element(c)}</p>')
            elif tag == "plawSidenote":
                # A Public Law margin note interrupts the paragraph as its own small line;
                # inside quotedContent render_element keeps it inline (it is part of the quote).
                self.flush(depth)
                self.out.append(f'<p class="plaw-sidenote">{_children(c)}</p>')
            elif tag == "proviso":
                # "Provided, That…" clauses are sentence-level: their own paragraph, not a
                # bare span stranded between two paragraphs.
                self.flush(depth)
                self.out.append(f'<p class="reg-p reg-proviso">{_children(c)}</p>')
            elif tag in _INLINE or tag == "ref":
                self.run.append(render_element(c))
            else:
                self.flush(depth)
                self.out.append(_block_html(c))
            self.run.append(escape(c.tail or "", quote=False))

    def level(self, el: ET.Element, depth: int, *, root: bool = False) -> None:
        for c in el:
            tag = _local(c)
            if tag in _SKIP or (tag in ("notes", "note") and root):
                continue
            if tag in ("num", "heading", "headingText"):
                if not root:
                    text = _heading_children(c).strip()
                    if tag == "num":
                        self.mark, self.carry = self.carry + text, ""
                    else:
                        self.heading = text
                # At the root the caller renders the section's own number and heading
                # (the unit's label/title); don't strand them between paragraphs.
                continue
            elif tag in _LEVEL_TAGS:
                if self.mark and not self.heading and not "".join(self.run).strip():
                    self.carry, self.mark, self.run = self.mark, "", []
                    self.lift += 1
                else:
                    self.flush(depth)
                self.level(c, depth + 1)
            elif tag in ("content", "chapeau"):
                self.flow(c, depth)
            elif tag == "continuation":
                self.flush(depth)
                self.flow(c, depth)
                self.flush(depth, " reg-continuation")
            elif tag == "plawSidenote":
                self.flush(depth)
                self.out.append(f'<p class="plaw-sidenote">{_children(c)}</p>')
            elif tag == "proviso":
                self.flush(depth)
                self.out.append(f'<p class="reg-p reg-proviso">{_children(c)}</p>')
            elif tag == "p":
                self.flow(c, depth)
                self.flush(depth)
            else:
                self.flush(depth)
                self.out.append(_block_html(c))
        self.flush(depth)


_TAG_RE = re.compile(r"<[^>]+>")
_TOKEN_RE = re.compile(r"\(([0-9A-Za-z]{1,8})\)")


def _plain(html: str) -> str:
    from html import unescape
    return re.sub(r"\s+", " ", unescape(_TAG_RE.sub("", html))).strip()


def render_units(xml: str) -> list[dict]:
    """A section cut into reading units, the U.S.C. counterpart of the CFR's clauses.

    Each top-level number — (a), (b) … or (1), (2) … — starts a unit; text before the first
    joins it. Unit keys come from the number's first token ("(5)(A)" → "5"), de-duplicated.
    Every unit: `key`, `label`, `title` (heading or opening words), `kind` "clause", `chars`, `html`.
    """
    flat = _FlatBody()
    flat.level(ET.fromstring(xml), 0, root=True)
    marks_at = [st for st, _, _ in flat.unit_starts]
    starts = flat.unit_starts or [(0, "", "")]
    if starts[0][0] != 0:
        starts[0] = (0, starts[0][1], starts[0][2])
    units: list[dict] = []
    seen: set[str] = set()
    for i, (start, mark, heading) in enumerate(starts):
        end = starts[i + 1][0] if i + 1 < len(starts) else len(flat.out)
        html = "".join(flat.out[start:end])
        tok = _TOKEN_RE.search(_plain(mark))
        base = (tok.group(1) if tok else "text").lower()
        key, n = base, 2
        while key in seen:
            key, n = f"{base}-{n}", n + 1
        seen.add(key)
        text = _plain(html)
        title = _plain(heading).rstrip(".—-– ")
        if not title:
            first = _plain(flat.out[marks_at[i]]) if marks_at else text
            body = first[len(_plain(mark)):].strip() if mark and first.startswith(_plain(mark)) else first
            title = body if len(body) <= 60 else body[:57].rsplit(" ", 1)[0] + "…"
        units.append({"key": key, "label": _plain(mark), "title": title, "kind": "clause",
                      "chars": len(text), "html": html})
    return units


def wrap_unit(u: dict) -> str:
    return f'<section class="reg-unit" id="u-{escape(u["key"], quote=True)}" data-unit="{escape(u["key"], quote=True)}">{u["html"]}</section>'


def render_body(xml: str) -> str:
    """A stored section's body (everything but its own num and heading) as flat CFR-style
    paragraphs, each reading unit wrapped in `section.reg-unit#u-{key}` like the CFR's full view."""
    return "".join(wrap_unit(u) for u in render_units(xml))


def render_fragment(xml: str) -> str:
    return render_element(ET.fromstring(xml))
