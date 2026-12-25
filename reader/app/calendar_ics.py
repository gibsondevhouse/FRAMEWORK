"""RFC 5545 iCalendar serialization of calendar events.

`GET /api/calendar/export.ics` (routers/calendar.py) hands the event dicts from
`app.calendar` to `render_ics`, and the browser imports the file into Google
Calendar, Microsoft Outlook or Apple Calendar with no OAuth and no network call.

Only day-precision events become `VEVENT`s: an all-day `DTSTART;VALUE=DATE`
with the next day as its exclusive `DTEND` (§3.6.1), so a month-only
projection is never pinned to a fabricated day. Content lines are CRLF-delimited
and folded at 75 UTF-8 octets on character boundaries (§3.1), and every text
value escapes `\\`, `;`, `,` and newlines (§3.3.11) — both so a Federal Register
title carrying a comma or a newline can never break the file's structure.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import re
from typing import Any, Iterable, Mapping

PRODID = "-//FRAMEWORK//Calendar//EN"
CALENDAR_NAME = "FRAMEWORK deadlines"
FOLD_LIMIT = 75

# The SUMMARY prefix of each event kind; Stage 002 adds the Agenda and Public Laws kinds.
KIND_LABELS = {
    "comment_deadline": "Comment deadline",
    "effective_date": "Effective date",
    "publication": "Publication",
    "scheduled_pi": "Public inspection",
}

_ISO_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def escape_ics_text(value: str) -> str:
    """Escape a TEXT value per RFC 5545 §3.3.11 (backslash first, newlines last)."""
    return (
        value.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\r", "\\n")
        .replace("\n", "\\n")
    )


def fold_ics_line(line: str, limit: int = FOLD_LIMIT) -> str:
    """Fold one content line at `limit` UTF-8 octets, continuing with CRLF + space.

    The continuation's leading space counts toward the limit and a multi-byte
    character is never split, so every physical line is valid UTF-8 and ≤ 75 octets.
    """
    out: list[str] = []
    buf: list[str] = []
    octets = 0
    for ch in line:
        width = len(ch.encode("utf-8"))
        if buf and octets + width > limit:
            out.append("".join(buf))
            buf = [" ", ch]
            octets = 1 + width
        else:
            buf.append(ch)
            octets += width
    if buf or not out:
        out.append("".join(buf))
    return "\r\n".join(out)


def render_ics(events: Iterable[Mapping[str, Any]], *, now: datetime) -> str:
    """A complete `VCALENDAR`; day-precision events only, empty list included."""
    stamp = _stamp(now)
    lines: list[str] = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        f"PRODID:{PRODID}",
        "CALSCALE:GREGORIAN",
        f"X-WR-CALNAME:{CALENDAR_NAME}",
    ]
    for event in events:
        day = event.get("date")
        if event.get("precision") != "day" or not isinstance(day, str) or not _ISO_DAY.match(day):
            continue
        lines.extend(_event_lines(event, day, stamp))
    lines.append("END:VCALENDAR")
    return "\r\n".join(fold_ics_line(line) for line in lines) + "\r\n"


def _event_lines(event: Mapping[str, Any], day: str, stamp: str) -> list[str]:
    start = date.fromisoformat(day)
    # DTEND is exclusive: the day after is the event's last all-day slot.
    end = start + timedelta(days=1)
    return [
        "BEGIN:VEVENT",
        f"UID:{event.get('id', '')}@framework.local",
        f"DTSTAMP:{stamp}",
        f"DTSTART;VALUE=DATE:{start.strftime('%Y%m%d')}",
        f"DTEND;VALUE=DATE:{end.strftime('%Y%m%d')}",
        f"SUMMARY:{escape_ics_text(_summary(event))}",
        f"DESCRIPTION:{escape_ics_text(_description(event))}",
        "END:VEVENT",
    ]


def _summary(event: Mapping[str, Any]) -> str:
    kind = str(event.get("kind") or "")
    label = KIND_LABELS.get(kind) or kind.replace("_", " ").capitalize() or "Deadline"
    title = str(event.get("title") or "").strip()
    return f"{label}: {title}" if title else label


def _description(event: Mapping[str, Any]) -> str:
    parts: list[str] = []
    citation = event.get("citation")
    if citation:
        parts.append(str(citation))
    if event.get("doc_type"):
        parts.append(str(event["doc_type"]))
    agency = event.get("agency")
    if agency:
        parts.append(f"Agency: {agency}")
    dockets = [str(x) for x in event.get("docket_ids") or []]
    if dockets:
        parts.append("Docket: " + "; ".join(dockets))
    rins = [str(x) for x in event.get("rins") or []]
    if rins:
        parts.append("RIN: " + "; ".join(rins))
    refs = [_cfr_label(ref) for ref in event.get("cfr_refs") or []]
    refs = [label for label in refs if label]
    if refs:
        parts.append("; ".join(refs))
    parts.append("Source: FRAMEWORK")
    return "\n".join(parts)


def _cfr_label(ref: Mapping[str, Any]) -> str:
    title = ref.get("title")
    if title is None:
        return ""
    section = str(ref.get("section") or "")
    if section:
        return f"{title} CFR {section}"
    part = str(ref.get("part") or "")
    return f"{title} CFR part {part}" if part else ""


def _stamp(now: datetime) -> str:
    """`DTSTAMP` in UTC; a naive datetime is taken to already be UTC."""
    moment = now if now.tzinfo is not None else now.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
