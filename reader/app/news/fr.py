"""Federal Register v1 & Public Inspection fetchers and item builders."""
from __future__ import annotations

import httpx

from .. import fr_client
from ..fr_client import FR_BASE
from ..fr_client import get_json as _get_json
from .takeaways import empty_item

FR_FIELDS = fr_client.NEWS_FIELDS
FR_TYPE_TO_CATEGORY = {"Rule": "rules", "Proposed Rule": "rulemaking",
                       "Notice": "notices", "Presidential Document": "notices"}
FR_PER_PAGE = 200
FR_MAX_PAGES = 10

def _fr_paginated(c: httpx.Client, base_params: list[tuple[str, str]]) -> list[dict]:
    results, _count, _urls = fr_client.paginate(c, base_params, FR_FIELDS, FR_MAX_PAGES)
    return results


def fetch_federal_register_documents(c: httpx.Client, agency: str | None, since: str) -> list[dict]:
    """Every document published on or after `since` (ISO date) for `agency` (None = every
    agency), following next_page_url."""
    params = ([("conditions[agencies][]", agency)] if agency else []) + [
        ("conditions[publication_date][gte]", since), ("order", "newest"), ("per_page", str(FR_PER_PAGE))]
    results = _fr_paginated(c, params)
    return [fr_document_item(d, agency) for d in results if d.get("document_number")]


def fetch_federal_register_by_cfr_title(c: httpx.Client, title_num: int, since: str) -> list[dict]:
    """Every document published on or after `since` (ISO date) referencing CFR `title_num`."""
    params = [("conditions[cfr][title]", str(int(title_num))), ("conditions[publication_date][gte]", since),
              ("order", "newest"), ("per_page", str(FR_PER_PAGE))]
    results = _fr_paginated(c, params)
    return [fr_document_item(d, None) for d in results if d.get("document_number")]


def _fr_agency_slug(doc: dict, fallback: str | None = None) -> str:
    if fallback:
        return fallback
    for ag in doc.get("agencies") or []:
        if isinstance(ag, dict) and ag.get("slug"):
            return str(ag["slug"]).strip()
    return "federal-register"


def fr_document_item(doc: dict, agency: str | None = None) -> dict:
    doc_type = doc.get("type") or "Notice"
    return {
        **empty_item(),
        "guid": f"fr:{doc['document_number']}",
        "source": "federal_register",
        "agency": _fr_agency_slug(doc, agency),
        "category": FR_TYPE_TO_CATEGORY.get(doc_type, "notices"),
        "doc_type": doc_type,
        "title": (doc.get("title") or "").strip(),
        "link": doc.get("html_url") or "",
        "pdf_url": doc.get("pdf_url"),
        "citation": doc.get("citation"),
        "action": doc.get("action"),
        "effective_on": doc.get("effective_on"),
        "comments_close_on": doc.get("comments_close_on"),
        "published_at": (doc.get("publication_date") or "")[:10],
        "description": (doc.get("abstract") or doc.get("dates") or "").strip(),
        "docket_ids": doc.get("docket_ids") or [],
        "cfr_parts": [{"title": int(r["title"]), "part": str(r["part"])}
                      for r in (doc.get("cfr_references") or []) if r.get("title") and r.get("part")],
    }


# Sanitizer, host guard and on-demand body fetch live in fr_client (re-exported above).


def fetch_public_inspection(c: httpx.Client, agency: str | None) -> list[dict]:
    """Documents on public inspection now, for `agency` (None = every agency)."""
    results = _get_json(c, f"{FR_BASE}/public-inspection-documents.json",
                        {"conditions[agencies][]": agency} if agency else {}).get("results", [])
    return [pi_item(d, agency) for d in results if d.get("document_number")]


def pi_item(doc: dict, agency: str | None) -> dict:
    excerpt = " ".join(x for x in (doc.get("subject_1"), doc.get("subject_2"), doc.get("subject_3")) if x)
    return {
        **empty_item(),
        "guid": f"fr:{doc['document_number']}",  # same guid as the published document (no duplicates)
        "source": "federal_register_pi",
        "agency": _fr_agency_slug(doc, agency),
        "category": "public_inspection",
        "doc_type": doc.get("type") or "Public Inspection",  # the type it WILL have once published
        "title": (doc.get("title") or "").strip(),
        "link": doc.get("html_url") or "",
        "pdf_url": doc.get("pdf_url"),
        "scheduled_on": doc.get("publication_date"),
        "published_at": (doc.get("filed_at") or "")[:10],
        "description": excerpt,
        "docket_ids": doc.get("docket_numbers") or [],
    }

