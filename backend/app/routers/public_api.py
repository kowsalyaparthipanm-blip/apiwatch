"""The token API for scripts and CI/CD. Every route needs an "awk_" token with the right scope.
Answers only carry what a script needs: no URLs, headers, emails or internal secrets."""
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, HttpUrl
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..apitokens import TokenAuth, require_scope
from ..audit import log_action
from ..database import get_db
from ..maint import active_scope, in_maintenance
from ..models import MaintenanceWindow, MonitoredAPI
from ..schemas import APICreate
from .apis import create_api
from .maintenance import MAX_OPEN_WINDOWS

router = APIRouter(prefix="/v1", tags=["token-api"])

MAX_MINUTES = 24 * 60


def _status_rows(db: Session, apis):
    """One status entry per monitor, computed with two queries."""
    now = datetime.now(timezone.utc)
    ids = [a.id for a in apis]
    latest, agg = {}, {}
    if ids:
        for api_id, ts, success in db.execute(text(
                "SELECT DISTINCT ON (api_id) api_id, time, success FROM check_results "
                "WHERE api_id = ANY(:ids) AND time > :since ORDER BY api_id, time DESC"),
                {"ids": ids, "since": now - timedelta(days=7)}).all():
            latest[api_id] = (ts, success)
        for api_id, total, ok, avg in db.execute(text(
                "SELECT api_id, COUNT(*), COUNT(*) FILTER (WHERE success), AVG(response_time_ms) FROM check_results "
                "WHERE api_id = ANY(:ids) AND time > :since GROUP BY api_id"),
                {"ids": ids, "since": now - timedelta(hours=24)}).all():
            agg[api_id] = (total, ok, avg)
    scope = active_scope(db, now)
    out = []
    for a in apis:
        ts, success = latest.get(a.id, (None, None))
        if not a.is_active:
            state = "paused"
        elif in_maintenance(a, scope):
            state = "maintenance"
        elif success is None:
            state = "unknown"
        else:
            state = "up" if success else "down"
        total, ok, avg = agg.get(a.id, (0, 0, None))
        out.append({
            "id": a.id, "name": a.name, "type": a.check_type or "http", "status": state,
            "last_check_at": ts.isoformat() if ts else None,
            "uptime_24h_percent": round(ok / total * 100, 2) if total else None,
            "avg_ms_24h": round(avg, 1) if avg is not None else None,
        })
    return out


@router.get("/status")
def status_all(auth: TokenAuth = Depends(require_scope("status:read")), db: Session = Depends(get_db)):
    apis = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == auth.user.id).order_by(MonitoredAPI.id).limit(500).all()
    return {"monitors": _status_rows(db, apis)}


@router.get("/status/{api_id}")
def status_one(api_id: int, auth: TokenAuth = Depends(require_scope("status:read")), db: Session = Depends(get_db)):
    api = db.get(MonitoredAPI, api_id)
    if not api or api.user_id != auth.user.id:           # someone else's monitor looks like a missing one
        raise HTTPException(404, "Monitor not found")
    return _status_rows(db, [api])[0]


class MaintenanceStart(BaseModel):
    model_config = {"extra": "forbid"}
    api_id: Optional[int] = None                         # null = all of my monitors
    minutes: int = Field(ge=1, le=MAX_MINUTES)
    note: Optional[str] = Field(default=None, max_length=200)


@router.post("/maintenance", status_code=201)
def start_maintenance(payload: MaintenanceStart, auth: TokenAuth = Depends(require_scope("maintenance:write")),
                      db: Session = Depends(get_db)):
    """Starts a maintenance window now (checks pause, nothing alerts). End it with POST /v1/maintenance/{id}/end."""
    user = auth.user
    now = datetime.now(timezone.utc)
    api_name = None
    if payload.api_id is not None:
        api = db.get(MonitoredAPI, payload.api_id)
        if not api or api.user_id != user.id:
            raise HTTPException(404, "Monitor not found")
        api_name = api.name
    open_count = db.query(MaintenanceWindow).filter(MaintenanceWindow.user_id == user.id,
                                                    MaintenanceWindow.ends_at > now).count()
    if open_count >= MAX_OPEN_WINDOWS:
        raise HTTPException(400, f"You already have {MAX_OPEN_WINDOWS} active or upcoming windows")
    w = MaintenanceWindow(user_id=user.id, api_id=payload.api_id, starts_at=now,
                          ends_at=now + timedelta(minutes=payload.minutes),
                          note=(payload.note or "").strip() or None)
    db.add(w)
    log_action(db, user.email, "TOKEN_MAINTENANCE_STARTED", f"{auth.label} -> {api_name or 'all monitors'}")
    db.commit()
    db.refresh(w)
    return {"id": w.id, "api_id": w.api_id, "starts_at": w.starts_at.isoformat(), "ends_at": w.ends_at.isoformat()}


@router.post("/maintenance/{window_id}/end")
def end_maintenance(window_id: int, auth: TokenAuth = Depends(require_scope("maintenance:write")),
                    db: Session = Depends(get_db)):
    """Ends a window now. Safe to call twice (a deploy script can call it from a cleanup step)."""
    w = db.get(MaintenanceWindow, window_id)
    if not w or w.user_id != auth.user.id:
        raise HTTPException(404, "Maintenance window not found")
    now = datetime.now(timezone.utc)
    starts = w.starts_at if w.starts_at.tzinfo else w.starts_at.replace(tzinfo=timezone.utc)
    ends = w.ends_at if w.ends_at.tzinfo else w.ends_at.replace(tzinfo=timezone.utc)
    if ends <= now:
        return {"id": w.id, "state": "past"}
    if starts > now:                                      # not started yet: just cancel it
        db.delete(w)
        state = "cancelled"
    else:
        w.ends_at = now                                   # keeps the history for the roll-ups
        state = "ended"
    log_action(db, auth.user.email, "TOKEN_MAINTENANCE_ENDED", f"{auth.label} -> window #{window_id}")
    db.commit()
    return {"id": window_id, "state": state}


class MonitorCreate(BaseModel):
    model_config = {"extra": "forbid"}
    name: str = Field(min_length=1, max_length=100)
    url: HttpUrl
    method: Literal["GET", "HEAD"] = "GET"
    interval_seconds: int = Field(default=60, ge=30, le=86400)
    group_name: Optional[str] = Field(default=None, max_length=40)


@router.post("/monitors", status_code=201)
def add_monitor(payload: MonitorCreate, auth: TokenAuth = Depends(require_scope("monitors:write")),
                db: Session = Depends(get_db)):
    """Adds an HTTP monitor. Same rules as the website: quota and the private-address guard apply."""
    api = create_api(APICreate(name=payload.name.strip(), url=payload.url, method=payload.method,
                               interval_seconds=payload.interval_seconds, group_name=payload.group_name),
                     db, auth.user)
    log_action(db, auth.user.email, "TOKEN_MONITOR_CREATED", f"{auth.label} -> {api.name}")
    db.commit()
    return {"id": api.id, "name": api.name, "type": "http", "interval_seconds": api.interval_seconds}
