from datetime import datetime, timedelta, timezone
from typing import Optional, Literal
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func
from sqlalchemy.orm import Session
from .. import models
from ..audit import log_action
from ..database import get_db
from ..auth import get_current_user, require_admin

router = APIRouter(prefix="/alerts", tags=["alerts"])


REMIND_MIN, REMIND_MAX = 15, 1440     # minutes between reminders (0 or empty = off)


def _check_remind(v):
    if v in (None, 0):
        return v
    if not (REMIND_MIN <= v <= REMIND_MAX):
        raise ValueError(f"Reminders must be every {REMIND_MIN} to {REMIND_MAX} minutes, or off")
    return v


class RuleIn(BaseModel):
    api_id: int
    rule_type: Literal["down", "slow"]
    threshold_ms: Optional[int] = Field(None, ge=1)
    consecutive: int = Field(3, ge=1, le=20)
    email_enabled: bool = True
    webhook_enabled: bool = True      # Slack / Discord message for this rule
    remind_every_minutes: Optional[int] = None   # repeat reminder while the incident stays open

    _remind = field_validator("remind_every_minutes")(lambda cls, v: _check_remind(v))


class RuleOut(RuleIn):
    id: int
    is_active: bool
    channel_ids: Optional[list[int]] = None

    class Config:
        from_attributes = True


def _own_api(db, api_id, user):
    api = db.get(models.MonitoredAPI, api_id)
    if not api or (api.user_id != user.id and user.role != "admin"):
        raise HTTPException(404, "API not found")
    return api


@router.post("/rules", response_model=RuleOut)
def create_rule(data: RuleIn, db: Session = Depends(get_db), user=Depends(get_current_user)):
    api = _own_api(db, data.api_id, user)
    if data.rule_type == "slow" and not data.threshold_ms:
        raise HTTPException(422, "threshold_ms required for slow rule")
    rule = models.AlertRule(**data.model_dump(), user_id=api.user_id)
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return rule


@router.get("/rules", response_model=list[RuleOut])
def list_rules(api_id: int, db: Session = Depends(get_db), user=Depends(get_current_user)):
    _own_api(db, api_id, user)
    return db.query(models.AlertRule).filter(models.AlertRule.api_id == api_id).all()


@router.patch("/rules/{rule_id}/toggle", response_model=RuleOut)
def toggle_rule(rule_id: int, db: Session = Depends(get_db), user=Depends(get_current_user)):
    rule = db.get(models.AlertRule, rule_id)
    if not rule:
        raise HTTPException(404, "Rule not found")
    _own_api(db, rule.api_id, user)
    rule.is_active = not rule.is_active
    db.commit()
    db.refresh(rule)
    return rule


class ChannelsIn(BaseModel):
    model_config = {"extra": "forbid"}
    email_enabled: Optional[bool] = None
    webhook_enabled: Optional[bool] = None
    remind_every_minutes: Optional[int] = None   # 0 turns reminders off

    _remind = field_validator("remind_every_minutes")(lambda cls, v: _check_remind(v))


@router.patch("/rules/{rule_id}/channels", response_model=RuleOut)
def set_channels(rule_id: int, data: ChannelsIn, db: Session = Depends(get_db),
                 user=Depends(get_current_user)):
    rule = db.get(models.AlertRule, rule_id)
    if not rule:
        raise HTTPException(404, "Rule not found")
    _own_api(db, rule.api_id, user)
    for key, value in data.model_dump(exclude_unset=True).items():
        if value is not None:
            setattr(rule, key, value)
    db.commit()
    db.refresh(rule)
    return rule


class TargetsIn(BaseModel):
    channel_ids: Optional[list[int]] = Field(default=None, max_length=5)


@router.put("/rules/{rule_id}/targets", response_model=RuleOut)
def set_targets(rule_id: int, data: TargetsIn, db: Session = Depends(get_db), user=Depends(get_current_user)):
    rule = db.get(models.AlertRule, rule_id)
    if not rule:
        raise HTTPException(404, "Rule not found")
    api = _own_api(db, rule.api_id, user)
    if data.channel_ids is not None:
        mine = {r[0] for r in db.query(models.NotificationChannel.id).filter(
            models.NotificationChannel.user_id == api.user_id)}
        if not set(data.channel_ids) <= mine:
            raise HTTPException(404, "Channel not found")
    rule.channel_ids = data.channel_ids
    db.commit()
    db.refresh(rule)
    return rule


@router.delete("/rules/{rule_id}", status_code=204)
def delete_rule(rule_id: int, db: Session = Depends(get_db), user=Depends(get_current_user)):
    rule = db.get(models.AlertRule, rule_id)
    if not rule:
        raise HTTPException(404, "Rule not found")
    _own_api(db, rule.api_id, user)

    # the rule is going away, so close its open incidents
    db.query(models.Incident).filter(
        models.Incident.rule_id == rule_id,
        models.Incident.status == "open",
    ).update({"status": "resolved", "resolved_at": datetime.now(timezone.utc)})

    db.delete(rule)
    db.commit()


# ---------------- incidents ----------------

def _aware(dt):
    """DB returns tz-aware values on Postgres; make naive ones UTC so maths never breaks."""
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _duration_seconds(inc) -> Optional[int]:
    """Resolved incident -> resolved_at - started_at. Open incident -> time elapsed so far."""
    started = _aware(inc.started_at)
    if started is None:
        return None
    end = _aware(inc.resolved_at) or datetime.now(timezone.utc)
    return max(0, int((end - started).total_seconds()))


def _incident_out(inc, api_name, owner, notes_count, is_admin):
    return {
        "id": inc.id,
        "api_id": inc.api_id,
        "api_name": api_name,
        "owner": owner,
        "rule_id": inc.rule_id,
        "status": inc.status,
        "reason": inc.reason,
        "started_at": inc.started_at,
        "resolved_at": inc.resolved_at,
        "acknowledged_at": inc.acknowledged_at,
        "acknowledged_by": inc.acknowledged_by,
        "duration_seconds": _duration_seconds(inc),
        # notes are internal to admins, so normal users never see a count
        "notes_count": notes_count if is_admin else None,
    }


def _scoped_incidents(db, user):
    q = db.query(models.Incident)
    if user.role != "admin":
        q = q.filter(models.Incident.user_id == user.id)  # admin sees everything
    return q


def _get_incident(db, incident_id):
    inc = db.get(models.Incident, incident_id)
    if not inc:
        raise HTTPException(404, "Incident not found")
    return inc


@router.get("/incidents")
def list_incidents(
    api_id: Optional[int] = None,
    status: Optional[Literal["open", "resolved"]] = None,
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
    user=Depends(get_current_user),
):
    is_admin = user.role == "admin"
    notes_sq = (
        db.query(models.IncidentNote.incident_id.label("iid"),
                 func.count(models.IncidentNote.id).label("n"))
        .group_by(models.IncidentNote.incident_id)
        .subquery()
    )
    q = (
        db.query(models.Incident, models.MonitoredAPI.name, models.User.email,
                 func.coalesce(notes_sq.c.n, 0))
        .join(models.MonitoredAPI, models.MonitoredAPI.id == models.Incident.api_id)
        .join(models.User, models.User.id == models.Incident.user_id)
        .outerjoin(notes_sq, notes_sq.c.iid == models.Incident.id)
    )
    if not is_admin:
        q = q.filter(models.Incident.user_id == user.id)
    if api_id:
        q = q.filter(models.Incident.api_id == api_id)
    if status:
        q = q.filter(models.Incident.status == status)
    rows = q.order_by(models.Incident.started_at.desc()).limit(limit).all()
    return [_incident_out(i, name, owner, n, is_admin) for i, name, owner, n in rows]


@router.get("/incidents/stats")
def incident_stats(
    hours: int = Query(168, ge=1, le=24 * 365),
    db: Session = Depends(get_db),
    user=Depends(get_current_user),
):
    """MTTR / MTTA over incidents that STARTED inside the window.
    MTTR = average (resolved_at - started_at) of resolved incidents.
    MTTA = average (acknowledged_at - started_at) of acknowledged incidents."""
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    base = _scoped_incidents(db, user)

    open_now = base.filter(models.Incident.status == "open").count()
    unacked_open = base.filter(models.Incident.status == "open",
                               models.Incident.acknowledged_at.is_(None)).count()

    window = base.filter(models.Incident.started_at >= since).all()
    ttr, tta = [], []
    for i in window:
        s = _aware(i.started_at)
        if i.status == "resolved" and i.resolved_at is not None:
            ttr.append(max(0, (_aware(i.resolved_at) - s).total_seconds()))
        if i.acknowledged_at is not None:
            tta.append(max(0, (_aware(i.acknowledged_at) - s).total_seconds()))

    avg = lambda xs: round(sum(xs) / len(xs)) if xs else None
    return {
        "hours": hours,
        "open_now": open_now,
        "unacknowledged_open": unacked_open,
        "total_in_window": len(window),
        "resolved_in_window": len(ttr),
        "mttr_seconds": avg(ttr),
        "mtta_seconds": avg(tta),
        "longest_seconds": round(max(ttr)) if ttr else None,
    }


class NoteIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


def _note_out(n):
    return {"id": n.id, "incident_id": n.incident_id, "author": n.author,
            "body": n.body, "created_at": n.created_at}


@router.post("/incidents/{incident_id}/ack")
def acknowledge_incident(incident_id: int, db: Session = Depends(get_db),
                         admin=Depends(require_admin)):
    inc = _get_incident(db, incident_id)
    if inc.status != "open":
        raise HTTPException(409, "Incident is already resolved")
    if inc.acknowledged_at is None:  # second click does nothing (no duplicate audit row)
        inc.acknowledged_at = datetime.now(timezone.utc)
        inc.acknowledged_by = admin.email
        api = db.get(models.MonitoredAPI, inc.api_id)
        log_action(db, admin.email, "INCIDENT_ACKNOWLEDGED",
                   f"{api.name if api else 'API #' + str(inc.api_id)} (incident #{inc.id})")
        db.commit()
        db.refresh(inc)
    return {"id": inc.id, "acknowledged_at": inc.acknowledged_at,
            "acknowledged_by": inc.acknowledged_by}


@router.get("/incidents/{incident_id}/notes")
def list_notes(incident_id: int, db: Session = Depends(get_db),
               admin=Depends(require_admin)):
    _get_incident(db, incident_id)
    rows = (db.query(models.IncidentNote)
              .filter(models.IncidentNote.incident_id == incident_id)
              .order_by(models.IncidentNote.created_at.asc(), models.IncidentNote.id.asc())
              .all())
    return [_note_out(n) for n in rows]


@router.post("/incidents/{incident_id}/notes", status_code=201)
def add_note(incident_id: int, data: NoteIn, db: Session = Depends(get_db),
             admin=Depends(require_admin)):
    inc = _get_incident(db, incident_id)
    body = data.body.strip()
    if not body:
        raise HTTPException(422, "Note cannot be empty")
    note = models.IncidentNote(incident_id=inc.id, author=admin.email, body=body)
    db.add(note)
    api = db.get(models.MonitoredAPI, inc.api_id)
    log_action(db, admin.email, "INCIDENT_NOTE_ADDED",
               f"{api.name if api else 'API #' + str(inc.api_id)} (incident #{inc.id})")
    db.commit()
    db.refresh(note)
    return _note_out(note)


@router.get("/admin/rules")
def admin_all_rules(db: Session = Depends(get_db), user=Depends(get_current_user)):
    if user.role != "admin":
        raise HTTPException(403, "Admin only")
    rows = (
        db.query(models.AlertRule, models.MonitoredAPI.name, models.User.email)
        .join(models.MonitoredAPI, models.MonitoredAPI.id == models.AlertRule.api_id)
        .join(models.User, models.User.id == models.AlertRule.user_id)
        .order_by(models.AlertRule.id.desc())
        .all()
    )
    return [
        {
            "id": r.id,
            "api_id": r.api_id,
            "api_name": api_name,
            "owner": email,
            "rule_type": r.rule_type,
            "threshold_ms": r.threshold_ms,
            "consecutive": r.consecutive,
            "email_enabled": r.email_enabled,
            "is_active": r.is_active,
        }
        for r, api_name, email in rows
    ]