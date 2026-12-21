from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..notify import add_notification
from ..audit import log_action
from ..auth import get_current_user, require_admin
from ..database import get_db
from ..models import User, MonitoredAPI, QuotaRequest

MAX_QUOTA = 100   # same ceiling as the admin "set quota" endpoint

# ---------------- user side ----------------
router = APIRouter(prefix="/quota-requests", tags=["quota-requests"])


class RequestIn(BaseModel):
    extra_apis: int = Field(ge=1, le=50)
    reason: Optional[str] = Field(default=None, max_length=500)


def _out(r: QuotaRequest, email: Optional[str] = None, current_quota: Optional[int] = None,
         used: Optional[int] = None) -> dict:
    data = {
        "id": r.id,
        "extra_apis": r.extra_apis,
        "reason": r.reason,
        "status": r.status,
        "admin_note": r.admin_note,
        "granted_quota": r.granted_quota,
        "created_at": r.created_at.isoformat() if r.created_at else None,
        "resolved_at": r.resolved_at.isoformat() if r.resolved_at else None,
        "resolved_by": r.resolved_by,
    }
    if email is not None:
        data.update({"user_id": r.user_id, "email": email,
                     "current_quota": current_quota, "used": used})
    return data


@router.post("", status_code=201)
def create_request(payload: RequestIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    if user.role == "admin":
        raise HTTPException(400, "Admins have no API limit")
    pending = (db.query(QuotaRequest)
               .filter(QuotaRequest.user_id == user.id, QuotaRequest.status == "pending").first())
    if pending:
        raise HTTPException(400, "You already have a pending request. Wait for the admin to answer it.")
    if user.api_quota >= MAX_QUOTA:
        raise HTTPException(400, "You are already at the maximum limit")
    req = QuotaRequest(user_id=user.id, extra_apis=payload.extra_apis,
                       reason=(payload.reason or "").strip() or None)
    db.add(req)
    log_action(db, user.email, "QUOTA_REQUESTED", f"+{payload.extra_apis} APIs")
    db.commit()
    db.refresh(req)
    return _out(req)


@router.get("/mine")
def my_requests(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = (db.query(QuotaRequest).filter(QuotaRequest.user_id == user.id)
            .order_by(QuotaRequest.id.desc()).limit(50).all())
    return [_out(r) for r in rows]


# ---------------- admin side ----------------
admin_router = APIRouter(prefix="/admin/quota-requests", tags=["admin"])


class Decision(BaseModel):
    note: Optional[str] = Field(default=None, max_length=300)
    # approve only: give a different number of extra APIs than the user asked for
    extra_apis: Optional[int] = Field(default=None, ge=1, le=50)


@admin_router.get("")
def list_requests(status: Literal["pending", "approved", "rejected", "all"] = "all",
                  limit: int = Query(200, ge=1, le=500),
                  db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    q = db.query(QuotaRequest, User).join(User, User.id == QuotaRequest.user_id)
    if status != "all":
        q = q.filter(QuotaRequest.status == status)
    rows = q.order_by(QuotaRequest.id.desc()).limit(limit).all()

    user_ids = {u.id for _, u in rows}
    used = {}
    if user_ids:
        used = dict(db.query(MonitoredAPI.user_id, func.count(MonitoredAPI.id))
                    .filter(MonitoredAPI.user_id.in_(user_ids))
                    .group_by(MonitoredAPI.user_id).all())
    return [_out(r, u.email, u.api_quota, used.get(u.id, 0)) for r, u in rows]


def _get_pending(db: Session, req_id: int) -> QuotaRequest:
    req = db.get(QuotaRequest, req_id)
    if not req:
        raise HTTPException(404, "Request not found")
    if req.status != "pending":
        raise HTTPException(400, f"Request is already {req.status}")
    return req


@admin_router.post("/{req_id}/approve")
def approve(req_id: int, payload: Decision, db: Session = Depends(get_db),
            admin: User = Depends(require_admin)):
    req = _get_pending(db, req_id)
    user = db.get(User, req.user_id)
    if not user:
        raise HTTPException(404, "User not found")
    extra = payload.extra_apis or req.extra_apis
    old = user.api_quota
    user.api_quota = min(old + extra, MAX_QUOTA)
    req.status = "approved"
    req.granted_quota = user.api_quota
    req.admin_note = (payload.note or "").strip() or None
    req.resolved_at = datetime.now(timezone.utc)
    req.resolved_by = admin.email
    log_action(db, admin.email, "QUOTA_REQUEST_APPROVED", f"{user.email} ({old} -> {user.api_quota})")
    add_notification(db, user.id, "quota", "Quota request approved",
                     f"You can now add up to {user.api_quota} APIs.", "/apis")
    db.commit()
    return _out(req)


@admin_router.post("/{req_id}/reject")
def reject(req_id: int, payload: Decision, db: Session = Depends(get_db),
           admin: User = Depends(require_admin)):
    req = _get_pending(db, req_id)
    user = db.get(User, req.user_id)
    req.status = "rejected"
    req.admin_note = (payload.note or "").strip() or None
    req.resolved_at = datetime.now(timezone.utc)
    req.resolved_by = admin.email
    log_action(db, admin.email, "QUOTA_REQUEST_REJECTED", user.email if user else str(req.user_id))
    if user:
        add_notification(db, user.id, "quota", "Quota request declined",
                         req.admin_note or "Your request was not approved.", "/quota")
    db.commit()
    return _out(req)
