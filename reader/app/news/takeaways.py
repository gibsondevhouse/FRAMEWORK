"""Display formatting, effective-date status, and deterministic takeaway bullets."""
from __future__ import annotations

import re
from datetime import date

from .citations import extract_all_citations

# DOL sends establishment and city names in ALL CAPS. `str.title()` mangles LLC/INC and
# turns codes with digits (an establishment name can begin with the activity number) into
# "Wa317991358"; this keeps acronyms, codes and small words readable.
_ACRONYMS = {
    "LLC": "LLC", "PLLC": "PLLC", "LLP": "LLP", "LP": "LP", "LTD": "Ltd.", "INC": "Inc.",
    "CORP": "Corp.", "CO": "Co.", "USA": "USA", "US": "US", "II": "II", "III": "III",
    "IV": "IV", "VI": "VI", "DBA": "dba", "PC": "PC", "PA": "PA", "MD": "MD",
    "DDS": "DDS", "PHD": "PhD", "OSHA": "OSHA", "EPA": "EPA", "USDA": "USDA",
}
_SMALL_TITLE_WORDS = {
    "a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or", "the", "to", "with",
}
_APOSTROPHE_TAILS = {"s", "t", "re", "ve", "ll", "d", "m"}


def smart_title(text: str) -> str:
    """Title-case an ALL-CAPS DOL name without breaking LLC, INC, codes or O'Brien."""
    cleaned = " ".join((text or "").split())
    if not cleaned:
        return ""
    words = cleaned.split(" ")
    out: list[str] = []
    for i, word in enumerate(words):
        core = word.strip("\"'()[],.;:")
        if not core:
            out.append(word)
            continue
        pre = word[: word.find(core)]
        post = word[word.find(core) + len(core):]
        upper = core.upper()
        if upper in _ACRONYMS:
            rep = _ACRONYMS[upper]
            if rep.endswith(".") and post.startswith("."):
                post = post[1:]
            out.append(pre + rep + post)
        elif any(ch.isdigit() for ch in core):
            out.append(word)
        elif upper in _SMALL_TITLE_WORDS and 0 < i < len(words) - 1:
            out.append(pre + core.lower() + post)
        else:
            pieces: list[str] = []
            for seg in re.split(r"([-/])", core):
                if seg in ("-", "/"):
                    pieces.append(seg)
                elif seg:
                    low = seg.lower()
                    if "'" in low:
                        head, tail = low.split("'", 1)
                        tail = tail if tail in _APOSTROPHE_TAILS else (tail[:1].upper() + tail[1:])
                        pieces.append(head[:1].upper() + head[1:] + "'" + tail)
                    else:
                        pieces.append(low[:1].upper() + low[1:])
            out.append(pre + "".join(pieces) + post)
    return " ".join(out)



VIOL_TYPE_LABELS = {"W": "Willful", "R": "Repeat", "S": "Serious", "O": "Other-than-Serious",
                    "U": "Unclassified"}
INSP_TYPE_LABELS = {"A": "Accident investigation", "B": "Complaint inspection",
                    "C": "Referral inspection", "F": "Follow-up inspection",
                    "H": "Planned inspection", "M": "Fatality/catastrophe investigation"}
SAFETY_HLTH_LABELS = {"S": "Safety", "H": "Health", "B": "Safety & Health"}
INSP_SCOPE_LABELS = {"A": "Complete", "B": "Partial", "C": "Records only", "D": "No inspection"}
OWNER_TYPE_LABELS = {"A": "Private sector", "B": "Local government", "C": "State government", "D": "Federal agency"}
UNION_STATUS_LABELS = {"A": "Unionized", "B": "Non-union", "N": "Not specified"}
VIOL_EVENT_LABELS = {"I": "Issued", "C": "Contested", "F": "Final order", "M": "Modified",
                     "S": "Informal settlement", "D": "Deleted", "P": "Penalty modified", "A": "Abated"}
# Related-activity labels live in `news_store.describe_related` (shared with cached rows).



def empty_item() -> dict:
    """Every key of the item shape, so fetchers only fill what they know."""
    return {
        "guid": "", "source": "", "agency": "", "category": "", "doc_type": None,
        "title": "", "link": "", "pdf_url": None, "citation": None,
        "action": None, "effective_on": None, "comments_close_on": None,
        "scheduled_on": None, "published_at": "", "description": "",
        "docket_ids": [], "cfr_parts": [], "sections": [],
        "company": None, "city": None, "state": None, "naics": None,
        "penalty_usd": None, "violation_types": [], "general_duty": 0,
        "unmapped_standards": 0, "takeaways": [],
    }



# ---------------------------------------------------------------------------
# Takeaways: three fixed bullets per item, built from the record's own fields
# ---------------------------------------------------------------------------

_MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
_SENTENCE = re.compile(r"(.+?[.!?])(?:\s|$)", re.DOTALL)
TAKEAWAY_MAX_CHARS = 200


def _fmt_date(iso: str | None) -> str:
    try:
        d = date.fromisoformat((iso or "")[:10])
    except ValueError:
        return (iso or "").strip()
    return f"{_MONTHS[d.month - 1]} {d.day}, {d.year}"


def _fmt_money(v: float) -> str:
    return f"${v:,.0f}"


def _first_sentence(text: str | None) -> str:
    s = (text or "").strip()
    m = _SENTENCE.match(s)
    return (m.group(1) if m else s).strip()


def _clip(text: str, limit: int = TAKEAWAY_MAX_CHARS) -> str:
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0].rstrip(" ·,;")
    return cut + "…"


def _cfr_text(item: dict) -> str:
    by_title: dict[int, list[str]] = {}
    for r in item.get("cfr_parts") or []:
        by_title.setdefault(int(r["title"]), []).append(str(r["part"]))
    bits = [f"{t} CFR {'Part' if len(ps) == 1 else 'Parts'} {', '.join(ps)}"
            for t, ps in sorted(by_title.items())]
    secs = item.get("sections") or []
    if secs:
        shown = ", ".join(f"§ {s}" for s in secs[:4])
        bits.append(shown + (f" +{len(secs) - 4} more" if len(secs) > 4 else ""))
    return " · ".join(bits)


def _fr_dates_text(item: dict) -> str:
    text = ""
    status = item.get("effective_status") or effective_status(item)
    if item.get("doc_type") == "Rule" and item.get("effective_on"):
        eff = _fmt_date(item["effective_on"])
        if status == "Scheduled":
            text = f"Scheduled to take effect {eff}"
        elif status == "Delayed":
            text = "Effective date delayed"
        else:
            text = f"Effective {eff}"
    elif item.get("doc_type") == "Proposed Rule" and item.get("comments_close_on"):
        text = f"Comments close {_fmt_date(item['comments_close_on'])}"
    if not text:
        text = f"Published {_fmt_date(item.get('published_at'))}"
    dockets = item.get("docket_ids") or []
    if dockets:
        first = str(dockets[0]).strip()
        # FR docket ids sometimes already carry the word ("Docket No. ETA-2025-0003").
        text += f" · {first}" if first.lower().startswith("docket") else f" · Docket {first}"
    return text


# --- Effective-date status (Scheduled / In Effect / Delayed) ------------------
# A Final Rule's `effective_on` is not the same as "in effect today": a future date means the
# rule is still scheduled, and a later delay/stay rule on the same docket or CFR part pushes it
# out. These helpers never mutate the installed codified text; they only label the rule.

_DELAY_ACTION_RE = re.compile(
    r"\b(delay|stay|stays|stayed|postpone|extend|extension|suspend|defer|withdraw)\b", re.IGNORECASE)


def _parse_iso_date(value) -> date | None:
    if not value:
        return None
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _is_delay_action(item: dict) -> bool:
    action = (item.get("action") or "").lower()
    title = (item.get("title") or "").lower()
    return bool(_DELAY_ACTION_RE.search(f"{action} {title}"))


def _target_keys(item: dict) -> set[str]:
    """Docket ids and CFR parts that link a delay rule to the rule it delays."""
    keys: set[str] = set()
    for d in item.get("docket_ids") or []:
        keys.add(f"docket:{str(d).strip().lower()}")
    for r in item.get("cfr_parts") or []:
        if isinstance(r, dict) and r.get("title") and r.get("part") is not None:
            keys.add(f"cfr:{int(r['title'])}:{str(r['part']).strip().lower()}")
    return keys


def effective_status(item: dict, today: date | None = None) -> str:
    """'Scheduled' (effective in the future), 'In Effect' (effective today or earlier), or ''
    for an item with no effective date or that is not a rule. 'Delayed' needs the surrounding
    items and is assigned by `mark_delayed`."""
    if item.get("doc_type") != "Rule" or not item.get("effective_on"):
        return ""
    eff = _parse_iso_date(item.get("effective_on"))
    if eff is None:
        return ""
    return "Scheduled" if eff > (today or date.today()) else "In Effect"


def mark_delayed(items, today: date | None = None) -> list:
    """Set `effective_status` on every rule: `Scheduled` / `In Effect` from `effective_status`,
    then `Delayed` for a rule a newer delay/stay rule on the same docket or CFR part has pushed
    out. Mutates and returns `items`."""
    today = today or date.today()
    rules = [i for i in items if i.get("doc_type") == "Rule" and i.get("effective_on")]
    for r in rules:
        r["effective_status"] = effective_status(r, today)
    for d in (r for r in rules if _is_delay_action(r)):
        dkeys = _target_keys(d)
        if not dkeys:
            continue
        d_eff = _parse_iso_date(d.get("effective_on"))
        d_pub = d.get("published_at") or ""
        for r in rules:
            if r is d or not (dkeys & _target_keys(r)):
                continue
            r_eff = _parse_iso_date(r.get("effective_on"))
            if r_eff is None or d_eff is None or d_eff < r_eff:
                continue
            if (r.get("published_at") or "") <= d_pub:
                r["effective_status"] = "Delayed"
    return items


def _enforcement_takeaways(item: dict) -> list[dict]:
    head = f"{item.get('doc_type') or 'OSHA inspection'} at {item.get('company') or 'unknown establishment'}"
    loc = ", ".join(p for p in (item.get("city"), item.get("state")) if p)
    if loc:
        head += f", {loc}"
    incident_bits = [head]
    if item.get("naics"):
        incident_bits.append(f"NAICS {item['naics']}")
    if item.get("opened_on"):
        incident_bits.append(f"opened {_fmt_date(item['opened_on'])}")

    std_bits = []
    secs = item.get("sections") or []
    if secs:
        std_bits.append(", ".join(f"§ {s}" for s in secs[:4])
                        + (f" +{len(secs) - 4} more" if len(secs) > 4 else ""))
    if item.get("general_duty"):
        std_bits.append(f"General Duty Clause ×{item['general_duty']}")
    if item.get("unmapped_standards"):
        std_bits.append(f"{item['unmapped_standards']} state-plan standards")

    counts = item.get("violation_counts") or {}
    counts_text = ", ".join(f"{counts[k]} {VIOL_TYPE_LABELS[k]}" for k in "WRSOU" if counts.get(k))
    issued = f"issued {_fmt_date(item['published_at'])}" if item.get("published_at") else ""
    if item.get("penalty_usd"):
        # "Current" because open cases can still be contested and amounts change.
        pen_bits = [f"{_fmt_money(item['penalty_usd'])} current penalty"]
    else:
        pen_bits = ["No penalty assessed"]
    pen_bits += [b for b in (counts_text, issued) if b]

    return [
        {"key": "incident", "label": "Incident", "text": _clip(" · ".join(incident_bits))},
        {"key": "standards", "label": "Standards", "text": _clip(" · ".join(std_bits) or "No standards listed")},
        {"key": "penalty", "label": "Penalty", "text": _clip(" · ".join(pen_bits))},
    ]


def takeaways(item: dict) -> list[dict]:
    """Three deterministic bullets per item. No language model writes or summarises anything;
    a missing field gives a plainly worded fallback, never an invented one."""
    cat = item.get("category")
    if cat == "enforcement":
        return _enforcement_takeaways(item)
    if cat == "public_inspection":
        filed = f"{item.get('doc_type') or 'Document'} filed for public inspection"
        if item.get("published_at"):
            filed += f" {_fmt_date(item['published_at'])}"
        sched = (f"Scheduled for {_fmt_date(item['scheduled_on'])}" if item.get("scheduled_on")
                 else "Publication date not yet scheduled")
        return [
            {"key": "action", "label": "Filing", "text": _clip(filed)},
            {"key": "cfr", "label": "CFR", "text": _clip(_cfr_text(item) or "CFR parts appear when it publishes")},
            {"key": "dates", "label": "Publishes", "text": _clip(sched)},
        ]
    action = " ".join(x for x in ((item.get("action") or "").strip(),
                                  _first_sentence(item.get("description"))) if x)
    return [
        {"key": "action", "label": "Action", "text": _clip(action or "See the document for details.")},
        {"key": "cfr", "label": "CFR", "text": _clip(_cfr_text(item) or "No CFR parts listed")},
        {"key": "dates", "label": "Dates", "text": _clip(_fr_dates_text(item))},
    ]


def enrich_item(item: dict) -> dict:
    """Add prose citations (merged with the structured cfr_references) and the takeaways.
    The worker calls this on every fetched item before upserting."""
    prose = " ".join(x for x in (item.get("title"), item.get("description")) if x)
    title_sections, part_refs = extract_all_citations(prose)
    merged = {(int(r["title"]), str(r["part"])) for r in item.get("cfr_parts") or []}
    merged.update((int(r["title"]), str(r["part"])) for r in part_refs)
    item["cfr_parts"] = [{"title": t, "part": p}
                         for t, p in sorted(merged, key=lambda x: (x[0], len(x[1]), x[1]))]
    item["_title_sections"] = title_sections
    item["sections"] = sorted(set(item.get("sections") or []) | {ts["id"] for ts in title_sections})
    item["takeaways"] = takeaways(item)
    return item
