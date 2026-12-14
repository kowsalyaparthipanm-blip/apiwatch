from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from .. import settings_store as cfg
from ..audit import log_action
from ..auth import get_current_user, require_admin
from ..database import get_db
from ..models import Announcement, User

# ---------------- everyone (signed in) ----------------
router = APIRouter(prefix="/announcements", tags=["announcements"])


def _out(a: Announcement) -> dict:
    return {
        "id": a.id,
        "message": a.message,
        "level": a.level,
        "is_active": a.is_active,
        "created_by": a.created_by,
        "created_at": a.created_at.isoformat() if a.created_at else None,
        "expires_at": a.expires_at.isoformat() if a.expires_at else None,
    }


@router.get("/active")
def active(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    rows = (db.query(Announcement)
            .filter(Announcement.is_active.is_(True),
                    or_(Announcement.expires_at.is_(None), Announcement.expires_at > now))
            .order_by(Announcement.id.desc()).limit(5).all())
    out = [_out(a) for a in rows]
    if cfg.get(db, "maintenance_enabled"):
        # shown automatically while maintenance mode is on; "sticky" = users cannot dismiss it
        out.insert(0, {
            "id": "maintenance",
            "message": "Maintenance mode is on. Monitoring is paused, so no checks run and no alerts are sent.",
            "level": "warning", "is_active": True, "sticky": True,
            "created_by": "system", "created_at": None, "expires_at": None,
        })
    return out


# ---------------- admin ----------------
admin_router = APIRouter(prefix="/admin/announcements", tags=["admin"])


class AnnouncementIn(BaseModel):
    message: str = Field(min_length=1, max_length=500)
    level: Literal["info", "warning", "critical"] = "info"
    # None = stays until the admin removes it
    expires_in_hours: Optional[int] = Field(default=None, ge=1, le=24 * 90)


class AnnouncementPatch(BaseModel):
    is_active: bool


@admin_router.get("")
def list_all(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    rows = db.query(Announcement).order_by(Announcement.id.desc()).limit(100).all()
    return [_out(a) for a in rows]


@admin_router.post("", status_code=201)
def create(payload: AnnouncementIn, db: Session = Depends(get_db),
           admin: User = Depends(require_admin)):
    message = payload.message.strip()
    if not message:
        raise HTTPException(422, "Message cannot be empty")
    expires = (datetime.now(timezone.utc) + timedelta(hours=payload.expires_in_hours)
               if payload.expires_in_hours else None)
    a = Announcement(message=message, level=payload.level,
                     created_by=admin.email, expires_at=expires)
    db.add(a)
    log_action(db, admin.email, "ANNOUNCEMENT_CREATED", message[:60])
    db.commit()
    db.refresh(a)
    return _out(a)


@admin_router.patch("/{ann_id}")
def set_active(ann_id: int, payload: AnnouncementPatch, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)):
    a = db.get(Announcement, ann_id)
    if not a:
        raise HTTPException(404, "Announcement not found")
    a.is_active = payload.is_active
    log_action(db, admin.email,
               "ANNOUNCEMENT_SHOWN" if a.is_active else "ANNOUNCEMENT_HIDDEN", a.message[:60])
    db.commit()
    return _out(a)


@admin_router.delete("/{ann_id}", status_code=204)
def delete(ann_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    a = db.get(Announcement, ann_id)
    if not a:
        raise HTTPException(404, "Announcement not found")
    log_action(db, admin.email, "ANNOUNCEMENT_DELETED", a.message[:60])
    db.delete(a)
    db.commit()
