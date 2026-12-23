"""Which APIs are inside a maintenance window right now."""
import threading
import time
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from typing import List, NamedTuple, Optional, Set, Tuple
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from .models import MaintenanceSchedule, MaintenanceWindow, MonitoredAPI

# ---------------------------------------------------------------------------
# Recurring schedules. The active ones are cached for a few seconds, so the checker (which asks
# "who is in maintenance now" every tick) and the status page do not hit the database each time.
# Creating, changing or deleting a schedule calls invalidate_schedules().
# ---------------------------------------------------------------------------
CACHE_SECONDS = 20


class Sched(NamedTuple):
    id: int
    user_id: int
    api_id: Optional[int]
    days_mask: int
    start_minute: int
    duration_minutes: int
    tz: str


_cache_lock = threading.Lock()
_cache = {"at": 0.0, "rows": []}


def invalidate_schedules():
    with _cache_lock:
        _cache["at"] = 0.0


def _schedules(db: Session) -> List[Sched]:
    with _cache_lock:
        if time.monotonic() - _cache["at"] < CACHE_SECONDS:
            return _cache["rows"]
    rows = [Sched(s.id, s.user_id, s.api_id, s.days_mask, s.start_minute, s.duration_minutes, s.tz or "UTC")
            for s in db.query(MaintenanceSchedule).filter(MaintenanceSchedule.is_active.is_(True)).all()]
    with _cache_lock:
        _cache["rows"], _cache["at"] = rows, time.monotonic()
    return rows


@lru_cache(maxsize=256)
def _zone(name: str):
    try:
        return ZoneInfo(name)
    except Exception:
        return timezone.utc


def occurrence_end(s, now: datetime) -> Optional[datetime]:
    """End time (UTC) of the occurrence of schedule `s` that is running at `now`, else None.
    A run that began yesterday evening can still be going, so today and yesterday are checked."""
    tz = _zone(s.tz)
    local_today = now.astimezone(tz).date()
    for back in (0, 1):
        day = local_today - timedelta(days=back)
        if not (s.days_mask >> day.weekday()) & 1:
            continue
        start = datetime(day.year, day.month, day.day, s.start_minute // 60, s.start_minute % 60,
                         tzinfo=tz).astimezone(timezone.utc)
        end = start + timedelta(minutes=s.duration_minutes)
        if start <= now < end:
            return end
    return None


def next_start(s, now: datetime) -> Optional[datetime]:
    """Start (UTC) of the next occurrence after `now` (within the next 8 days)."""
    tz = _zone(s.tz)
    local_today = now.astimezone(tz).date()
    for ahead in range(0, 9):
        day = local_today + timedelta(days=ahead)
        if not (s.days_mask >> day.weekday()) & 1:
            continue
        start = datetime(day.year, day.month, day.day, s.start_minute // 60, s.start_minute % 60,
                         tzinfo=tz).astimezone(timezone.utc)
        if start > now:
            return start
    return None


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def active_scope(db: Session, now: Optional[datetime] = None) -> Tuple[Set[int], Set[int]]:
    """Returns (api_ids, user_ids). A user id means every API of that user is in maintenance."""
    now = now or datetime.now(timezone.utc)
    rows = (db.query(MaintenanceWindow.api_id, MaintenanceWindow.user_id)
            .filter(MaintenanceWindow.starts_at <= now, MaintenanceWindow.ends_at > now).all())
    api_ids = {r.api_id for r in rows if r.api_id is not None}
    user_ids = {r.user_id for r in rows if r.api_id is None}
    for s in _schedules(db):                     # recurring schedules running right now
        if occurrence_end(s, now) is not None:
            if s.api_id is not None:
                api_ids.add(s.api_id)
            else:
                user_ids.add(s.user_id)
    return api_ids, user_ids


def in_maintenance(api: MonitoredAPI, scope: Tuple[Set[int], Set[int]]) -> bool:
    api_ids, user_ids = scope
    return api.id in api_ids or (api.user_id is not None and api.user_id in user_ids)


def active_until(db: Session, api: MonitoredAPI, now: Optional[datetime] = None):
    """End time of the latest active window that covers this API, or None."""
    now = now or datetime.now(timezone.utc)
    q = db.query(MaintenanceWindow.ends_at).filter(
        MaintenanceWindow.starts_at <= now, MaintenanceWindow.ends_at > now,
        ((MaintenanceWindow.api_id == api.id) |
         ((MaintenanceWindow.api_id.is_(None)) & (MaintenanceWindow.user_id == api.user_id))),
    ).order_by(MaintenanceWindow.ends_at.desc()).first()
    end = _aware(q[0]) if q else None
    for s in _schedules(db):
        if s.user_id != api.user_id or (s.api_id is not None and s.api_id != api.id):
            continue
        e = occurrence_end(s, now)
        if e is not None and (end is None or e > end):
            end = e
    return end
