"""On-call: the owner and accepted team members are paged one after another until someone acknowledges."""
import logging
from datetime import datetime, timezone
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import SessionLocal, get_db
from ..emailer import send_email
from ..models import Incident, MonitoredAPI, OncallPage, TeamMember, User
from ..notify import add_notification

router = APIRouter(prefix="/me/oncall", tags=["on-call"])
log = logging.getLogger("apiwatch.oncall")


def _team(db: Session, owner: User) -> dict:
    """The only people who can be paged: the owner and members who accepted an invite."""
    members = (db.query(User).join(TeamMember, TeamMember.member_id == User.id)
               .filter(TeamMember.owner_id == owner.id, User.is_active.is_(True)))
    return {u.id: u for u in [owner, *members]}


def rotation(db: Session, owner: User, when: datetime) -> list:
    """People in paging order for this moment. Removed members drop out automatically."""
    team = _team(db, owner)
    people = [team[i] for i in (owner.oncall_order or []) if i in team]
    if people and owner.oncall_rotate_days and owner.oncall_since:
        shift = int((when - owner.oncall_since).days // owner.oncall_rotate_days) % len(people)
        people = people[shift:] + people[:shift]
    return people


def run_oncall():
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        for owner in db.query(User).filter(User.oncall_order.isnot(None), User.is_active.is_(True)).all():
            people = rotation(db, owner, now)
            if not people:
                continue
            rows = (db.query(Incident, MonitoredAPI.name).join(MonitoredAPI, MonitoredAPI.id == Incident.api_id)
                    .filter(MonitoredAPI.user_id == owner.id, Incident.resolved_at.is_(None),
                            Incident.acknowledged_at.is_(None), Incident.started_at >= owner.oncall_since).all())
            for incident, name in rows:
                due = int((now - incident.started_at).total_seconds() // 60 // (owner.oncall_minutes or 15))
                step = db.query(OncallPage).filter(OncallPage.incident_id == incident.id).count()
                if step > due or step >= len(people):
                    continue                     # one page per step, each person once
                person = people[step]
                db.add(OncallPage(incident_id=incident.id, step=step))
                title = f"On-call: {' '.join(name.split())} is down"
                text = (f"You are being paged (level {step + 1}). Sign in to APIWatch and acknowledge it "
                        "on your Profile page, or the next person is paged.")
                add_notification(db, person.id, "oncall", title, text, "/profile")
                db.commit()                      # recorded before sending, so never paged twice
                send_email(person.email, f"[APIWatch] {title}", text)
    except Exception:
        db.rollback()
        log.exception("On-call run failed")
    finally:
        db.close()


class Settings(BaseModel):
    order: List[int] = Field(max_length=5)
    minutes: int = Field(default=15, ge=5, le=240)
    rotate_days: int = Field(default=0, ge=0, le=30)


def _open_for(db: Session, user: User):
    """Open, unacknowledged incidents of this user, or of owners who have them on call."""
    owners = [user.id]
    for (oid,) in db.query(TeamMember.owner_id).filter(TeamMember.member_id == user.id):
        owner = db.get(User, oid)
        if owner and owner.is_active and user.id in (owner.oncall_order or []):
            owners.append(oid)
    return (db.query(Incident, MonitoredAPI.name).join(MonitoredAPI, MonitoredAPI.id == Incident.api_id)
            .filter(MonitoredAPI.user_id.in_(owners), Incident.resolved_at.is_(None),
                    Incident.acknowledged_at.is_(None)))


@router.get("")
def overview(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    now_order = rotation(db, user, datetime.now(timezone.utc))
    return {"team": [{"id": i, "email": u.email} for i, u in _team(db, user).items()],
            "order": user.oncall_order or [], "minutes": user.oncall_minutes or 15,
            "rotate_days": user.oncall_rotate_days or 0,
            "on_call_now": now_order[0].email if now_order else None,
            "open": [{"id": i.id, "name": n, "started_at": i.started_at} for i, n in _open_for(db, user)]}


@router.put("")
def save(payload: Settings, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    order = list(dict.fromkeys(payload.order))
    if not set(order) <= set(_team(db, user)):
        raise HTTPException(404, "Team member not found")
    if order and not user.oncall_since:
        user.oncall_since = datetime.now(timezone.utc)      # older incidents are not paged
    if not order:
        user.oncall_since = None
    user.oncall_order = order or None
    user.oncall_minutes, user.oncall_rotate_days = payload.minutes, payload.rotate_days
    log_action(db, user.email, "ONCALL_UPDATED", f"{len(order)} people")
    db.commit()
    return {"ok": True}


@router.post("/ack/{incident_id}")
def acknowledge(incident_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = _open_for(db, user).filter(Incident.id == incident_id).first()
    if not row:
        raise HTTPException(404, "Incident not found")
    incident = row[0]
    incident.acknowledged_at, incident.acknowledged_by = datetime.now(timezone.utc), user.email
    log_action(db, user.email, "ONCALL_ACK", f"incident {incident.id}")
    db.commit()
    return {"ok": True}
