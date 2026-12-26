"""DOL Open Data API v4 fetchers, rate pacer, 429 breaker, and live archive search."""
from __future__ import annotations

import json
import re
import threading
import time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import httpx

from .. import news_store
from ..fr_client import SourceUnavailable
from .citations import (
    HAZSUB_LABELS,
    cfr_to_imis_prefix,
    hazsub_label,
    parse_dol_standard,
)
from .takeaways import (
    INSP_SCOPE_LABELS,
    INSP_TYPE_LABELS,
    OWNER_TYPE_LABELS,
    SAFETY_HLTH_LABELS,
    UNION_STATUS_LABELS,
    VIOL_EVENT_LABELS,
    VIOL_TYPE_LABELS,
    empty_item,
    enrich_item,
    smart_title,
)

DOL_BASE = "https://apiprod.dol.gov/v4"

DOL_MIN_INTERVAL_SEC = 0.35
DOL_COOLDOWN_SEC = 60.0
_dol_rate_lock = threading.Lock()
_dol_last_call = 0.0
_dol_cooldown_until = 0.0


def reset_dol_rate_state() -> None:
    """Reset the shared DOL rate-pacer, 429 cooldown, and search TTL cache (used in tests)."""
    global _dol_last_call, _dol_cooldown_until
    with _dol_rate_lock:
        _dol_last_call = 0.0
        _dol_cooldown_until = 0.0
    _dol_search_cache.clear()



DOL_SEARCH_TTL_SEC = 600.0
DOL_SEARCH_CACHE_MAX = 64
_dol_search_cache: dict[tuple, tuple[float, dict]] = {}
_dol_search_lock = threading.Lock()



def dol_cooldown_remaining() -> float:
    """Seconds remaining in an active HTTP 429 cooldown, or 0.0 if clear."""
    with _dol_rate_lock:
        rem = _dol_cooldown_until - time.monotonic()
        return round(rem, 2) if rem > 0 else 0.0



def fetch_enforcement(
    c: httpx.Client,
    key: str,
    days: int,
    limit: int,
    max_inspections: int,
    today: date | None = None,
) -> list[dict]:
    """Recent violations -> group_violations -> one inspection request -> one item per
    inspection. The window arguments come from news_schedule.dol_window()."""
    groups = group_violations(fetch_dol_recent_violations(c, key, days, limit, today=today), max_inspections)
    inspections = {int(i["activity_nr"]): i for i in fetch_dol_inspections(c, key, list(groups))}
    return [build_enforcement_article(inspections[a], v) for a, v in groups.items() if a in inspections]


def fetch_dol_recent_violations(
    c: httpx.Client,
    key: str,
    days: int,
    limit: int,
    today: date | None = None,
) -> list[dict]:
    ref_day = today or datetime.now(ZoneInfo("America/New_York")).date()
    since = (ref_day - timedelta(days=days)).isoformat()
    params = {
        "limit": limit, "sort": "desc", "sort_by": "issuance_date",
        "fields": "activity_nr,citation_id,delete_flag,standard,viol_type,issuance_date,"
                  "abate_date,abate_complete,initial_penalty,current_penalty,"
                  "contest_date,final_order_date,nr_instances,nr_exposed,gravity,emphasis,hazcat,"
                  "fta_insp_nr,fta_issuance_date,fta_penalty,hazsub1,hazsub2,hazsub3,hazsub4,hazsub5",
        "filter_object": json.dumps({"field": "issuance_date", "operator": "gt", "value": since}),
    }
    return _dol_get(c, key, "violation", params)


DOL_INSP_BATCH = 50  # API Gateway / WAF rejects GET queries >~2 KB (e.g. 150-id `in` filter -> 403)


def fetch_dol_inspections(c: httpx.Client, key: str, activity_nrs: list[int]) -> list[dict]:
    if not activity_nrs:
        return []
    rows: list[dict] = []
    for i in range(0, len(activity_nrs), DOL_INSP_BATCH):
        batch = activity_nrs[i:i + DOL_INSP_BATCH]
        params = {
            "limit": len(batch),
            "fields": "activity_nr,reporting_id,state_flag,estab_name,site_address,site_city,"
                      "site_state,site_zip,owner_type,adv_notice,safety_hlth,sic_code,naics_code,"
                      "insp_type,insp_scope,why_no_insp,union_status,nr_in_estab,open_date,"
                      "case_mod_date,close_conf_date,close_case_date",
            "filter_object": json.dumps({"field": "activity_nr", "operator": "in", "value": batch}),
        }
        rows.extend(_dol_get(c, key, "inspection", params))
    return rows


def _dol_should_pace(c: httpx.Client) -> bool:
    return not isinstance(getattr(c, "_transport", None), httpx.MockTransport)


def _dol_pace(c: httpx.Client, agency: str, dataset: str) -> None:
    global _dol_last_call
    while True:
        with _dol_rate_lock:
            now = time.monotonic()
            if now < _dol_cooldown_until:
                raise SourceUnavailable(f"DOL {agency}/{dataset}: HTTP 429 (cooldown)")
            if not _dol_should_pace(c) or DOL_MIN_INTERVAL_SEC <= 0:
                _dol_last_call = now
                return
            wait = (_dol_last_call + DOL_MIN_INTERVAL_SEC) - now
            if wait <= 0:
                _dol_last_call = now
                return
        time.sleep(wait)


def _record_dol_429(headers: httpx.Headers | None = None) -> None:
    global _dol_cooldown_until
    delay = DOL_COOLDOWN_SEC
    if headers:
        raw = (headers.get("Retry-After") or "").strip()
        if raw.isdigit():
            delay = float(max(1, min(int(raw), 300)))
    with _dol_rate_lock:
        _dol_cooldown_until = max(_dol_cooldown_until, time.monotonic() + delay)


def _dol_get(
    c: httpx.Client,
    key: str,
    dataset: str,
    params: dict,
    *,
    agency: str = "OSHA",
) -> list[dict]:
    _dol_pace(c, agency, dataset)
    try:
        # DOL v4 /v4/get/* endpoints reject header-only X-API-KEY with 401; pass it in
        # query params and strip URL/request details (`from None`) so errors never leak the key.
        r = c.get(f"{DOL_BASE}/get/{agency}/{dataset}/json", params={**params, "X-API-KEY": key})
        r.raise_for_status()
        if r.status_code == 204 or not r.content.strip():
            return []
        return r.json().get("data", [])
    except httpx.HTTPStatusError as e:
        if e.response.status_code == 429:
            _record_dol_429(e.response.headers)
        raise SourceUnavailable(f"DOL {dataset}: HTTP {e.response.status_code}") from None
    except (httpx.HTTPError, ValueError) as e:
        raise SourceUnavailable(f"DOL {dataset}: {type(e).__name__}") from None


def group_violations(rows: list[dict], max_inspections: int) -> dict[int, list[dict]]:
    """Drop deleted rows; group by activity_nr; keep the max_inspections with the newest
    issuance. max_inspections is 50 normally, 150 on a catch-up run (news_schedule.dol_window)."""
    groups: dict[int, list[dict]] = {}
    for r in rows:
        if r.get("delete_flag") or not r.get("activity_nr"):
            continue
        groups.setdefault(int(r["activity_nr"]), []).append(r)
    newest = sorted(groups, key=lambda a: max(str(v.get("issuance_date") or "") for v in groups[a]),
                    reverse=True)
    return {a: groups[a] for a in newest[:max_inspections]}


def _money(v) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def _opt_int(v) -> int | None:
    try:
        if v is None or str(v).strip() == "":
            return None
        return int(float(str(v).strip()))
    except (TypeError, ValueError):
        return None


def _iso_day(v) -> str | None:
    s = str(v or "").strip()
    return s[:10] if len(s) >= 10 else (s or None)


def _norm_violation_row(v: dict) -> dict:
    raw_std = (v.get("standard") or "").strip()
    parsed = parse_dol_standard(raw_std)
    vt = (v.get("viol_type") or "").strip().upper()
    init_p = _money(v.get("initial_penalty")) if v.get("initial_penalty") not in (None, "") else 0.0
    cur_raw = v.get("current_penalty")
    cur_p = _money(cur_raw) if cur_raw not in (None, "") else init_p
    fta_p = _money(v.get("fta_penalty")) if v.get("fta_penalty") not in (None, "") else 0.0
    hazsubs = [str(v.get(k)).strip() for k in ("hazsub1", "hazsub2", "hazsub3", "hazsub4", "hazsub5")
               if v.get(k) not in (None, "", "0")]
    return {
        "citation_id": str(v.get("citation_id") or "").strip(),
        "raw_standard": raw_std,
        "section_id": parsed["section"],
        "para": parsed["para"],
        "standard_display": parsed["display"],
        "is_general_duty": parsed["is_general_duty"],
        "is_state_plan": parsed["is_state_plan"],
        "viol_type": vt,
        "viol_label": VIOL_TYPE_LABELS.get(vt, vt or "Unknown"),
        "issuance_date": _iso_day(v.get("issuance_date")),
        "abate_date": _iso_day(v.get("abate_date")),
        "abate_complete": str(v.get("abate_complete") or "").strip() or None,
        "initial_penalty": round(init_p, 2),
        "current_penalty": round(cur_p, 2),
        "contest_date": _iso_day(v.get("contest_date")),
        "final_order_date": _iso_day(v.get("final_order_date")),
        "nr_instances": _opt_int(v.get("nr_instances")),
        "nr_exposed": _opt_int(v.get("nr_exposed")),
        "gravity": str(v.get("gravity") or "").strip() or None,
        "emphasis": str(v.get("emphasis") or "").strip() or None,
        "hazcat": str(v.get("hazcat") or "").strip() or None,
        "fta_insp_nr": _opt_int(v.get("fta_insp_nr")),
        "fta_issuance_date": _iso_day(v.get("fta_issuance_date")),
        "fta_penalty": round(fta_p, 2) if fta_p > 0 else None,
        "hazsubs": hazsubs,
    }


def build_enforcement_article(insp: dict, violations: list[dict]) -> dict:
    act_nr = int(insp["activity_nr"])
    company = smart_title(insp.get("estab_name") or "Unknown establishment")
    city = smart_title(insp.get("site_city") or "") or None
    state = (insp.get("site_state") or "").strip().upper() or None
    loc = ", ".join(p for p in (city, state) if p)
    insp_type_code = (insp.get("insp_type") or "").strip().upper()
    label = INSP_TYPE_LABELS.get(insp_type_code, "OSHA inspection")

    total, initial_total, gdc, unmapped = 0.0, 0.0, 0, 0
    sections: set[str] = set()
    counts: dict[str, int] = {}
    total_instances, max_exposed = 0, 0
    contested_count, fta_count, fta_total = 0, 0, 0.0
    open_abate_count, overdue_abate_count = 0, 0
    today_iso = date.today().isoformat()
    viol_rows: list[dict] = []
    for v in violations:
        if v.get("delete_flag"):
            continue
        row = _norm_violation_row(v)
        viol_rows.append(row)
        total += row["current_penalty"]
        initial_total += row["initial_penalty"]
        if row["contest_date"]:
            contested_count += 1
        if row["fta_penalty"] or row["fta_insp_nr"]:
            fta_count += 1
            fta_total += row["fta_penalty"] or 0.0
        ab_done = (row["abate_complete"] or "").upper() in ("X", "3", "Y")
        if row["abate_date"] and not ab_done:
            open_abate_count += 1
            if row["abate_date"] < today_iso:
                overdue_abate_count += 1
        if row["nr_instances"]:
            total_instances += row["nr_instances"]
        if row["nr_exposed"] and row["nr_exposed"] > max_exposed:
            max_exposed = row["nr_exposed"]
        if row["section_id"]:
            sections.add(row["section_id"])
        elif row["is_general_duty"]:
            gdc += 1
        elif row["raw_standard"]:
            unmapped += 1
        vt = row["viol_type"]
        if vt:
            counts[vt] = counts.get(vt, 0) + 1

    viol_rows.sort(key=lambda r: (r["citation_id"], r["raw_standard"]))
    issued = max((str(v.get("issuance_date") or "")[:10] for v in violations if not v.get("delete_flag")), default="")

    sh_code = (insp.get("safety_hlth") or "").strip().upper()
    scope_code = (insp.get("insp_scope") or "").strip().upper()
    owner_code = (insp.get("owner_type") or "").strip().upper()
    union_code = (insp.get("union_status") or "").strip().upper()
    address = smart_title(insp.get("site_address") or "") or None

    reduction_usd = round(max(0.0, initial_total - total), 2)
    reduction_pct = round((initial_total - total) / initial_total * 100.0, 1) if initial_total > total and initial_total > 0 else 0.0

    inspection_detail = {
        "activity_nr": act_nr,
        "reporting_id": str(insp.get("reporting_id") or "").strip() or None,
        "state_flag": str(insp.get("state_flag") or "").strip().upper() or None,
        "estab_name": company,
        "site_address": address,
        "site_city": city,
        "site_state": state,
        "site_zip": str(insp.get("site_zip") or "").strip() or None,
        "naics_code": str(insp.get("naics_code") or "").strip() or None,
        "sic_code": str(insp.get("sic_code") or "").strip() or None,
        "insp_type": insp_type_code or None,
        "insp_type_label": label,
        "safety_hlth": sh_code or None,
        "safety_hlth_label": SAFETY_HLTH_LABELS.get(sh_code, sh_code or None),
        "insp_scope": scope_code or None,
        "insp_scope_label": INSP_SCOPE_LABELS.get(scope_code, scope_code or None),
        "owner_type": owner_code or None,
        "owner_type_label": OWNER_TYPE_LABELS.get(owner_code, owner_code or None),
        "union_status": union_code or None,
        "union_status_label": UNION_STATUS_LABELS.get(union_code, union_code or None),
        "adv_notice": str(insp.get("adv_notice") or "").strip().upper() or None,
        "why_no_insp": str(insp.get("why_no_insp") or "").strip().upper() or None,
        "nr_in_estab": _opt_int(insp.get("nr_in_estab")),
        "open_date": _iso_day(insp.get("open_date")),
        "close_conf_date": _iso_day(insp.get("close_conf_date")),
        "close_case_date": _iso_day(insp.get("close_case_date")),
        "case_mod_date": _iso_day(insp.get("case_mod_date")),
        "initial_penalty_usd": round(initial_total, 2),
        "current_penalty_usd": round(total, 2),
        "reduction_usd": reduction_usd,
        "reduction_pct": reduction_pct,
        "contested_count": contested_count,
        "fta_count": fta_count,
        "fta_total_usd": round(fta_total, 2),
        "open_abate_count": open_abate_count,
        "overdue_abate_count": overdue_abate_count,
        "total_instances": total_instances,
        "max_exposed": max_exposed,
        "citation_count": len(viol_rows),
    }

    return {
        **empty_item(),
        "guid": f"dol-insp:{act_nr}",
        "source": "dol_osha",
        "agency": "occupational-safety-and-health-administration",
        "category": "enforcement",
        "doc_type": label,
        "title": f"{company} cited after {label.lower()}" + (f" in {loc}" if loc else ""),
        # The user's browser opens this; FRAMEWORK never fetches osha.gov.
        "link": f"https://www.osha.gov/ords/imis/establishment.inspection_detail?id={act_nr}",
        "published_at": issued or str(insp.get("open_date") or "")[:10] or date.today().isoformat(),
        "description": "",  # the takeaways carry the substance; FTS indexes company + title
        "company": company, "city": city, "state": state, "naics": insp.get("naics_code"),
        "penalty_usd": round(total, 2) if total > 0 else None,
        "violation_types": sorted(counts),
        "violation_counts": counts,          # used by takeaways; not stored as a column
        "general_duty": gdc,
        "unmapped_standards": unmapped,
        "opened_on": str(insp.get("open_date") or "")[:10] or None,  # used by takeaways
        "sections": sorted(sections),
        "inspection_detail": inspection_detail,
        "violations_list": viol_rows,
    }


def _dol_get_optional(c: httpx.Client, key: str, dataset: str, params: dict) -> list[dict]:
    """Fetch supplementary DOL dataset rows, degrading cleanly on 204/429/500."""
    try:
        return _dol_get(c, key, dataset, params)
    except SourceUnavailable:
        return []


# OSHA IMIS `accident_injury.degree_of_inj` (DOL data dictionary). Other values stay unnamed.
DEGREE_OF_INJURY = {"1": "Fatality", "2": "Hospitalized injury", "3": "Non-hospitalized injury"}


def accident_injury(row: dict) -> dict:
    """One `accident_injury` row as the case file shows it (FT-28): `degree` named when the code
    is known (`degree_code` always kept), fall distance and height in feet only when given and
    non-zero, and the fatality cause code as DOL publishes it (its names are not decoded yet)."""
    code = str(row.get("degree_of_inj") or "").strip()

    def feet(v) -> int | None:
        n = _opt_int(v)
        return n if n and n > 0 else None

    return {
        "degree_code": code or None,
        "degree": DEGREE_OF_INJURY.get(code.lstrip("0") or code),
        "fall_distance_ft": feet(row.get("fall_distance")),
        "fall_height_ft": feet(row.get("fall_ht")),
        "fatality_cause_code": (str(row.get("fat_cause") or "").strip().lstrip("0") or None),
    }


def fetch_inspection_case(c: httpx.Client, key: str, activity_nr: int) -> dict | None:
    """On-demand full case file fetch for one inspection via DOL Open Data API v4."""
    insp_rows = _dol_get(c, key, "inspection", {
        "limit": 1,
        "fields": "activity_nr,reporting_id,state_flag,estab_name,site_address,site_city,"
                  "site_state,site_zip,owner_type,adv_notice,safety_hlth,sic_code,naics_code,"
                  "insp_type,insp_scope,why_no_insp,union_status,nr_in_estab,open_date,"
                  "case_mod_date,close_conf_date,close_case_date",
        "filter_object": json.dumps({"field": "activity_nr", "operator": "eq", "value": activity_nr}),
    })
    if not insp_rows:
        return None
    insp = insp_rows[0]
    viol_rows: list[dict] = []
    viol_offset = 0
    while True:
        page = _dol_get(c, key, "violation", {
            "limit": 200,
            "offset": viol_offset,
            "fields": "activity_nr,citation_id,delete_flag,standard,viol_type,issuance_date,"
                      "abate_date,abate_complete,initial_penalty,current_penalty,"
                      "contest_date,final_order_date,nr_instances,nr_exposed,gravity,emphasis,hazcat,"
                      "fta_insp_nr,fta_issuance_date,fta_penalty,hazsub1,hazsub2,hazsub3,hazsub4,hazsub5",
            "filter_object": json.dumps({"field": "activity_nr", "operator": "eq", "value": activity_nr}),
        })
        viol_rows.extend(page)
        if len(page) < 200 or viol_offset >= 1800:
            break
        viol_offset += 200
    active_viols = [v for v in viol_rows if not v.get("delete_flag")]
    article = enrich_item(build_enforcement_article(insp, active_viols))

    events_raw = _dol_get_optional(c, key, "violation_event", {
        "limit": 100,
        "fields": "activity_nr,citation_id,pen_fta,hist_event,hist_date,hist_penalty,hist_abate_date,hist_vtype",
        "filter_object": json.dumps({"field": "activity_nr", "operator": "eq", "value": activity_nr}),
    })
    events = []
    for ev in events_raw:
        code = str(ev.get("hist_event") or "").strip().upper()
        events.append({
            "citation_id": str(ev.get("citation_id") or "").strip(),
            "event": code,
            "event_label": VIOL_EVENT_LABELS.get(code, code or "Update"),
            "date": _iso_day(ev.get("hist_date")),
            "penalty": round(_money(ev.get("hist_penalty")), 2) if ev.get("hist_penalty") not in (None, "") else None,
            "abate_date": _iso_day(ev.get("hist_abate_date")),
            "viol_type": str(ev.get("hist_vtype") or "").strip().upper() or None,
            "pen_fta": str(ev.get("pen_fta") or "").strip().upper() or None,
        })
    events.sort(key=lambda e: (e["date"] or "", e["citation_id"]))

    gdc_list: list[dict] = []
    if article.get("general_duty"):
        gdc_rows = _dol_get_optional(c, key, "violation_gen_duty_std", {
            "limit": 200,
            "fields": "activity_nr,citation_id,line_nr,line_text",
            "filter_object": json.dumps({"field": "activity_nr", "operator": "eq", "value": activity_nr}),
        })
        by_cit: dict[str, list[tuple[int, str]]] = {}
        for gr in gdc_rows:
            cid = str(gr.get("citation_id") or "").strip()
            ln = _opt_int(gr.get("line_nr")) or 0
            txt = str(gr.get("line_text") or "").rstrip()
            if txt:
                by_cit.setdefault(cid, []).append((ln, txt))
        for cid, lines in sorted(by_cit.items()):
            lines.sort(key=lambda x: x[0])
            gdc_list.append({"citation_id": cid, "text": " ".join(t for _, t in lines)})

    accidents: list[dict] = []
    if (insp.get("insp_type") or "").strip().upper() in ("A", "M"):
        inj_rows: list[dict] = []                         # one row per injured person, paged like violations
        for inj_offset in range(0, 1000, 200):
            page = _dol_get_optional(c, key, "accident_injury", {
                "limit": 200,
                "offset": inj_offset,
                "fields": "summary_nr,rel_insp_nr,degree_of_inj,fall_distance,fall_ht,fat_cause",
                "filter_object": json.dumps({"field": "rel_insp_nr", "operator": "eq", "value": activity_nr}),
            })
            inj_rows.extend(page)
            if len(page) < 200:
                break
        sum_nrs = sorted({int(r["summary_nr"]) for r in inj_rows if r.get("summary_nr")})
        injuries_by_sum: dict[int, list[dict]] = {}
        for ir in inj_rows:                                   # FT-28: keep what each injured person's row says
            snr = _opt_int(ir.get("summary_nr"))
            if snr is not None:
                injuries_by_sum.setdefault(snr, []).append(accident_injury(ir))
        if sum_nrs:
            acc_rows = _dol_get_optional(c, key, "accident", {
                "limit": len(sum_nrs),
                "fields": "summary_nr,event_date,event_desc,event_keyword,fatality,abstract_text",
                "filter_object": json.dumps({"field": "summary_nr", "operator": "in", "value": sum_nrs}),
            })
            abs_rows = _dol_get_optional(c, key, "accident_abstract", {
                "limit": 200,
                "fields": "summary_nr,line_nr,abstract_text",
                "filter_object": json.dumps({"field": "summary_nr", "operator": "in", "value": sum_nrs}),
            })
            abs_by_sum: dict[int, list[tuple[int, str]]] = {}
            for ar in abs_rows:
                snr = _opt_int(ar.get("summary_nr"))
                if snr is not None and ar.get("abstract_text"):
                    abs_by_sum.setdefault(snr, []).append((_opt_int(ar.get("line_nr")) or 0, str(ar["abstract_text"]).strip()))
            for ac in acc_rows:
                snr = int(ac["summary_nr"])
                lines = sorted(abs_by_sum.get(snr, []), key=lambda x: x[0])
                narrative = " ".join(t for _, t in lines) or str(ac.get("abstract_text") or "").strip()
                accidents.append({
                    "summary_nr": snr,
                    "event_date": _iso_day(ac.get("event_date")),
                    "event_desc": str(ac.get("event_desc") or "").strip(),
                    "keywords": str(ac.get("event_keyword") or "").strip(),
                    "fatality": str(ac.get("fatality") or "").strip() or None,
                    "abstract": narrative,
                    "injuries": injuries_by_sum.get(snr, []),
                })

    related_by_key: dict[tuple[int, str], dict] = {}
    for direction, field in (("related", "activity_nr"), ("parent", "rel_act_nr")):
        rel_rows = _dol_get_optional(c, key, "related_activity", {
            "limit": 100,
            "fields": "activity_nr,rel_type,rel_act_nr,rel_safety,rel_health",
            "filter_object": json.dumps({"field": field, "operator": "eq", "value": activity_nr}),
        })
        for rr in rel_rows:
            target_nr = _opt_int(rr.get("rel_act_nr") if field == "activity_nr" else rr.get("activity_nr"))
            if target_nr is None or target_nr == activity_nr:
                continue
            rtype = str(rr.get("rel_type") or "").strip().upper() or "R"
            k = (target_nr, rtype)
            if k not in related_by_key:
                # DOL flags these with "X" (some extracts use "Y"); any non-blank value means set.
                related_by_key[k] = news_store.describe_related({
                    "rel_act_nr": target_nr,
                    "rel_type": rtype,
                    "direction": direction,
                    "safety": bool(str(rr.get("rel_safety") or "").strip()),
                    "health": bool(str(rr.get("rel_health") or "").strip()),
                })
    for vr in article.get("violations_list") or []:
        fta_nr = vr.get("fta_insp_nr")
        if fta_nr and fta_nr != activity_nr:
            k = (int(fta_nr), "FTA")
            if k not in related_by_key:
                related_by_key[k] = news_store.describe_related({
                    "rel_act_nr": int(fta_nr),
                    "rel_type": "FTA",
                    "direction": "fta",
                    "safety": False,
                    "health": False,
                })
    related = sorted(related_by_key.values(), key=lambda x: (x["rel_act_nr"], x["rel_type"]))

    return {
        "activity_nr": activity_nr,
        "article": article,
        "events": events,
        "gdc": gdc_list,
        "accidents": accidents,
        "related": related,
    }


def _dol_and_filter(clauses: list[dict]) -> dict | None:
    if not clauses:
        return None
    if len(clauses) == 1:
        return clauses[0]
    return {"and": clauses}


def search_dol_inspections(
    c: httpx.Client,
    key: str,
    *,
    estab_name: str | None = None,
    naics: str | None = None,
    state: str | None = None,
    since: str | None = None,
    sort_by: str = "open_date",
    offset: int = 0,
    limit: int = 25,
) -> list[dict]:
    """Query DOL OSHA/inspection on explicit user submit (verified like/and/sort_by)."""
    clauses: list[dict] = []
    if estab_name and estab_name.strip():
        clean = estab_name.strip().upper().replace("%", "")
        clauses.append({"field": "estab_name", "operator": "like", "value": f"%{clean}%"})
    if naics and naics.strip():
        clean_n = re.sub(r"\D", "", naics.strip())
        if clean_n:
            op = "eq" if len(clean_n) == 6 else "like"
            val = clean_n if op == "eq" else f"{clean_n}%"
            clauses.append({"field": "naics_code", "operator": op, "value": val})
    if state and state.strip():
        clauses.append({"field": "site_state", "operator": "eq", "value": state.strip().upper()})
    if since and since.strip():
        clauses.append({"field": "open_date", "operator": "gt", "value": since.strip()[:10]})
    params: dict = {
        "limit": max(1, min(int(limit), 25)),
        "offset": max(0, int(offset)),
        "sort": "desc",
        "sort_by": "open_date" if sort_by != "open_date" else "open_date",
        "fields": "activity_nr,estab_name,site_city,site_state,naics_code,open_date,insp_type,state_flag",
    }
    fobj = _dol_and_filter(clauses)
    if fobj:
        params["filter_object"] = json.dumps(fobj)
    rows = _dol_get(c, key, "inspection", params)
    out: list[dict] = []
    for r in rows:
        act = _opt_int(r.get("activity_nr"))
        if act is None:
            continue
        it = str(r.get("insp_type") or "").strip().upper() or None
        out.append({
            "activity_nr": act,
            "estab_name": smart_title(r.get("estab_name") or "Unknown establishment"),
            "site_city": smart_title(r.get("site_city") or "") or None,
            "site_state": (r.get("site_state") or "").strip().upper() or None,
            "naics_code": str(r.get("naics_code") or "").strip() or None,
            "open_date": _iso_day(r.get("open_date")),
            "insp_type": it,
            "insp_type_label": INSP_TYPE_LABELS.get(it or "", "OSHA inspection"),
            "state_flag": str(r.get("state_flag") or "").strip().upper() or None,
        })
    return out


def search_dol_violations(
    c: httpx.Client,
    key: str,
    *,
    standard: str | None = None,
    hazsub: str | None = None,
    state: str | None = None,
    min_penalty: float | None = None,
    since: str | None = None,
    sort_by: str = "open_date",
    offset: int = 0,
    limit: int = 25,
) -> list[dict]:
    """Query DOL OSHA/violation by IMIS CFR prefix or substance, joined with OSHA/inspection."""
    clauses: list[dict] = []
    if standard and standard.strip():
        imis = cfr_to_imis_prefix(standard)
        if imis:
            clauses.append({"field": "standard", "operator": "like", "value": f"{imis}%"})
    if hazsub and hazsub.strip():
        hz = hazsub.strip()
        if not hz.isdigit():
            # Allow searching by common substance name from HAZSUB_LABELS.
            low = hz.lower()
            hit = next((k for k, v in HAZSUB_LABELS.items() if low in v.lower()), None)
            hz = hit or hz
        clauses.append({"field": "hazsub1", "operator": "eq", "value": hz})
    if min_penalty is not None and min_penalty > 0:
        clauses.append({"field": "current_penalty", "operator": "gt", "value": float(min_penalty)})
    if since and since.strip():
        clauses.append({"field": "issuance_date", "operator": "gt", "value": since.strip()[:10]})
    params: dict = {
        "limit": max(1, min(int(limit) * 2, 50)),
        "offset": max(0, int(offset)),
        "sort": "desc",
        "sort_by": "current_penalty" if sort_by == "penalty" else "issuance_date",
        "fields": "activity_nr,citation_id,delete_flag,standard,viol_type,issuance_date,current_penalty,hazsub1,hazsub2",
    }
    fobj = _dol_and_filter(clauses)
    if fobj:
        params["filter_object"] = json.dumps(fobj)
    vrows = _dol_get(c, key, "violation", params)
    by_act: dict[int, dict] = {}
    for v in vrows:
        if v.get("delete_flag") or not v.get("activity_nr"):
            continue
        act = int(v["activity_nr"])
        pen = _money(v.get("current_penalty"))
        parsed = parse_dol_standard(v.get("standard"))
        cur = by_act.get(act)
        if cur is None or pen > cur["current_penalty"]:
            by_act[act] = {
                "activity_nr": act,
                "matched_standard": parsed["display"],
                "section_id": parsed["section"],
                "current_penalty": round(pen, 2),
                "issuance_date": _iso_day(v.get("issuance_date")),
                "hazsubs": [hazsub_label(v.get(k)) for k in ("hazsub1", "hazsub2") if v.get(k) not in (None, "", "0")],
            }
        if len(by_act) >= max(1, min(int(limit), 25)):
            break
    if not by_act:
        return []
    insp_rows = fetch_dol_inspections(c, key, list(by_act))
    insp_map = {int(i["activity_nr"]): i for i in insp_rows}
    out: list[dict] = []
    want_state = state.strip().upper() if state and state.strip() else None
    for act, meta in by_act.items():
        insp = insp_map.get(act)
        if not insp:
            continue
        st = (insp.get("site_state") or "").strip().upper() or None
        if want_state and st != want_state:
            continue
        it = str(insp.get("insp_type") or "").strip().upper() or None
        out.append({
            "activity_nr": act,
            "estab_name": smart_title(insp.get("estab_name") or "Unknown establishment"),
            "site_city": smart_title(insp.get("site_city") or "") or None,
            "site_state": st,
            "naics_code": str(insp.get("naics_code") or "").strip() or None,
            "open_date": _iso_day(insp.get("open_date")),
            "insp_type": it,
            "insp_type_label": INSP_TYPE_LABELS.get(it or "", "OSHA inspection"),
            "state_flag": str(insp.get("state_flag") or "").strip().upper() or None,
            **meta,
        })
    return out


def live_dol_search(
    c: httpx.Client,
    key: str,
    *,
    q: str,
    mode: str = "employer",
    state: str | None = None,
    since: str | None = None,
    min_penalty: float | None = None,
    sort_by: str = "open_date",
    offset: int = 0,
    limit: int = 25,
) -> dict:
    """Cached live DOL archive search across OSHA/inspection or OSHA/violation."""
    norm_q = q.strip()
    cache_key = (
        mode, norm_q.lower(), (state or "").upper(), (since or "")[:10],
        float(min_penalty or 0.0), sort_by, int(offset), int(limit),
    )
    now_m = time.monotonic()
    with _dol_search_lock:
        hit = _dol_search_cache.get(cache_key)
    if hit and (now_m - hit[0]) < DOL_SEARCH_TTL_SEC:
        return {**hit[1], "cached": True}

    if mode == "employer":
        rows = search_dol_inspections(
            c, key, estab_name=norm_q, state=state, since=since, sort_by=sort_by, offset=offset, limit=limit)
    elif mode == "naics":
        rows = search_dol_inspections(
            c, key, naics=norm_q, state=state, since=since, sort_by=sort_by, offset=offset, limit=limit)
    elif mode == "standard":
        rows = search_dol_violations(
            c, key, standard=norm_q, state=state, min_penalty=min_penalty, since=since,
            sort_by=sort_by, offset=offset, limit=limit)
    else:
        rows = search_dol_violations(
            c, key, hazsub=norm_q, state=state, min_penalty=min_penalty, since=since,
            sort_by=sort_by, offset=offset, limit=limit)

    payload = {
        "mode": mode,
        "query": norm_q,
        "results": rows,
        "count": len(rows),
        "offset": offset,
        "limit": limit,
        "has_more": len(rows) >= limit,
        "cached": False,
    }
    with _dol_search_lock:
        if len(_dol_search_cache) >= DOL_SEARCH_CACHE_MAX:
            oldest = min(_dol_search_cache, key=lambda k: _dol_search_cache[k][0])
            _dol_search_cache.pop(oldest, None)
        _dol_search_cache[cache_key] = (now_m, payload)
    return payload

