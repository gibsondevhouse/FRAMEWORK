"""Corpus mini-app contract (Campaign 020).

Each federal corpus is a *mini app* with one explicit contract: a `CorpusPack` declares the
corpus label, its follow mode (`direct` for CFR, U.S.C. and the Constitution; `routed` for the
Federal Register, Public Laws and the Unified Agenda, whose documents route to the followed
titles), the tool names behind the five capabilities (search / list / read / diff / follow) and
the canonical `#/` deep-link pattern. One orchestrator (`chat.py`) calls the packs' tools and
returns structured **result cards** (`make_card`, `card_from_hit`, `card_from_document`,
`card_from_change`) with a canonical route into the reader. This module is pure metadata and
value builders: no store reads, no LLM, no network.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping

CARD_VERSION = 1
CARD_KIND_MAX = 32
CARD_TITLE_MAX = 120
CARD_SUBTITLE_MAX = 120
CARD_CITATION_MAX = 120
CARD_EXCERPT_MAX = 220
CARD_ROUTE_MAX = 400

CAPABILITIES = ("search", "list", "read", "diff", "follow")
CORPUS_ORDER = ("constitution", "usc", "plaw", "cfr", "fr", "agenda")
CORPUS_SHORT = {
    "constitution": "U.S. Const.",
    "usc": "U.S.C.",
    "plaw": "Pub. L.",
    "cfr": "CFR",
    "fr": "Fed. Reg.",
    "agenda": "Unified Agenda",
}
SEARCH_KIND = {
    "constitution": "provision",
    "usc": "section",
    "plaw": "law",
    "cfr": "section",
    "fr": "document",
    "agenda": "agenda",
}
ROUTED_SOURCE_LABEL = {"fr": "Federal Register", "plaw": "Public Laws", "agenda": "Unified Agenda"}


@dataclass(frozen=True)
class CorpusPack:
    corpus: str
    label: str
    short: str
    follow_mode: str                       # "direct" | "routed"
    capabilities: Mapping[str, tuple[str, ...]]
    route_pattern: str
    note: str


PACKS: dict[str, CorpusPack] = {
    "constitution": CorpusPack(
        corpus="constitution",
        label="U.S. Constitution",
        short="U.S. Const.",
        follow_mode="direct",
        capabilities={
            "search": ("search_federal",),
            "list": (),
            "read": ("read_provision",),
            "diff": ("diff_title",),
            "follow": ("follow_title",),
        },
        route_pattern="#/constitution/{unit_id}",
        note="Whole-unit follow (one Constitution). No table-of-contents tool; search_federal + read_provision cover it.",
    ),
    "usc": CorpusPack(
        corpus="usc",
        label="United States Code",
        short="U.S.C.",
        follow_mode="direct",
        capabilities={
            "search": ("search_federal",),
            "list": (),
            "read": ("read_provision",),
            "diff": ("diff_title",),
            "follow": ("follow_title",),
        },
        route_pattern="#/usc/{title}/section/{section_id}",
        note="Whole-title follow (one U.S.C. title). No table-of-contents tool; search_federal + read_provision cover it.",
    ),
    "plaw": CorpusPack(
        corpus="plaw",
        label="Public Laws",
        short="Pub. L.",
        follow_mode="routed",
        capabilities={
            "search": ("search_federal",),
            "list": (),
            "read": ("read_provision",),
            "diff": (),
            "follow": (),
        },
        route_pattern="#/law/{congress}-{law}",
        note="Not a follow unit: Public Laws route to the U.S.C. titles they cite.",
    ),
    "cfr": CorpusPack(
        corpus="cfr",
        label="Code of Federal Regulations",
        short="CFR",
        follow_mode="direct",
        capabilities={
            "search": ("search_regulations", "search_federal"),
            "list": ("list_part",),
            "read": ("read_section", "read_provision"),
            "diff": ("diff_title",),
            "follow": ("follow_title",),
        },
        route_pattern="#/title/{title}/section/{section_id}",
        note="Whole-title follow (one CFR title); list_part is the table-of-contents tool.",
    ),
    "fr": CorpusPack(
        corpus="fr",
        label="Federal Register",
        short="Fed. Reg.",
        follow_mode="routed",
        capabilities={
            "search": ("search_federal",),
            "list": (),
            "read": ("read_provision",),
            "diff": (),
            "follow": (),
        },
        route_pattern="#/news/fr/{document_number}",
        note="Not a follow unit: Federal Register documents route to the CFR titles they cite.",
    ),
    "agenda": CorpusPack(
        corpus="agenda",
        label="Unified Agenda",
        short="Unified Agenda",
        follow_mode="routed",
        capabilities={
            "search": ("search_federal",),
            "list": (),
            "read": ("read_provision",),
            "diff": (),
            "follow": (),
        },
        route_pattern="#/news/agenda/{rin}",
        note="Not a follow unit: Unified Agenda entries route to their target CFR titles.",
    ),
}


def packs() -> list[CorpusPack]:
    """All six corpus packs in canonical chain order."""
    return [PACKS[c] for c in CORPUS_ORDER]


def pack_for(corpus: object) -> CorpusPack:
    key = str(corpus or "").strip().lower()
    if key not in PACKS:
        raise KeyError(f"unknown corpus: {key[:20]!r}")
    return PACKS[key]


def describe_for_prompt() -> str:
    """The pack contract as a compact text block for the assistant's system prompt."""
    lines = [
        "Corpus mini-app packs (one orchestrator; every tool result may return result cards with "
        "canonical #/ deep links):",
    ]
    for pack in packs():
        parts: list[str] = []
        for cap in CAPABILITIES:
            tools = pack.capabilities.get(cap, ())
            if tools:
                parts.append(f"{cap}: " + ", ".join(tools))
            elif cap == "follow" and pack.follow_mode == "routed":
                parts.append("follow: routed (its documents route to followed titles)")
            else:
                parts.append(f"{cap}: —")
        lines.append(f"- {pack.short} ({pack.label}): " + "; ".join(parts)
                     + f". Deep links: {pack.route_pattern}")
    lines.append(
        "Cite exact provisions in prose and let result cards carry the canonical links; never invent "
        "an id or route that a tool did not return."
    )
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Result cards
# ---------------------------------------------------------------------------

def _clip(value: object, limit: int) -> str:
    text = " ".join(str(value or "").split())
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)].rstrip() + "…"


def _clean_excerpt(value: object) -> str:
    text = str(value or "").replace("\x02", "").replace("\x03", "")
    return _clip(text, CARD_EXCERPT_MAX)


def safe_route(route: object) -> str:
    """Only in-app `#/` routes survive; anything else becomes '' (rendered as a static card)."""
    text = str(route or "").strip()
    if not text.startswith("#/") or len(text) > CARD_ROUTE_MAX:
        return ""
    return text


def make_card(
    corpus: str,
    kind: str,
    *,
    title: object,
    citation: object = "",
    route: object = "",
    subtitle: object = "",
    excerpt: object = "",
    meta: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """A normalized result card: bounded strings, known corpus and an in-app `#/` route."""
    key = str(corpus or "").strip().lower()
    if key not in PACKS:
        raise ValueError(f"unknown corpus: {key[:20]!r}")
    card: dict[str, Any] = {
        "v": CARD_VERSION,
        "corpus": key,
        "kind": _clip(kind, CARD_KIND_MAX) or "result",
        "title": _clip(title, CARD_TITLE_MAX) or _clip(citation, CARD_TITLE_MAX) or key,
        "subtitle": _clip(subtitle, CARD_SUBTITLE_MAX),
        "citation": _clip(citation, CARD_CITATION_MAX),
        "route": safe_route(route),
        "excerpt": _clean_excerpt(excerpt),
    }
    if meta:
        card["meta"] = {str(k)[:40]: _clip(v, 160) for k, v in list(meta.items())[:8]}
    return card


def card_from_hit(
    framework: str,
    *,
    citation: object,
    heading: object = "",
    route: object = "",
    excerpt: object = "",
) -> dict[str, Any]:
    """A search hit from any framework (has a citation, heading, route and snippet)."""
    key = str(framework or "").strip().lower()
    return make_card(
        key,
        SEARCH_KIND.get(key, "result"),
        title=heading or citation,
        subtitle=pack_for(key).label,
        citation=citation,
        route=route,
        excerpt=excerpt,
    )


def card_from_document(doc: Any) -> dict[str, Any]:
    """A read unit (`retrieval.Document`: framework, citation, heading, route, text)."""
    framework = str(getattr(doc, "framework", "") or "").strip().lower()
    text = str(getattr(doc, "text", "") or "")
    return make_card(
        framework,
        "provision" if framework in ("constitution", "plaw") else "section",
        title=getattr(doc, "heading", "") or getattr(doc, "citation", ""),
        subtitle=pack_for(framework).label,
        citation=getattr(doc, "citation", ""),
        route=getattr(doc, "route", ""),
        excerpt=text,
    )


def card_from_change(change: Mapping[str, Any]) -> dict[str, Any]:
    """A `changes` row (section diff or routed upstream document) as a card."""
    corpus = str(change.get("corpus") or "").strip().lower()
    kind = str(change.get("kind") or "change")
    bits: list[str] = []
    if kind == "routed":
        bits.append(ROUTED_SOURCE_LABEL.get(str(change.get("source_corpus") or ""), "Routed document"))
    else:
        ed_from = str(change.get("edition_from") or "")
        ed_to = str(change.get("edition_to") or "")
        if ed_from or ed_to:
            bits.append(f"Edition {ed_from or '?'} → {ed_to or '?'}")
        part_label = str(change.get("part_label") or "")
        if part_label:
            bits.append(part_label)
    return make_card(
        corpus,
        "change",
        title=change.get("summary") or "",
        subtitle=" · ".join(bits),
        citation=change.get("follow_label") or "",
        route=change.get("route") or "",
        excerpt=change.get("summary") or "",
    )
