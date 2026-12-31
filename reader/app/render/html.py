"""HTML rendering: the Renderer, figures, and the leaf/fragment entry points."""
from __future__ import annotations

import html
import re
import xml.etree.ElementTree as ET
from collections import Counter
from typing import Callable

from .hierarchy import _MARKERS, compute_levels
from .linkifier import make_linkifier
from .text import _esc, _plain
from .units import _slug, appendix_heading, section_doc

PARA_TAGS = {"P", "FP", "FP-1", "FP-2", "FP1-2", "FP2-3", "P-2", "FL-2", "FRP", "PSPACE"}
FLUSH_INDENT = {"FP-1": 1, "FP-2": 2, "FP1-2": 2, "FP2-3": 3, "P-2": 2, "FL-2": 2}
CALLOUTS = {
    "NOTE": ("note", "Note"),
    "EXAMPLE": ("example", "Example"),
    "EXTRACT": ("extract", None),
    "EDNOTE": ("ednote", "Editorial note"),
    "EFFDNOT": ("effdnote", "Effective date note"),
    "CROSSREF": ("crossref", "Cross reference"),
    "AUTH": ("auth", "Authority"),
    "SOURCE": ("source", "Source"),
    "SECAUTH": ("auth", "Authority"),
    "APPRO": ("approval", "OMB approval"),
}
INLINE_MAP = {
    "I": "em", "em": "em", "B": "strong", "strong": "strong",
    "sup": "sup", "SU": "sup", "sub": "sub",
}
E_STYLES = {
    "01": "strong", "02": "strong", "04": "strong", "15": "strong", "8064": "strong",
    "03": "em", "7462": "em", "0714": "em",
    "51": "sup", "53": "sup", "52": "sub", "54": "sub",
}
TABLE_TAGS = {"TABLE": "table", "THEAD": "thead", "TBODY": "tbody", "TFOOT": "tfoot",
              "TR": "tr", "TH": "th", "TD": "td", "CAPTION": "caption"}
SAFE_CELL_CLASSES = {"left", "right", "center"}
SAFE_SCOPE = {"col", "row", "colgroup", "rowgroup"}
_ID_TOKEN_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*\Z")

# Every tag `Renderer.node` maps to something other than the bare `<span>` fallback. Anything
# outside this set is flattened silently; `unknown_tags` counts it so a build can flag it.
KNOWN_TAGS = (
    PARA_TAGS
    | set(INLINE_MAP)
    | {"E", "br", "HEAD", "HD1", "HD2", "HD3", "HED", "BCAP", "TCAP"}
    | set(CALLOUTS)
    | {"CITA", "FTNT", "FTREF", "DIV", "img", "MATH", "STARS", "FP-DASH", "XREF", "AC",
       "DIV6", "DIV7", "DIV8", "DIV9"}
    | set(TABLE_TAGS)
)


def unknown_tags(xml: str) -> dict[str, int]:
    """`{tag: count}` of elements the Renderer has no mapping for (its `<span>` fallback), so a
    structural surprise is visible for review instead of silently flattened. Empty on a parse
    failure."""
    counts: Counter[str] = Counter()
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return {}
    for el in root.iter():
        if el.tag not in KNOWN_TAGS:
            counts[el.tag] += 1
    return dict(counts.most_common())


# ---------------------------------------------------------------------------
# Figures
# ---------------------------------------------------------------------------

# eCFR XML names figures after their Federal Register source, e.g. /graphics/er08ja26.000.gif.
# The old ecfr.gov/graphics/ path is gone; eCFR itself now serves them from the Federal
# Register's image host as PNG, which is what we link to.
_FR_IMG = re.compile(r"^/graphics/([a-z]{2}\d{2}[a-z]{2}\d{2}[a-z]?\.\d{3})\.gif$", re.IGNORECASE)


def image_urls(src: str) -> tuple[str, str] | None:
    """(inline, full-size) URLs for an eCFR figure, or None if it can't be shown."""
    m = _FR_IMG.match(src)
    if m:
        name = m.group(1).upper()
        base = f"https://img.federalregister.gov/{name}/{name}"
        return base + "_large.png", base + "_original_size.png"
    if src.startswith("/graphics/"):
        # A few dozen legacy names (e.g. "53-49a.eps.gif") have no known public URL; the reader
        # shows a fallback when this fails to load.
        url = "https://www.ecfr.gov" + src
        return url, url
    if src.startswith("https://"):
        return src, src
    return None


_TABLE_ID_RE = re.compile(r"^\s*Table\s+([A-Z0-9]+(?:[.\-][A-Z0-9]+)*)\b", re.IGNORECASE)
_APP_ID_RE = re.compile(r"^\s*Appendix\s+([A-Z0-9]+(?:[.\-][A-Z0-9]+)*)\b", re.IGNORECASE)


class Renderer:
    def __init__(self, linkify: Callable[[str], str]):
        self.linkify = linkify
        self.levels_map: dict[int, int] = {}
        self.history: list[str] = []
        self.footnotes: list[str] = []
        self.para_count = 0
        self.unit_seq = 0
        self._seen_anchors: set[str] = set()
        self._fn_refs: dict[str, str] = {}
        self._fn_open_ids: dict[str, str] = {}
        self._in_extract = 0

    def _unique_anchor(self, base: str) -> str:
        cand = base
        n = 2
        while cand in self._seen_anchors:
            cand = f"{base}-{n}"
            n += 1
        self._seen_anchors.add(cand)
        return cand

    def _fn_dom_id(self, fn_label: str) -> str:
        if fn_label in self._fn_open_ids:
            return self._fn_open_ids[fn_label]
        slug = _slug(fn_label) or "n"
        fn_id = self._unique_anchor(f"fn-{slug}")
        self._fn_open_ids[fn_label] = fn_id
        return fn_id

    # -- public -------------------------------------------------------------
    def render_elements(self, elements: list[ET.Element], levels_map: dict[int, int], in_extract: bool = False) -> str:
        """One unit of a section (a clause, an appendix chapter): its elements, in a .reg-body.

        `levels_map` comes from the whole section, so a slice indents exactly as it would in
        the full text. Footnotes are per unit; CITA history is left to the full view.
        """
        self.unit_seq += 1
        self.levels_map = levels_map
        self.footnotes = []
        if in_extract:
            self._in_extract += 1
        try:
            body = "".join(self.node(e) + self.text(e.tail) for e in elements)
        finally:
            if in_extract:
                self._in_extract -= 1
        return self._wrap(body)

    def render_history(self, el: ET.Element) -> str:
        self.history = [self.children(c).strip() for c in el if c.tag == "CITA"]
        return self._history()

    def render_fragment(self, el: ET.Element) -> str:
        self.unit_seq += 1
        self.levels_map = compute_levels(el)
        self.footnotes = []
        self._fn_refs = {}
        self._fn_open_ids = {}
        out = self.children(el)
        if self.footnotes:
            out += '<section class="reg-footnotes"><h4>Footnotes</h4>' + "".join(self.footnotes) + "</section>"
        if self.history:
            out += "".join(f'<p class="reg-cita">{h}</p>' for h in self.history)
        return out

    def _wrap(self, body: str) -> str:
        out = f'<div class="reg-body">{body}</div>'
        if self.footnotes:
            out += '<section class="reg-footnotes"><h4>Footnotes</h4>' + "".join(self.footnotes) + "</section>"
        return out

    def _history(self) -> str:
        if not self.history:
            return ""
        return ('<details class="reg-history"><summary>Source &amp; amendment history</summary>'
                + "".join(f"<p>{h}</p>" for h in self.history) + "</details>")

    # -- internals ----------------------------------------------------------
    def text(self, value: str | None) -> str:
        if self._in_extract > 0:
            fn = getattr(self.linkify, "without_self", None)
            if callable(fn):
                return fn(_esc(value))
        return self.linkify(_esc(value))

    def _try_ftref_pair(self, kids: list[ET.Element], i: int) -> str | None:
        if i + 1 >= len(kids):
            return None
        cur, nxt = kids[i], kids[i + 1]
        if (nxt.tag == "FTREF" and len(nxt) == 0 and not (nxt.text or "").strip()
                and cur.tag in ("SU", "sup", "E") and not (cur.tail or "").strip()):
            lbl = _plain(cur).strip()
            if lbl and len(lbl) <= 12:
                fn_id = self._fn_dom_id(lbl)
                ref_id = self._unique_anchor(f"ftref-u{self.unit_seq}-{_slug(lbl)}")
                self._fn_refs.setdefault(fn_id, ref_id)
                return (
                    f'<button type="button" class="ftref" id="{ref_id}" data-anchor="{fn_id}"'
                    f' title="Footnote {html.escape(lbl)}" aria-label="Footnote {html.escape(lbl)}">'
                    f'{html.escape(lbl)}</button>{self.text(nxt.tail)}'
                )
        return None

    def children(self, el: ET.Element, skip_head: bool = False) -> str:
        out = [self.text(el.text)]
        kids = list(el)
        i = 0
        while i < len(kids):
            child = kids[i]
            if skip_head and child.tag == "HEAD":
                out.append(self.text(child.tail))
                i += 1
                continue
            pair = self._try_ftref_pair(kids, i)
            if pair is not None:
                out.append(pair)
                i += 2
                continue
            out.append(self.node(child))
            out.append(self.text(child.tail))
            i += 1
        return "".join(out)

    def _table_anchor_attr(self, el: ET.Element) -> str:
        cap = el.find(".//CAPTION")
        if cap is not None:
            m = _TABLE_ID_RE.match(_plain(cap))
            if m:
                tid = self._unique_anchor(f"table-{_slug(m.group(1))}")
                return f' id="{tid}"'
        return ""

    def node(self, el: ET.Element) -> str:
        tag = el.tag
        if tag in PARA_TAGS:
            return self.paragraph(el)
        if tag in INLINE_MAP:
            t = INLINE_MAP[tag]
            return f"<{t}>{self.children(el)}</{t}>"
        if tag == "E":
            t = E_STYLES.get(el.get("T", ""), "span")
            return f"<{t}>{self.children(el)}</{t}>"
        if tag == "br":
            return "<br>"
        if tag in ("HEAD", "HD1", "HD2", "HD3"):
            level = {"HEAD": 3, "HD1": 3, "HD2": 4, "HD3": 5}[tag]
            return f'<h{level} class="reg-subhead">{self.children(el)}</h{level}>'
        if tag in ("HED", "BCAP", "TCAP"):
            return f'<p class="reg-label">{self.children(el)}</p>'
        if tag in CALLOUTS:
            return self.callout(el)
        if tag == "CITA":
            self.history.append(self.children(el).strip())
            return ""
        if tag == "FTNT":
            su = el.find(".//SU")
            lbl = _plain(su).strip() if su is not None else ""
            if not lbl:
                m = re.match(r"^\s*([0-9]+[a-z]?|[a-z])\b", _plain(el))
                lbl = m.group(1) if m else ""
            if lbl:
                fn_id = self._fn_open_ids.pop(lbl, None) or self._unique_anchor(f"fn-{_slug(lbl)}")
            else:
                fn_id = self._unique_anchor(f"fn-u{self.unit_seq}")
            back_id = self._fn_refs.get(fn_id)
            back_html = (
                f' <button type="button" class="fn-back" data-anchor="{back_id}"'
                f' title="Back to reference" aria-label="Back to reference">↩</button>'
                if back_id else ""
            )
            self.footnotes.append(f'<div class="reg-footnote" id="{fn_id}">{self.children(el)}{back_html}</div>')
            return ""
        if tag == "FTREF":
            inner = self.children(el).strip()
            return f'<span class="ftref">{inner}</span>' if inner else ""
        if tag == "DIV" and el.get("class") == "gpotbl_div":
            return f'<div class="table-wrap"{self._table_anchor_attr(el)}>{self.children(el)}</div>'
        if tag in TABLE_TAGS:
            return self.table_part(el)
        if tag == "img":
            from .. import figures
            raw_src = el.get("src", "")
            spec = figures.figure_spec(raw_src)
            if spec is not None:
                meta = figures.cached_meta(spec.fig_id)
                if meta is not None:
                    local_url = f"/api/figures/{html.escape(spec.fig_id)}"
                    rot_attr = ' data-fig-rot="90"' if int(meta.get("rotation") or 0) == 90 else ""
                    return (
                        f'<a class="reg-figure is-cached" href="{local_url}" target="_blank" rel="noopener noreferrer"'
                        f' data-fig-id="{html.escape(spec.fig_id)}"{rot_attr}'
                        f' title="Open full-size figure"><img class="reg-img" loading="lazy" decoding="async"'
                        f' alt="Figure" src="{local_url}"></a>'
                    )
            urls = image_urls(raw_src)
            if not urls:
                return ""
            show, full = urls
            uncached_attr = f' data-uncached-fig="{html.escape(spec.fig_id)}"' if spec is not None else ""
            note_attr = f' data-fig-note="{html.escape(spec.fig_id)}"' if spec is not None else ""
            return (f'<a class="reg-figure" href="{html.escape(full)}" target="_blank" rel="noopener noreferrer"'
                    f'{uncached_attr} title="Open full-size figure"><img class="reg-img" loading="lazy" decoding="async"'
                    f' alt="Figure" src="{html.escape(show)}"></a>'
                    f'<span class="reg-figure-note"{note_attr}>Figure hosted at FederalRegister.gov — not cached offline</span>')
        if tag == "MATH":
            return f'<div class="reg-math">{self.children(el)}</div>'
        if tag == "STARS":
            return '<p class="reg-stars">* * * * *</p>'
        if tag == "FP-DASH":
            return f'<p class="reg-p reg-dash">{self.children(el)}<span class="dash-line"></span></p>'
        if tag == "XREF":
            return f'<p class="reg-amend">{self.children(el)}</p>'
        if tag == "AC":
            return ""
        if tag in ("DIV6", "DIV7", "DIV8", "DIV9"):
            return f'<section class="reg-nested">{self.children(el)}</section>'
        return f"<span>{self.children(el)}</span>"

    def callout(self, el: ET.Element) -> str:
        # An appendix embedded in a section is a document of its own, not a quoted extract:
        # render it plainly instead of inside an indented callout.
        app_head = appendix_heading(el)
        self._in_extract += 1
        try:
            if app_head:
                m = _APP_ID_RE.match(app_head)
                aid = self._unique_anchor(f"appendix-{_slug(m.group(1))}") if m else self._unique_anchor("appendix")
                return f'<section class="reg-appendix" id="{aid}">{self.children(el)}</section>'
            cls, default_title = CALLOUTS[el.tag]
            has_head = len(el) and el[0].tag == "HED"
            title = "" if has_head or not default_title else f'<p class="reg-label">{default_title}</p>'
            return f'<aside class="reg-callout reg-{cls}">{title}{self.children(el)}</aside>'
        finally:
            self._in_extract -= 1

    def table_part(self, el: ET.Element) -> str:
        t = TABLE_TAGS[el.tag]
        attrs = ""
        for name in ("colspan", "rowspan"):
            if el.get(name, "").isdigit():
                attrs += f' {name}="{el.get(name)}"'
        scope = el.get("scope")
        if scope in SAFE_SCOPE:
            attrs += f' scope="{scope}"'
        headers = el.get("headers")
        if headers and all(_ID_TOKEN_RE.fullmatch(tok) for tok in headers.split()):
            attrs += f' headers="{html.escape(headers)}"'
        if el.get("class") in SAFE_CELL_CLASSES:
            attrs += f' class="{el.get("class")}"'
        if t == "table":
            attrs = ' class="reg-table"'
        return f"<{t}{attrs}>{self.children(el)}</{t}>"

    def paragraph(self, el: ET.Element) -> str:
        tag = el.tag
        classes = ["reg-p"]
        marker_html = ""
        body_el_text = el.text or ""
        start_index = 0
        level = 0

        m = _MARKERS.match(body_el_text)
        italic_marker = (
            body_el_text.strip() == "(" and len(el) and el[0].tag in ("I", "E")
            and (el[0].text or "").strip() and len((el[0].text or "").strip()) <= 4
            and (el[0].tail or "").startswith(")")
        )
        if tag in ("P", "FP") and m:
            markers = m.group(1)
            level = self.levels_map.get(id(el), 0)
            marker_html = f'<span class="pmark">{html.escape(markers.strip())}</span> '
            body_el_text = body_el_text[m.end():]
        elif tag in ("P", "FP") and italic_marker:
            token = (el[0].text or "").strip()
            level = self.levels_map.get(id(el), 0)
            marker_html = f'<span class="pmark"><em>({html.escape(token)})</em></span> '
            body_el_text = (el[0].tail or "")[1:]
            start_index = 1
        elif tag in FLUSH_INDENT:
            level = FLUSH_INDENT[tag] + 1

        if level:
            classes.append(f"lvl-{level}")
        elif tag == "P" and el.get("class") == "title":
            classes.append("reg-centered")
        elif tag == "P" and el.get("class") == "headnote":
            classes.append("reg-headnote")
        elif tag == "FP":
            classes.append("reg-flush")

        body = [self.text(body_el_text)]
        kids = list(el)
        i = start_index
        while i < len(kids):
            pair = self._try_ftref_pair(kids, i)
            if pair is not None:
                body.append(pair)
                i += 2
                continue
            child = kids[i]
            rendered = self.node(child)
            # "(a) <I>Definitions.</I> ..." -> bold run-in heading
            if i == start_index and marker_html and not body_el_text.strip() and child.tag in ("I", "E"):
                rendered = f'<strong class="runin">{self.children(child)}</strong>'
            body.append(rendered)
            body.append(self.text(child.tail))
            i += 1

        self.para_count += 1
        pid = f"p{self.para_count}"
        return f'<p class="{" ".join(classes)}" id="{pid}">{marker_html}{"".join(body).strip()}</p>'


def render_leaf_html(
    xml: str,
    known: Callable[[str], bool],
    title: int = 29,
    known_by_title: Callable[[int, str], bool] | None = None,
    installed_titles: Callable[[], list[int]] | None = None,
    known_parts: Callable[[str], bool] | None = None,
) -> str:
    """HTML for a section or appendix, with cross-references linked."""
    return section_doc(xml, known, title, known_by_title, installed_titles, known_parts).full_html()


def render_fragment_html(
    xml: str,
    known: Callable[[str], bool],
    title: int = 29,
    known_by_title: Callable[[int, str], bool] | None = None,
    installed_titles: Callable[[], list[int]] | None = None,
    known_parts: Callable[[str], bool] | None = None,
) -> str:
    """HTML for part/subpart front matter (authority, source, notes)."""
    if not xml:
        return ""
    linkify = make_linkifier(
        known,
        title=title,
        known_by_title=known_by_title,
        installed_titles=installed_titles,
        known_parts=known_parts,
    )
    return Renderer(linkify).render_fragment(ET.fromstring(xml))
