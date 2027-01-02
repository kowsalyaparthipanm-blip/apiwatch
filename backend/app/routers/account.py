"""Login history, data export and account deletion for the signed-in user."""
import hashlib
import hmac
import json
import os
import re
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user, verify_password
from ..database import SessionLocal, get_db
from ..emailer import send_email
from ..usersessions import ua_label
from ..models import (AlertRule, AuditLog, CheckResult, Incident, MaintenanceWindow, MonitoredAPI,
                      User, UserNotification,
                      UserSession)
from ..ratelimit import allow
from ..totp import check_second_factor

router = APIRouter(prefix="/me/account", tags=["account"])
public = APIRouter(prefix="/public", tags=["public"])
GRACE_DAYS = 7
_SECRET = re.compile(r"_enc$|_hash|token|secret|slug|webhook_url|password|headers|status_logo$")


def _limit(key, count, window):
    wait = allow(key, count, window)
    if wait:
        raise HTTPException(429, detail={"message": f"Please wait {wait}s.", "retry_after": wait},
                            headers={"Retry-After": str(wait)})


def _row(obj):
    return {c.name: getattr(obj, c.key) for c in obj.__table__.columns if not _SECRET.search(c.name)}


def _device(sessions, log):
    """Matches a successful login to the session created at the same moment."""
    if log.result and "fail" in log.result.lower():
        return None
    for s in sessions:
        if s.ip == log.ip and s.created_at and abs((s.created_at - log.created_at).total_seconds()) < 5:
            return ua_label(s.user_agent)
    return None


def _sign(user) -> str:
    msg = f"cancel-delete:{user.id}:{int(user.deletion_at.timestamp())}".encode()
    return hmac.new(os.environ["SECRET_KEY"].encode(), msg, hashlib.sha256).hexdigest()


class CancelLink(BaseModel):
    id: int = Field(ge=1, le=2_000_000_000)
    sig: str = Field(pattern=r"^[0-9a-f]{64}$")


@public.post("/cancel-deletion")
def cancel_by_link(payload: CancelLink, request: Request, db: Session = Depends(get_db)):
    _limit(f"cancel:{request.client.host if request.client else '?'}", 10, 600)
    user = db.get(User, payload.id)
    if not user or not user.deletion_at or not hmac.compare_digest(_sign(user), payload.sig):
        raise HTTPException(404, "This link is not valid any more")
    user.deletion_at = None
    log_action(db, user.email, "ACCOUNT_DELETE_CANCELLED", None)
    db.commit()
    return {"ok": True}


@router.get("")
def overview(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = db.query(AuditLog).filter(AuditLog.actor == user.email, AuditLog.action.like("LOGIN%"))
    if user.created_at:
        q = q.filter(AuditLog.created_at >= user.created_at)    # not a previous owner of this email
    rows = q.order_by(AuditLog.id.desc()).limit(50)
    sessions = db.query(UserSession).filter(UserSession.user_id == user.id).all()
    return {"deletion_at": user.deletion_at, "needs_code": bool(user.totp_enabled),
            "can_delete": user.role != "admin",
            "logins": [{"device": _device(sessions, r), "time": r.created_at, "ip": r.ip, "event": r.action, "result": r.result} for r in rows]}


@router.get("/export")
def export(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _limit(f"export:{user.id}", 3, 3600)
    apis = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).all()
    ids = [a.id for a in apis]
    data = {
        "profile": _row(user),
        "apis": [_row(a) for a in apis],
        "alert_rules": [_row(r) for r in db.query(AlertRule).filter(AlertRule.api_id.in_(ids))],
        "incidents": [_row(i) for i in db.query(Incident).filter(Incident.api_id.in_(ids))
                      .order_by(Incident.id.desc()).limit(5000)],
        "maintenance": [_row(w) for w in db.query(MaintenanceWindow).filter(MaintenanceWindow.user_id == user.id)],
        "notifications": [_row(n) for n in db.query(UserNotification).filter(UserNotification.user_id == user.id)],
    }
    log_action(db, user.email, "DATA_EXPORTED", None)
    db.commit()
    return Response(json.dumps(data, default=str, indent=1), media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="apiwatch-data.json"'})


class DeleteIn(BaseModel):
    password: str = Field(max_length=200)
    code: str = Field(default="", max_length=32)


@router.post("/delete")
def request_delete(payload: DeleteIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _limit(f"delacct:{user.id}", 5, 900)
    if user.role == "admin":      # so the last admin can never disappear
        raise HTTPException(400, "Admin accounts cannot be deleted here. Another admin must change the role first.")
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(400, "Wrong password")        # not 401: that would log the browser out
    if user.totp_enabled and not check_second_factor(user, payload.code):
        raise HTTPException(400, "Wrong 2FA code")
    user.deletion_at = datetime.now(timezone.utc) + timedelta(days=GRACE_DAYS)
    log_action(db, user.email, "ACCOUNT_DELETE_REQUESTED", None)
    db.commit()
    base = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
    send_email(user.email, "[APIWatch] Your account will be deleted",
               f"Deletion is planned for {user.deletion_at:%d %b %Y %H:%M} UTC.\n"
               f"To keep your account, open:\n{base}/cancel-deletion#{user.id}.{_sign(user)}")
    return {"deletion_at": user.deletion_at}


@router.post("/delete/cancel")
def cancel_delete(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    user.deletion_at = None
    log_action(db, user.email, "ACCOUNT_DELETE_CANCELLED", None)
    db.commit()
    return {"deletion_at": None}


def purge(db: Session, user: User):
    """Removes the user and their data, and anonymises their audit entries."""
    ids = [r[0] for r in db.query(MonitoredAPI.id).filter(MonitoredAPI.user_id == user.id)]
    if ids:
        for model in (CheckResult, Incident, AlertRule):
            db.query(model).filter(model.api_id.in_(ids)).delete(synchronize_session=False)
        db.query(MonitoredAPI).filter(MonitoredAPI.id.in_(ids)).delete(synchronize_session=False)
    anon, email = f"deleted-user-{user.id}", user.email
    db.query(AuditLog).filter(AuditLog.actor == email).update(
        {"actor": anon, "ip": None, "target": None}, synchronize_session=False)
    db.query(AuditLog).filter(AuditLog.target == email).update({"target": anon}, synchronize_session=False)
    db.delete(user)
    log_action(db, anon, "ACCOUNT_DELETED", None)


def run_account_deletions():
    db = SessionLocal()
    try:
        due = db.query(User.id).filter(User.deletion_at <= datetime.now(timezone.utc), User.role != "admin").all()
        for (uid,) in due:
            try:
                # lock and re-check, so a cancel made a moment ago wins
                user = db.query(User).filter(User.id == uid, User.deletion_at.isnot(None)).with_for_update().first()
                if user:
                    purge(db, user)
                db.commit()
            except Exception:
                db.rollback()
                import logging
                logging.getLogger("apiwatch.account").exception("Could not delete user %s", uid)
    finally:
        db.close()
