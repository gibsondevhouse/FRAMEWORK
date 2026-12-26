"""Whole-title follows: validation, unread watermarks and the cited subscriber feed.

A follow is a whole unit the server currently serves (CFR title, U.S.C. title, Constitution).
Unread state is a per-follow watermark (`follow_seen.seen_change_id`): a `changes` row is unread
when its `id` is greater than the follower's watermark for that `(corpus, unit)`. Feed rows come
straight from `changes.sqlite3` (Campaign 017): section-level `added` / `amended` / `removed`
rows plus `routed` Federal Register / Public Law / Unified Agenda documents already carry their
one-line `summary` and deep-link `route`. The digest is the same view restricted to the last
24 hours. Nothing here calls an LLM: summaries are the deterministic ones stored in `changes`.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from . import changes_store, config, constitution, follows_store, usc_store

SOURCE_GROUPS = {"fr": "Federal Register", "plaw": "Public Laws", "agenda": "Unified Agenda"}


class FollowError(ValueError):
    """Invalid or unserved follow target (the router answers 422)."""


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _normalize(corpus: object, unit: object) -> tuple[str, int | str] | None:
    c = str(corpus or "").strip().lower()
    u = str(unit or "").strip()
    if c not in follows_store.FOLLOW_CORPORA:
        return None
    if c == "constitution":
        return ("constitution", "constitution") if u.lower() in ("constitution", "us", "") else None
    if not u.isdigit():
        return None
    n = int(u)
    if c == "cfr" and not 1 <= n <= 50:
        return None
    if c == "usc" and not 1 <= n <= 200:
        return None
    return (c, n)


def served_target(corpus: object, unit: object) -> tuple[str, str] | None:
    """`(normalized_unit, label)` when this server serves the target, else None."""
    norm = _normalize(corpus, unit)
    if norm is None:
        return None
    c, u = norm
    if c == "cfr":
        n = int(u)
        if n not in set(config.installed_titles()):
            return None
        return str(n), f"{n} CFR"
    if c == "usc":
        n = int(u)
        if n not in set(usc_store.installed_titles()):
            return None
        return str(n), f"{n} U.S.C."
    if not constitution.status().get("installed"):
        return None
    return "constitution", "U.S. Constitution"


def require_served(corpus: object, unit: object) -> tuple[str, str]:
    served = served_target(corpus, unit)
    if served is None:
        raise FollowError("That title is not served on this server, so it cannot be followed.")
    return served


# ---------------------------------------------------------------------------
# Watermarks & unread counts
# ---------------------------------------------------------------------------

def current_watermark(corpus: str, unit: str) -> int:
    """Highest `changes.id` for the unit right now (0 without a change log)."""
    with changes_store.read_con() as con:
        if con is None:
            return 0
        row = con.execute("SELECT COALESCE(MAX(id), 0) FROM changes WHERE corpus = ? AND unit = ?",
                          (str(corpus), str(unit))).fetchone()
        return int(row[0]) if row is not None else 0


def _stats(con, corpus: str, unit: str, seen: int) -> tuple[int, str | None]:
    row = con.execute(
        "SELECT COALESCE(SUM(CASE WHEN id > ? THEN 1 ELSE 0 END), 0), MAX(detected_at) "
        "FROM changes WHERE corpus = ? AND unit = ?",
        (int(seen), str(corpus), str(unit))).fetchone()
    if row is None:
        return 0, None
    return int(row[0] or 0), (str(row[1]) if row[1] else None)


def list_with_unread(user_id: str) -> list[dict]:
    follows = follows_store.list_follows(user_id)
    if not follows:
        return []
    with changes_store.read_con() as con:
        for f in follows:
            if con is None:
                f["unread_count"], f["latest_at"] = 0, None
            else:
                f["unread_count"], f["latest_at"] = _stats(con, f["corpus"], f["unit"], f["seen_change_id"])
    return follows


def total_unread(user_id: str) -> int:
    return sum(f["unread_count"] for f in list_with_unread(user_id))


# ---------------------------------------------------------------------------
# Feed & digest
# ---------------------------------------------------------------------------

def _part_label(change: dict) -> str:
    if change.get("kind") == "routed":
        return SOURCE_GROUPS.get(str(change.get("source_corpus") or ""), "Routed documents")
    pid = str(change.get("part_id") or "")
    corpus = str(change.get("corpus") or "")
    if corpus == "cfr":
        return f"Part {pid}" if pid else "Title-wide"
    if corpus == "usc":
        return f"Chapter {pid}" if pid else "Title-wide"
    return "Articles & Amendments"


def feed(user_id: str, *, days: int = 30, unread_only: bool = False, limit: int = 200,
         now: datetime | None = None) -> dict:
    """The cited subscriber feed for `user_id`, grouped day → part → item, newest first."""
    ref = now or _utcnow()
    days = max(1, min(365, int(days)))
    limit = max(1, min(500, int(limit)))
    since = (ref - timedelta(days=days)).replace(microsecond=0).isoformat()
    generated = ref.replace(microsecond=0).isoformat()
    follows = list_with_unread(user_id)
    base = {"follows": follows, "days": [], "count": 0,
            "unread": sum(f["unread_count"] for f in follows),
            "window_days": days, "generated_at": generated}
    if not follows:
        return base
    items: list[dict] = []
    for f in follows:
        for change in changes_store.query_changes(corpus=f["corpus"], unit=f["unit"], since=since,
                                                  limit=limit):
            unread = int(change["id"]) > int(f["seen_change_id"])
            if unread_only and not unread:
                continue
            row = dict(change)
            row["unread"] = unread
            row["follow_label"] = f["label"]
            row["part_label"] = _part_label(row)
            items.append(row)
    items.sort(key=lambda r: (str(r["detected_at"]), int(r["id"])), reverse=True)
    items = items[:limit]
    by_day: dict[str, dict[str, list[dict]]] = {}
    for item in items:
        day = str(item.get("detected_at") or "")[:10] or "undated"
        part = str(item["part_label"])
        by_day.setdefault(day, {}).setdefault(part, []).append(item)
    base["days"] = [
        {"date": day, "parts": [{"label": part, "items": its} for part, its in parts.items()]}
        for day, parts in by_day.items()
    ]
    base["count"] = len(items)
    return base


def digest(user_id: str, *, now: datetime | None = None) -> dict:
    """The daily follows digest: everything in the feed from the last 24 hours."""
    ref = now or _utcnow()
    window = feed(user_id, days=1, unread_only=False, limit=100, now=ref)
    return {
        "date": ref.date().isoformat(),
        "generated_at": window["generated_at"],
        "follows": window["follows"],
        "follows_count": len(window["follows"]),
        "unread": window["unread"],
        "item_count": window["count"],
        "days": window["days"],
    }


# ---------------------------------------------------------------------------
# Mutations used by the router
# ---------------------------------------------------------------------------

def add_follow(user_id: str, corpus: object, unit: object) -> tuple[dict, bool]:
    """Follow a served unit. Returns `(follow, created)`; the watermark starts at now."""
    corpus_key = str(corpus or "").strip().lower()
    if corpus_key not in follows_store.FOLLOW_CORPORA:
        raise FollowError("corpus must be 'cfr', 'usc' or 'constitution'")
    unit_n, label = require_served(corpus_key, unit)
    existing = follows_store.get_follow(user_id, corpus_key, unit_n)
    if existing is not None:
        return existing, False
    watermark = current_watermark(corpus_key, unit_n)
    return follows_store.add_follow(user_id, corpus_key, unit_n, label, seen_change_id=watermark), True


def remove_follow(user_id: str, corpus: str, unit: str) -> bool:
    norm = _normalize(corpus, unit)
    if norm is None:
        return False
    return follows_store.remove_follow(user_id, str(norm[0]), str(norm[1]))


def mark_seen(user_id: str, *, all_follows: bool = False, corpus: object = None,
              unit: object = None) -> dict:
    """Advance the watermark for one follow or for every follow of the account."""
    if all_follows or (corpus is None and unit is None):
        follows = follows_store.list_follows(user_id)
        for f in follows:
            follows_store.mark_seen(user_id, f["corpus"], f["unit"],
                                    current_watermark(f["corpus"], f["unit"]))
        updated = len(follows)
    else:
        norm = _normalize(corpus, unit)
        if norm is None:
            raise FollowError("corpus must be 'cfr', 'usc' or 'constitution'")
        c, u = str(norm[0]), str(norm[1])
        if follows_store.get_follow(user_id, c, u) is None:
            raise LookupError("You are not following that title.")
        follows_store.mark_seen(user_id, c, u, current_watermark(c, u))
        updated = 1
    return {"updated": updated, "unread": total_unread(user_id)}
