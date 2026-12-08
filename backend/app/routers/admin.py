from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from ..auth import require_admin
from ..database import get_db
from ..models import User, MonitoredAPI, CheckResult, Incident, AlertRule

router = APIRouter(prefix="/admin", tags=["admin"])


class RoleUpdate(BaseModel):
    role: Literal["admin", "user"]


class QuotaUpdate(BaseModel):
    api_quota: int = Field(ge=0, le=100)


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
            "api_quota": u.api_quota,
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


@router.patch("/users/{user_id}/quota")
def set_quota(user_id: int, payload: QuotaUpdate, db: Session = Depends(get_db),
              admin: User = Depends(require_admin)):
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(404, "User not found")
    target.api_quota = payload.api_quota
    db.commit()
    return {"id": target.id, "api_quota": target.api_quota}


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
        db.query(Incident).filter(Incident.api_id.in_(api_ids)).delete(synchronize_session=False)
        db.query(AlertRule).filter(AlertRule.api_id.in_(api_ids)).delete(synchronize_session=False)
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


# ---------- Stats + Reports ----------

@router.get("/stats")
def system_stats(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    since = datetime.now(timezone.utc) - timedelta(hours=24)

    total_users = db.query(func.count(User.id)).scalar() or 0
    total_apis = db.query(func.count(MonitoredAPI.id)).scalar() or 0
    active_apis = (db.query(func.count(MonitoredAPI.id))
                   .filter(MonitoredAPI.is_active.is_(True)).scalar() or 0)
    open_incidents = (db.query(func.count(Incident.id))
                      .filter(Incident.status == "open").scalar() or 0)

    total, ok, avg_ms = (
        db.query(
            func.count(CheckResult.api_id),
            func.count(CheckResult.api_id).filter(CheckResult.success.is_(True)),
            func.avg(CheckResult.response_time_ms),
        ).filter(CheckResult.time > since).one()
    )

    return {
        "total_users": total_users,
        "total_apis": total_apis,
        "active_apis": active_apis,
        "open_incidents": open_incidents,
        "checks_24h": total,
        "uptime_24h": round(ok / total * 100, 2) if total else None,
        "avg_ms_24h": round(float(avg_ms), 2) if avg_ms is not None else None,
    }


REPORT_SQL = text("""
    SELECT
        api_id,
        COUNT(*) AS total_checks,
        COUNT(*) FILTER (WHERE success) AS ok,
        AVG(response_time_ms) AS avg_ms,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms) AS p95_ms
    FROM check_results
    WHERE time > now() - CAST(:win AS interval)
    GROUP BY api_id
""")


@router.get("/reports")
def system_report(hours: int = Query(24, ge=1, le=168),
                  db: Session = Depends(get_db),
                  admin: User = Depends(require_admin)):
    since = datetime.now(timezone.utc) - timedelta(hours=hours)

    stats = {r.api_id: r for r in db.execute(REPORT_SQL, {"win": f"{hours} hours"}).all()}
    incident_counts = dict(
        db.query(Incident.api_id, func.count(Incident.id))
        .filter(Incident.started_at > since)
        .group_by(Incident.api_id).all()
    )
    apis = (
        db.query(MonitoredAPI, User.email)
        .outerjoin(User, User.id == MonitoredAPI.user_id)
        .order_by(MonitoredAPI.id).all()
    )

    out = []
    for a, owner in apis:
        s = stats.get(a.id)
        total = s.total_checks if s else 0
        out.append({
            "api_id": a.id,
            "name": a.name,
            "owner": owner,
            "is_active": a.is_active,
            "total_checks": total,
            "uptime_percent": round(s.ok / total * 100, 2) if total else None,
            "avg_ms": round(float(s.avg_ms), 2) if s and s.avg_ms is not None else None,
            "p95_ms": round(float(s.p95_ms), 2) if s and s.p95_ms is not None else None,
            "incidents": incident_counts.get(a.id, 0),
        })
    return {"hours": hours, "apis": out}
