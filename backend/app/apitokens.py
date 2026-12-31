"""API tokens ("awk_...") for scripts and CI/CD.

A token is NOT a login JWT: it has its own prefix and its own check path. The login dependency
(get_current_user) rejects it, and the token dependency below rejects JWTs, so one can never stand in for the
other. Token management (create, list, revoke) is only reachable with a login JWT, so a token can never
create or revoke tokens, change the password, 2FA or webhooks, or delete the account.
"""
import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import List

from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from .audit import client_ip
from .database import get_db
from .models import ApiToken, User
from .ratelimit import allow

PREFIX = "awk_"
SCOPES = ("status:read", "maintenance:write", "monitors:write")
WRITE_SCOPES = {"maintenance:write", "monitors:write"}
MAX_TOKENS = 10                    # active (not revoked) tokens per user
MAX_EXPIRY_DAYS = 365
TOUCH_SECONDS = 60                 # last_used_at is written at most once a minute per token
READ_LIMIT = (120, 60)             # requests per window, per token
WRITE_LIMIT = (30, 60)


def new_token() -> str:
    return PREFIX + secrets.token_urlsafe(32)      # 32 random bytes


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def scope_list(row: ApiToken) -> List[str]:
    return [s for s in (row.scopes or "").split(",") if s]


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def state_of(row: ApiToken, now=None) -> str:
    now = now or datetime.now(timezone.utc)
    if row.revoked_at is not None:
        return "revoked"
    if row.expires_at is not None and _aware(row.expires_at) <= now:
        return "expired"
    return "active"


@dataclass
class TokenAuth:
    token: ApiToken
    user: User

    @property
    def label(self) -> str:
        return f"{self.token.name} (#{self.token.id})"     # for the audit log: never the token itself


def _reject(request: Request, status: int = 401, message: str = "Invalid or expired token"):
    """Wrong tokens all look the same. A flood of them gets rate limited."""
    wait = allow(f"tokfail:{client_ip(request) or '?'}", 30, 300) or allow("tokfail:all", 600, 60)
    if wait:
        raise HTTPException(429, detail={"message": "Too many requests", "retry_after": wait},
                            headers={"Retry-After": str(wait)})
    raise HTTPException(status, message)


def require_scope(scope: str):
    """FastAPI dependency: the request must carry a valid awk_ token that has this scope."""
    def dep(request: Request, db: Session = Depends(get_db)) -> TokenAuth:
        header = request.headers.get("authorization") or ""
        kind, _, value = header.partition(" ")
        value = value.strip()
        if kind.lower() != "bearer" or not value.startswith(PREFIX) or len(value) > 120:
            _reject(request)                       # missing, a login JWT, or junk
        row = db.query(ApiToken).filter(ApiToken.token_hash == hash_token(value)).first()
        now = datetime.now(timezone.utc)
        if row is None or state_of(row, now) != "active":
            _reject(request)
        user = db.get(User, row.user_id)
        if user is None or not user.is_active:
            _reject(request)
        if scope not in scope_list(row):
            raise HTTPException(403, f"This token does not have the '{scope}' scope")
        limit, window = WRITE_LIMIT if scope in WRITE_SCOPES else READ_LIMIT
        wait = allow(f"apitok:{row.id}:{'w' if scope in WRITE_SCOPES else 'r'}", limit, window)
        if wait:
            raise HTTPException(429, detail={"message": "Too many requests for this token", "retry_after": wait},
                                headers={"Retry-After": str(wait)})
        last = _aware(row.last_used_at)
        if last is None or (now - last).total_seconds() > TOUCH_SECONDS:
            row.last_used_at = now
            db.commit()
        return TokenAuth(row, user)
    return dep
