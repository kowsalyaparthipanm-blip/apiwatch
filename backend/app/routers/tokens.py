"""API tokens for CI/CD: management (login only) and the /v1 endpoints (token only)."""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..models import ApiToken, MaintenanceWindow, MonitoredAPI, User
from ..ratelimit import allow
from ..schemas import APICreate
from .apis import create_api
from .maintenance import WindowIn, create_window

PREFIX = "awk_"
MAX_TOKENS = 10
Scope = Literal["status:read", "maintenance:write", "monitors:write"]

manage = APIRouter(prefix="/me/tokens", tags=["api tokens"])
v1 = APIRouter(prefix="/v1", tags=["token api"])
_bearer = HTTPBearer(auto_error=False)


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def _limit(key: str, count: int, window: int):
    wait = allow(key, count, window)
    if wait:
        raise HTTPException(429, detail={"message": f"Too many requests. Try again in {wait}s.", "retry_after": wait},
                            headers={"Retry-After": str(wait)})


def _out(t: ApiToken) -> dict:
    return {"id": t.id, "name": t.name, "prefix": t.prefix, "scopes": t.scopes.split(","),
            "expires_at": t.expires_at, "last_used_at": t.last_used_at, "created_at": t.created_at}


class TokenIn(BaseModel):
    model_config = {"extra": "forbid"}
    name: str = Field(min_length=1, max_length=50)
    scopes: List[Scope] = Field(min_length=1, max_length=3)
    expires_days: Optional[int] = Field(default=None, ge=1, le=365)


@manage.get("")
def list_tokens(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return [_out(t) for t in db.query(ApiToken).filter(ApiToken.user_id == user.id).order_by(ApiToken.id.desc())]


@manage.post("", status_code=201)
def create_token(payload: TokenIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _limit(f"tokmake:{user.id}", 10, 3600)
    if db.query(ApiToken).filter(ApiToken.user_id == user.id).count() >= MAX_TOKENS:
        raise HTTPException(400, f"You can have at most {MAX_TOKENS} tokens. Revoke one first.")
    raw = PREFIX + secrets.token_urlsafe(32)
    days = payload.expires_days
    t = ApiToken(user_id=user.id, name=payload.name.strip() or "token", prefix=raw[:8], token_hash=_hash(raw),
                 scopes=",".join(sorted(set(payload.scopes))),
                 expires_at=datetime.now(timezone.utc) + timedelta(days=days) if days else None)
    db.add(t)
    log_action(db, user.email, "API_TOKEN_CREATED", f"{t.name} ({t.prefix}) {t.scopes}")
    db.commit()
    db.refresh(t)
    return {**_out(t), "token": raw}          # the only time the full token leaves the server


@manage.delete("/{token_id}", status_code=204)
def revoke_token(token_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    t = db.get(ApiToken, token_id)
    if not t or t.user_id != user.id:
        raise HTTPException(404, "Token not found")
    log_action(db, user.email, "API_TOKEN_REVOKED", f"{t.name} ({t.prefix})")
    db.delete(t)
    db.commit()


def need(scope: str):
    """Authenticates an awk_ token and checks its scope. Login JWTs are refused here."""
    def dep(request: Request, creds: HTTPAuthorizationCredentials = Depends(_bearer),
            db: Session = Depends(get_db)) -> User:
        _limit(f"tokip:{request.client.host if request.client else '?'}", 120, 60)
        raw = creds.credentials if creds else ""
        t = (db.query(ApiToken).filter(ApiToken.token_hash == _hash(raw)).first()
             if raw.startswith(PREFIX) and len(raw) < 100 else None)
        now = datetime.now(timezone.utc)
        user = db.get(User, t.user_id) if t else None
        if not t or (t.expires_at and t.expires_at <= now) or not user or not user.is_active:
            raise HTTPException(401, "Invalid or expired API token")
        _limit(f"tok:{t.id}", 60, 60)
        if scope not in t.scopes.split(","):
            raise HTTPException(403, f"This token needs the {scope} scope")
        t.last_used_at = now
        if scope.endswith(":write"):
            log_action(db, user.email, "API_TOKEN_USED",
                       f"{t.name} ({t.prefix}) {request.method} {request.url.path}"[:200])
        db.commit()
        return user
    return dep


def _monitor(a: MonitoredAPI) -> dict:
    # no URL, headers or keywords: status only
    return {"id": a.id, "name": a.name, "type": a.check_type or "http", "active": a.is_active}


@v1.get("/monitors")
def monitors(db: Session = Depends(get_db), user: User = Depends(need("status:read"))):
    from ..models import Incident
    mine = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).order_by(MonitoredAPI.id).all()
    down = {i for (i,) in db.query(Incident.api_id).filter(Incident.api_id.in_([a.id for a in mine]),
                                                           Incident.resolved_at.is_(None))}
    return [{**_monitor(a), "open_incident": a.id in down} for a in mine]


@v1.post("/monitors", status_code=201)
def add_monitor(payload: APICreate, db: Session = Depends(get_db), user: User = Depends(need("monitors:write"))):
    return _monitor(create_api(payload, db, user))


class DeployWindow(BaseModel):
    model_config = {"extra": "forbid"}
    api_id: Optional[int] = None
    minutes: int = Field(default=30, ge=1, le=24 * 60)
    note: Optional[str] = Field(default=None, max_length=200)


@v1.post("/maintenance", status_code=201)
def start_window(payload: DeployWindow, db: Session = Depends(get_db),
                 user: User = Depends(need("maintenance:write"))):
    now = datetime.now(timezone.utc)
    return create_window(WindowIn(api_id=payload.api_id, starts_at=now, note=payload.note,
                                  ends_at=now + timedelta(minutes=payload.minutes)), db, user)


@v1.post("/maintenance/{window_id}/end")
def end_window(window_id: int, db: Session = Depends(get_db),
               user: User = Depends(need("maintenance:write"))):
    w = db.get(MaintenanceWindow, window_id)
    if not w or w.user_id != user.id:
        raise HTTPException(404, "Window not found")
    now = datetime.now(timezone.utc)
    if w.starts_at > now or w.ends_at <= now:
        raise HTTPException(409, "This window is not active")
    w.ends_at = now                      # kept, so history and SLA still see it
    db.commit()
    return {"id": w.id, "ended_at": now}
