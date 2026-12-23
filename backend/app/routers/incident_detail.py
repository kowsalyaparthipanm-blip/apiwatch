"""Incident detail page: timeline, the owner's own updates, and the response times around it."""
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models import Incident, IncidentUpdate, MonitoredAPI, User
from ..ratelimit import allow

router = APIRouter(prefix="/alerts/incidents", tags=["incident-detail"])

MAX_UPDATES = 50
MAX_POINTS = 400
MARGIN = timedelta(minutes=30)

COUNT = text("SELECT COUNT(*) FROM check_results WHERE api_id = :id AND time BETWEEN :a AND :b")
SAMPLE = text("""
    SELECT time, response_time_ms, success, status_code FROM (
        SELECT time, response_time_ms, success, status_code,
               ROW_NUMBER() OVER (ORDER BY time) AS rn
        FROM check_results WHERE api_id = :id AND time BETWEEN :a AND :b
    ) t
    WHERE (rn - 1) % :step = 0
    ORDER BY time
""")


def _aware(dt):
    return dt if dt is None or dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _iso(dt):
    return _aware(dt).isoformat() if dt else None


def _visible(db: Session, incident_id: int, user: User) -> Incident:
    inc = db.get(Incident, incident_id)
    if not inc or (inc.user_id != user.id and user.role != "admin"):
        raise HTTPException(404, "Incident not found")      # someone else's looks like a missing one
    return inc


@router.get("/{incident_id}/detail")
def detail(incident_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    inc = _visible(db, incident_id, user)
    api = db.get(MonitoredAPI, inc.api_id)
    started, resolved = _aware(inc.started_at), _aware(inc.resolved_at)
    end = resolved or datetime.now(timezone.utc)

    updates = (db.query(IncidentUpdate).filter(IncidentUpdate.incident_id == inc.id)
               .order_by(IncidentUpdate.created_at, IncidentUpdate.id).all())
    timeline = [{"kind": "opened", "at": _iso(started), "text": inc.reason}]
    if inc.acknowledged_at:
        timeline.append({"kind": "acknowledged", "at": _iso(inc.acknowledged_at),
                         "text": "The team acknowledged this incident"})
    for u in updates:
        timeline.append({"kind": "update", "at": _iso(u.created_at), "text": u.message,
                         "id": u.id, "public": bool(u.is_public), "mine": u.user_id == user.id})
    if resolved:
        timeline.append({"kind": "resolved", "at": _iso(resolved), "text": "Back to healthy"})
    timeline.sort(key=lambda e: e["at"])

    a, b = started - MARGIN, end + MARGIN
    total = db.execute(COUNT, {"id": inc.api_id, "a": a, "b": b}).scalar() or 0
    step = max(1, -(-total // MAX_POINTS))                   # ceil, so at most MAX_POINTS rows
    checks = [{"time": _iso(r.time), "ms": r.response_time_ms, "ok": bool(r.success), "code": r.status_code}
              for r in db.execute(SAMPLE, {"id": inc.api_id, "a": a, "b": b, "step": step}).all()]

    return {
        "id": inc.id,
        "api_id": inc.api_id,
        "api_name": api.name if api else "(deleted API)",
        "reason": inc.reason,
        "status": inc.status,
        "started_at": _iso(started),
        "resolved_at": _iso(resolved),
        "duration_seconds": max(0, int((end - started).total_seconds())),
        "acknowledged": inc.acknowledged_at is not None,
        "timeline": timeline,
        "checks": checks,
        "sampled": step > 1,
        "can_update": True,
    }


class UpdateIn(BaseModel):
    model_config = {"extra": "forbid"}
    message: str = Field(min_length=1, max_length=500)
    public: bool = False


def _drop_cache(db: Session, owner_id: Optional[int]):
    """The public page caches for 30s. Show a new public update at once."""
    from .status_page import _cache
    owner = db.get(User, owner_id) if owner_id else None
    if owner and owner.status_slug:
        _cache.pop(owner.status_slug, None)


@router.post("/{incident_id}/updates", status_code=201)
def add_update(incident_id: int, payload: UpdateIn, db: Session = Depends(get_db),
               user: User = Depends(get_current_user)):
    inc = _visible(db, incident_id, user)
    message = payload.message.strip()
    if not message:
        raise HTTPException(400, "Write a message first")
    wait = allow(f"incupd:{user.id}", 20, 60)
    if wait:
        raise HTTPException(429, f"Too many updates. Try again in {wait}s.", headers={"Retry-After": str(wait)})
    if db.query(IncidentUpdate).filter(IncidentUpdate.incident_id == inc.id).count() >= MAX_UPDATES:
        raise HTTPException(400, f"An incident can have at most {MAX_UPDATES} updates")
    u = IncidentUpdate(incident_id=inc.id, user_id=user.id, message=message, is_public=payload.public)
    db.add(u)
    db.commit()
    db.refresh(u)
    if payload.public:
        _drop_cache(db, inc.user_id)
    return {"id": u.id, "kind": "update", "at": _iso(u.created_at), "text": u.message,
            "public": bool(u.is_public), "mine": True}


@router.delete("/{incident_id}/updates/{update_id}", status_code=204)
def delete_update(incident_id: int, update_id: int, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    inc = _visible(db, incident_id, user)
    u = db.get(IncidentUpdate, update_id)
    if not u or u.incident_id != inc.id or (u.user_id != user.id and user.role != "admin"):
        raise HTTPException(404, "Update not found")
    was_public = u.is_public
    db.delete(u)
    db.commit()
    if was_public:
        _drop_cache(db, inc.user_id)
