"""Public status page.

Owner side (login needed): turn the page on, set a title, choose which APIs appear,
replace the link. Public side (no login): GET /public/status/{slug}.

What the public can se"""Public status page.

Owner side (login needed): turn the page on, set a title, choose which APIs appear,
replace the link. Public side (no login): GET /public/status/{slug}.

What the public can see: service names, up/down state, 30-day uptime, daily bars and
recent incident times. Never shown: URLs, headers, incident reasons, emails or ids.
"""
import html
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..maint import active_scope, in_maintenance
from ..models import DailyRollup, Incident, IncidentUpdate, MaintenanceWindow, MonitoredAPI, User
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
    shown = user.status_days or DAYS
    day_list = [today - timedelta(days=shown - 1 - i) for i in range(shown)]

    daily: dict = {}
    hour: dict = {}
    incidents = []
    upcoming = []
    scope = active_scope(db)
    if ids:
        for r in db.execute(DAILY, {"ids": ids}).all():
            daily.setdefault(r.api_id, {})[r.day] = (r.total, r.ok)
        # finished days come from the roll-up table: it is kept longer than raw checks
        for r in db.query(DailyRollup).filter(DailyRollup.api_id.in_(ids), DailyRollup.day >= day_list[0],
                                              DailyRollup.day < today):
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
                "updates": [],
                "_id": i.id,
            })
        # only updates the owner marked as public; the reason text stays private
        by_id = {x["_id"]: x for x in incidents}
        if by_id:
            for u in (db.query(IncidentUpdate)
                      .filter(IncidentUpdate.incident_id.in_(list(by_id)), IncidentUpdate.is_public.is_(True))
                      .order_by(IncidentUpdate.created_at).all()):
                by_id[u.incident_id]["updates"].append({"message": u.message, "at": _iso(u.created_at)})
        for x in incidents:
            x.pop("_id", None)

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
        total = sum(d[x][0] for x in day_list if x in d)
        ok = sum(d[x][1] for x in day_list if x in d)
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
            "description": a.public_description or "",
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
        "footer": user.status_footer or "",
        "has_logo": bool(user.status_logo),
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


# ---------------- badges (for README files and websites) ----------------

BADGE_UPTIME = text("""
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE success) AS ok
    FROM check_results
    WHERE api_id = :id AND time > now() - CAST(:win AS interval)
""")
GREEN, YELLOW, ORANGE, RED, GREY, BLUE = "#4c1", "#dfb317", "#fe7d37", "#e05d44", "#9f9f9f", "#007ec6"
_badge_cache: dict = {}


def _badge_svg(label: str, value: str, color: str) -> str:
    lw, vw = 7 * len(label) + 14, 7 * len(value) + 14
    w = lw + vw
    l, v = html.escape(label), html.escape(value)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="20" role="img" aria-label="{l}: {v}">'
        f'<title>{l}: {v}</title><linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" '
        f'stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>'
        f'<clipPath id="r"><rect width="{w}" height="20" rx="3" fill="#fff"/></clipPath>'
        f'<g clip-path="url(#r)"><rect width="{lw}" height="20" fill="#555"/>'
        f'<rect x="{lw}" width="{vw}" height="20" fill="{color}"/><rect width="{w}" height="20" fill="url(#s)"/></g>'
        f'<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">'
        f'<text x="{lw / 2}" y="14">{l}</text><text x="{lw + vw / 2}" y="14">{v}</text></g></svg>'
    )


@public_router.get("/badge/{slug}/{api_id}/{kind}.svg")
def public_badge(slug: str, api_id: int, kind: str, request: Request,
                 days: int = Query(30, ge=1, le=90), db: Session = Depends(get_db)):
    """A small status or uptime badge. Works only for APIs the owner put on the public page."""
    ip = request.client.host if request.client else "unknown"
    wait = allow(f"pub:{ip}", PUBLIC_LIMIT, 60)
    if wait:
        raise HTTPException(429, "Too many requests", headers={"Retry-After": str(wait)})
    if kind not in ("uptime", "status") or not SLUG_RE.fullmatch(slug):
        raise HTTPException(404, "Not found")

    key = (slug, api_id, kind, days)
    hit = _badge_cache.get(key)
    if hit and time.monotonic() - hit[0] < 60:
        svg = hit[1]
    else:
        user = db.query(User).filter(User.status_slug == slug, User.is_active.is_(True)).first()
        api = db.get(MonitoredAPI, api_id) if user else None
        if not user or not api or api.user_id != user.id or not api.is_public:
            raise HTTPException(404, "Not found")
        if kind == "uptime":
            r = db.execute(BADGE_UPTIME, {"id": api.id, "win": f"{days} days"}).first()
            if not r or not r.total:
                svg = _badge_svg(f"uptime {days}d", "no data", GREY)
            else:
                up = r.ok / r.total * 100
                svg = _badge_svg(f"uptime {days}d", f"{up:.2f}%",
                                 GREEN if up >= 99.9 else YELLOW if up >= 99 else ORANGE if up >= 95 else RED)
        else:
            if not api.is_active:
                value, color = "paused", GREY
            elif in_maintenance(api, active_scope(db)):
                value, color = "maintenance", BLUE
            else:
                h = db.execute(LAST_HOUR, {"ids": [api.id]}).first()
                if not h or not h.total:
                    value, color = "unknown", GREY
                else:
                    up = h.ok / h.total * 100
                    value, color = (("down", RED) if up < 90 else ("degraded", YELLOW) if up < 99
                                    else ("operational", GREEN))
            svg = _badge_svg("status", value, color)
        if len(_badge_cache) > 2000:
            _badge_cache.clear()
        _badge_cache[key] = (time.monotonic(), svg)
    return Response(content=svg, media_type="image/svg+xml", headers={
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    })
e: service names, up/down state, 30-day uptime, daily bars and
recent incident times. Never shown: URLs, headers, incident reasons, emails or ids.
"""
import html
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..maint import active_scope, in_maintenance
from ..models import Incident, IncidentUpdate, MaintenanceWindow, MonitoredAPI, User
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
                "updates": [],
                "_id": i.id,
            })
        # only updates the owner marked as public; the reason text stays private
        by_id = {x["_id"]: x for x in incidents}
        if by_id:
            for u in (db.query(IncidentUpdate)
                      .filter(IncidentUpdate.incident_id.in_(list(by_id)), IncidentUpdate.is_public.is_(True))
                      .order_by(IncidentUpdate.created_at).all()):
                by_id[u.incident_id]["updates"].append({"message": u.message, "at": _iso(u.created_at)})
        for x in incidents:
            x.pop("_id", None)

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


# ---------------- badges (for README files and websites) ----------------

BADGE_UPTIME = text("""
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE success) AS ok
    FROM check_results
    WHERE api_id = :id AND time > now() - CAST(:win AS interval)
""")
GREEN, YELLOW, ORANGE, RED, GREY, BLUE = "#4c1", "#dfb317", "#fe7d37", "#e05d44", "#9f9f9f", "#007ec6"
_badge_cache: dict = {}


def _badge_svg(label: str, value: str, color: str) -> str:
    lw, vw = 7 * len(label) + 14, 7 * len(value) + 14
    w = lw + vw
    l, v = html.escape(label), html.escape(value)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="20" role="img" aria-label="{l}: {v}">'
        f'<title>{l}: {v}</title><linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" '
        f'stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>'
        f'<clipPath id="r"><rect width="{w}" height="20" rx="3" fill="#fff"/></clipPath>'
        f'<g clip-path="url(#r)"><rect width="{lw}" height="20" fill="#555"/>'
        f'<rect x="{lw}" width="{vw}" height="20" fill="{color}"/><rect width="{w}" height="20" fill="url(#s)"/></g>'
        f'<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">'
        f'<text x="{lw / 2}" y="14">{l}</text><text x="{lw + vw / 2}" y="14">{v}</text></g></svg>'
    )


@public_router.get("/badge/{slug}/{api_id}/{kind}.svg")
def public_badge(slug: str, api_id: int, kind: str, request: Request,
                 days: int = Query(30, ge=1, le=90), db: Session = Depends(get_db)):
    """A small status or uptime badge. Works only for APIs the owner put on the public page."""
    ip = request.client.host if request.client else "unknown"
    wait = allow(f"pub:{ip}", PUBLIC_LIMIT, 60)
    if wait:
        raise HTTPException(429, "Too many requests", headers={"Retry-After": str(wait)})
    if kind not in ("uptime", "status") or not SLUG_RE.fullmatch(slug):
        raise HTTPException(404, "Not found")

    key = (slug, api_id, kind, days)
    hit = _badge_cache.get(key)
    if hit and time.monotonic() - hit[0] < 60:
        svg = hit[1]
    else:
        user = db.query(User).filter(User.status_slug == slug, User.is_active.is_(True)).first()
        api = db.get(MonitoredAPI, api_id) if user else None
        if not user or not api or api.user_id != user.id or not api.is_public:
            raise HTTPException(404, "Not found")
        if kind == "uptime":
            r = db.execute(BADGE_UPTIME, {"id": api.id, "win": f"{days} days"}).first()
            if not r or not r.total:
                svg = _badge_svg(f"uptime {days}d", "no data", GREY)
            else:
                up = r.ok / r.total * 100
                svg = _badge_svg(f"uptime {days}d", f"{up:.2f}%",
                                 GREEN if up >= 99.9 else YELLOW if up >= 99 else ORANGE if up >= 95 else RED)
        else:
            if not api.is_active:
                value, color = "paused", GREY
            elif in_maintenance(api, active_scope(db)):
                value, color = "maintenance", BLUE
            else:
                h = db.execute(LAST_HOUR, {"ids": [api.id]}).first()
                if not h or not h.total:
                    value, color = "unknown", GREY
                else:
                    up = h.ok / h.total * 100
                    value, color = (("down", RED) if up < 90 else ("degraded", YELLOW) if up < 99
                                    else ("operational", GREEN))
            svg = _badge_svg("status", value, color)
        if len(_badge_cache) > 2000:
            _badge_cache.clear()
        _badge_cache[key] = (time.monotonic(), svg)
    return Response(content=svg, media_type="image/svg+xml", headers={
        "Cache-Control": "public, max-age=300",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    })
