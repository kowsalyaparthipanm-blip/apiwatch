import os
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..auth import (
    hash_password, verify_password, create_token, get_current_user,
    create_reset_token, verify_reset_token, create_mfa_token, decode_mfa_token,
)
from ..ratelimit import allow
from ..totp import check_second_factor
from .. import settings_store as cfg
from ..audit import log_action, client_ip
from ..database import get_db
from ..emailer import send_email
from ..models import User, MonitoredAPI
from ..usersessions import start_session

router = APIRouter(prefix="/auth", tags=["auth"])

ADMIN_SIGNUP_CODE = os.getenv("ADMIN_SIGNUP_CODE", "")
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173")

EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"


class LoginIn(BaseModel):
    email: str = Field(min_length=3, pattern=EMAIL_PATTERN)
    password: str = Field(min_length=6, max_length=72)


class SignupIn(LoginIn):
    role: Literal["admin", "user"] = "user"
    admin_code: Optional[str] = None


class EmailChangeIn(BaseModel):
    email: str = Field(min_length=3, pattern=EMAIL_PATTERN)
    password: str = Field(min_length=6, max_length=72)  # current password confirm


class PasswordChangeIn(BaseModel):
    old_password: str = Field(min_length=6, max_length=72)
    new_password: str = Field(min_length=6, max_length=72)


class ForgotIn(BaseModel):
    email: str = Field(min_length=3, pattern=EMAIL_PATTERN)


class ResetIn(BaseModel):
    token: str
    new_password: str = Field(min_length=6, max_length=72)


def session_payload(user: User, request: Request = None, db: Session = None) -> dict:
    """Token for a fresh login. With db given, the login also becomes a row in the sessions list."""
    sid = None
    if db is not None:
        sid = start_session(db, user, request, client_ip(request))
        db.commit()
    return {"access_token": create_token(user.id, user.token_version, sid), "email": user.email, "role": user.role}


@router.post("/signup")
def signup(payload: SignupIn, request: Request, db: Session = Depends(get_db)):
    email = payload.email.lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(400, "Email already registered")

    role = "user"
    if payload.role == "admin":
        if not ADMIN_SIGNUP_CODE or payload.admin_code != ADMIN_SIGNUP_CODE:
            raise HTTPException(403, "Invalid admin code")
        if db.query(User).filter(User.role == "admin").first():
            raise HTTPException(400, "An admin already exists")
        role = "admin"

    user = User(email=email, password_hash=hash_password(payload.password), role=role,
                api_quota=cfg.get(db, "default_api_quota"))
    db.add(user)
    log_action(db, email, "USER_SIGNUP", role, ip=client_ip(request))
    db.commit()
    db.refresh(user)

    # The admin inherits APIs created before auth existed
    if role == "admin":
        db.query(MonitoredAPI).filter(MonitoredAPI.user_id.is_(None)).update(
            {"user_id": user.id}
        )
        db.commit()

    return session_payload(user, request, db)


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _clear_lock(user: User):
    user.failed_login_count = 0
    user.failed_login_since = None
    user.locked_until = None


@router.post("/login")
def login(payload: LoginIn, request: Request, db: Session = Depends(get_db)):
    email = payload.email.lower()
    ip = client_ip(request)
    user = db.query(User).filter(User.email == email).first()
    conf = cfg.get_all(db)
    now = datetime.now(timezone.utc)

    # 1) locked: refuse even a correct password until the lock ends
    if user and conf["lockout_enabled"] and user.locked_until and _aware(user.locked_until) > now:
        minutes = max(1, int((_aware(user.locked_until) - now).total_seconds() // 60) + 1)
        log_action(db, user.email, "LOGIN_BLOCKED", "Account locked", "Failed", ip=ip)
        db.commit()
        raise HTTPException(423, f"Too many failed attempts. Try again in {minutes} minute(s).")

    # 2) wrong email or password
    if not user or not verify_password(payload.password, user.password_hash):
        log_action(db, email, "LOGIN_FAILED", None, "Failed", ip=ip)
        if user and conf["lockout_enabled"]:
            window = timedelta(minutes=conf["lockout_window_minutes"])
            since = _aware(user.failed_login_since)
            if since is None or now - since > window:
                user.failed_login_count, user.failed_login_since = 1, now   # new counting window
            else:
                user.failed_login_count += 1
            if user.failed_login_count >= conf["lockout_max_attempts"]:
                minutes = conf["lockout_duration_minutes"]
                user.locked_until = now + timedelta(minutes=minutes)
                user.failed_login_count, user.failed_login_since = 0, None
                log_action(db, user.email, "LOGIN_LOCKED", f"Locked for {minutes} minute(s)", "Failed", ip=ip)
                db.commit()
                raise HTTPException(423, f"Too many failed attempts. Try again in {minutes} minute(s).")
        db.commit()
        raise HTTPException(401, "Wrong email or password")

    if not user.is_active:
        log_action(db, user.email, "LOGIN_BLOCKED", "Account suspended", "Failed", ip=ip)
        db.commit()
        raise HTTPException(403, "Account suspended. Contact the admin.")

    if user.totp_enabled:
        # password is right, the second step decides. Nothing is cleared or counted yet.
        log_action(db, user.email, "LOGIN_PASSWORD_OK", "2FA required", ip=ip)
        db.commit()
        return {"mfa_required": True, "mfa_token": create_mfa_token(user.id, user.token_version)}

    _clear_lock(user)  # a good login resets the counter
    user.last_login_at = now
    log_action(db, user.email, "LOGIN_SUCCESS", user.role, ip=ip)
    db.commit()
    return session_payload(user, request, db)


class MfaIn(BaseModel):
    mfa_token: str = Field(max_length=2000)
    code: str = Field(min_length=6, max_length=20)


@router.post("/login/2fa")
def login_2fa(payload: MfaIn, request: Request, db: Session = Depends(get_db)):
    """Second login step: the 6-digit code from the authenticator app, or a recovery code."""
    ip = client_ip(request)
    conf = cfg.get_all(db)
    now = datetime.now(timezone.utc)
    uid, version = decode_mfa_token(payload.mfa_token)
    user = db.get(User, uid)
    if not user or not user.is_active or not user.totp_enabled or (user.token_version or 0) != (version or 0):
        raise HTTPException(401, "Login expired. Please start again.")

    if conf["lockout_enabled"] and user.locked_until and _aware(user.locked_until) > now:
        minutes = max(1, int((_aware(user.locked_until) - now).total_seconds() // 60) + 1)
        raise HTTPException(423, f"Too many failed attempts. Try again in {minutes} minute(s).")
    wait = allow(f"mfa:{user.id}", 10, 300)
    if wait:
        raise HTTPException(429, f"Too many attempts. Try again in {wait}s.", headers={"Retry-After": str(wait)})

    if not check_second_factor(user, payload.code):
        log_action(db, user.email, "LOGIN_FAILED", "Wrong 2FA code", "Failed", ip=ip)
        if conf["lockout_enabled"]:              # wrong codes count like wrong passwords
            window = timedelta(minutes=conf["lockout_window_minutes"])
            since = _aware(user.failed_login_since)
            if since is None or now - since > window:
                user.failed_login_count, user.failed_login_since = 1, now
            else:
                user.failed_login_count += 1
            if user.failed_login_count >= conf["lockout_max_attempts"]:
                minutes = conf["lockout_duration_minutes"]
                user.locked_until = now + timedelta(minutes=minutes)
                user.failed_login_count, user.failed_login_since = 0, None
                log_action(db, user.email, "LOGIN_LOCKED", f"Locked for {minutes} minute(s)", "Failed", ip=ip)
                db.commit()
                raise HTTPException(423, f"Too many failed attempts. Try again in {minutes} minute(s).")
        db.commit()
        raise HTTPException(401, "Wrong code")

    _clear_lock(user)
    user.last_login_at = now
    log_action(db, user.email, "LOGIN_SUCCESS", f"{user.role} (2FA)", ip=ip)
    db.commit()
    return session_payload(user, request, db)


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return {"id": user.id, "email": user.email, "role": user.role}


@router.patch("/me")
def update_me(payload: EmailChangeIn, db: Session = Depends(get_db),
              user: User = Depends(get_current_user)):
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(401, "Wrong password")
    email = payload.email.lower()
    if email != user.email and db.query(User).filter(User.email == email).first():
        raise HTTPException(400, "Email already registered")
    user.email = email
    db.commit()
    db.refresh(user)
    return {"id": user.id, "email": user.email, "role": user.role}


@router.post("/change-password")
def change_password(payload: PasswordChangeIn, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    if not verify_password(payload.old_password, user.password_hash):
        raise HTTPException(401, "Current password is wrong")
    if payload.old_password == payload.new_password:
        raise HTTPException(400, "New password must be different")
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    return {"detail": "Password updated"}


@router.post("/forgot-password")
def forgot_password(payload: ForgotIn, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower()).first()
    if user:
        token = create_reset_token(user)
        link = f"{FRONTEND_URL}/reset-password?token={token}"
        send_email(
            user.email,
            "[APIWatch] Reset your password",
            f"Someone asked to reset your APIWatch password.\n\n"
            f"Open this link within 15 minutes:\n{link}\n\n"
            f"If this wasn't you, ignore this email. Your password stays the same.",
        )
    # same answer either way, so nobody can probe which emails exist
    return {"detail": "If that email is registered, a reset link has been sent."}


@router.post("/reset-password")
def reset_password(payload: ResetIn, db: Session = Depends(get_db)):
    user = verify_reset_token(payload.token, db)
    user.password_hash = hash_password(payload.new_password)
    user.token_version = (user.token_version or 0) + 1   # a reset also ends every old session
    _clear_lock(user)
    db.commit()
    return {"detail": "Password updated. You can log in now."}
