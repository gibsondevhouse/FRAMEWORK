"""SQLite store for OSHA news: Federal Register and DOL records in one table, with FTS5,
per-source sync status, and retention pruning.

The file name (`osha_news.sqlite3`) deliberately doesn't match `title-*.sqlite3`, so
`config.installed_titles()` and the library ignore it. Connections are short-lived:
`connect()` opens, sets the pragmas and ensures the schema, callers close with
`closing(...)` and commit explicitly.

This package façade re-exports the complete public and test-patched surface of the
former single-file `news_store.py`.
"""
from __future__ import annotations

from .articles import (  # noqa: F401
    COLUMNS,
    JSON_COLUMNS,
    SNIPPET_CLOSE,
    SNIPPET_OPEN,
    UPSERT,
    _SECTION_ID,
    _article,
    _citation_filter,
    category_counts,
    get_article_by_doc_num,
    get_fr_body,
    query_articles,
    rule_rows,
    save_fr_body,
    state_facets,
    summary_for_title,
    upsert_article,
)
from .db import (  # noqa: F401
    CATEGORIES,
    SCHEMA,
    SCHEMA_VERSION,
    SOURCES,
    WRITE_LOCK,
    _DOL_DATASETS_DDL,
    _ENFORCEMENT_CASE_DDL,
    _FR_BODIES_DDL,
    _RUNNER_FLOOR,
    _parse_dt,
    _writer,
    connect,
    db_path,
    init_db,
    prune,
    read_con,
    record_error,
    record_ok,
    retention_days,
    sync_rows,
)
from .enforcement import (  # noqa: F401
    REL_TYPE_LABELS,
    _empty_scope_stats,
    _json_load,
    _scope_enforcement_stats,
    describe_related,
    emphasis_facets,
    enforcement_summary,
    get_enforcement_case,
    list_dol_catalog,
    naics_summary,
    part_enforcement_stats,
    save_dol_catalog,
    save_enforcement_case,
    section_enforcement_stats,
)
