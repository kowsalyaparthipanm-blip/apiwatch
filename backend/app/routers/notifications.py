from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..auth import require_admin
from ..database import get_db
from ..models import AuditLog, Incident, MonitoredAPI, QuotaRequest, User

router = APIRouter(prefix="/admin/notifications", tags=["admin"])

WINDOW_DAYS = 7     # older events never show in the bell
MAX_ITEMS = 30


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


@router.get("")
def notifications(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    """Bell feed, built from data that already exists: incidents, signups, lockouts, quota requests."""
    since = datetime.now(timezone.utc) - timedelta(days=WINDOW_DAYS)
    seen = _aware(admin.notifications_seen_at)
    items = []

    for inc, api_name in (db.query(Incident, MonitoredAPI.name)
                          .join(MonitoredAPI, MonitoredAPI.id == Incident.api_id)
                          .filter(Incident.started_at > since)
                          .order_by(Incident.id.desc()).limit(MAX_ITEMS).all()):
        items.append({
            "key": f"incident-{inc.id}", "type": "incident", "time": inc.started_at,
            "title": f"Incident on {api_name}",
            "text": (inc.reason or "")[:120], "link": "/admin/incidents",
        })

    for row in (db.query(AuditLog)
                .filter(AuditLog.action.in_(["USER_SIGNUP", "LOGIN_LOCKED"]),
                        AuditLog.created_at > since)
                .order_by(AuditLog.id.desc()).limit(MAX_ITEMS).all()):
        if row.action == "USER_SIGNUP":
            items.append({
                "key": f"audit-{row.id}", "type": "signup", "time": row.created_at,
                "title": "New user signed up", "text": row.actor, "link": "/admin/users",
            })
        else:
            items.append({
                "key": f"audit-{row.id}", "type": "locked", "time": row.created_at,
                "title": "Account locked", "text": f"{row.actor} - {row.target or ''}".strip(" -"),
                "link": "/admin/settings",
            })

    for req, email in (db.query(QuotaRequest, User.email)
                       .join(User, User.id == QuotaRequest.user_id)
                       .filter(QuotaRequest.created_at > since)
                       .order_by(QuotaRequest.id.desc()).limit(MAX_ITEMS).all()):
        items.append({
            "key": f"quota-{req.id}", "type": "quota", "time": req.created_at,
            "title": "Quota request", "text": f"{email} wants +{req.extra_apis} APIs",
            "link": "/admin/quota-requests",
        })

    items.sort(key=lambda i: _aware(i["time"]) or since, reverse=True)
    items = items[:MAX_ITEMS]
    for i in items:
        t = _aware(i["time"])
        i["unread"] = seen is None or (t is not None and t > seen)
        i["time"] = t.isoformat() if t else None

    return {"unread": sum(1 for i in items if i["unread"]), "items": items}


@router.post("/read")
def mark_read(db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    admin.notifications_seen_at = datetime.now(timezone.utc)
    db.commit()
    return {"unread": 0}
