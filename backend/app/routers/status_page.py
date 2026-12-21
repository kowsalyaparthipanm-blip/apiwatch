"""Public status page.

Owner side (login needed): turn the page on, set a title, choose which APIs appear,
replace the link. Public side (no login): GET /public/status/{slug}.

What the public can see: service names, up/down state, 30-day uptime, daily bars and
recent incident times. Never shown: URLs, headers, incident reasons, emails or ids.
"""
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..maint import active_scope, in_maintenance
from ..models import Incident, MaintenanceWindow, MonitoredAPI, User
from ..ratelimit import allow

router = APIRouter(prefix="/status-page", tags=["status-page"])
public_router = APIRouter(prefix="/public", tags=["public"])

SLUG_RE = re.compile(r"[A-Za-z0-9_-]{8,64}")
CACHE_SECONDS = 30
PUBLIC_LIMIT = 60          # requests per minute per IP
MAX_SERVICES = 50
DAYS = 30

_cache: dict = {}          # slug -> (monotonic time, payload)

DAILY = text("""
    SELECT api_id,
           CAST(date_trunc('day', time AT TIME ZONE 'UTC') AS date) AS day,
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE success) AS ok
    FROM check_results
    WHERE api_id IN :ids AND time > now() - interval '30 days'
    GROUP BY 1, 2
""").bindparams(bindparam("ids", expanding=True))

LAST_HOUR = text("""
    SELECT api_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE success) AS ok
    FROM check_results
    WHERE api_id IN :ids AND time > now() - interval '1 hour'
    GROUP BY 1
""").bindparams(bindparam("ids", expanding=True))


def _iso(dt):
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _aw(dt):
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _new_slug(db: Session) -> str:
    for _ in range(5):
        slug = secrets.token_urlsafe(9)      # 12 characters, ~72 bits
        if not db.query(User.id).filter(User.status_slug == slug).first():
            return slug
    raise HTTPException(500, "Could not create a link, please try again")


# ---------------- owner side ----------------

class PageUpdate(BaseModel):
    model_config = {"extra": "forbid"}
    enabled: Optional[bool] = None
    title: Optional[str] = Field(default=None, max_length=80)


def _mine(db: Session, user: User) -> dict:
    apis = (db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id)
            .order_by(MonitoredAPI.id).all())
    return {
        "enabled": bool(user.status_slug),
        "slug": user.status_slug,
        "title": user.status_title or "",
        "apis": [{"id": a.id, "name": a.name, "is_public": bool(a.is_public),
                  "is_active": bool(a.is_active)} for a in apis],
    }


@router.get("/me")
def my_page(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _mine(db, user)


@router.put("/me")
def update_page(payload: PageUpdate, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(400, "Nothing to change")
    if "title" in data:
        user.status_title = (data["title"] or "").strip() or None
    if data.get("enabled") is True and not user.status_slug:
        user.status_slug = _new_slug(db)
        log_action(db, user.email, "STATUS_PAGE_ENABLED")
    elif data.get("enabled") is False and user.status_slug:
        _cache.pop(user.status_slug, None)
        user.status_slug = None
        log_action(db, user.email, "STATUS_PAGE_DISABLED")
    db.commit()
    if user.status_slug:
        _cache.pop(user.status_slug, None)
    return _mine(db, user)


@router.post("/me/rotate")
def rotate_link(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """New link; the old one stops working at once (use it if the link leaked)."""
    if not user.status_slug:
        raise HTTPException(409, "Turn the status page on first")
    _cache.pop(user.status_slug, None)
    user.status_slug = _new_slug(db)
    log_action(db, user.email, "STATUS_PAGE_LINK_ROTATED")
    db.commit()
    return _mine(db, user)


# ---------------- public side ----------------

def _build(db: Session, user: User) -> dict:
    apis = (db.query(MonitoredAPI)
            .filter(MonitoredAPI.user_id == user.id, MonitoredAPI.is_public.is_(True))
            .order_by(MonitoredAPI.id).limit(MAX_SERVICES).all())
    ids = [a.id for a in apis]
    today = datetime.now(timezone.utc).date()
    day_list = [today - timedelta(days=DAYS - 1 - i) for i in range(DAYS)]

    daily: dict = {}
    hour: dict = {}
    incidents = []
    upcoming = []
    scope = active_scope(db)
    if ids:
        for r in db.execute(DAILY, {"ids": ids}).all():
            daily.setdefault(r.api_id, {})[r.day] = (r.total, r.ok)
        for r in db.execute(LAST_HOUR, {"ids": ids}).all():
            hour[r.api_id] = (r.total, r.ok)
        since = datetime.now(timezone.utc) - timedelta(days=14)
        names = {a.id: a.name for a in apis}
        for i in (db.query(Incident).filter(Incident.api_id.in_(ids), Incident.started_at > since)
                  .order_by(Incident.started_at.desc()).limit(20).all()):
            incidents.append({
                "service": names.get(i.api_id, ""),
                "started_at": _iso(i.started_at),
                "resolved_at": _iso(i.resolved_at),
                "ongoing": i.status == "open",
            })

    if ids:
        now = datetime.now(timezone.utc)
        names = {a.id: a.name for a in apis}
        for w in (db.query(MaintenanceWindow)
                  .filter(MaintenanceWindow.user_id == user.id,
                          MaintenanceWindow.ends_at > now,
                          MaintenanceWindow.starts_at < now + timedelta(days=14))
                  .order_by(MaintenanceWindow.starts_at).limit(10).all()):
            if w.api_id is not None and w.api_id not in names:
                continue                                  # that API is not on the public page
            upcoming.append({
                "services": [names[w.api_id]] if w.api_id is not None else list(names.values()),
                "starts_at": _iso(w.starts_at),
                "ends_at": _iso(w.ends_at),
                "active": _aw(w.starts_at) <= now < _aw(w.ends_at),
            })

    services = []
    for a in apis:
        d = daily.get(a.id, {})
        total = sum(t for t, _ in d.values())
        ok = sum(o for _, o in d.values())
        h_total, h_ok = hour.get(a.id, (0, 0))
        if not a.is_active:
            status = "paused"
        elif in_maintenance(a, scope):
            status = "maintenance"
        elif h_total == 0:
            status = "unknown"
        else:
            up = h_ok / h_total * 100
            status = "down" if up < 90 else ("degraded" if up < 99 else "operational")
        services.append({
            "name": a.name,
            "status": status,
            "uptime_30d": round(ok / total * 100, 2) if total else None,
            "days": [
                {"date": x.isoformat(),
                 "uptime": round(d[x][1] / d[x][0] * 100, 2) if x in d and d[x][0] else None}
                for x in day_list
            ],
        })

    live = [s["status"] for s in services if s["status"] in ("operational", "degraded", "down")]
    if not live and any(s["status"] == "maintenance" for s in services):
        overall = "maintenance"
    elif not live:
        overall = "no_data"
    elif all(s == "down" for s in live):
        overall = "major_outage"
    elif "down" in live:
        overall = "partial_outage"
    elif "degraded" in live:
        overall = "degraded"
    else:
        overall = "operational"

    return {
        "title": user.status_title or "Service status",
        "overall": overall,
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "services": services,
        "incidents": incidents,
        "maintenance": upcoming,
    }


@public_router.get("/status/{slug}")
def public_status(slug: str, request: Request, response: Response,
                  db: Session = Depends(get_db)):
    # request.client is the direct caller. X-Forwarded-For is not trusted here because
    # anyone can fake it; behind a reverse proxy, configure uvicorn --proxy-headers instead.
    ip = request.client.host if request.client else "unknown"
    wait = allow(f"pub:{ip}", PUBLIC_LIMIT, 60)
    if wait:
        raise HTTPException(429, "Too many requests", headers={"Retry-After": str(wait)})
    if not SLUG_RE.fullmatch(slug):
        raise HTTPException(404, "Status page not found")

    hit = _cache.get(slug)
    if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
        payload = hit[1]
    else:
        user = (db.query(User)
                .filter(User.status_slug == slug, User.is_active.is_(True)).first())
        if not user:
            raise HTTPException(404, "Status page not found")
        payload = _build(db, user)
        _cache[slug] = (time.monotonic(), payload)

    response.headers["Cache-Control"] = f"public, max-age={CACHE_SECONDS}"
    return payload
