"""Which APIs are inside a maintenance window right now."""
from datetime import datetime, timezone
from typing import Optional, Set, Tuple

from sqlalchemy.orm import Session

from .models import MaintenanceWindow, MonitoredAPI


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
    return _aware(q[0]) if q else None
