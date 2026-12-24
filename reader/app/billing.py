"""Stripe subscriptions for hosted mode, over Stripe's REST API with `httpx`.

No Stripe SDK dependency: Checkout Sessions and the Billing Portal are one form-encoded POST
each, and webhook signatures are verified here with HMAC-SHA256 (Stripe's documented
`t=<timestamp>,v1=<signature>` scheme). Webhooks are the only source of subscription state;
the routes never trust a browser redirect for entitlement.

Configure with `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` (the subscription price) and
`STRIPE_WEBHOOK_SECRET` (the endpoint's signing secret). Without the first two, hosted mode
still runs in invite/manual mode and every verified account is entitled.
"""
from __future__ import annotations

import hashlib
import hmac
import time
from datetime import datetime, timezone
from urllib.parse import urlencode

import httpx

from . import accounts, config

STRIPE_API = "https://api.stripe.com/v1"
SIGNATURE_TOLERANCE = 300          # seconds; Stripe's own default window


class StripeError(RuntimeError):
    """Stripe refused a request or could not be reached."""


def _form(value, prefix: str = "") -> list[tuple[str, str]]:
    """Flatten nested dicts/lists into Stripe's bracketed form fields."""
    out: list[tuple[str, str]] = []
    if isinstance(value, dict):
        for key, item in value.items():
            if item is None:
                continue
            out.extend(_form(item, f"{prefix}[{key}]" if prefix else str(key)))
    elif isinstance(value, (list, tuple)):
        for i, item in enumerate(value):
            out.extend(_form(item, f"{prefix}[{i}]"))
    else:
        out.append((prefix, "true" if value is True else "false" if value is False else str(value)))
    return out


def _client() -> httpx.Client:
    return httpx.Client(timeout=20.0)


def _post(path: str, data: dict) -> dict:
    secret = config.stripe_secret_key()
    if not secret:
        raise StripeError("Billing is not configured.")
    try:
        with _client() as client:
            resp = client.post(f"{STRIPE_API}{path}", content=urlencode(_form(data)),
                               headers={"Content-Type": "application/x-www-form-urlencoded"},
                               auth=(secret, ""))
    except httpx.HTTPError as exc:
        raise StripeError(f"Stripe could not be reached ({type(exc).__name__}).") from None
    if resp.status_code >= 400:
        detail = "request failed"
        try:
            body = resp.json()
            if isinstance(body, dict):
                err = body.get("error")
                if isinstance(err, dict) and err.get("message"):
                    detail = str(err["message"])
        except ValueError:
            pass
        raise StripeError(f"Stripe refused the request ({resp.status_code}): {detail}")
    body = resp.json()
    return body if isinstance(body, dict) else {}


def create_checkout_session(user: dict, success_url: str, cancel_url: str) -> dict:
    price = config.stripe_price_id()
    if not price:
        raise StripeError("Billing is not configured.")
    data: dict = {
        "mode": "subscription",
        "line_items": [{"price": price, "quantity": 1}],
        "success_url": success_url,
        "cancel_url": cancel_url,
        "client_reference_id": str(user["id"]),
        "metadata": {"user_id": str(user["id"])},
        "subscription_data": {"metadata": {"user_id": str(user["id"])}},
        "allow_promotion_codes": True,
    }
    if user.get("stripe_customer_id"):
        data["customer"] = user["stripe_customer_id"]
    else:
        data["customer_email"] = user["email"]
    trial = config.hosted_trial_days()
    if trial > 0 and not user.get("stripe_customer_id") and not user.get("trial_ends_at"):
        data["subscription_data"]["trial_period_days"] = trial
    result = _post("/checkout/sessions", data)
    if not result.get("url"):
        raise StripeError("Stripe did not return a checkout address.")
    return {"id": str(result.get("id") or ""), "url": str(result["url"])}


def create_portal_session(customer_id: str, return_url: str) -> dict:
    result = _post("/billing_portal/sessions", {"customer": customer_id, "return_url": return_url})
    if not result.get("url"):
        raise StripeError("Stripe did not return a portal address.")
    return {"url": str(result["url"])}


def verify_signature(payload: bytes, header: str | None, secret: str, *, now: float | None = None,
                     tolerance: int = SIGNATURE_TOLERANCE) -> bool:
    """Check a `Stripe-Signature` header (`t=<unix>,v1=<hex>[,v1=…]`) against the raw body."""
    if not header or not secret:
        return False
    timestamp: str | None = None
    signatures: list[str] = []
    for part in header.split(","):
        key, _, value = part.strip().partition("=")
        if key == "t":
            timestamp = value.strip()
        elif key == "v1":
            signatures.append(value.strip())
    if not timestamp or not signatures or not timestamp.isdigit():
        return False
    current = time.time() if now is None else now
    if abs(current - int(timestamp)) > tolerance:
        return False
    signed = f"{timestamp}.".encode("utf-8") + payload
    expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, candidate) for candidate in signatures)


def _metadata_user_id(obj: dict) -> int | None:
    meta = obj.get("metadata")
    if isinstance(meta, dict) and str(meta.get("user_id") or "").isdigit():
        return int(meta["user_id"])
    ref = str(obj.get("client_reference_id") or "")
    return int(ref) if ref.isdigit() else None


def _period_iso(value) -> str:
    if value is None:
        return ""
    try:
        return datetime.fromtimestamp(int(value), timezone.utc).replace(microsecond=0).isoformat()
    except (TypeError, ValueError, OverflowError):
        return ""


def handle_event(event: dict) -> str:
    """Apply one verified Stripe event to the accounts store; returns a short outcome label."""
    etype = str(event.get("type") or "")
    data = event.get("data")
    obj = data.get("object") if isinstance(data, dict) else None
    if not isinstance(obj, dict):
        return "ignored"

    if etype == "checkout.session.completed":
        customer = str(obj.get("customer") or "")
        subscription = str(obj.get("subscription") or "")
        user = None
        uid = _metadata_user_id(obj)
        if uid is not None:
            user = accounts.get_user(uid)
        if user is None and customer:
            user = accounts.user_by_stripe_customer(customer)
        if user is None:
            return "unknown_user"
        updates: dict = {}
        if customer:
            updates["stripe_customer_id"] = customer
        if subscription:
            updates["stripe_subscription_id"] = subscription
        if updates:
            accounts.update_user(int(user["id"]), **updates)
        return "checkout_completed"

    if etype in ("customer.subscription.created", "customer.subscription.updated",
                 "customer.subscription.deleted"):
        customer = str(obj.get("customer") or "")
        user = accounts.user_by_stripe_customer(customer) if customer else None
        if user is None:
            uid = _metadata_user_id(obj)
            if uid is not None:
                user = accounts.get_user(uid)
        if user is None:
            return "unknown_user"
        status = str(obj.get("status") or ("canceled" if etype.endswith("deleted") else ""))
        updates = {
            "stripe_customer_id": customer or user.get("stripe_customer_id", ""),
            "stripe_subscription_id": str(obj.get("id") or user.get("stripe_subscription_id", "")),
            "subscription_current_period_end": _period_iso(obj.get("current_period_end")),
        }
        if status:
            updates["subscription_status"] = status
        accounts.update_user(int(user["id"]), **updates)
        return f"subscription:{status or 'updated'}"

    if etype in ("invoice.payment_failed", "invoice.payment_action_required"):
        customer = str(obj.get("customer") or "")
        user = accounts.user_by_stripe_customer(customer) if customer else None
        if user is not None:
            accounts.update_user(int(user["id"]), subscription_status="past_due")
        return "payment_failed" if user is not None else "unknown_user"

    return "ignored"
