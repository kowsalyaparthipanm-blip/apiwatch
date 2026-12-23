"""Time-based one-time passwords (RFC 6238) without extra libraries.

Compatible with Google Authenticator, Microsoft Authenticator, Authy, 1Password and others.
"""
import base64
import hashlib
import hmac
import os
import secrets
import struct
import time
from typing import List, Optional, Tuple
from urllib.parse import quote

from .secrets_box import SecretError, decrypt_text

PERIOD = 30
DIGITS = 6
RECOVERY_COUNT = 8


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _hotp(secret: str, counter: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = (struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF) % (10 ** DIGITS)
    return str(value).zfill(DIGITS)


def current_step(now: Optional[float] = None) -> int:
    return int((now if now is not None else time.time()) // PERIOD)


def code_at(secret: str, step: int) -> str:
    return _hotp(secret, step)


def verify(secret: str, code: str, last_step: int = 0, now: Optional[float] = None) -> Optional[int]:
    """Returns the matched time step, or None. One step of clock drift is accepted and a code
    can never be used twice (the step must be newer than the last accepted one)."""
    code = (code or "").strip().replace(" ", "")
    if len(code) != DIGITS or not code.isdigit():
        return None
    step_now = current_step(now)
    for step in (step_now - 1, step_now, step_now + 1):
        if step > last_step and hmac.compare_digest(_hotp(secret, step), code):
            return step
    return None


def otpauth_uri(secret: str, email: str, issuer: str = "APIWatch") -> str:
    label = quote(f"{issuer}:{email}")
    return f"otpauth://totp/{label}?secret={secret}&issuer={quote(issuer)}&digits={DIGITS}&period={PERIOD}"


def _pepper() -> bytes:
    return (os.getenv("ENCRYPTION_KEY") or os.getenv("SECRET_KEY", "dev-secret-change-me")).encode()


def hash_recovery(code: str) -> str:
    norm = (code or "").strip().lower().replace("-", "").replace(" ", "")
    return hmac.new(_pepper(), norm.encode(), hashlib.sha256).hexdigest()


def new_recovery_codes() -> Tuple[List[str], List[str]]:
    plain = [f"{secrets.token_hex(3)}-{secrets.token_hex(3)}" for _ in range(RECOVERY_COUNT)]
    return plain, [hash_recovery(c) for c in plain]


def check_second_factor(user, code: str, now: Optional[float] = None) -> bool:
    """TOTP code or one recovery code. Mutates the user (last step / used recovery code);
    the caller commits."""
    code = (code or "").strip()
    if not user.totp_enabled or not user.totp_secret_enc:
        return False
    try:
        secret = decrypt_text(user.totp_secret_enc)
    except SecretError:
        return False
    step = verify(secret, code, user.totp_last_step or 0, now)
    if step is not None:
        user.totp_last_step = step
        return True
    h = hash_recovery(code)
    hashes = list(user.recovery_hashes or [])
    for stored in hashes:
        if hmac.compare_digest(stored, h):
            hashes.remove(stored)
            user.recovery_hashes = hashes          # each recovery code works once
            return True
    return False
