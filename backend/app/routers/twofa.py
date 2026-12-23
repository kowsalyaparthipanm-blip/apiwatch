"""Two-factor login (authenticator app) for the logged-in user."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..audit import client_ip, log_action
from ..auth import create_token, get_current_user, verify_password
from ..database import get_db
from ..models import User
from ..ratelimit import allow
from ..secrets_box import SecretError, decrypt_text, encrypt_text
from ..totp import check_second_factor, new_recovery_codes, new_secret, otpauth_uri, verify
from ..usersessions import start_session

try:  # pure-Python QR generator; without it the page falls back to the typed setup key
    import segno
except ImportError:  # pragma: no cover
    segno = None


def qr_data_uri(text: str):
    """The QR code as an SVG data: URI. The browser shows it with <img>, so no markup is ever injected."""
    if segno is None:
        return None
    try:
        return segno.make(text, error="m").svg_data_uri(scale=5, border=2, dark="#111827", light="#ffffff")
    except Exception:
        return None

router = APIRouter(prefix="/me/2fa", tags=["2fa"])


class CodeIn(BaseModel):
    model_config = {"extra": "forbid"}
    code: str = Field(min_length=6, max_length=20)


class PasswordCodeIn(CodeIn):
    password: str = Field(min_length=1, max_length=72)


def _limit(user: User):
    wait = allow(f"2fa:{user.id}", 8, 300)
    if wait:
        raise HTTPException(429, f"Too many attempts. Try again in {wait}s.", headers={"Retry-After": str(wait)})


def _recovery_left(user: User) -> int:
    return len(user.recovery_hashes or [])


@router.get("")
def status(user: User = Depends(get_current_user)):
    return {"enabled": bool(user.totp_enabled), "recovery_left": _recovery_left(user)}


@router.post("/setup")
def setup(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Creates a secret. 2FA turns on only after /enable proves the app shows the right codes."""
    if user.totp_enabled:
        raise HTTPException(409, "Two-factor login is already on")
    secret = new_secret()
    user.totp_secret_enc = encrypt_text(secret)
    db.commit()
    uri = otpauth_uri(secret, user.email)
    return {"secret": secret, "otpauth_uri": uri, "qr_svg_uri": qr_data_uri(uri)}


@router.post("/enable")
def enable(payload: CodeIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.totp_enabled:
        raise HTTPException(409, "Two-factor login is already on")
    if not user.totp_secret_enc:
        raise HTTPException(409, "Start the setup first")
    _limit(user)
    try:
        secret = decrypt_text(user.totp_secret_enc)
    except SecretError:
        raise HTTPException(409, "Start the setup again")
    step = verify(secret, payload.code, 0)
    if step is None:
        raise HTTPException(400, "That code is not right. Check the time on your phone and try again.")
    plain, hashes = new_recovery_codes()
    user.totp_enabled = True
    user.totp_last_step = step
    user.recovery_hashes = hashes
    user.token_version = (user.token_version or 0) + 1      # other devices are logged out
    log_action(db, user.email, "TWO_FACTOR_ENABLED")
    sid = start_session(db, user, request, client_ip(request))
    db.commit()
    return {"recovery_codes": plain, "access_token": create_token(user.id, user.token_version, sid)}


def _confirm(db: Session, user: User, payload: PasswordCodeIn):
    """Disabling or renewing needs the password AND a valid code."""
    if not user.totp_enabled:
        raise HTTPException(409, "Two-factor login is not on")
    _limit(user)
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(400, "Wrong password")
    if not check_second_factor(user, payload.code):
        db.commit()
        raise HTTPException(400, "That code is not right")


@router.post("/disable")
def disable(payload: PasswordCodeIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _confirm(db, user, payload)
    user.totp_enabled = False
    user.totp_secret_enc = None
    user.recovery_hashes = None
    user.totp_last_step = 0
    user.token_version = (user.token_version or 0) + 1
    log_action(db, user.email, "TWO_FACTOR_DISABLED")
    sid = start_session(db, user, request, client_ip(request))
    db.commit()
    return {"access_token": create_token(user.id, user.token_version, sid)}


@router.post("/recovery-codes")
def new_codes(payload: PasswordCodeIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Replaces the recovery codes (the old ones stop working)."""
    _confirm(db, user, payload)
    plain, hashes = new_recovery_codes()
    user.recovery_hashes = hashes
    log_action(db, user.email, "RECOVERY_CODES_RENEWED")
    db.commit()
    return {"recovery_codes": plain}
