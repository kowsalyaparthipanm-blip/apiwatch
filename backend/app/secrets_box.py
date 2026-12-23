"""Encrypts the secret parts of a monitored request (custom headers and body).

Headers often carry API keys or bearer tokens, so they are stored encrypted and are
never sent back to the browser. Set ENCRYPTION_KEY in .env and keep it. If it is not
set, a key derived from SECRET_KEY is used, so changing SECRET_KEY would make stored
headers unreadable.
"""
import base64
import hashlib
import json
import logging
import os

from cryptography.fernet import Fernet, InvalidToken

log = logging.getLogger("apiwatch.secrets")


class SecretError(Exception):
    """Stored request settings cannot be decrypted (the key changed or the data is damaged)."""


def _fernet() -> Fernet:
    raw = os.getenv("ENCRYPTION_KEY") or os.getenv("SECRET_KEY", "dev-secret-change-me")
    key = base64.urlsafe_b64encode(hashlib.sha256(("apiwatch-fernet:" + raw).encode()).digest())
    return Fernet(key)


def seal(headers: dict, body) -> str:
    data = json.dumps({"headers": headers or {}, "body": body or None})
    return _fernet().encrypt(data.encode()).decode()


def unseal(token: str) -> dict:
    try:
        return json.loads(_fernet().decrypt(token.encode()).decode())
    except (InvalidToken, ValueError) as e:
        raise SecretError("Stored request settings cannot be decrypted") from e


def get_request(api):
    """Returns (headers, body) for a monitored API or for a plain probe object.

    Old rows (before encryption existed) still keep plain headers in `headers`; they are
    encrypted by the startup migration. Raises SecretError if decryption fails.
    """
    token = getattr(api, "request_enc", None)
    if token:
        d = unseal(token)
        return d.get("headers") or {}, d.get("body")
    return (getattr(api, "headers", None) or {}), getattr(api, "request_body", None)


def set_request(api, headers: dict, body):
    """Stores headers and body encrypted and clears the old plain column."""
    if headers or body:
        api.request_enc = seal(headers, body)
    else:
        api.request_enc = None
    api.headers = {}


def header_names(api) -> list:
    """Names only. Used for display, so values never leave the server."""
    try:
        headers, _ = get_request(api)
    except SecretError:
        return []
    return sorted(headers.keys(), key=str.lower)


def has_body(api) -> bool:
    try:
        _, body = get_request(api)
    except SecretError:
        return False
    return bool(body)


def encrypt_text(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt_text(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except (InvalidToken, ValueError) as e:
        raise SecretError("Stored secret cannot be decrypted") from e
