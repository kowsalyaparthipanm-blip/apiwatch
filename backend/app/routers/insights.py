"""Admin overview widgets and the suspicious-activity panel."""
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from ..auth import require_admin
from ..database import get_db
from ..models import AuditLog, Incident, MonitoredAPI, User

router = APIRouter(prefix="/admin", tags=["admin"])

# ---- suspicious activity rules (last 24 hours) ----
WINDOW_HOURS = 24
FAILED_LOGINS_MIN = 3       # one account with this many wrong passwords
SIGNUPS_PER_IP_MIN = 3      # one IP creating this many accounts
ACCOUNTS_PER_IP_MIN = 3     # one IP failing logins on this many different accounts


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _iso(dt):
    dt = _aware(dt)
    return dt.isoformat() if dt else None


SLOWEST_SQL = text("""
    SELECT api_id, COUNT(*) AS checks, AVG(response_time_ms) AS avg_ms,
           percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms) AS p95_ms
    FROM check_results
    WHERE time > now() - interval '24 hours' AND response_time_ms IS NOT NULL
    GROUP BY api_id
    HAVING COUNT(*) >= 3
    ORDER BY AVG(response_time_ms) DESC
    LIMIT 5
""")


def slowest_apis(db: Session) -> list[dict]:
    """Top 5 slowest APIs, last 24h (also used by the summary email)."""
    slow_rows = db.execute(SLOWEST_SQL).all()
    names = {}
    if slow_rows:
        ids = [r.api_id for r in slow_rows]
        for a, owner in (db.query(MonitoredAPI, User.email)
                         .outerjoin(User, User.id == MonitoredAPI.user_id)
                         .filter(MonitoredAPI.id.in_(ids)).all()):
            names[a.id] = (a.name, owner)
    return [{
        "api_id": r.api_id,
        "name": names.get(r.api_id, ("API " + str(r.api_id), None))[0],
        "owner": names.get(r.api_id, (None, None))[1],
        "avg_ms": round(float(r.avg_ms), 1),
        "p95_ms": round(float(r.p95_ms), 1) if r.p95_ms is not None else None,
        "checks": r.checks,
    } for r in slow_rows]


@router.get("/insights")
def insights(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    now = datetime.now(timezone.utc)

    # 1) top 5 slowest APIs, last 24h
    slowest = slowest_apis(db)

    # 2) users whose APIs had the most incidents, last 30 days
    since30 = now - timedelta(days=30)
    inc_rows = (db.query(User.id, User.email, func.count(Incident.id).label("n"))
                .join(Incident, Incident.user_id == User.id)
                .filter(Incident.started_at > since30)
                .group_by(User.id, User.email)
                .order_by(func.count(Incident.id).desc()).limit(5).all())
    incident_users = [{"user_id": r.id, "email": r.email, "incidents": r.n} for r in inc_rows]

    # 3) signups per day, last 14 days (days with no signups show 0)
    since14 = (now - timedelta(days=13)).replace(hour=0, minute=0, second=0, microsecond=0)
    per_day = defaultdict(int)
    for (created,) in db.query(User.created_at).filter(User.created_at >= since14).all():
        if created:
            per_day[_aware(created).date().isoformat()] += 1
    signups = []
    for i in range(14):
        day = (since14 + timedelta(days=i)).date().isoformat()
        signups.append({"day": day, "signups": per_day.get(day, 0)})

    return {"slowest": slowest, "incident_users": incident_users, "signups": signups}


@router.get("/suspicious")
def suspicious(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    return suspicious_summary(db)


def suspicious_summary(db: Session) -> dict:
    now = datetime.now(timezone.utc)
    since = now - timedelta(hours=WINDOW_HOURS)

    # 1) accounts with many wrong passwords
    failed = (db.query(AuditLog.actor, func.count(AuditLog.id), func.max(AuditLog.created_at))
              .filter(AuditLog.action == "LOGIN_FAILED", AuditLog.created_at > since)
              .group_by(AuditLog.actor).all())
    locked_events = {a for (a,) in db.query(AuditLog.actor)
                     .filter(AuditLog.action == "LOGIN_LOCKED", AuditLog.created_at > since).distinct().all()}
    emails = [a for a, n, _ in failed if n >= FAILED_LOGINS_MIN or a in locked_events]
    users = {u.email: u for u in db.query(User).filter(User.email.in_(emails)).all()} if emails else {}
    failed_logins = []
    for actor, n, last in failed:
        if actor not in emails:
            continue
        u = users.get(actor)
        failed_logins.append({
            "email": actor, "attempts": n, "last_at": _iso(last),
            "account_exists": u is not None,
            "locked_now": bool(u and u.locked_until and _aware(u.locked_until) > now),
            "was_locked": actor in locked_events,
        })
    failed_logins.sort(key=lambda r: r["attempts"], reverse=True)

    # 2) one IP creating many accounts
    signup_rows = (db.query(AuditLog.ip, AuditLog.actor, AuditLog.created_at)
                   .filter(AuditLog.action == "USER_SIGNUP", AuditLog.created_at > since,
                           AuditLog.ip.isnot(None)).all())
    by_ip = defaultdict(list)
    for ip, actor, created in signup_rows:
        by_ip[ip].append((actor, created))
    signup_ips = [{
        "ip": ip, "count": len(v), "emails": [a for a, _ in v][:10],
        "last_at": _iso(max(c for _, c in v)),
    } for ip, v in by_ip.items() if len(v) >= SIGNUPS_PER_IP_MIN]
    signup_ips.sort(key=lambda r: r["count"], reverse=True)

    # 3) one IP failing logins on many different accounts
    fail_rows = (db.query(AuditLog.ip, AuditLog.actor, AuditLog.created_at)
                 .filter(AuditLog.action == "LOGIN_FAILED", AuditLog.created_at > since,
                         AuditLog.ip.isnot(None)).all())
    spray = defaultdict(list)
    for ip, actor, created in fail_rows:
        spray[ip].append((actor, created))
    spray_ips = []
    for ip, v in spray.items():
        distinct = {a for a, _ in v}
        if len(distinct) >= ACCOUNTS_PER_IP_MIN:
            spray_ips.append({
                "ip": ip, "accounts": len(distinct), "attempts": len(v),
                "emails": sorted(distinct)[:10], "last_at": _iso(max(c for _, c in v)),
            })
    spray_ips.sort(key=lambda r: r["accounts"], reverse=True)

    return {
        "window_hours": WINDOW_HOURS,
        "rules": {
            "failed_logins_min": FAILED_LOGINS_MIN,
            "signups_per_ip_min": SIGNUPS_PER_IP_MIN,
            "accounts_per_ip_min": ACCOUNTS_PER_IP_MIN,
        },
        "total": len(failed_logins) + len(signup_ips) + len(spray_ips),
        "failed_logins": failed_logins,
        "signup_ips": signup_ips,
        "spray_ips": spray_ips,
    }
