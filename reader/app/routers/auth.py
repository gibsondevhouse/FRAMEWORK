"""Hosted accounts API: sign-up, sign-in, email verification, password reset and the
signed-in account settings (`/api/auth/...`, `/api/account/...`).

Session cookies are HTTP-only + SameSite=Lax (Secure when `PUBLIC_BASE_URL` is https); the
CSRF token for unsafe same-origin calls is returned by `/api/auth/session` and login. Account
emails (verification, reset) need `SMTP_HOST`; without it, signup still works and an
administrator verifies the account from `#/admin` or `python -m app.accounts verify EMAIL`.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .. import accounts, billing, config, hosted, llm, mail, workspaces_store

auth_router = APIRouter(prefix="/api/auth")
account_router = APIRouter(prefix="/api/account")

NO_STORE = {"Cache-Control": "no-store"}


class SignupRequest(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)
    invite_code: str | None = Field(default=None, max_length=200)
    accept_terms: bool = False


class LoginRequest(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


class TokenRequest(BaseModel):
    token: str = Field(min_length=1, max_length=500)


class EmailRequest(BaseModel):
    email: str = Field(max_length=254)


class ResetRequest(BaseModel):
    token: str = Field(min_length=1, max_length=500)
    new_password: str = Field(max_length=200)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(max_length=200)
    new_password: str = Field(max_length=200)


class DeleteAccountRequest(BaseModel):
    password: str = Field(max_length=200)


class SetAccountKeyRequest(BaseModel):
    # No length/pattern constraints here: a Pydantic validation error would echo the submitted
    # value. `llm.keys.validate_raw_key` rejects bad keys with a generic, secret-free message.
    key: str = ""


def _require_hosted() -> None:
    if not config.hosted_mode():
        raise HTTPException(404, "Hosted mode is not enabled on this server.")


def _signed_in(request: Request) -> tuple[dict, dict]:
    """The account and session attached by `HostedAuthMiddleware` (or 401)."""
    account = hosted.current_account(request)
    session = hosted.current_session(request)
    if account is None or session is None:
        raise HTTPException(401, "Sign in required.")
    fresh = accounts.get_user(int(account["id"]))
    if fresh is None:
        raise HTTPException(401, "Sign in required.")
    return fresh, session


def _start_session(response: Response, user: dict, request: Request) -> dict:
    session = accounts.create_session(
        int(user["id"]), user_agent=hosted.user_agent(request), ip=hosted.client_ip(request))
    response.headers.append("set-cookie", hosted.session_cookie_header(session["token"]))
    response.headers["Cache-Control"] = "no-store"
    return hosted.session_snapshot(user, session["csrf"])


def _send_verification(user: dict) -> tuple[bool, str]:
    token = accounts.create_auth_token(int(user["id"]), "verify", 24 * 60)
    subject, body = mail.verification_message(config.public_base_url(), token)
    return mail.send(str(user["email"]), subject, body), token


# --- Session ---------------------------------------------------------------------------------

@auth_router.get("/session")
def get_session(request: Request, response: Response) -> dict:
    response.headers.update(NO_STORE)
    if not config.hosted_mode():
        return hosted.local_session_snapshot()
    token = hosted.session_token(request.headers)
    found = accounts.session_for_token(token) if token else None
    if found is None:
        return hosted.session_snapshot(None, None)
    session, user = found
    return hosted.session_snapshot(user, str(session["csrf"]))


# --- Sign up / sign in / sign out -----------------------------------------------------------

@auth_router.post("/signup", status_code=201)
def signup(req: SignupRequest, request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    ip = hosted.client_ip(request)
    wait = hosted.SIGNUP_THROTTLE.retry_after(ip)
    if wait:
        raise HTTPException(429, "Too many accounts created from here. Try again later.",
                            headers={"Retry-After": str(wait)})
    try:
        email = accounts.normalize_email(req.email)
        accounts.validate_password(req.password)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc

    first = accounts.user_count() == 0
    needs_invite = not first and accounts.invite_required()
    invite = None
    if needs_invite:
        code = (req.invite_code or "").strip()
        if not code:
            raise HTTPException(400, "An invitation code is required to create an account.")
        invite = accounts.check_invite(code, email)
        if invite is None:
            raise HTTPException(400, "That invitation code is not valid for this email address.")

    admin_email = config.hosted_admin_email()
    role = "admin" if (first or (admin_email and email == admin_email)) else "subscriber"
    trial = accounts.future_iso(days=config.hosted_trial_days()) if (
        config.stripe_enabled() and config.hosted_trial_days() > 0) else ""
    # When the operator supplied terms, accepting them is part of signup and the timestamp
    # is recorded on the account; without a document there is nothing to require.
    terms_required = config.legal_path("TERMS_PATH") is not None
    if terms_required and not req.accept_terms:
        raise HTTPException(400, "Accept the terms of service to create an account.")
    try:
        user = accounts.create_user(email, req.password, role=role, email_verified=first,
                                    trial_ends_at=trial,
                                    accepted_terms_at=accounts.now_iso() if req.accept_terms else "")
    except accounts.DuplicateEmail as exc:
        raise HTTPException(409, str(exc)) from exc
    if invite is not None and not accounts.mark_invite_used(str(invite["id"]), int(user["id"])):
        accounts.delete_user(int(user["id"]))
        raise HTTPException(400, "That invitation code was already used.")
    hosted.SIGNUP_THROTTLE.fail(ip)

    sent = False
    if not user["email_verified"]:
        sent, _ = _send_verification(user)
    payload = _start_session(response, user, request)
    payload["verification_sent"] = sent
    if user["email_verified"]:
        payload["message"] = "Account created."
    elif sent:
        payload["message"] = "Account created. Check your inbox to verify your email address."
    else:
        payload["message"] = ("Account created. Email delivery is not configured yet; "
                              "an administrator can verify your account.")
    return payload


@auth_router.post("/login")
def login(req: LoginRequest, request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    ip = hosted.client_ip(request)
    try:
        email = accounts.normalize_email(req.email)
    except ValueError:
        raise HTTPException(401, "Incorrect email or password.") from None
    key = f"{email}|{ip}"
    wait = hosted.LOGIN_THROTTLE.retry_after(key)
    if wait:
        raise HTTPException(429, "Too many sign-in attempts. Try again later.",
                            headers={"Retry-After": str(wait)})
    user = accounts.user_by_email(email)
    stored = str(user["password_hash"]) if user is not None else accounts.DUMMY_HASH
    ok = accounts.verify_password(req.password, stored)
    if user is None or not ok:
        hosted.LOGIN_THROTTLE.fail(key)
        raise HTTPException(401, "Incorrect email or password.")
    if str(user["status"]) != "active":
        raise HTTPException(403, "This account has been disabled.")
    hosted.LOGIN_THROTTLE.reset(key)
    user = accounts.update_user(int(user["id"]), last_login_at=accounts.now_iso()) or user
    return _start_session(response, user, request)


@auth_router.post("/logout")
def logout(request: Request, response: Response) -> dict:
    response.headers.update(NO_STORE)
    if config.hosted_mode():
        token = hosted.session_token(request.headers)
        if token:
            accounts.delete_session(token)
    response.headers.append("set-cookie", hosted.clear_cookie_header())
    return {"ok": True}


# --- Email verification and password reset --------------------------------------------------

@auth_router.post("/verify")
def verify(req: TokenRequest, request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    user_id = accounts.consume_auth_token(req.token, "verify")
    if user_id is None:
        raise HTTPException(400, "This verification link is invalid or has expired.")
    accounts.update_user(user_id, email_verified=True)
    return {"ok": True, "verified": True}


@auth_router.post("/resend-verification")
def resend_verification(request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    user, _ = _signed_in(request)
    if user["email_verified"]:
        raise HTTPException(400, "Your email address is already verified.")
    sent, _ = _send_verification(user)
    return {
        "sent": sent,
        "message": ("Verification email sent." if sent else
                    "Email delivery is not configured; ask the administrator to verify your account."),
    }


@auth_router.post("/request-reset")
def request_reset(req: EmailRequest, request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    message = "If that email has an account, a reset link is on its way."
    try:
        email = accounts.normalize_email(req.email)
    except ValueError:
        return {"ok": True, "message": message}
    key = f"{email}|{hosted.client_ip(request)}"
    if hosted.RESET_THROTTLE.retry_after(key):
        return {"ok": True, "message": message}
    hosted.RESET_THROTTLE.fail(key)
    user = accounts.user_by_email(email)
    if user is not None and str(user["status"]) == "active":
        token = accounts.create_auth_token(int(user["id"]), "reset", 60)
        subject, body = mail.reset_message(config.public_base_url(), token)
        mail.send(email, subject, body)
    return {"ok": True, "message": message}


@auth_router.post("/reset")
def reset_password(req: ResetRequest, request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    try:
        new_password = accounts.validate_password(req.new_password)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    user_id = accounts.consume_auth_token(req.token, "reset")
    if user_id is None:
        raise HTTPException(400, "This reset link is invalid or has expired.")
    user = accounts.update_user(user_id, password_hash=accounts.hash_password(new_password),
                                email_verified=True)
    if user is None:
        raise HTTPException(400, "This reset link is invalid or has expired.")
    accounts.delete_sessions_for_user(user_id)
    return _start_session(response, user, request)


@auth_router.post("/change-password")
def change_password(req: ChangePasswordRequest, request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    user, session = _signed_in(request)
    if not accounts.verify_password(req.current_password, str(user["password_hash"])):
        raise HTTPException(400, "Current password is incorrect.")
    try:
        new_password = accounts.validate_password(req.new_password)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    accounts.update_user(int(user["id"]), password_hash=accounts.hash_password(new_password))
    accounts.delete_sessions_for_user(int(user["id"]), keep_token_hash=str(session["token_hash"]))
    return {"ok": True, "message": "Password updated. Other sessions were signed out."}


# --- The signed-in account ------------------------------------------------------------------

@account_router.get("")
def get_account(request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    user, session = _signed_in(request)
    return hosted.session_snapshot(user, str(session["csrf"]))


def _require_encryption() -> None:
    from ..llm import keys as llm_keys
    if not llm_keys.encryption_configured():
        raise HTTPException(400, "BYOK key storage is not configured on this server (BYOK_ENCRYPTION_KEY).")


def _known_provider(provider: str) -> str:
    try:
        return llm.provider_spec(provider).name
    except llm.ProviderError:
        raise HTTPException(404, "Unknown provider.") from None


@account_router.get("/keys")
def list_account_keys(request: Request, response: Response) -> dict:
    """The caller's provider key status: masked hints and platform-key availability only."""
    _require_hosted()
    response.headers.update(NO_STORE)
    user, _ = _signed_in(request)
    from ..llm import keys as llm_keys
    return {
        "keys": llm_keys.list_provider_status(int(user["id"])),
        "encryption_configured": llm_keys.encryption_configured(),
    }


@account_router.put("/keys/{provider}")
def save_account_key(provider: str, req: SetAccountKeyRequest, request: Request, response: Response) -> dict:
    """Store or rotate a BYOK key for the signed-in account. The response carries only the
    masked hint; plaintext keys are never echoed or logged."""
    _require_hosted()
    response.headers.update(NO_STORE)
    user, _ = _signed_in(request)
    name = _known_provider(provider)
    _require_encryption()
    from ..llm import keys as llm_keys
    try:
        raw = llm_keys.validate_raw_key(req.key)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    try:
        ciphertext = llm_keys.encrypt_key(raw)
    except llm_keys.KeyStorageError as exc:
        raise HTTPException(400, str(exc)) from None
    accounts.set_account_key(int(user["id"]), name, ciphertext, llm_keys.mask_key(raw))
    return {"key": llm_keys.provider_key_status(int(user["id"]), name),
            "encryption_configured": True}


@account_router.delete("/keys/{provider}")
def remove_account_key(provider: str, request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    user, _ = _signed_in(request)
    name = _known_provider(provider)
    from ..llm import keys as llm_keys
    deleted = accounts.delete_account_key(int(user["id"]), name)
    return {"key": llm_keys.provider_key_status(int(user["id"]), name),
            "deleted": deleted,
            "encryption_configured": llm_keys.encryption_configured()}


@account_router.post("/delete")
def delete_account(req: DeleteAccountRequest, request: Request, response: Response) -> dict:
    _require_hosted()
    response.headers.update(NO_STORE)
    user, _ = _signed_in(request)
    if not accounts.verify_password(req.password, str(user["password_hash"])):
        raise HTTPException(400, "Password is incorrect.")
    if str(user["role"]) == "admin" and accounts.admin_count() <= 1:
        raise HTTPException(400, "The last administrator account cannot be deleted.")
    # Deleting the account must end billing first: an active Stripe subscription can never
    # outlive the account that pays for it. If Stripe cannot cancel it, nothing is deleted so
    # the administrator can retry instead of silently leaving a billable subscription behind.
    if (config.stripe_enabled() and user.get("stripe_subscription_id")
            and user.get("subscription_status") not in ("", "canceled", "incomplete_expired")):
        try:
            billing.cancel_subscription(str(user["stripe_subscription_id"]))
        except billing.StripeError as exc:
            raise HTTPException(502,
                                "The account's Stripe subscription could not be cancelled, so no "
                                f"account data was deleted. {exc}") from None
    uid = int(user["id"])
    workspaces_store.clear(hosted.account_id(request))
    accounts.delete_user(uid)
    response.headers.append("set-cookie", hosted.clear_cookie_header())
    return {"ok": True}
