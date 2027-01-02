"""Read-only team sharing.

Viewers get their own endpoints below. Every other route still filters by the signed-in user,
so a viewer cannot read settings or write anything belonging to the owner.
"""
import hashlib
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import emailer
from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..models import CheckResult, Incident, MonitoredAPI, TeamMember, User
from ..ratelimit import allow

router = APIRouter(prefix="/me/team", tags=["team"])
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
MAX_MEMBERS = 10


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _limit(key, count, window):
    if allow(key, count, window):
        raise HTTPException(429, "Too many requests. Try again later.")


class Invite(BaseModel):
    email: str = Field(max_length=200, pattern=r"^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$")


class Accept(BaseModel):
    token: str = Field(max_length=100)


@router.get("")
def overview(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    mine = db.query(TeamMember).filter(TeamMember.owner_id == user.id).order_by(TeamMember.id)
    shared = (db.query(TeamMember, User).join(User, User.id == TeamMember.owner_id)
              .filter(TeamMember.member_id == user.id, User.is_active.is_(True)))
    return {"members": [{"id": m.id, "email": m.email, "accepted": m.member_id is not None, "role": m.role} for m in mine],
            "shared_with_me": [{"id": m.id, "owner_id": o.id, "owner": o.email, "role": m.role} for m, o in shared]}


@router.post("", status_code=201)
def invite(payload: Invite, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _limit(f"invite:{user.id}", 10, 3600)
    email = payload.email.lower()
    if email == user.email.lower():
        raise HTTPException(400, "You cannot invite yourself")
    row = db.query(TeamMember).filter(TeamMember.owner_id == user.id, TeamMember.email == email).first()
    if row and row.member_id:
        raise HTTPException(400, "This person already has access")
    if not row:
        if db.query(TeamMember).filter(TeamMember.owner_id == user.id).count() >= MAX_MEMBERS:
            raise HTTPException(400, f"You can invite at most {MAX_MEMBERS} people")
        row = TeamMember(owner_id=user.id, email=email)
        db.add(row)
    token = secrets.token_urlsafe(32)                  # a new invite replaces the old link
    row.token_hash = _hash(token)
    row.expires_at = datetime.now(timezone.utc) + timedelta(days=7)
    link = f"{FRONTEND_URL}/profile#invite={token}"    # after #, so it stays out of server logs
    log_action(db, user.email, "TEAM_INVITE_SENT", email)
    db.commit()
    if emailer.configured():
        emailer.send_email(email, "APIWatch team invite",
                           f"{user.email} invited you to view their monitors.\n"
                           f"Sign in with this email address, then open:\n{link}\nValid for 7 days.")
    return {"link": link, "emailed": emailer.configured()}


@router.post("/accept")
def accept(payload: Accept, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _limit(f"accept:{user.id}", 10, 600)
    row = (db.query(TeamMember).filter(TeamMember.token_hash == _hash(payload.token))
           .with_for_update().first())
    # the same answer for wrong, expired and someone else's invite
    if not row or row.expires_at <= datetime.now(timezone.utc) or row.email != user.email.lower():
        raise HTTPException(404, "This invite is not valid for your account")
    row.member_id, row.token_hash = user.id, None     # single use
    log_action(db, user.email, "TEAM_INVITE_ACCEPTED")
    db.commit()
    return {"ok": True}


@router.delete("/{row_id}", status_code=204)
def remove(row_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = db.get(TeamMember, row_id)
    if not row or user.id not in (row.owner_id, row.member_id):   # owner removes, or viewer leaves
        raise HTTPException(404, "Not found")
    log_action(db, user.email, "TEAM_ACCESS_REMOVED", row.email)
    db.delete(row)
    db.commit()


@router.get("/shared/{owner_id}")
def shared_monitors(owner_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    allowed = (db.query(TeamMember.id).join(User, User.id == TeamMember.owner_id)
               .filter(TeamMember.owner_id == owner_id, TeamMember.member_id == user.id,
                       User.is_active.is_(True)).first())
    if not allowed:
        raise HTTPException(404, "Not found")
    apis = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == owner_id).order_by(MonitoredAPI.id).all()
    ids = [a.id for a in apis]
    since = datetime.now(timezone.utc) - timedelta(days=1)
    stats = {i: (total, ok) for i, total, ok in db.query(
        CheckResult.api_id, func.count(), func.count().filter(CheckResult.success.is_(True)))
        .filter(CheckResult.api_id.in_(ids), CheckResult.time > since).group_by(CheckResult.api_id)}
    down = {i for (i,) in db.query(Incident.api_id).filter(Incident.api_id.in_(ids),
                                                           Incident.resolved_at.is_(None))}
    # an explicit list of fields: no URL, headers, keyword or error text
    return [{"id": a.id, "name": a.name, "type": a.check_type or "http", "active": a.is_active, "open_incident": a.id in down,
             "uptime_24h": round(stats[a.id][1] / stats[a.id][0] * 100, 2) if a.id in stats else None}
            for a in apis]


@router.get("/shared/{owner_id}/{api_id}")
def shared_detail(owner_id: int, api_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    allowed = (db.query(TeamMember.id).join(User, User.id == TeamMember.owner_id)
               .filter(TeamMember.owner_id == owner_id, TeamMember.member_id == user.id,
                       User.is_active.is_(True)).first())
    api = db.get(MonitoredAPI, api_id)
    if not allowed or not api or api.user_id != owner_id:
        raise HTTPException(404, "Not found")
    since = datetime.now(timezone.utc) - timedelta(days=1)
    hour = func.date_trunc("hour", CheckResult.time)
    points = (db.query(hour, func.avg(CheckResult.response_time_ms))
              .filter(CheckResult.api_id == api_id, CheckResult.time > since).group_by(hour).order_by(hour))
    incidents = (db.query(Incident).filter(Incident.api_id == api_id)
                 .order_by(Incident.started_at.desc()).limit(20))
    # times only: reasons and notes can contain response text
    return {"points": [{"time": h, "ms": round(v) if v is not None else None} for h, v in points],
            "incidents": [{"started_at": i.started_at, "resolved_at": i.resolved_at} for i in incidents]}


class RoleIn(BaseModel):
    role: Literal["viewer", "editor"]


@router.put("/{row_id}/role")
def set_role(row_id: int, payload: RoleIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = db.get(TeamMember, row_id)
    if not row or row.owner_id != user.id:
        raise HTTPException(404, "Not found")
    row.role = payload.role
    log_action(db, user.email, "TEAM_ROLE_CHANGED", f"{row.email}: {payload.role}")
    db.commit()
    return {"role": row.role}


class EditorChange(BaseModel):
    model_config = {"extra": "forbid"}          # nothing but these two fields, ever
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    is_active: Optional[bool] = None


@router.patch("/shared/{owner_id}/{api_id}")
def editor_change(owner_id: int, api_id: int, payload: EditorChange, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    allowed = (db.query(TeamMember.id).join(User, User.id == TeamMember.owner_id)
               .filter(TeamMember.owner_id == owner_id, TeamMember.member_id == user.id,
                       TeamMember.role == "editor", User.is_active.is_(True)).first())
    api = db.get(MonitoredAPI, api_id)
    if not allowed or not api or api.user_id != owner_id:
        raise HTTPException(404, "Not found")
    if payload.name and payload.name.strip():
        api.name = payload.name.strip()
    if payload.is_active is not None:
        api.is_active = payload.is_active
    log_action(db, user.email, "TEAM_EDITOR_CHANGE", f"monitor {api.id} of user {owner_id}")
    db.commit()
    return {"id": api.id, "name": api.name, "active": api.is_active}

