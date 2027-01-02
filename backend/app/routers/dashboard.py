"""User dashboard helpers. Every query is limited to the signed-in user's own rows."""
from datetime import datetime, timedelta, timezone
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..models import (AlertRule, CheckResult, DailyRollup, DomainWatch, Incident, MonitoredAPI,
                      NotificationChannel, User)
from ..ratelimit import allow
from ..schemas import APICreate
from .apis import create_api

router = APIRouter(prefix="/me/dashboard", tags=["dashboard"])


def _mine(db, user):
    return db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id)


@router.get("/attention")
def attention(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    soon = now + timedelta(days=30)
    apis = {a.id: a for a in _mine(db, user)}
    items = []
    add = lambda level, text: items.append({"level": level, "text": text})
    for (i,) in db.query(Incident.api_id).filter(Incident.api_id.in_(list(apis)),
                                                 Incident.resolved_at.is_(None)).distinct():
        add("err", f"{apis[i].name} has an open incident")
    for a in apis.values():
        if a.ssl_monitor and a.ssl_expires_at and a.ssl_expires_at <= soon:
            add("warn", f"SSL of {a.name} expires {a.ssl_expires_at:%d %b}")
    for d in db.query(DomainWatch).filter(DomainWatch.user_id == user.id, DomainWatch.expires_at <= soon):
        add("warn", f"Domain {d.domain} expires {d.expires_at:%d %b}")
    for i, total, ok in (db.query(DailyRollup.api_id, func.sum(DailyRollup.total), func.sum(DailyRollup.ok))
                         .filter(DailyRollup.api_id.in_(list(apis)),
                                 DailyRollup.day >= now.date() - timedelta(days=30))
                         .group_by(DailyRollup.api_id)):
        goal = apis[i].sla_target or 99.9
        # 80% or more of the allowed failures already used
        if total and (total - ok) >= total * (1 - goal / 100) * 0.8:
            add("warn", f"{apis[i].name}: SLA budget nearly used ({ok / total * 100:.2f}% of {goal}% goal)")
    for c in db.query(NotificationChannel).filter(NotificationChannel.user_id == user.id,
                                                  NotificationChannel.last_error.isnot(None)):
        add("warn", f"{c.kind} alert channel: {c.last_error}")
    return items


class GroupIn(BaseModel):
    ids: List[int] = Field(min_length=1, max_length=200)
    group_name: str = Field(default="", max_length=40)


@router.put("/group")
def set_group(payload: GroupIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = _mine(db, user).filter(MonitoredAPI.id.in_(payload.ids)).all()
    if len(rows) != len(set(payload.ids)):
        raise HTTPException(404, "Monitor not found")
    for a in rows:
        a.group_name = payload.group_name.strip() or None
    log_action(db, user.email, "API_BULK_GROUP", f"{len(rows)} monitors")
    db.commit()
    return {"updated": len(rows)}


@router.get("/compare")
def compare(ids: List[int] = Query(max_length=4), span: Literal["24h", "7d", "30d", "90d"] = "24h",
            db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    apis = _mine(db, user).filter(MonitoredAPI.id.in_(ids)).all()
    if len(apis) != len(set(ids)):
        raise HTTPException(404, "Monitor not found")
    now = datetime.now(timezone.utc)
    out = []
    for a in apis:
        if span == "24h":
            hour = func.date_trunc("hour", CheckResult.time)
            rows = (db.query(hour, func.avg(CheckResult.response_time_ms), func.count(),
                             func.count().filter(CheckResult.success.is_(True)))
                    .filter(CheckResult.api_id == a.id, CheckResult.time > now - timedelta(days=1))
                    .group_by(hour).order_by(hour).all())
        else:
            rows = (db.query(DailyRollup.day, DailyRollup.avg_ms, DailyRollup.total, DailyRollup.ok)
                    .filter(DailyRollup.api_id == a.id,
                            DailyRollup.day >= now.date() - timedelta(days=int(span[:-1])))
                    .order_by(DailyRollup.day).all())
        total = sum(r[2] for r in rows)
        out.append({"id": a.id, "name": a.name,
                    "uptime": round(sum(r[3] for r in rows) / total * 100, 3) if total else None,
                    "points": [{"t": r[0].isoformat(), "ms": round(r[1]) if r[1] is not None else None}
                               for r in rows]})
    return out


class ImportIn(BaseModel):
    rows: List[dict] = Field(min_length=1, max_length=50)


@router.post("/import")
def import_monitors(payload: ImportIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if allow(f"import:{user.id}", 3, 600):
        raise HTTPException(429, "Too many imports. Try again later.")
    results = []
    for number, row in enumerate(payload.rows, 1):
        try:
            # same path as the add form: validation, SSRF guard and quota all apply
            data = APICreate(**{k: v for k, v in row.items()
                                if k in ("name", "url", "method", "interval_seconds") and v != ""})
            create_api(data, db, user)
            results.append({"row": number, "ok": True})
        except ValidationError:
            results.append({"row": number, "ok": False, "error": "Invalid name, URL, method or interval"})
        except HTTPException as e:
            db.rollback()
            error = e.detail if isinstance(e.detail, str) else "Not accepted"
            results.append({"row": number, "ok": False, "error": error})
    return results


@router.get("/monitors")
def monitors(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return [{"id": a.id, "name": a.name, "type": a.check_type or "http", "group": a.group_name or "",
             "tags": a.tags or []} for a in _mine(db, user).order_by(MonitoredAPI.name)]


class TagsIn(BaseModel):
    ids: List[int] = Field(min_length=1, max_length=200)
    tags: List[str] = Field(max_length=5)


@router.put("/tags")
def set_tags(payload: TagsIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    tags = sorted({t.strip().lower() for t in payload.tags if t.strip()})
    if any(len(t) > 20 for t in tags):
        raise HTTPException(422, "A tag can have at most 20 characters")
    rows = _mine(db, user).filter(MonitoredAPI.id.in_(payload.ids)).all()
    if len(rows) != len(set(payload.ids)):
        raise HTTPException(404, "Monitor not found")
    for a in rows:
        a.tags = tags or None          # replaces the old tags; empty clears them
    db.commit()
    return {"updated": len(rows)}


class BulkIn(BaseModel):
    ids: List[int] = Field(min_length=1, max_length=200)
    action: Literal["pause", "resume", "delete"]


@router.post("/bulk")
def bulk(payload: BulkIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = _mine(db, user).filter(MonitoredAPI.id.in_(payload.ids)).all()
    if len(rows) != len(set(payload.ids)):
        raise HTTPException(404, "Monitor not found")
    for a in rows:
        if payload.action == "delete":
            for model in (CheckResult, Incident, AlertRule):
                db.query(model).filter(model.api_id == a.id).delete(synchronize_session=False)
            db.delete(a)
        else:
            a.is_active = payload.action == "resume"
        log_action(db, user.email, f"API_BULK_{payload.action.upper()}", a.name)
    db.commit()
    return {"updated": len(rows)}

