"""Opt-in external-web research through Perplexity's Agent/Orchestrator API.

Fixed endpoint `https://api.perplexity.ai/v1/responses` (never a user-supplied base URL; the
legacy Sonar chat-completions endpoint is retired). Disabled by default (`PERPLEXITY_ENABLED=0`)
and requires `PERPLEXITY_API_KEY`; when either is missing every call raises `503` before any
network request. This module is deliberately outside the chat hot loop — `chat.stream_chat`
never imports or calls it.

Every result is stamped with `provenance: "external_web"` and
`provenance_label: "External web — outside FRAMEWORK corpus"`; citations are filtered to
http(s) URLs. Responses are cached by normalized query (`research.sqlite3`, cache hits do not
burn quota) and subscriber calls consume an atomic per-account UTC-day quota. Upstream errors
are scrubbed (`from None`, status/type only — never the key or upstream body). URL
summarization validates scheme + resolved/literal IP with `ipaddress` before any call.
"""
from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import re
import socket
from datetime import datetime, timezone
from typing import Any, Iterable
from urllib.parse import urlsplit

import httpx

from . import config, research_store

PERPLEXITY_API_URL = "https://api.perplexity.ai/v1/responses"
PERPLEXITY_MODEL = "sonar-pro"
PROVENANCE = "external_web"
PROVENANCE_LABEL = "External web — outside FRAMEWORK corpus"
ADMIN_TASKS = ("lookup", "blurb", "verify")
MAX_QUERY_CHARS = 1000
MAX_URL_CHARS = 2048
MAX_CITATIONS = 12

_HOST_RE = re.compile(r"^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_NUMERIC_LABEL_RE = re.compile(r"^(?:0x[0-9a-f]+|[0-9]+)$")


class ResearchError(Exception):
    """A user-safe research failure carrying the HTTP status the routes should answer."""

    status = 502

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class ResearchDisabledError(ResearchError):
    status = 503


class ResearchQuotaError(ResearchError):
    status = 429


class ResearchInvalidURLError(ResearchError):
    status = 422


class ResearchInvalidInputError(ResearchError):
    status = 422


class ResearchUpstreamError(ResearchError):
    status = 502


def today_utc(now: datetime | None = None) -> str:
    moment = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    return moment.strftime("%Y-%m-%d")


def ensure_available() -> None:
    """Raise `503` unless the operator enabled the feature and configured a key."""
    if not config.perplexity_enabled():
        raise ResearchDisabledError("Web research is disabled on this server.")
    if not config.perplexity_api_key():
        raise ResearchDisabledError("Web research is not configured on this server.")


def normalize_query(value: str) -> str:
    return " ".join(str(value or "").split()).strip().lower()


def cache_key(kind: str, normalized: str, *, extra: str = "") -> str:
    material = f"{kind}\x1f{normalized}\x1f{extra}".encode("utf-8")
    return hashlib.sha256(material).hexdigest()


# --- URL validation (SSRF guard) -----------------------------------------------------------

def _resolve_host(host: str) -> list[str]:
    """Resolve a hostname to its IP strings (patched in tests)."""
    infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    out: list[str] = []
    for info in infos:
        sockaddr = info[4]
        if sockaddr:
            out.append(str(sockaddr[0]))
    return out


def _require_public_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> None:
    mapped = getattr(ip, "ipv4_mapped", None)
    if mapped is not None:
        _require_public_ip(mapped)
    if (not ip.is_global or ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
            or ip.is_reserved or ip.is_unspecified or getattr(ip, "is_site_local", False)):
        raise ResearchInvalidURLError(
            "Only public web addresses can be summarized (private, loopback and link-local addresses are blocked).")


def validate_public_url(raw: str) -> str:
    """Return the stripped URL when it is a public http(s) URL, else raise `422`.

    Rejects non-http(s) schemes (`file:`, `javascript:`, `data:` …), credentials in the URL,
    `localhost` / `.local` / `.internal` / single-label hosts, malformed numeric hosts, and any
    literal or resolved IP that is not globally routable (loopback, private, link-local,
    multicast, reserved, unspecified). Resolution failures are rejected, never allowed through.
    """
    text = str(raw or "").strip()
    if not text or len(text) > MAX_URL_CHARS or any(ord(ch) < 33 or ch.isspace() for ch in text):
        raise ResearchInvalidURLError("Enter a public http(s) URL.")
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError:
        raise ResearchInvalidURLError("Enter a valid public http(s) URL.") from None
    scheme = parts.scheme.lower()
    if scheme not in ("http", "https"):
        raise ResearchInvalidURLError("Only public http:// and https:// URLs can be summarized.")
    if parts.username is not None or parts.password is not None:
        raise ResearchInvalidURLError("URLs with embedded credentials are not allowed.")
    if port is not None and not (1 <= port <= 65535):
        raise ResearchInvalidURLError("Enter a valid public http(s) URL.")
    host = (parts.hostname or "").strip().lower().rstrip(".")
    if not host or "%" in host:
        raise ResearchInvalidURLError("Enter a public http(s) URL.")
    if (host == "localhost" or host.endswith(".localhost") or host.endswith(".local")
            or host.endswith(".internal") or host.endswith(".home.arpa")):
        raise ResearchInvalidURLError("Local and internal addresses cannot be summarized.")
    try:
        literal = ipaddress.ip_address(host)
    except ValueError:
        literal = None
    if literal is not None:
        _require_public_ip(literal)
        return text
    labels = host.split(".")
    if all(_NUMERIC_LABEL_RE.fullmatch(label) for label in labels):
        raise ResearchInvalidURLError("Enter a valid public http(s) hostname.")
    if len(labels) < 2 or not _HOST_RE.fullmatch(host):
        raise ResearchInvalidURLError("Enter a valid public http(s) hostname.")
    try:
        resolved = _resolve_host(host)
    except OSError:
        raise ResearchInvalidURLError("That web address could not be resolved.") from None
    if not resolved:
        raise ResearchInvalidURLError("That web address could not be resolved.")
    for value in resolved:
        try:
            ip = ipaddress.ip_address(str(value).split("%", 1)[0])
        except ValueError:
            raise ResearchInvalidURLError("That web address could not be resolved.") from None
        _require_public_ip(ip)
    return text


# --- Perplexity call + defensive parsing ----------------------------------------------------

def _clean_citation_url(raw: object) -> str:
    text = str(raw or "").strip()
    if not text or len(text) > 1000 or any(ch.isspace() for ch in text):
        return ""
    try:
        parts = urlsplit(text)
    except ValueError:
        return ""
    if parts.scheme.lower() not in ("http", "https") or not parts.netloc:
        return ""
    return text


def _parse_response(body: dict[str, Any]) -> tuple[str, list[dict[str, str]]]:
    """Extract answer text and deduplicated http(s) citations from `/v1/responses` output."""
    texts: list[str] = []
    citation_pairs: list[tuple[object, object]] = []

    def add_citation(raw_url: object, raw_title: object = "") -> None:
        citation_pairs.append((raw_url, raw_title))

    output_text = body.get("output_text")
    if isinstance(output_text, str) and output_text.strip():
        texts.append(output_text)
    output = body.get("output")
    if isinstance(output, list):
        for item in output:
            if not isinstance(item, dict):
                continue
            content = item.get("content")
            if isinstance(content, str) and content.strip():
                texts.append(content)
            elif isinstance(content, list):
                for part in content:
                    if not isinstance(part, dict):
                        continue
                    text = part.get("text") or part.get("answer")
                    if isinstance(text, str) and text.strip():
                        texts.append(text)
                    annotations = part.get("annotations")
                    if isinstance(annotations, list):
                        for ann in annotations:
                            if isinstance(ann, dict):
                                add_citation(ann.get("url") or ann.get("link") or ann.get("source"), ann.get("title"))
            elif isinstance(item.get("text"), str) and item["text"].strip():
                texts.append(item["text"])
            annotations = item.get("annotations")
            if isinstance(annotations, list):
                for ann in annotations:
                    if isinstance(ann, dict):
                        add_citation(ann.get("url") or ann.get("link") or ann.get("source"), ann.get("title"))
    if not texts:
        choices = body.get("choices")
        if isinstance(choices, list) and choices and isinstance(choices[0], dict):
            message = choices[0].get("message")
            if isinstance(message, dict):
                content = message.get("content")
                if isinstance(content, str) and content.strip():
                    texts.append(content)
                elif isinstance(content, list):
                    for part in content:
                        if isinstance(part, dict) and isinstance(part.get("text"), str):
                            texts.append(part["text"])
    if not texts and isinstance(body.get("answer"), str) and body["answer"].strip():
        texts.append(body["answer"])

    raw_citations = body.get("citations")
    if isinstance(raw_citations, list):
        for item in raw_citations:
            if isinstance(item, str):
                add_citation(item, "")
            elif isinstance(item, dict):
                add_citation(item.get("url") or item.get("link") or item.get("source"),
                             item.get("title") or item.get("name"))
    search_results = body.get("search_results")
    if isinstance(search_results, list):
        for item in search_results:
            if isinstance(item, dict):
                add_citation(item.get("url") or item.get("link"), item.get("title") or item.get("name"))

    seen_texts: set[str] = set()
    kept_texts: list[str] = []
    for text in texts:
        cleaned = text.strip()
        if cleaned and cleaned not in seen_texts:
            seen_texts.add(cleaned)
            kept_texts.append(text)
    answer = "\n".join(kept_texts).strip()
    citations: list[dict[str, str]] = []
    seen: set[str] = set()
    for raw_url, raw_title in citation_pairs:
        url = _clean_citation_url(raw_url)
        if not url or url in seen:
            continue
        seen.add(url)
        title = str(raw_title or "").strip()[:200] or url
        citations.append({"title": title, "url": url})
        if len(citations) >= MAX_CITATIONS:
            break
    return answer, citations


async def _call_perplexity(prompt: str, *, transport: httpx.AsyncBaseTransport | None = None) -> tuple[str, list[dict[str, str]]]:
    key = config.perplexity_api_key()
    if not key:
        raise ResearchDisabledError("Web research is not configured on this server.")
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json",
               "Accept": "application/json"}
    payload = {"model": PERPLEXITY_MODEL, "input": prompt}
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(45.0, connect=15.0),
            transport=transport,
            headers=headers,
        ) as client:
            resp = await client.post(PERPLEXITY_API_URL, json=payload)
    except httpx.TimeoutException:
        raise ResearchUpstreamError("Perplexity timed out. Try again in a moment.") from None
    except httpx.HTTPError:
        raise ResearchUpstreamError("Couldn't reach Perplexity. Check the connection and try again.") from None
    if resp.status_code >= 400:
        raise ResearchUpstreamError(f"Perplexity returned HTTP {resp.status_code}. Try again later.") from None
    try:
        body = resp.json()
    except ValueError:
        raise ResearchUpstreamError("Perplexity returned an unreadable response.") from None
    if not isinstance(body, dict):
        raise ResearchUpstreamError("Perplexity returned an unreadable response.")
    answer, citations = _parse_response(body)
    if not answer:
        raise ResearchUpstreamError("Perplexity returned an empty answer.")
    return answer, citations


# --- Result shaping -------------------------------------------------------------------------

def _result(kind: str, query: str, answer: str, citations: list[dict[str, str]], *,
            cached: bool = False, **extra: Any) -> dict[str, Any]:
    out: dict[str, Any] = {
        "provenance": PROVENANCE,
        "provenance_label": PROVENANCE_LABEL,
        "kind": kind,
        "query": query,
        "answer": answer,
        "citations": clean_citation_list(citations),
        "cached": bool(cached),
        "model": PERPLEXITY_MODEL,
    }
    out.update(extra)
    return out


def _cached_result(hit: dict[str, Any], *, kind: str, query: str, **extra: Any) -> dict[str, Any]:
    raw_payload: Any = hit.get("payload")
    stored: dict[str, Any] = raw_payload if isinstance(raw_payload, dict) else {}
    payload = dict(stored)
    payload["provenance"] = PROVENANCE
    payload["provenance_label"] = PROVENANCE_LABEL
    payload["kind"] = kind
    payload["query"] = query
    raw_cites: Any = payload.get("citations")
    citations_src: list[Any] = raw_cites if isinstance(raw_cites, list) else []
    payload["citations"] = clean_citation_list(citations_src)
    payload["cached"] = True
    payload.update(extra)
    return payload


def _validate_query(query: str) -> str:
    cleaned = " ".join(str(query or "").split()).strip()
    if not cleaned:
        raise ResearchInvalidInputError("Enter something to research on the web.")
    if len(cleaned) > MAX_QUERY_CHARS:
        raise ResearchInvalidInputError("That research query is too long.")
    return cleaned


def _consume_or_raise(user_id: str | int, *, now: datetime | None = None) -> None:
    limit = config.perplexity_daily_quota()
    day = today_utc(now)
    if not research_store.consume_quota(str(user_id), day, limit):
        raise ResearchQuotaError("Daily web research limit reached. It resets at midnight UTC.")


def _cache_get(key: str, now: datetime | None) -> dict[str, Any] | None:
    return research_store.get_cached(key, now)


def _cache_put(key: str, kind: str, normalized: str, payload: dict[str, Any], now: datetime | None) -> None:
    ttl = config.perplexity_cache_ttl_sec()
    if ttl <= 0:
        return
    research_store.put_cached(key, kind, normalized, payload, ttl, now)


# --- Public entry points --------------------------------------------------------------------

async def search_web(user_id: str | int, query: str, *, transport: httpx.AsyncBaseTransport | None = None,
                     now: datetime | None = None) -> dict[str, Any]:
    """Cached, quota'd web search (opt-in). Every result is stamped `external_web`."""
    ensure_available()
    cleaned = _validate_query(query)
    norm = normalize_query(cleaned)
    key = cache_key("web", norm)
    hit = _cache_get(key, now)
    if hit is not None:
        return _cached_result(hit, kind="web", query=cleaned)
    _consume_or_raise(user_id, now=now)
    prompt = (f"Search the web for: {cleaned}. Answer concisely for a compliance reader, "
              "cite your sources, and remember this is outside the FRAMEWORK federal corpus.")
    answer, citations = await _call_perplexity(prompt, transport=transport)
    payload = _result("web", cleaned, answer, citations, cached=False)
    _cache_put(key, "web", norm, payload, now)
    return payload


async def summarize_url(user_id: str | int, url: str, question: str | None = None, *,
                        transport: httpx.AsyncBaseTransport | None = None,
                        now: datetime | None = None) -> dict[str, Any]:
    """Summarize a user-supplied public URL (SSRF-validated before any call)."""
    ensure_available()
    safe_url = await asyncio.to_thread(validate_public_url, url)
    extra_q = " ".join(str(question or "").split()).strip()
    if len(extra_q) > 500:
        raise ResearchInvalidInputError("That question is too long.")
    norm = normalize_query(f"{safe_url} {extra_q}")
    key = cache_key("summarize", norm)
    hit = _cache_get(key, now)
    if hit is not None:
        return _cached_result(hit, kind="url", query=safe_url, url=safe_url)
    _consume_or_raise(user_id, now=now)
    prompt = (f"Summarize this public web page: {safe_url}."
              + (f" Focus on: {extra_q}." if extra_q else "")
              + " Cite the page and note that this is outside the FRAMEWORK federal corpus.")
    answer, citations = await _call_perplexity(prompt, transport=transport)
    payload = _result("url", safe_url, answer, citations, cached=False, url=safe_url)
    _cache_put(key, "summarize", norm, payload, now)
    return payload


def _admin_prompt(task: str, query: str) -> str:
    if task == "blurb":
        return ("Draft a concise one-sentence editorial blurb (at most 140 characters) for this "
                f"federal framework page or title: {query}. Use official federal sources and cite them.")
    if task == "verify":
        return ("Verify the official federal source for: "
                f"{query}. Report the authoritative URL, edition or publication date, and any discrepancy.")
    return ("Find the official federal source page for: "
            f"{query}. Return the authoritative URL(s) and say briefly what each page covers.")


async def admin_research(query: str, task: str = "lookup", *,
                         transport: httpx.AsyncBaseTransport | None = None,
                         now: datetime | None = None) -> dict[str, Any]:
    """Operator-only research for the admin console (no subscriber quota; still cached)."""
    ensure_available()
    cleaned_task = str(task or "lookup").strip().lower() or "lookup"
    if cleaned_task not in ADMIN_TASKS:
        raise ResearchInvalidInputError("Unknown research task. Use lookup, blurb or verify.")
    cleaned = _validate_query(query)
    norm = normalize_query(cleaned)
    key = cache_key("admin", norm, extra=cleaned_task)
    hit = _cache_get(key, now)
    if hit is not None:
        return _cached_result(hit, kind="admin", query=cleaned, task=cleaned_task)
    answer, citations = await _call_perplexity(_admin_prompt(cleaned_task, cleaned), transport=transport)
    payload = _result("admin", cleaned, answer, citations, cached=False, task=cleaned_task)
    _cache_put(key, "admin", norm, payload, now)
    return payload


def status_payload(user_id: str | int, *, now: datetime | None = None) -> dict[str, Any]:
    """Safe status for the UI: switch, key presence, quota and provenance label (never the key)."""
    enabled = config.perplexity_enabled()
    configured = bool(config.perplexity_api_key())
    limit = config.perplexity_daily_quota()
    day = today_utc(now)
    used = research_store.quota_used(str(user_id), day)
    remaining = None if limit <= 0 else max(0, limit - used)
    return {
        "enabled": enabled,
        "configured": configured,
        "available": bool(enabled and configured),
        "daily_limit": limit,
        "used": used,
        "remaining": remaining,
        "day": day,
        "cache_ttl_sec": config.perplexity_cache_ttl_sec(),
        "provenance": PROVENANCE,
        "provenance_label": PROVENANCE_LABEL,
    }


def clean_citation_list(items: Iterable[object]) -> list[dict[str, str]]:
    """Filter arbitrary citation entries down to http(s) `{title, url}` pairs."""
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        url = _clean_citation_url(item.get("url"))
        if not url or url in seen:
            continue
        seen.add(url)
        title = str(item.get("title") or "").strip()[:200] or url
        out.append({"title": title, "url": url})
        if len(out) >= MAX_CITATIONS:
            break
    return out
