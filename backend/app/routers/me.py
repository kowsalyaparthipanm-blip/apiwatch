"""The logged-in user's own notifications and preferences."""
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import chat_channel
from ..audit import client_ip, log_action
from ..auth import create_token, get_current_user
from ..database import get_db
from ..emailer import configured, send_email
from ..models import AlertRule, MonitoredAPI, User, UserNotification
from ..quiet import in_quiet_hours, valid_tz
from ..ratelimit import allow
from ..summary import build_user_summary
from ..usersessions import start_session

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
    quiet_enabled: Optional[bool] = None
    quiet_start: Optional[int] = Field(default=None, ge=0, le=23)
    quiet_end: Optional[int] = Field(default=None, ge=0, le=23)
    tz: Optional[str] = Field(default=None, max_length=64)


def _prefs(user: User) -> dict:
    return {
        "weekly_summary": bool(user.weekly_summary),
        "email_configured": configured(),
        "quiet_enabled": bool(user.quiet_enabled),
        "quiet_start": user.quiet_start,
        "quiet_end": user.quiet_end,
        "tz": user.tz or "UTC",
        "quiet_now": in_quiet_hours(user),
    }


@router.get("/preferences")
def get_prefs(user: User = Depends(get_current_user)):
    return _prefs(user)


@router.put("/preferences")
def set_prefs(payload: PrefsIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if v is not None}
    if "tz" in data and not valid_tz(data["tz"]):
        raise HTTPException(400, "Unknown time zone")
    for key, value in data.items():
        setattr(user, key, value)
    if user.quiet_enabled and user.quiet_start == user.quiet_end:
        raise HTTPException(400, "Quiet hours must start and end at different hours")
    db.commit()
    return _prefs(user)


@router.post("/sessions/revoke-all")
def revoke_all_sessions(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Logs out every device. This device gets a fresh token and stays logged in."""
    user.token_version = (user.token_version or 0) + 1
    log_action(db, user.email, "SESSIONS_REVOKED")
    sid = start_session(db, user, request, client_ip(request))
    db.commit()
    return {"access_token": create_token(user.id, user.token_version, sid)}


@router.get("/onboarding")
def onboarding(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    n_apis = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).count()
    n_rules = db.query(AlertRule).filter(AlertRule.user_id == user.id).count()
    steps = [
        {"key": "api", "title": "Add your first API", "done": n_apis > 0, "link": "/apis"},
        {"key": "rule", "title": "Create an alert rule", "done": n_rules > 0, "link": "/incidents"},
        {"key": "channel", "title": "Get alerts in Slack or Discord", "done": chat_channel.find(db, user.id) is not None,
         "link": "/profile", "optional": True},
        {"key": "status", "title": "Share a public status page", "done": bool(user.status_slug),
         "link": "/status-page", "optional": True},
    ]
    return {"dismissed": bool(user.onboarding_dismissed), "steps": steps,
            "complete": all(s["done"] for s in steps)}


@router.post("/onboarding/dismiss", status_code=204)
def dismiss_onboarding(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    user.onboarding_dismissed = True
    db.commit()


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
