import os
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session

from .database import get_db
from .models import User

SECRET_KEY = os.getenv("SECRET_KEY", "dev-secret-change-me")
ALGORITHM = "HS256"
TOKEN_HOURS = 24
RESET_MINUTES = 15

bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, hashed: str) -> bool:
    return bcrypt.checkpw(password.encode(), hashed.encode())


def create_token(user_id: int, version: int = 0, sid: str | None = None) -> str:
    payload = {
        "sub": str(user_id),
        "tv": version or 0,   # must match users.token_version, else the session was revoked
        "exp": datetime.now(timezone.utc) + timedelta(hours=TOKEN_HOURS),
    }
    if sid:
        payload["sid"] = sid  # points at a user_sessions row; revoking that row ends this token
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def get_current_user(
    creds: HTTPAuthorizationCredentials = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if not creds:
        raise HTTPException(401, "Not authenticated")
    try:
        payload = jwt.decode(creds.credentials, SECRET_KEY, algorithms=[ALGORITHM])
        if payload.get("purpose"):  # reset tokens must not work as login tokens
            raise jwt.PyJWTError()
        user = db.get(User, int(payload["sub"]))
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(401, "Invalid or expired token")
    if not user:
        raise HTTPException(401, "User not found")
    if not user.is_active:
        raise HTTPException(401, "Account suspended")
    if payload.get("tv", 0) != (user.token_version or 0):
        raise HTTPException(401, "Session ended. Please log in again.")
    sid = payload.get("sid")
    if sid:  # tokens issued before sessions existed have no sid and stay valid until they expire
        from .usersessions import check_session
        if check_session(db, user, str(sid)) is None:
            raise HTTPException(401, "Session ended. Please log in again.")
        user.current_sid = str(sid)
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "Admin access required")
    return user


def create_reset_token(user: User) -> str:
    payload = {
        "sub": str(user.id),
        "purpose": "reset",
        # changes once the password changes => the link becomes one-time use
        "fp": user.password_hash[-10:],
        "exp": datetime.now(timezone.utc) + timedelta(minutes=RESET_MINUTES),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def verify_reset_token(token: str, db: Session) -> User:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        if payload.get("purpose") != "reset":
            raise ValueError
        user = db.get(User, int(payload["sub"]))
        if not user or user.password_hash[-10:] != payload.get("fp"):
            raise ValueError
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(400, "Reset link is invalid or has expired")
    return user


MFA_MINUTES = 5


def create_mfa_token(user_id: int, version: int = 0) -> str:
    """Proof that the password was right, valid only for the 2FA step. It is signed with a
    different key, so it can never be used as a normal login token."""
    payload = {
        "sub": str(user_id),
        "tv": version or 0,
        "mfa": True,
        "exp": datetime.now(timezone.utc) + timedelta(minutes=MFA_MINUTES),
    }
    return jwt.encode(payload, SECRET_KEY + ":mfa", algorithm=ALGORITHM)


def decode_mfa_token(token: str):
    try:
        data = jwt.decode(token, SECRET_KEY + ":mfa", algorithms=[ALGORITHM])
        return int(data["sub"]), data.get("tv", 0)
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(401, "Login expired. Please start again.")
