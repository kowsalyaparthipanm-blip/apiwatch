from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..auth import require_admin
from ..database import get_db
from ..models import User, MonitoredAPI, CheckResult

router = APIRouter(prefix="/admin", tags=["admin"])


class RoleUpdate(BaseModel):
    role: Literal["admin", "user"]


@router.get("/users")
def list_users(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    counts = dict(
        db.query(MonitoredAPI.user_id, func.count(MonitoredAPI.id))
        .group_by(MonitoredAPI.user_id).all()
    )
    users = db.query(User).order_by(User.id).all()
    return [
        {
            "id": u.id,
            "email": u.email,
            "role": u.role,
            "created_at": u.created_at.isoformat() if u.created_at else None,
            "api_count": counts.get(u.id, 0),
        }
        for u in users
    ]


@router.patch("/users/{user_id}/role")
def set_role(user_id: int, payload: RoleUpdate, db: Session = Depends(get_db),
             admin: User = Depends(require_admin)):
    if user_id == admin.id:
        raise HTTPException(400, "You cannot change your own role")
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(404, "User not found")
    target.role = payload.role
    db.commit()
    return {"id": target.id, "email": target.email, "role": target.role}


@router.delete("/users/{user_id}", status_code=204)
def delete_user(user_id: int, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    if user_id == admin.id:
        raise HTTPException(400, "You cannot delete yourself")
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(404, "User not found")
    api_ids = [r[0] for r in db.query(MonitoredAPI.id).filter(MonitoredAPI.user_id == user_id).all()]
    if api_ids:
        db.query(CheckResult).filter(CheckResult.api_id.in_(api_ids)).delete(synchronize_session=False)
        db.query(MonitoredAPI).filter(MonitoredAPI.id.in_(api_ids)).delete(synchronize_session=False)
    db.delete(target)
    db.commit()


@router.get("/apis")
def list_all_apis(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    rows = (
        db.query(MonitoredAPI, User.email)
        .outerjoin(User, User.id == MonitoredAPI.user_id)
        .order_by(MonitoredAPI.id).all()
    )
    return [
        {
            "id": a.id,
            "name": a.name,
            "url": a.url,
            "interval_seconds": a.interval_seconds,
            "is_active": a.is_active,
            "owner": email,
        }
        for a, email in rows
    ]