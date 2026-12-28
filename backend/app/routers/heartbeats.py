"""Heartbeat monitors: create/manage (logged in, owner only) and the public ping endpoint /hb/{token}."""
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..alert_engine import evaluate_rules
from ..audit import client_ip, log_action
from ..auth import get_current_user
from ..database import SessionLocal, get_db
from ..heartbeat import (DEFAULT_GRACE, HB_URL, MAX_GRACE, MAX_INTERVAL, MIN_INTERVAL, arm, get_token,
                         is_heartbeat, parse_duration, record_ping, set_token, token_hash)
from ..models import AlertRule, MonitoredAPI, User
from ..ratelimit import allow
from ..schemas import APIOut

router = APIRouter(prefix="/heartbeats", tags=["heartbeats"])
ping_router = APIRouter(tags=["heartbeat-ping"])


def _limited(wait: int, message: str = "Too many requests"):
    return HTTPException(429, detail={"message": message, "retry_after": wait}, headers={"Retry-After": str(wait)})


class HeartbeatCreate(BaseModel):
    model_config = {"extra": "forbid"}
    name: str = Field(min_length=1, max_length=100)
    interval_seconds: int = Field(3600, ge=MIN_INTERVAL, le=MAX_INTERVAL)   # how often the job should ping
    grace_seconds: int = Field(DEFAULT_GRACE, ge=0, le=MAX_GRACE)           # extra wait before it counts as missed
    group_name: Optional[str] = Field(default=None, max_length=50)


class HeartbeatUpdate(BaseModel):
    model_config = {"extra": "forbid"}
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    interval_seconds: Optional[int] = Field(default=None, ge=MIN_INTERVAL, le=MAX_INTERVAL)
    grace_seconds: Optional[int] = Field(default=None, ge=0, le=MAX_GRACE)
    is_active: Optional[bool] = None


def _mine(db: Session, api_id: int, user: User) -> MonitoredAPI:
    """Owner only. The token is a secret, so even the admin gets 404 for somebody else's heartbeat."""
    api = db.get(MonitoredAPI, api_id)
    if not api or api.user_id != user.id or not is_heartbeat(api):
        raise HTTPException(404, "Heartbeat not found")
    return api


def _path(api: MonitoredAPI) -> str:
    return f"/hb/{get_token(api)}"


@router.post("", status_code=201)
def create_heartbeat(payload: HeartbeatCreate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.role != "admin":
        used = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).count()
        if used >= user.api_quota:
            raise HTTPException(403, f"API limit reached ({user.api_quota}). Contact the admin to raise it.")
    wait = allow(f"hbcreate:{user.id}", 20, 3600)
    if wait:
        raise _limited(wait, f"Too many new heartbeats. Try again in {wait}s.")
    api = MonitoredAPI(name=payload.name.strip(), url=HB_URL, method="GET", headers={}, check_type="heartbeat",
                       interval_seconds=payload.interval_seconds, grace_seconds=payload.grace_seconds,
                       group_name=(payload.group_name or "").strip() or None, user_id=user.id)
    set_token(api)
    arm(api, datetime.now(timezone.utc))
    db.add(api)
    db.flush()
    # alerts work out of the box: one missed ping opens an incident (the user can change the rule later)
    db.add(AlertRule(api_id=api.id, user_id=user.id, rule_type="down", consecutive=1,
                     email_enabled=True, webhook_enabled=True))
    log_action(db, user.email, "HEARTBEAT_CREATED", api.name)
    db.commit()
    db.refresh(api)
    return {"api": APIOut.model_validate(api).model_dump(mode="json"), "path": _path(api)}


@router.get("/{api_id}/token")
def show_token(api_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """The ping path, for the owner only."""
    api = _mine(db, api_id, user)
    path = _path(api)
    return {"path": path}


@router.post("/{api_id}/rotate")
def rotate_token(api_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """New secret URL. The old one stops working at once."""
    api = _mine(db, api_id, user)
    wait = allow(f"hbrotate:{user.id}", 10, 3600)
    if wait:
        raise _limited(wait, f"Too many rotations. Try again in {wait}s.")
    set_token(api)
    log_action(db, user.email, "HEARTBEAT_TOKEN_ROTATED", api.name)
    db.commit()
    return {"path": _path(api)}


@router.patch("/{api_id}", response_model=APIOut)
def update_heartbeat(api_id: int, payload: HeartbeatUpdate, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)):
    api = _mine(db, api_id, user)
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(400, "Nothing to change")
    for key, value in data.items():
        setattr(api, key, value.strip() if key == "name" else value)
    arm(api, datetime.now(timezone.utc))          # new timing: the deadline starts fresh
    if set(data) == {"is_active"}:
        action = "HEARTBEAT_RESUMED" if api.is_active else "HEARTBEAT_PAUSED"
    else:
        action = "HEARTBEAT_UPDATED"
    log_action(db, user.email, action, api.name)
    db.commit()
    db.refresh(api)
    return api


def _evaluate_later(api_id: int):
    """Runs after the ping response was sent, with its own database session."""
    db = SessionLocal()
    try:
        api = db.get(MonitoredAPI, api_id)
        if api is not None:
            evaluate_rules(db, api)
    except Exception:
        db.rollback()
    finally:
        db.close()


def _text(code: int, body: str, headers=None):
    return PlainTextResponse(body, status_code=code, headers={"Cache-Control": "no-store", **(headers or {})})


@ping_router.api_route("/hb/{token}", methods=["GET", "POST", "HEAD"], include_in_schema=True)
def ping(token: str, request: Request, background: BackgroundTasks, status: str = "ok",
         duration_ms: Optional[str] = None, db: Session = Depends(get_db)):
    """Public. The 128-bit token is the credential. Answers with a few bytes and never reads a request body.
    Optional: ?status=fail (the job failed) and ?duration_ms=1234 (how long it ran)."""
    ip = client_ip(request) or "?"
    wait = allow(f"hbip:{ip}", 120, 60)
    if wait:
        return _text(429, "Too many requests", {"Retry-After": str(wait)})
    api = None
    if 16 <= len(token) <= 64:
        api = db.query(MonitoredAPI).filter(MonitoredAPI.hb_token_hash == token_hash(token),
                                            MonitoredAPI.check_type == "heartbeat").first()
    if api is None:
        # guessing is hopeless with 128 bits, but a flood of wrong tokens still gets a global cap
        wait = allow("hbmiss:all", 600, 60)
        return _text(429, "Too many requests", {"Retry-After": str(wait)}) if wait else _text(404, "Not found")
    wait = allow(f"hbtok:{api.id}", 30, 60)
    if wait:
        return _text(429, "Too many requests", {"Retry-After": str(wait)})
    if status not in ("ok", "fail"):
        return _text(400, "Bad request")
    ok = status == "ok"
    result = record_ping(db, api, ok, parse_duration(duration_ms))
    db.commit()
    if result is not None:
        background.add_task(_evaluate_later, api.id)
    return _text(200, "OK")
