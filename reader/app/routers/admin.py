"""Administrator API for hosted mode (`/api/admin/...`): subscribers, usage and invites.

Every route requires an administrator account (the hosted middleware refuses non-admins, and
`_require_admin` repeats the check). In local mode the routes answer 404.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .. import accounts, config, hosted, schemas, web_research

admin_router = APIRouter(prefix="/api/admin")
NO_STORE = {"Cache-Control": "no-store"}


class UserPatch(BaseModel):
    role: str | None = None
    status: str | None = None
    email_verified: bool | None = None
    comp_access: bool | None = None


class InviteCreate(BaseModel):
    email: str = Field(default="", max_length=254)
    note: str = Field(default="", max_length=200)
    days: int = Field(default=14, ge=1, le=365)


def _require_admin(request: Request) -> dict:
    if not config.hosted_mode():
        raise HTTPException(404, "Hosted mode is not enabled on this server.")
    account = hosted.current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required.")
    if str(account.get("role") or "") != "admin":
        raise HTTPException(403, "Administrator access required.")
    fresh = accounts.get_user(int(account["id"]))
    if fresh is None or str(fresh.get("role")) != "admin":
        raise HTTPException(403, "Administrator access required.")
    return fresh


def _admin_user(user: dict, usage_map: dict[int, dict]) -> dict:
    payload = hosted.public_user(user)
    payload["stripe_customer_id"] = str(user.get("stripe_customer_id") or "") or None
    payload["usage"] = usage_map.get(int(user["id"])) or accounts.usage_for(int(user["id"]))
    return payload


@admin_router.post("/research")
async def admin_research(body: schemas.AdminResearchRequest, request: Request, response: Response) -> dict:
    _require_admin(request)
    response.headers.update(NO_STORE)
    try:
        return await web_research.admin_research(body.query, body.task)
    except web_research.ResearchError as exc:
        raise HTTPException(exc.status, exc.message) from None


@admin_router.get("/users")
def list_users(request: Request, response: Response) -> dict:
    _require_admin(request)
    response.headers.update(NO_STORE)
    month = accounts.current_month()
    usage_map = accounts.usage_all(month)
    users = [_admin_user(u, usage_map) for u in accounts.list_users()]
    return {
        "month": month,
        "users": users,
        "count": len(users),
        "cap": config.hosted_monthly_token_cap(),
        "billing_enabled": config.stripe_enabled(),
        "invite_required": accounts.invite_required(),
    }


@admin_router.patch("/users/{user_id}")
def patch_user(user_id: int, body: UserPatch, request: Request, response: Response) -> dict:
    admin = _require_admin(request)
    response.headers.update(NO_STORE)
    target = accounts.get_user(user_id)
    if target is None:
        raise HTTPException(404, "No such account.")
    if int(target["id"]) == int(admin["id"]):
        if body.role is not None and body.role != "admin":
            raise HTTPException(400, "You cannot remove your own administrator access.")
        if body.status is not None and body.status != "active":
            raise HTTPException(400, "You cannot disable your own administrator account.")
    updates: dict = {}
    if body.role is not None:
        updates["role"] = body.role
    if body.status is not None:
        updates["status"] = body.status
    if body.email_verified is not None:
        updates["email_verified"] = body.email_verified
    if body.comp_access is not None:
        updates["comp_access"] = body.comp_access
    try:
        updated = accounts.update_user(user_id, **updates)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if updated is None:
        raise HTTPException(404, "No such account.")
    if updates.get("status") == "disabled":
        accounts.delete_sessions_for_user(user_id)
    return {"user": _admin_user(updated, accounts.usage_all())}


@admin_router.get("/invites")
def list_invites(request: Request, response: Response) -> dict:
    _require_admin(request)
    response.headers.update(NO_STORE)
    return {"invites": accounts.list_invites()}


@admin_router.post("/invites", status_code=201)
def create_invite(body: InviteCreate, request: Request, response: Response) -> dict:
    admin = _require_admin(request)
    response.headers.update(NO_STORE)
    try:
        invite, code = accounts.create_invite(email=body.email, note=body.note, days=body.days,
                                              created_by=int(admin["id"]))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"invite": invite, "code": code}


@admin_router.delete("/invites/{invite_id}")
def revoke_invite(invite_id: str, request: Request, response: Response) -> dict:
    _require_admin(request)
    response.headers.update(NO_STORE)
    if not accounts.revoke_invite(invite_id):
        raise HTTPException(404, "No such invitation.")
    return {"revoked": invite_id}
