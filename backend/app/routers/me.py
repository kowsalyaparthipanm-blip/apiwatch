"""The logged-in user's own notifications and preferences."""
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..emailer import configured, send_email
from ..models import User, UserNotification
from ..ratelimit import allow
from ..summary import build_user_summary

router = APIRouter(prefix="/me", tags=["me"])

LIST_LIMIT = 30


def _iso(dt):
    if dt is None:
        return None
    return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).isoformat()


@router.get("/notifications")
def my_notifications(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = (db.query(UserNotification).filter(UserNotification.user_id == user.id)
            .order_by(UserNotification.id.desc()).limit(LIST_LIMIT).all())
    unread = (db.query(func.count(UserNotification.id))
              .filter(UserNotification.user_id == user.id, UserNotification.read_at.is_(None)).scalar() or 0)
    return {
        "unread": unread,
        "items": [{
            "id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "link": n.link,
            "created_at": _iso(n.created_at), "unread": n.read_at is None,
        } for n in rows],
    }


class ReadIn(BaseModel):
    model_config = {"extra": "forbid"}
    ids: Optional[List[int]] = Field(default=None, max_length=200)   # null = mark everything read


@router.post("/notifications/read", status_code=204)
def mark_read(payload: ReadIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = db.query(UserNotification).filter(UserNotification.user_id == user.id,
                                          UserNotification.read_at.is_(None))
    if payload.ids is not None:
        q = q.filter(UserNotification.id.in_(payload.ids))
    q.update({UserNotification.read_at: datetime.now(timezone.utc)}, synchronize_session=False)
    db.commit()


class PrefsIn(BaseModel):
    model_config = {"extra": "forbid"}
    weekly_summary: Optional[bool] = None


@router.get("/preferences")
def get_prefs(user: User = Depends(get_current_user)):
    return {"weekly_summary": bool(user.weekly_summary), "email_configured": configured()}


@router.put("/preferences")
def set_prefs(payload: PrefsIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = payload.model_dump(exclude_unset=True)
    if data.get("weekly_summary") is not None:
        user.weekly_summary = data["weekly_summary"]
        db.commit()
    return {"weekly_summary": bool(user.weekly_summary), "email_configured": configured()}


@router.post("/summary/test")
def send_test_summary(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Sends the weekly summary to the user's own address right now."""
    if not configured():
        raise HTTPException(409, "Email is not set up on this server yet. Ask your admin.")
    wait = allow(f"sumtest:{user.id}", 2, 3600)
    if wait:
        raise HTTPException(
            429,
            detail={"message": f"You can send a sample twice per hour. Try again in {max(1, wait // 60)} min.",
                    "retry_after": wait},
            headers={"Retry-After": str(wait)},
        )
    built = build_user_summary(db, user)
    if not built:
        raise HTTPException(409, "Add an API first. The summary is about your APIs.")
    send_email(user.email, built[0], built[1])
    return {"ok": True}
