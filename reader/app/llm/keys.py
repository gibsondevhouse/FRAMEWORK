"""BYOK key helpers: Fernet encryption, masking, and resolution order (Campaign 021).

Resolution for a request is **account BYOK key → platform env key → clear 400 error**.
Plaintext keys never leave this module except into an outbound provider request; responses
return only `key_hint` (`••••last4`). `BYOK_ENCRYPTION_KEY` must be a Fernet key; a missing
or invalid key raises a clear, secret-free error and only blocks storing/using stored keys.
"""
from __future__ import annotations

from typing import Any

from .. import accounts, config
from . import PROVIDER_ORDER, ProviderError, provider_spec


class KeyStorageError(ProviderError):
    """BYOK encryption key missing/invalid or a stored key cannot be decrypted."""


class KeyDecryptError(KeyStorageError):
    pass


class KeyConfigError(KeyStorageError):
    pass


def _raw_encryption_key() -> str:
    raw = config.byok_encryption_key()
    if not raw:
        raise KeyConfigError(
            "BYOK key storage is not configured on this server (BYOK_ENCRYPTION_KEY is unset).")
    return raw


def fernet() -> Any:
    raw = _raw_encryption_key()
    try:
        from cryptography.fernet import Fernet
    except Exception:
        raise KeyConfigError("BYOK key storage needs the cryptography package.") from None
    try:
        return Fernet(raw.encode("ascii"))
    except (ValueError, TypeError, UnicodeEncodeError):
        raise KeyConfigError("BYOK_ENCRYPTION_KEY is not a valid Fernet key.") from None


def encryption_configured() -> bool:
    try:
        fernet()
        return True
    except KeyStorageError:
        return False


def encryption_key_valid() -> bool:
    return encryption_configured()


def encrypt_key(raw: str) -> str:
    token = fernet().encrypt(str(raw).encode("utf-8"))
    return token.decode("ascii")


def decrypt_key(ciphertext: str) -> str:
    try:
        data = fernet().decrypt(str(ciphertext or "").encode("ascii"))
    except KeyStorageError:
        raise
    except Exception:
        raise KeyDecryptError(
            "A stored BYOK key could not be decrypted. Re-enter the API key "
            "(BYOK_ENCRYPTION_KEY may have changed).") from None
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        raise KeyDecryptError("A stored BYOK key could not be decrypted. Re-enter the API key.") from None


def mask_key(raw: object) -> str:
    """Last-4 hint only: `••••abcd` (never more than four characters of the key)."""
    text = str(raw or "").strip()
    if len(text) < 4:
        return "••••"
    return "••••" + text[-4:]


def validate_raw_key(raw: object) -> str:
    """Trim and sanity-check a pasted provider key without echoing it in errors."""
    text = str(raw or "").strip()
    if len(text) < 8 or len(text) > 500 or any(ch.isspace() or ord(ch) < 33 or ord(ch) > 126 for ch in text):
        raise ValueError("The API key looks invalid. Paste the key exactly as the provider issued it.")
    return text


def resolve_api_key(user_id: str | int | None, provider: str) -> tuple[str | None, str]:
    """`(api_key, key_source)` — account BYOK → platform env → `(None, "")`."""
    spec = provider_spec(provider)
    uid = str(user_id if user_id is not None else "local").strip()
    if uid.isdigit():
        row = accounts.get_account_key(int(uid), spec.name)
        if row is not None:
            return decrypt_key(str(row["ciphertext"])), "byok"
    env_key = config.provider_key(spec.name)
    if env_key:
        return env_key, "platform"
    return None, ""


def missing_key_message(provider: str) -> str:
    spec = provider_spec(provider)
    if spec.name == "anthropic":
        return "No ANTHROPIC_API_KEY configured. Add it to reader/.env and restart."
    return (f"No API key is configured for {spec.label}. Set {spec.env_key} on the server or "
            f"save your own {spec.label} key on the account page.")


def provider_key_status(user_id: str | int | None, provider: str) -> dict[str, Any]:
    spec = provider_spec(provider)
    uid = str(user_id if user_id is not None else "local").strip()
    row = accounts.get_account_key(int(uid), spec.name) if uid.isdigit() else None
    platform = bool(config.provider_key(spec.name))
    if row is not None:
        source = "byok"
        hint = str(row.get("key_hint") or "")
        created = str(row.get("created_at") or "")
        updated = str(row.get("updated_at") or "")
    elif platform:
        source, hint, created, updated = "platform", "", "", ""
    else:
        source, hint, created, updated = "none", "", "", ""
    return {
        "provider": spec.name,
        "label": spec.label,
        "has_key": row is not None,
        "key_hint": hint,
        "source": source,
        "platform_configured": platform,
        "created_at": created,
        "updated_at": updated,
    }


def list_provider_status(user_id: str | int | None) -> list[dict[str, Any]]:
    return [provider_key_status(user_id, provider) for provider in PROVIDER_ORDER]
