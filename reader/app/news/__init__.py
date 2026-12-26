"""OSHA regulatory news: fetchers for the Federal Register API v1 and the DOL Open Data
API v4, plus citation normalisation and the fixed takeaway bullets.

Fetchers are pure I/O + mapping: they return plain dicts in the one item shape
(`empty_item()`), never touch the database, and surface every failure as
`SourceUnavailable`. The worker (`news_worker.py`) enriches items (`enrich_item`) and
stores them (`news_store/`).

No scraping: every request goes to a documented JSON API with the honest FRAMEWORK
User-Agent. osha.gov is only ever opened by the user's own browser.

This package façade re-exports the complete public and test-patched surface of the
former single-file `news.py`.
"""
from __future__ import annotations

from .. import fr_client, news_store  # noqa: F401
from ..fr_client import (  # noqa: F401
    DOC_NUM_RE as _FR_DOC_NUM_RE,
    FR_BASE,
    USER_AGENT,
    FrSanitizer as _FrSanitizer,
    SourceUnavailable,
    client,
    fetch_fr_body,
    get_json as _get_json,
    is_fr_host as _is_fr_host,
    sanitize_fr_html,
)
from .citations import (  # noqa: F401
    DOL_STANDARD_RE,
    HAZSUB_LABELS,
    cfr_to_imis_prefix,
    extract_all_citations,
    extract_citations,
    hazsub_label,
    is_general_duty,
    normalize_dol_standard,
    parse_dol_standard,
)
from .dol import (  # noqa: F401
    DEGREE_OF_INJURY,
    DOL_BASE,
    DOL_COOLDOWN_SEC,
    DOL_INSP_BATCH,
    DOL_MIN_INTERVAL_SEC,
    DOL_SEARCH_CACHE_MAX,
    DOL_SEARCH_TTL_SEC,
    _dol_and_filter,
    _dol_get,
    _dol_get_optional,
    _dol_pace,
    _dol_search_cache,
    _dol_search_lock,
    _dol_should_pace,
    _iso_day,
    _money,
    _norm_violation_row,
    _opt_int,
    _record_dol_429,
    accident_injury,
    build_enforcement_article,
    dol_cooldown_remaining,
    fetch_dol_inspections,
    fetch_dol_recent_violations,
    fetch_enforcement,
    fetch_inspection_case,
    group_violations,
    live_dol_search,
    reset_dol_rate_state,
    search_dol_inspections,
    search_dol_violations,
)
from .fr import (  # noqa: F401
    FR_FIELDS,
    FR_MAX_PAGES,
    FR_PER_PAGE,
    FR_TYPE_TO_CATEGORY,
    _fr_agency_slug,
    _fr_paginated,
    fetch_federal_register_by_cfr_title,
    fetch_federal_register_documents,
    fetch_public_inspection,
    fr_document_item,
    pi_item,
)
from .takeaways import (  # noqa: F401
    INSP_SCOPE_LABELS,
    INSP_TYPE_LABELS,
    OWNER_TYPE_LABELS,
    SAFETY_HLTH_LABELS,
    TAKEAWAY_MAX_CHARS,
    UNION_STATUS_LABELS,
    VIOL_EVENT_LABELS,
    VIOL_TYPE_LABELS,
    _cfr_text,
    _clip,
    _enforcement_takeaways,
    _first_sentence,
    _fmt_date,
    _fmt_money,
    _fr_dates_text,
    _is_delay_action,
    _parse_iso_date,
    _target_keys,
    effective_status,
    empty_item,
    enrich_item,
    mark_delayed,
    smart_title,
    takeaways,
)
