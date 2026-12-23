"""Recurring maintenance (for example every Sunday 02:00 to 03:00 in your time zone)."""
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..maint import invalidate_schedules, next_start, occurrence_end
from ..models import MaintenanceSchedule, MonitoredAPI, User
from ..quiet import valid_tz

router = APIRouter(prefix="/maintenance-schedules", tags=["maintenance"])

MAX_SCHEDULES = 20
DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


class ScheduleIn(BaseModel):
    model_config = {"extra": "forbid"}
    api_id: Optional[int] = None                       # null = all of my APIs
    days: List[int] = Field(min_length=1, max_length=7)   # 0 = Monday ... 6 = Sunday
    start_minute: int = Field(ge=0, le=1439)           # minutes after local midnight
    duration_minutes: int = Field(ge=5, le=1440)
    tz: Optional[str] = Field(default=None, max_length=64)
    note: Optional[str] = Field(default=None, max_length=200)

    @field_validator("days")
    @classmethod
    def _days(cls, v):
        if any((not isinstance(d, int)) or d < 0 or d > 6 for d in v):
            raise ValueError("Days must be numbers from 0 (Monday) to 6 (Sunday)")
        return sorted(set(v))


def _mask(days: List[int]) -> int:
    m = 0
    for d in days:
        m |= 1 << d
    return m


def _days(mask: int) -> List[int]:
    return [d for d in range(7) if (mask >> d) & 1]


def _out(s: MaintenanceSchedule, api_name: Optional[str], now: datetime) -> dict:
    nxt = next_start(s, now) if s.is_active else None
    end = occurrence_end(s, now) if s.is_active else None
    return {
        "id": s.id,
        "api_id": s.api_id,
        "api_name": api_name or "All my APIs",
        "days": _days(s.days_mask),
        "days_label": ", ".join(DAY_NAMES[d] for d in _days(s.days_mask)),
        "start_minute": s.start_minute,
        "duration_minutes": s.duration_minutes,
        "tz": s.tz,
        "note": s.note,
        "is_active": s.is_active,
        "running": end is not None,
        "running_until": end.isoformat() if end else None,
        "next_start": nxt.isoformat() if nxt else None,
    }


def _own(db: Session, schedule_id: int, user: User) -> MaintenanceSchedule:
    s = db.get(MaintenanceSchedule, schedule_id)
    if not s or s.user_id != user.id:                 # somebody else's schedule looks like a missing one
        raise HTTPException(404, "Schedule not found")
    return s


@router.get("")
def list_schedules(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    rows = (db.query(MaintenanceSchedule, MonitoredAPI.name)
            .outerjoin(MonitoredAPI, MonitoredAPI.id == MaintenanceSchedule.api_id)
            .filter(MaintenanceSchedule.user_id == user.id)
            .order_by(MaintenanceSchedule.id).all())
    return [_out(s, name, now) for s, name in rows]


@router.post("", status_code=201)
def create_schedule(payload: ScheduleIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    tz = (payload.tz or user.tz or "UTC").strip()
    if not valid_tz(tz):
        raise HTTPException(422, "Unknown time zone")
    api_name = None
    if payload.api_id is not None:
        api = db.get(MonitoredAPI, payload.api_id)
        if not api or api.user_id != user.id:
            raise HTTPException(404, "API not found")
        api_name = api.name
    if db.query(MaintenanceSchedule).filter(MaintenanceSchedule.user_id == user.id).count() >= MAX_SCHEDULES:
        raise HTTPException(400, f"You can have at most {MAX_SCHEDULES} recurring schedules")
    s = MaintenanceSchedule(user_id=user.id, api_id=payload.api_id, days_mask=_mask(payload.days),
                            start_minute=payload.start_minute, duration_minutes=payload.duration_minutes,
                            tz=tz, note=(payload.note or "").strip() or None)
    db.add(s)
    log_action(db, user.email, "MAINTENANCE_SCHEDULE_CREATED", api_name or "all APIs")
    db.commit()
    db.refresh(s)
    invalidate_schedules()
    return _out(s, api_name, datetime.now(timezone.utc))


@router.patch("/{schedule_id}/toggle")
def toggle_schedule(schedule_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = _own(db, schedule_id, user)
    s.is_active = not s.is_active
    db.commit()
    db.refresh(s)
    invalidate_schedules()
    name = db.get(MonitoredAPI, s.api_id).name if s.api_id else None
    return _out(s, name, datetime.now(timezone.utc))


@router.delete("/{schedule_id}", status_code=204)
def delete_schedule(schedule_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = _own(db, schedule_id, user)
    db.delete(s)
    log_action(db, user.email, "MAINTENANCE_SCHEDULE_DELETED", f"#{schedule_id}")
    db.commit()
    invalidate_schedules()
