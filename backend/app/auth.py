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


def create_token(user_id: int, version: int = 0) -> str:
    payload = {
        "sub": str(user_id),
        "tv": version or 0,   # must match users.token_version, else the session was revoked
        "exp": datetime.now(timezone.utc) + timedelta(hours=TOKEN_HOURS),
    }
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
