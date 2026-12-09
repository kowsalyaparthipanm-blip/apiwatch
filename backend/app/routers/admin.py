from datetime import datetime, timedelta, timezone
from typing import Literal

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from ..anomaly import analyze
from ..audit import log_action
from ..auth import require_admin
from ..checker import state as checker_state
from ..database import get_db
from ..predict import forecast as predict_forecast
from ..emailer import stats as email_stats, configured as smtp_configured
from ..models import User, MonitoredAPI, CheckResult, Incident, AlertRule, AuditLog

router = APIRouter(prefix="/admin", tags=["admin"])


class RoleUpdate(BaseModel):
    role: Literal["admin", "user"]


class QuotaUpdate(BaseModel):
    api_quota: int = Field(ge=0, le=100)


class StatusUpdate(BaseModel):
    is_active: bool


# ---------------- users ----------------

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
            "is_active": u.is_active,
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
    old = target.role
    target.role = payload.role
    log_action(db, admin.email, "USER_ROLE_CHANGED", f"{target.email} ({old} -> {payload.role})")
    db.commit()
    return {"id": target.id, "email": target.email, "role": target.role}


@router.patch("/users/{user_id}/quota")
def set_quota(user_id: int, payload: QuotaUpdate, db: Session = Depends(get_db),
              admin: User = Depends(require_admin)):
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(404, "User not found")
    old = target.api_quota
    target.api_quota = payload.api_quota
    log_action(db, admin.email, "USER_QUOTA_UPDATED", f"{target.email} ({old} -> {payload.api_quota})")
    db.commit()
    return {"id": target.id, "api_quota": target.api_quota}


@router.patch("/users/{user_id}/status")
def set_status(user_id: int, payload: StatusUpdate, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)):
    if user_id == admin.id:
        raise HTTPException(400, "You cannot suspend yourself")
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(404, "User not found")
    if target.role == "admin":
        raise HTTPException(400, "Admins cannot be suspended")
    target.is_active = payload.is_active
    log_action(db, admin.email,
               "USER_REACTIVATED" if payload.is_active else "USER_SUSPENDED", target.email)
    db.commit()
    return {"id": target.id, "is_active": target.is_active}


@router.delete("/users/{user_id}", status_code=204)
def delete_user(user_id: int, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)):
    if user_id == admin.id:
        raise HTTPException(400, "You cannot delete yourself")
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(404, "User not found")
    email = target.email
    api_ids = [r[0] for r in db.query(MonitoredAPI.id).filter(MonitoredAPI.user_id == user_id).all()]
    if api_ids:
        db.query(CheckResult).filter(CheckResult.api_id.in_(api_ids)).delete(synchronize_session=False)
        db.query(Incident).filter(Incident.api_id.in_(api_ids)).delete(synchronize_session=False)
        db.query(AlertRule).filter(AlertRule.api_id.in_(api_ids)).delete(synchronize_session=False)
        db.query(MonitoredAPI).filter(MonitoredAPI.id.in_(api_ids)).delete(synchronize_session=False)
    db.delete(target)
    log_action(db, admin.email, "USER_DELETED", email)
    db.commit()


# ---------------- apis ----------------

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
            "method": a.method,
            "interval_seconds": a.interval_seconds,
            "is_active": a.is_active,
            "owner": email,
        }
        for a, email in rows
    ]


# ---------------- stats + reports ----------------

STATUS_SQL = text("""
    SELECT api_id,
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE success) AS ok,
           AVG(response_time_ms) AS avg_ms
    FROM check_results
    WHERE time > now() - interval '1 hour'
    GROUP BY api_id
""")


@router.get("/stats")
def system_stats(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    since = datetime.now(timezone.utc) - timedelta(hours=24)

    total_users = db.query(func.count(User.id)).scalar() or 0
    total_apis = db.query(func.count(MonitoredAPI.id)).scalar() or 0
    active_ids = [r[0] for r in db.query(MonitoredAPI.id).filter(MonitoredAPI.is_active.is_(True)).all()]
    open_incidents = (db.query(func.count(Incident.id))
                      .filter(Incident.status == "open").scalar() or 0)

    # same thresholds as the user dashboard badge (last hour)
    last_hour = {r.api_id: r for r in db.execute(STATUS_SQL).all()}
    up = degraded = down = 0
    for api_id in active_ids:
        r = last_hour.get(api_id)
        if not r or not r.total:
            continue
        uptime = r.ok / r.total * 100
        if uptime < 90:
            down += 1
        elif uptime < 99 or (r.avg_ms or 0) > 1500:
            degraded += 1
        else:
            up += 1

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
        "active_apis": len(active_ids),
        "up": up,
        "degraded": degraded,
        "down": down,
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


# ---------------- global risk board ----------------

RISK_ROWS = text("""
    SELECT time, response_time_ms, success
    FROM check_results
    WHERE api_id = :api_id AND time > now() - interval '24 hours'
    ORDER BY time ASC
""")


@router.get("/risk")
def global_risk(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Risk level of every active API (uses the same analyzer as the per-API Insights tab)."""
    apis = (
        db.query(MonitoredAPI, User.email)
        .outerjoin(User, User.id == MonitoredAPI.user_id)
        .filter(MonitoredAPI.is_active.is_(True))
        .order_by(MonitoredAPI.id).all()
    )
    out = []
    for a, owner in apis:
        res = analyze(db.execute(RISK_ROWS, {"api_id": a.id}).all())
        out.append({
            "api_id": a.id,
            "name": a.name,
            "owner": owner,
            "ready": res["ready"],
            "risk_level": res.get("risk_level"),
            "risk_score": res.get("risk_score"),
        })
    return out


# ---------------- audit log ----------------

@router.get("/audit")
def audit_log(
    limit: int = Query(300, ge=1, le=1000),
    action: Optional[str] = None,
    result: Optional[str] = None,
    hours: Optional[int] = Query(None, ge=1, le=24 * 365),
    q: Optional[str] = None,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    query = db.query(AuditLog)
    if action:
        query = query.filter(AuditLog.action == action)
    if result:
        query = query.filter(AuditLog.result == result)
    if hours:
        query = query.filter(AuditLog.created_at > datetime.now(timezone.utc) - timedelta(hours=hours))
    if q:
        like = f"%{q.lower()}%"
        query = query.filter(
            func.lower(AuditLog.actor).like(like) | func.lower(func.coalesce(AuditLog.target, "")).like(like)
        )
    rows = query.order_by(AuditLog.id.desc()).limit(limit).all()
    return [
        {
            "id": r.id,
            "time": r.created_at.isoformat() if r.created_at else None,
            "actor": r.actor,
            "action": r.action,
            "target": r.target,
            "result": r.result,
        }
        for r in rows
    ]


# ---------------- bulk actions ----------------

class BulkUsers(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200)
    action: Literal["suspend", "reactivate", "delete"]


class BulkApis(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200)
    action: Literal["pause", "resume", "delete"]


def _purge_apis(db: Session, api_ids: list[int]):
    if not api_ids:
        return
    db.query(CheckResult).filter(CheckResult.api_id.in_(api_ids)).delete(synchronize_session=False)
    db.query(Incident).filter(Incident.api_id.in_(api_ids)).delete(synchronize_session=False)
    db.query(AlertRule).filter(AlertRule.api_id.in_(api_ids)).delete(synchronize_session=False)
    db.query(MonitoredAPI).filter(MonitoredAPI.id.in_(api_ids)).delete(synchronize_session=False)


@router.post("/users/bulk")
def bulk_users(payload: BulkUsers, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)):
    done, skipped = 0, []
    for uid in dict.fromkeys(payload.ids):
        u = db.get(User, uid)
        if not u:
            skipped.append({"id": uid, "reason": "Not found"})
            continue
        if u.id == admin.id or u.role == "admin":
            skipped.append({"id": uid, "reason": "Admin accounts are protected"})
            continue
        if payload.action == "suspend":
            u.is_active = False
            log_action(db, admin.email, "USER_SUSPENDED", u.email)
        elif payload.action == "reactivate":
            u.is_active = True
            log_action(db, admin.email, "USER_REACTIVATED", u.email)
        else:
            api_ids = [r[0] for r in db.query(MonitoredAPI.id).filter(MonitoredAPI.user_id == u.id).all()]
            _purge_apis(db, api_ids)
            log_action(db, admin.email, "USER_DELETED", u.email)
            db.delete(u)
        done += 1
    db.commit()
    return {"done": done, "skipped": skipped}


@router.post("/apis/bulk")
def bulk_apis(payload: BulkApis, db: Session = Depends(get_db),
              admin: User = Depends(require_admin)):
    done, skipped = 0, []
    for aid in dict.fromkeys(payload.ids):
        a = db.get(MonitoredAPI, aid)
        if not a:
            skipped.append({"id": aid, "reason": "Not found"})
            continue
        if payload.action == "pause":
            a.is_active = False
            log_action(db, admin.email, "API_MONITOR_PAUSED", a.name)
        elif payload.action == "resume":
            a.is_active = True
            log_action(db, admin.email, "API_MONITOR_RESUMED", a.name)
        else:
            name = a.name
            _purge_apis(db, [a.id])
            log_action(db, admin.email, "API_DELETED", name)
        done += 1
    db.commit()
    return {"done": done, "skipped": skipped}


# ---------------- system health ----------------

PER_DAY_SQL = text("""
    SELECT date_trunc('day', time) AS day, COUNT(*) AS checks,
           COUNT(*) FILTER (WHERE NOT success) AS failures
    FROM check_results
    WHERE time > now() - interval '7 days'
    GROUP BY day ORDER BY day
""")


def _iso(d):
    return d.isoformat() if d else None


@router.get("/system")
def system_health(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    now = datetime.now(timezone.utc)
    last_loop = checker_state["last_loop"]
    running = bool(last_loop and (now - last_loop).total_seconds() < 30)

    checks_last_hour = (db.query(func.count(CheckResult.api_id))
                        .filter(CheckResult.time > now - timedelta(hours=1)).scalar() or 0)
    total_rows = db.query(func.count(CheckResult.api_id)).scalar() or 0
    oldest = db.query(func.min(CheckResult.time)).scalar()
    db_size = db.execute(text("SELECT pg_database_size(current_database())")).scalar()
    per_day = [
        {"day": _iso(r.day), "checks": r.checks, "failures": r.failures}
        for r in db.execute(PER_DAY_SQL).all()
    ]

    return {
        "checker": {
            "running": running,
            "last_loop": _iso(last_loop),
            "last_check": _iso(checker_state["last_check"]),
            "last_error": checker_state["last_error"],
            "checks_since_start": checker_state["checks_since_start"],
            "started_at": _iso(checker_state["started_at"]),
            "uptime_seconds": int((now - checker_state["started_at"]).total_seconds()),
        },
        "database": {
            "size_bytes": db_size,
            "total_checks": total_rows,
            "checks_last_hour": checks_last_hour,
            "oldest_check": _iso(oldest),
            "per_day": per_day,
        },
        "apis": {
            "total": db.query(func.count(MonitoredAPI.id)).scalar() or 0,
            "active": db.query(func.count(MonitoredAPI.id)).filter(MonitoredAPI.is_active.is_(True)).scalar() or 0,
        },
        "email": {
            "configured": smtp_configured(),
            "sent": email_stats["sent"],
            "failed": email_stats["failed"],
            "last_error": email_stats["last_error"],
            "last_sent_at": email_stats["last_sent_at"],
        },
    }


# ---------------- fleet forecast (predictions for every API) ----------------

FORECAST_ROWS = text("""
    SELECT time, response_time_ms, success
    FROM check_results
    WHERE api_id = :api_id AND time > now() - interval '6 hours'
    ORDER BY time ASC
""")


@router.get("/forecast")
def fleet_forecast(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Next-hour prediction for every active API + a simple storage projection."""
    apis = (
        db.query(MonitoredAPI, User.email)
        .outerjoin(User, User.id == MonitoredAPI.user_id)
        .filter(MonitoredAPI.is_active.is_(True))
        .order_by(MonitoredAPI.id).all()
    )
    items = []
    for a, owner in apis:
        res = predict_forecast(db.execute(FORECAST_ROWS, {"api_id": a.id}).all())
        item = {"api_id": a.id, "name": a.name, "owner": owner, "ready": res["ready"]}
        if res["ready"]:
            item.update({
                "trend": res["trend"],
                "change_percent": res["change_percent"],
                "predicted_fail_percent": res["predicted_fail_percent"],
                "downtime_risk": res["downtime_risk"],
                "risk_level": res["risk_level"],
                "current_ms": res["history"][-1]["avg_ms"] if res["history"] else None,
                "predicted_ms": res["forecast"][-1]["predicted_ms"] if res["forecast"] else None,
            })
        else:
            item.update({"buckets": res.get("buckets", 0), "needed": res.get("needed")})
        items.append(item)

    # storage projection from the average checks per day
    days = [r.checks for r in db.execute(PER_DAY_SQL).all()]
    if len(days) >= 2:
        days = days[:-1]  # the last day is only partly done
    per_day = round(sum(days) / len(days)) if days else 0
    total_rows = db.query(func.count(CheckResult.api_id)).scalar() or 0
    try:
        size = db.execute(text("SELECT pg_database_size(current_database())")).scalar()
    except Exception:
        db.rollback()
        size = None
    bytes_per_row = (size / total_rows) if size and total_rows else None
    projected_rows = total_rows + per_day * 30
    return {
        "apis": items,
        "capacity": {
            "checks_per_day": per_day,
            "total_checks": total_rows,
            "projected_rows_30d": projected_rows,
            "projected_size_30d_bytes": int(bytes_per_row * projected_rows) if bytes_per_row else None,
        },
    }
