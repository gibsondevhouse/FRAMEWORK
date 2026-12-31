"""Shared Federal Register API v1 client.

One place for everything that talks to federalregister.gov: the honest FRAMEWORK
User-Agent, the JSON getter that turns every failure into `SourceUnavailable`, the
`next_page_url` paginator, the full-text fetcher (host-locked to federalregister.gov)
and the body-HTML allowlist sanitizer.

Two callers share it:

- `news.py` (the OSHA newsroom feed): small windows, `NEWS_FIELDS`, 10-page cap.
- `fr_build.py` (the Federal Register corpus): date-chunked windows, `CORPUS_FIELDS`,
  `per_page=1000`, and the API's 10,000-result ceiling handled by splitting ranges.

Tests patch `fr_client.client` (corpus) or `news.client` (news) with an
`httpx.MockTransport`; every fetcher takes the client as an argument, so no fetch
opens its own connection.
"""
from __future__ import annotations

import hashlib
import os
import random
import re
import threading
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html import escape
from html.parser import HTMLParser
from urllib.parse import urlparse

import httpx

USER_AGENT = "FRAMEWORK-ComplianceReader/1.0 (local-reader)"
FR_BASE = "https://www.federalregister.gov/api/v1"
FR_HOSTS = ("www.federalregister.gov", "federalregister.gov")

# The newsroom's field set (kept exactly as it was in news.py; tests assert on it).
NEWS_FIELDS = [
    "title", "document_number", "publication_date", "type", "abstract", "action", "dates",
    "effective_on", "comments_close_on", "cfr_references", "citation", "html_url", "pdf_url",
    "body_html_url", "agencies", "docket_ids",
]

# The corpus field set. Every name verified against a live documents.json call on
# 2026-11-19 (volume/start_page/end_page are ints; regulation_id_numbers is a list).
CORPUS_FIELDS = [
    "document_number", "type", "title", "abstract", "action", "dates", "agencies",
    "publication_date", "effective_on", "comments_close_on", "signing_date",
    "cfr_references", "docket_ids", "regulation_id_numbers", "citation", "volume",
    "start_page", "end_page", "page_length", "html_url", "pdf_url", "full_text_xml_url",
    "body_html_url", "raw_text_url",
]

# The search API reports `count` capped at this value and refuses to page past it, so a
# query whose count reaches it must be split into narrower date ranges.
RESULT_CAP = 10_000
MAX_PER_PAGE = 1000

DOC_NUM_RE = re.compile(r"^[A-Za-z0-9._-]+$")


class SourceUnavailable(Exception):
    """A source failed (network, HTTP status, bad payload). The caller records it and moves on."""


def client(extra: dict[str, str] | None = None) -> httpx.Client:
    """One client per sync or build run, passed to every fetcher."""
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    headers.update(extra or {})
    return httpx.Client(headers=headers, timeout=20.0, follow_redirects=True)


# ---------------------------------------------------------------------------
# Pacing and retries
# ---------------------------------------------------------------------------
# federalregister.gov rate-limits bursts with HTTP 429. Every FR request in this process
# (corpus builds, the news worker, on-demand bodies) goes through one pacer, so they
# never run faster than FR_MIN_INTERVAL seconds apart (default 1.0) between them.
# Corpus requests also retry 429/5xx/transport errors with exponential backoff + jitter,
# honouring Retry-After (seconds or HTTP-date), up to MAX_RETRIES times, each wait capped
# at MAX_BACKOFF_SEC. Tests patch `_sleep` (tests/base.py makes it a no-op).

DEFAULT_MIN_INTERVAL = 1.0
MAX_RETRIES = 6
BASE_BACKOFF_SEC = 2.0
MAX_BACKOFF_SEC = 120.0
RETRY_STATUSES = frozenset({429, 500, 502, 503, 504})

_pace_lock = threading.Lock()
_last_request = 0.0
_sleep = time.sleep


def min_interval() -> float:
    try:
        return max(0.0, float(os.getenv("FR_MIN_INTERVAL", str(DEFAULT_MIN_INTERVAL)).strip()))
    except ValueError:
        return DEFAULT_MIN_INTERVAL


def pace() -> None:
    """Block until FR_MIN_INTERVAL has passed since the previous FR request."""
    global _last_request
    with _pace_lock:
        wait = min_interval() - (time.monotonic() - _last_request)
        if wait > 0:
            _sleep(wait)
        _last_request = time.monotonic()


def reset_pacing() -> None:
    global _last_request
    with _pace_lock:
        _last_request = 0.0


def retry_after_seconds(value: str | None, now: datetime | None = None) -> float | None:
    """Retry-After as seconds: an integer/float, or an HTTP-date. None if absent/unparseable."""
    v = (value or "").strip()
    if not v:
        return None
    try:
        return max(0.0, float(v))
    except ValueError:
        pass
    try:
        when = parsedate_to_datetime(v)
    except (TypeError, ValueError, IndexError):
        return None
    if when is None:
        return None
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return max(0.0, (when - (now or datetime.now(timezone.utc))).total_seconds())


def backoff_delay(attempt: int, retry_after: float | None = None) -> float:
    """Wait before retry number `attempt` (0-based): Retry-After when given, else
    2s·2^attempt with ±25% jitter; always capped at MAX_BACKOFF_SEC."""
    if retry_after is not None:
        return min(MAX_BACKOFF_SEC, retry_after)
    base = BASE_BACKOFF_SEC * (2 ** attempt)
    return min(MAX_BACKOFF_SEC, base * random.uniform(0.75, 1.25))


def _fr_get(c: httpx.Client, url: str, params=None, headers=None, max_redirects: int = 5) -> httpx.Response:
    """GET a federalregister.gov URL, following redirects only to federalregister.gov https
    hosts. Checks the initial URL and the Location of every hop before requesting it."""
    if not is_fr_host(url):
        raise SourceUnavailable(f"Refusing non-Federal Register URL: {str(url).split('?')[0]}")
    cur: str = url
    for _ in range(max_redirects + 1):
        r = c.get(cur, params=params, headers=headers, follow_redirects=False)
        if not r.is_redirect:
            return r
        loc = r.headers.get("location") or ""
        try:
            nxt = str(httpx.URL(cur).join(loc))
        except (ValueError, TypeError, httpx.InvalidURL):
            raise SourceUnavailable(f"{cur.split('?')[0]}: invalid redirect") from None
        if not is_fr_host(nxt):
            raise SourceUnavailable(f"{cur.split('?')[0]}: redirect to a non-Federal Register host")
        cur, params = nxt, None
    raise SourceUnavailable(f"{url.split('?')[0]}: too many redirects")


def _request(c: httpx.Client, url: str, params, retries: int, on_retry=None) -> httpx.Response:
    for attempt in range(retries + 1):
        pace()
        try:
            r = _fr_get(c, url, params=params)
        except httpx.HTTPError as e:
            if attempt >= retries:
                raise SourceUnavailable(f"{url.split('?')[0]}: {type(e).__name__}") from None
            delay = backoff_delay(attempt)
            reason = type(e).__name__
        else:
            if r.status_code < 400:
                return r
            if r.status_code not in RETRY_STATUSES or attempt >= retries:
                raise SourceUnavailable(f"{url.split('?')[0]}: HTTP {r.status_code}")
            delay = backoff_delay(attempt, retry_after_seconds(r.headers.get("retry-after")))
            reason = f"HTTP {r.status_code}"
        if on_retry:
            on_retry(attempt + 1, retries, delay, reason)
        _sleep(delay)
    raise SourceUnavailable(f"{url.split('?')[0]}: retries exhausted")  # unreachable


def get_json(c: httpx.Client, url: str, params, retries: int = 0, on_retry=None) -> dict:
    """GET JSON from federalregister.gov. `retries` > 0 retries 429/5xx/transport errors with
    backoff; the newsroom keeps 0 (its worker has its own backoff schedule), the corpus uses
    MAX_RETRIES. Every URL (initial, redirect, `next_page_url`) must be an FR https host."""
    if not is_fr_host(url):
        raise SourceUnavailable(f"Refusing non-Federal Register URL: {str(url).split('?')[0]}")
    r = _request(c, url, params, retries, on_retry)
    try:
        return r.json()
    except ValueError:
        raise SourceUnavailable(f"{url.split('?')[0]}: JSONDecodeError") from None


def documents_url() -> str:
    return f"{FR_BASE}/documents.json"


def paginate(
    c: httpx.Client,
    base_params: list[tuple[str, str]],
    fields: list[str],
    max_pages: int,
    retries: int = 0,
    on_retry=None,
) -> tuple[list[dict], int, list[str]]:
    """Follow `next_page_url` from documents.json for up to `max_pages` pages.

    Returns (results, reported count, the URL of every page fetched). `next_page_url`
    carries the whole query, so params are only sent with the first request."""
    params: list[tuple[str, str]] | None = list(base_params) + [("fields[]", f) for f in fields]
    url = documents_url()
    results: list[dict] = []
    count = 0
    urls: list[str] = []
    for i in range(max_pages):
        page = get_json(c, url, params, retries=retries, on_retry=on_retry)
        if i == 0:
            try:
                count = int(page.get("count") or 0)
            except (TypeError, ValueError):
                count = 0
        urls.append(str(httpx.URL(url, params=params)) if params else url)
        results += page.get("results") or []
        next_url = page.get("next_page_url")
        if not next_url:
            break
        if not is_fr_host(str(next_url)):
            raise SourceUnavailable(f"{url.split('?')[0]}: next_page_url is not a Federal Register URL")
        url, params = next_url, None
    return results, count, urls


def is_fr_host(url: str) -> bool:
    try:
        p = urlparse(url or "")
        return p.scheme == "https" and (p.hostname or "").lower() in FR_HOSTS
    except ValueError:
        return False


def fetch_bytes(c: httpx.Client, url: str, retries: int = MAX_RETRIES) -> bytes:
    """GET a federalregister.gov full-text file (XML, HTML or text). Refuses any other host."""
    if not is_fr_host(url):
        raise ValueError(f"Refusing non-Federal Register URL: {url.split('?')[0]}")
    return _request(c, url, None, retries).content


def sha256_hex(data: bytes | str) -> str:
    if isinstance(data, str):
        data = data.encode("utf-8")
    return hashlib.sha256(data).hexdigest()


# ---------------------------------------------------------------------------
# Body HTML sanitizer (moved from news.py; news re-exports it)
# ---------------------------------------------------------------------------

_ALLOWED_TAGS = frozenset({
    "div", "section", "article", "header", "footer", "p", "h1", "h2", "h3", "h4", "h5", "h6",
    "span", "a", "em", "strong", "b", "i", "u", "sup", "sub", "small", "ul", "ol", "li",
    "dl", "dt", "dd", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption",
    "colgroup", "col", "blockquote", "pre", "code", "hr", "br", "img",
})
_DROP_CONTENT_TAGS = frozenset({"script", "style", "iframe", "object", "embed", "svg", "math", "noscript"})
# `<embed>` is an HTML5 void element: it has no `</embed>`, so counting it as an open
# dropped element would swallow the rest of the document.
_DROP_VOID_TAGS = frozenset({"embed"})
_VOID_TAGS = frozenset({"br", "hr", "col", "img"})
_SAFE_ATTRS = frozenset({"class", "id", "colspan", "rowspan", "scope", "headers"})
_LOCAL_FIG_RE = re.compile(r"^/api/figures/([A-Za-z0-9][A-Za-z0-9._-]{1,80})\Z")


class FrSanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.out: list[str] = []
        self._drop_stack: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in _DROP_CONTENT_TAGS:
            if t not in _DROP_VOID_TAGS:
                self._drop_stack.append(t)
            return
        if self._drop_stack or t not in _ALLOWED_TAGS:
            return
        if t == "img":
            src_val = ""
            alt_val: str | None = None
            cls_val: str | None = None
            for k, v in attrs:
                ak = (k or "").lower()
                if v is None:
                    continue
                if ak == "src":
                    cand = v.strip()
                    try:
                        parsed_img = urlparse(cand)
                    except ValueError:
                        parsed_img = None
                    if (
                        parsed_img is not None
                        and parsed_img.scheme == "https"
                        and (parsed_img.hostname or "").lower() == "img.federalregister.gov"
                    ):
                        src_val = cand
                    elif (m_loc := _LOCAL_FIG_RE.fullmatch(cand)) and ".." not in m_loc.group(1):
                        src_val = cand
                elif ak == "alt":
                    alt_val = v
                elif ak == "class":
                    cls_val = v
            if not src_val:
                return
            img_kept = [f'src="{escape(src_val, quote=True)}"']
            if alt_val is not None:
                img_kept.append(f'alt="{escape(alt_val, quote=True)}"')
            if cls_val is not None:
                img_kept.append(f'class="{escape(cls_val, quote=True)}"')
            self.out.append(f'<img {" ".join(img_kept)}>')
            return
        kept: list[str] = []
        is_ext_link = False
        for k, v in attrs:
            ak = (k or "").lower()
            if v is None:
                continue
            if ak == "href" and t == "a":
                val = v.strip()
                if val.startswith("/"):
                    val = "https://www.federalregister.gov" + val
                parsed = None
                try:
                    parsed = urlparse(val)
                except ValueError:
                    pass
                if parsed is not None and parsed.scheme in ("http", "https"):
                    kept.append(f'href="{escape(val, quote=True)}"')
                    is_ext_link = True
                elif val.startswith("#") and len(val) > 1:
                    kept.append(f'href="{escape(val, quote=True)}"')
            elif ak in _SAFE_ATTRS:
                kept.append(f'{ak}="{escape(v, quote=True)}"')
        if is_ext_link:
            kept.append('target="_blank" rel="noopener noreferrer"')
        attr_str = (" " + " ".join(kept)) if kept else ""
        self.out.append(f"<{t}{attr_str}>")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in _DROP_CONTENT_TAGS:
            if t in self._drop_stack:
                while self._drop_stack:
                    if self._drop_stack.pop() == t:
                        break
            return
        if self._drop_stack or t not in _ALLOWED_TAGS or t in _VOID_TAGS:
            return
        self.out.append(f"</{t}>")

    def handle_data(self, data: str) -> None:
        if not self._drop_stack:
            self.out.append(escape(data, quote=False))

    def handle_entityref(self, name: str) -> None:
        if not self._drop_stack:
            self.out.append(f"&{name};")

    def handle_charref(self, name: str) -> None:
        if not self._drop_stack:
            self.out.append(f"&#{name};")


def sanitize_fr_html(raw_html: str) -> str:
    """Allowlist-sanitize Federal Register body HTML so scripts, forms, and inline handlers are removed."""
    parser = FrSanitizer()
    parser.feed(raw_html or "")
    parser.close()
    return "".join(parser.out).strip()


def fetch_fr_body(c: httpx.Client, document_number: str, body_html_url: str | None = None) -> dict | None:
    """Fetch FR document metadata + sanitized body HTML on demand for `document_number`."""
    doc_num = (document_number or "").strip()
    if not doc_num or not DOC_NUM_RE.fullmatch(doc_num):
        raise ValueError("Invalid Federal Register document number")
    meta: dict | None = None
    url = (body_html_url or "").strip() or None
    if not url:
        meta = get_json(
            c,
            f"{FR_BASE}/documents/{doc_num}.json",
            [("fields[]", f) for f in NEWS_FIELDS],
        )
        url = (meta.get("body_html_url") or "").strip() or None
    if not url or not is_fr_host(url):
        return None
    try:
        pace()
        r = _fr_get(c, url)
        r.raise_for_status()
        body_html = sanitize_fr_html(r.text)
    except httpx.HTTPStatusError as e:
        raise SourceUnavailable(f"{url.split('?')[0]}: HTTP {e.response.status_code}") from None
    except httpx.HTTPError as e:
        raise SourceUnavailable(f"{url.split('?')[0]}: {type(e).__name__}") from None
    return {"doc": meta, "body_html": body_html}
