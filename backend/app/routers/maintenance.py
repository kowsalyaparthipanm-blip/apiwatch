"""Planned maintenance windows. Checks are paused for the covered APIs while a window is active."""
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..models import MaintenanceWindow, MonitoredAPI, User

router = APIRouter(prefix="/maintenance", tags=["maintenance"])

MAX_HOURS = 24 * 7          # one window may last at most 7 days
MAX_AHEAD_DAYS = 90
MAX_OPEN_WINDOWS = 50       # active or upcoming windows per user


class WindowIn(BaseModel):
    model_config = {"extra": "forbid"}
    api_id: Optional[int] = None          # null = all of my APIs
    starts_at: datetime
    ends_at: datetime
    note: Optional[str] = Field(default=None, max_length=200)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _out(w: MaintenanceWindow, api_name: Optional[str], now: datetime) -> dict:
    start, end = _aware(w.starts_at), _aware(w.ends_at)
    state = "active" if start <= now < end else ("upcoming" if start > now else "past")
    return {
        "id": w.id,
        "api_id": w.api_id,
        "api_name": api_name or "All my APIs",
        "starts_at": start.isoformat(),
        "ends_at": end.isoformat(),
        "note": w.note,
        "state": state,
    }


@router.get("")
def list_windows(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    rows = (db.query(MaintenanceWindow, MonitoredAPI.name)
            .outerjoin(MonitoredAPI, MonitoredAPI.id == MaintenanceWindow.api_id)
            .filter(MaintenanceWindow.user_id == user.id,
                    MaintenanceWindow.ends_at > now - timedelta(days=7))
            .order_by(MaintenanceWindow.starts_at.desc()).limit(100).all())
    return [_out(w, name, now) for w, name in rows]


@router.post("", status_code=201)
def create_window(payload: WindowIn, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    start, end = _aware(payload.starts_at), _aware(payload.ends_at)
    if end <= start:
        raise HTTPException(400, "The end time must be after the start time")
    if end - start > timedelta(hours=MAX_HOURS):
        raise HTTPException(400, "A maintenance window can last at most 7 days")
    if end <= now:
        raise HTTPException(400, "This window is already over")
    if start > now + timedelta(days=MAX_AHEAD_DAYS):
        raise HTTPException(400, "You can schedule at most 90 days ahead")

    api_name = None
    if payload.api_id is not None:
        api = db.get(MonitoredAPI, payload.api_id)
        if not api or api.user_id != user.id:      # someone else's API looks like a missing one
            raise HTTPException(404, "API not found")
        api_name = api.name
    open_count = (db.query(MaintenanceWindow)
                  .filter(MaintenanceWindow.user_id == user.id, MaintenanceWindow.ends_at > now).count())
    if open_count >= MAX_OPEN_WINDOWS:
        raise HTTPException(400, f"You already have {MAX_OPEN_WINDOWS} active or upcoming windows")

    w = MaintenanceWindow(user_id=user.id, api_id=payload.api_id, starts_at=start, ends_at=end,
                          note=(payload.note or "").strip() or None)
    db.add(w)
    log_action(db, user.email, "MAINTENANCE_SCHEDULED", api_name or "all APIs")
    db.commit()
    db.refresh(w)
    return _out(w, api_name, now)


@router.delete("/{window_id}", status_code=204)
def delete_window(window_id: int, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    """Deleting an active window ends it right away."""
    w = db.get(MaintenanceWindow, window_id)
    if not w or w.user_id != user.id:
        raise HTTPException(404, "Window not found")
    db.delete(w)
    db.commit()
