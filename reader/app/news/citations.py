"""DOL standard-code mapping, substance labels, and CFR citation extractors."""
from __future__ import annotations

import re

from ..citations.parser import (
    CROSS_TITLE_EXT_RE,
    CROSS_TITLE_PARTS_RE,
    CROSS_TITLE_RE,
    PART_NUM,
    SECTION_ITEM_RE,
    XREF_RE,
)

HAZSUB_LABELS = {
    "0150": "Arsenic",
    "0210": "Asbestos",
    "0320": "Benzene",
    "0430": "Beryllium",
    "0480": "Cadmium",
    "0660": "Carbon monoxide",
    "0730": "Chlorine",
    "0780": "Chromium (hexavalent)",
    "0910": "Coal tar pitch volatiles",
    "1010": "Copper",
    "1050": "Cotton dust",
    "1220": "Ethylene oxide",
    "1300": "Formaldehyde",
    "1490": "Hydrogen sulfide",
    "1540": "Isocyanates",
    "1590": "Lead",
    "1660": "Manganese",
    "1720": "Mercury",
    "1790": "Methylene chloride",
    "1950": "Nickel",
    "2050": "Noise",
    "2240": "Silica (crystalline)",
    "2390": "Styrene",
    "2460": "Sulfur dioxide",
    "2530": "Toluene",
    "2580": "Trichloroethylene",
    "2640": "Vinyl chloride",
    "2690": "Welding fumes",
    "2730": "Wood dust",
    "9010": "Silica (respirable)",
}


def hazsub_label(code: str | None) -> str:
    c = (code or "").strip().zfill(4) if (code or "").strip().isdigit() else (code or "").strip()
    lbl = HAZSUB_LABELS.get(c)
    return f"{lbl} ({c})" if lbl else (code or "").strip()


def cfr_to_imis_prefix(section: str) -> str:
    """'1910.147' -> '19100147'; '1910.1200' -> '19101200'."""
    s = re.sub(r"^§+\s*", "", (section or "").strip())
    if "." in s:
        p, sec = s.split(".", 1)
        sec_digits = re.match(r"\d+", sec)
        if p.isdigit() and sec_digits:
            return f"{p.zfill(4)}{sec_digits.group(0).zfill(4)}"
    return re.sub(r"\D", "", s)



# ---------------------------------------------------------------------------
# Citation normalisation
# ---------------------------------------------------------------------------

# DOL `violation.standard` is fixed-width: 4-digit part, zero-padded 4-digit section,
# then the paragraph code ("19101030 G02   IIA").
DOL_STANDARD_RE = re.compile(r"^(19\d{2})(\d{4})(?=\s|$|[A-Z])")
_DOL_CLAUSE_RE = re.compile(r"^([A-Z])(\d{1,2})?$")
_DOL_ROMAN_LETTER_RE = re.compile(r"^(X{0,3}(?:IX|IV|V?I{1,3}|V))([A-Z])?$")


def parse_dol_standard(raw: str | None) -> dict:
    """Parse a DOL IMIS standard code like '19101030 G02   IIA' or '19100028 B03 IV'
    into section id + CFR paragraph path (e.g. '(g)(2)(ii)(A)')."""
    s = (raw or "").strip()
    if is_general_duty(s):
        return {
            "section": None, "para": None,
            "display": "General Duty Clause · Section 5(a)(1)",
            "is_general_duty": True, "is_state_plan": False,
        }
    m = DOL_STANDARD_RE.match(s)
    if not m:
        return {
            "section": None, "para": None,
            "display": s or "Unknown standard",
            "is_general_duty": False, "is_state_plan": bool(s),
        }
    section = f"{m.group(1)}.{int(m.group(2))}"
    rest = s[m.end():].strip().split()
    tokens: list[str] = []
    if rest:
        first = _DOL_CLAUSE_RE.match(rest[0].upper())
        if first:
            tokens.append(f"({first.group(1).lower()})")
            if first.group(2):
                tokens.append(f"({int(first.group(2))})")
            rest = rest[1:]
        for tok in rest:
            up = tok.upper()
            if up.isdigit():
                tokens.append(f"({int(up)})")
                continue
            rm = _DOL_ROMAN_LETTER_RE.match(up)
            if rm:
                tokens.append(f"({rm.group(1).lower()})")
                if rm.group(2):
                    tokens.append(f"({rm.group(2)})")
                continue
            if len(up) == 1 and up.isalpha():
                tokens.append(f"({up})")
    para = "".join(tokens) or None
    return {
        "section": section,
        "para": para,
        "display": f"§ {section}{para or ''}",
        "is_general_duty": False,
        "is_state_plan": False,
    }


def normalize_dol_standard(raw: str | None) -> str | None:
    """'19101030 G02   IIA' -> '1910.1030'; '19100134 A01' -> '1910.134'.
    None if not a 29 CFR 19xx code (General Duty, state-plan standards)."""
    m = DOL_STANDARD_RE.match((raw or "").strip())
    if not m:
        return None
    return f"{m.group(1)}.{int(m.group(2))}"


def is_general_duty(raw: str | None) -> bool:
    """Section 5(a)(1) citations carry a non-CFR code ('5A0001'); verified against live DOL rows 2026-11-16."""
    return (raw or "").strip().upper().startswith("5A")


def extract_citations(text: str) -> tuple[list[str], list[dict]]:
    """Return (sorted section ids, part refs [{'title': 29, 'part': '1904'}]) found in prose.

    Rules, chosen to avoid false positives (a bare `1999.5` in prose never becomes a citation):
    - "29 CFR 1910.1200(a)(1)" / "29 C.F.R. §§ ..." -> sections, any Title 29 part.
    - "29 CFR part 1904" / "29 CFR parts 1910 and 1926" -> part-level references.
    - A bare "§ 1910.134" (no title) -> a Title 29 section only if the part is 1900-1999.
    - Citations to other titles (40 CFR 261.3) are ignored while OSHA is the only agency;
      when more agencies arrive, `sections` becomes [{"title", "id"}].
    """
    t = text or ""
    sections: set[str] = set()
    parts: set[str] = set()
    masked = list(t)

    def _mask(start: int, end: int) -> None:
        for idx in range(start, end):
            masked[idx] = " "

    for m in CROSS_TITLE_PARTS_RE.finditer(t):
        _mask(m.start(), m.end())
        if int(m.group(1)) == 29:
            for pm in re.finditer(PART_NUM, m.group(3)):
                tok = pm.group(0)
                if tok.isdigit():
                    parts.add(tok)

    for m in CROSS_TITLE_EXT_RE.finditer(t):
        _mask(m.start(), m.end())
        if int(m.group(1)) != 29:
            continue
        src = m.group(3) or m.group(4) or ""
        for im in SECTION_ITEM_RE.finditer(src):
            sections.add(im.group(1))

    for m in CROSS_TITLE_RE.finditer(t):
        _mask(m.start(), m.end())
        if int(m.group(1)) != 29:
            continue
        if m.group(2):  # "part 1904"
            parts.add(re.sub(r"\D", "", m.group(2)))
        for src in (m.group(4), m.group(5)):
            if src:
                for im in SECTION_ITEM_RE.finditer(src):
                    sections.add(im.group(1))

    unclaimed = "".join(masked)
    for m in XREF_RE.finditer(unclaimed):  # bare § citations: OSHA's 1900-1999 range only
        for im in SECTION_ITEM_RE.finditer(m.group(2)):
            part = im.group(1).split(".", 1)[0]
            if part.isdigit() and 1900 <= int(part) <= 1999:
                sections.add(im.group(1))
    return sorted(sections), [{"title": 29, "part": p}
                              for p in sorted(parts, key=lambda p: (len(p), p))]


def extract_all_citations(text: str) -> tuple[list[dict], list[dict]]:
    """Return ([{"title": t, "id": sec}], [{"title": t, "part": p}]) across all CFR titles 1-50."""
    t = text or ""
    secs: set[tuple[int, str]] = set()
    parts: set[tuple[int, str]] = set()
    masked = list(t)

    def _mask(start: int, end: int) -> None:
        for idx in range(start, end):
            masked[idx] = " "

    for m in CROSS_TITLE_PARTS_RE.finditer(t):
        _mask(m.start(), m.end())
        t_num = int(m.group(1))
        if 1 <= t_num <= 50:
            for pm in re.finditer(PART_NUM, m.group(3)):
                tok = pm.group(0)
                if tok.isdigit():
                    parts.add((t_num, tok))

    for m in CROSS_TITLE_EXT_RE.finditer(t):
        _mask(m.start(), m.end())
        t_num = int(m.group(1))
        if 1 <= t_num <= 50:
            src = m.group(3) or m.group(4) or ""
            for im in SECTION_ITEM_RE.finditer(src):
                secs.add((t_num, im.group(1)))

    for m in CROSS_TITLE_RE.finditer(t):
        _mask(m.start(), m.end())
        t_num = int(m.group(1))
        if 1 <= t_num <= 50:
            if m.group(2):
                p_tok = re.sub(r"\D", "", m.group(2))
                if p_tok:
                    parts.add((t_num, p_tok))
            for src in (m.group(4), m.group(5)):
                if src:
                    for im in SECTION_ITEM_RE.finditer(src):
                        secs.add((t_num, im.group(1)))

    unclaimed = "".join(masked)
    for m in XREF_RE.finditer(unclaimed):  # bare § citations: OSHA's 1900-1999 range only
        for im in SECTION_ITEM_RE.finditer(m.group(2)):
            part = im.group(1).split(".", 1)[0]
            if part.isdigit() and 1900 <= int(part) <= 1999:
                secs.add((29, im.group(1)))

    return (
        [{"title": tn, "id": sid} for tn, sid in sorted(secs)],
        [{"title": tn, "part": p} for tn, p in sorted(parts, key=lambda x: (x[0], len(x[1]), x[1]))],
    )

