"""Stripe billing routes (`/api/billing/...`).

- `GET  /api/billing/status`   the signed-in account's entitlement, subscription and usage
- `POST /api/billing/checkout` a Stripe Checkout session URL for a subscription
- `POST /api/billing/portal`   a Stripe Customer Portal URL (manage/cancel a subscription)
- `POST /api/billing/webhook`  Stripe's event endpoint (signature-verified, no session cookie)
"""
from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException, Request, Response

from .. import accounts, alerts, billing, config, hosted

billing_router = APIRouter(prefix="/api/billing")
NO_STORE = {"Cache-Control": "no-store"}


def _require_hosted() -> None:
    if not config.hosted_mode():
        raise HTTPException(404, "Hosted mode is not enabled on this server.")


def _signed_in(request: Request) -> dict:
    account = hosted.current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required.")
    fresh = accounts.get_user(int(account["id"]))
    if fresh is None:
        raise HTTPException(401, "Sign in required.")
    return fresh


@billing_router.get("/status")
def billing_status(request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    user = _signed_in(request)
    payload = hosted.session_snapshot(user, str((hosted.current_session(request) or {}).get("csrf") or ""))
    return {"billing": payload["billing"], "entitlement": payload["entitlement"], "usage": payload["usage"],
            "user": payload["user"]}


@billing_router.post("/checkout")
def billing_checkout(request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    if not config.stripe_enabled():
        raise HTTPException(400, "Billing is not configured on this server.")
    user = _signed_in(request)
    base = config.public_base_url()
    try:
        session = billing.create_checkout_session(
            user, f"{base}/#/account?checkout=success", f"{base}/#/account?checkout=cancel")
    except billing.StripeError as exc:
        raise HTTPException(502, str(exc)) from None
    return {"url": session["url"], "id": session["id"]}


@billing_router.post("/portal")
def billing_portal(request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    if not config.stripe_enabled():
        raise HTTPException(400, "Billing is not configured on this server.")
    user = _signed_in(request)
    customer = str(user.get("stripe_customer_id") or "")
    if not customer:
        raise HTTPException(400, "No billing account yet. Subscribe first.")
    base = config.public_base_url()
    try:
        session = billing.create_portal_session(customer, f"{base}/#/account")
    except billing.StripeError as exc:
        raise HTTPException(502, str(exc)) from None
    return {"url": session["url"]}


@billing_router.post("/webhook")
async def billing_webhook(request: Request) -> dict:
    secret = config.stripe_webhook_secret()
    if not secret:
        raise HTTPException(400, "Billing webhooks are not configured on this server.")
    payload = await request.body()
    signature = request.headers.get("stripe-signature")
    if not billing.verify_signature(payload, signature, secret):
        alerts.notify("stripe_webhook_error", "A webhook with an invalid Stripe signature was refused.")
        raise HTTPException(400, "Invalid Stripe signature.")
    try:
        event = json.loads(payload.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(400, "Invalid JSON payload.") from None
    if not isinstance(event, dict):
        raise HTTPException(400, "Invalid event payload.")
    event_id = str(event.get("id") or "")
    etype = str(event.get("type") or "")
    if not event_id:
        raise HTTPException(400, "Missing event id.")
    if not accounts.record_billing_event(event_id, etype):
        return {"received": True, "duplicate": True}
    try:
        outcome = billing.handle_event(event)
    except Exception as exc:
        accounts.delete_billing_event(event_id)
        alerts.notify("stripe_webhook_error", f"Processing event {event_id} ({etype}) failed: {type(exc).__name__}")
        raise HTTPException(500, "Webhook handling failed.") from exc
    return {"received": True, "outcome": outcome}
