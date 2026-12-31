from datetime import datetime, timezone
from types import SimpleNamespace
from urllib.parse import urlparse
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from .. import settings_store as cfg
from ..audit import log_action
from ..auth import get_current_user, require_admin
from ..checker import check_one, run_manual_check
from ..maint import active_until
from ..netguard import BlockedTarget, Unresolvable, ensure_host_allowed
from ..secrets_box import SecretError, get_request, set_request
from ..ssl_monitor import check_api_ssl
from ..database import get_db
from ..models import MonitoredAPI, CheckResult, User, AlertRule, Incident
from ..ratelimit import API_COOLDOWN, USER_LIMIT, allow, reserve_manual_check
from ..schemas import APICreate, APIUpdate, APIOut, APIOptions, MAX_HEADERS

router = APIRouter(prefix="/apis", tags=["apis"])

DEFAULT_SLA = 99.9
NO_BODY_METHODS = ("GET", "HEAD")


def _guard_url(url: str, user: User):
    """Refuses addresses that point into private or internal networks."""
    p = urlparse(url)
    try:
        ensure_host_allowed(p.hostname, p.port)
    except Unresolvable:
        return                      # the host may simply not be online yet
    except BlockedTarget as e:
        hint = (" (admin: set ALLOW_PRIVATE_TARGETS=true in .env for local development)"
                if user.role == "admin" else "")
        raise HTTPException(400, f"This address is not allowed: {e}{hint}")


def _http_only(api):
    """Heartbeat monitors are never called by APIWatch, so URL checks, tests and SSL do not apply."""
    if (getattr(api, "check_type", None) or "http") != "http":
        raise HTTPException(409, "This setting applies to HTTP monitors only. It cannot be used here.")


def _merged_request(api, data: dict):
    """Applies header, body and method changes on top of what is saved.
    Returns (method, headers, body). Secret values stay on the server."""
    try:
        headers, body = get_request(api)
    except SecretError:
        headers, body = {}, None    # unreadable data is replaced, not kept
    headers = dict(headers)
    for name in data.get("headers_remove") or []:
        for k in [k for k in headers if k.lower() == name.lower()]:
            del headers[k]
    for name, value in (data.get("headers_set") or {}).items():
        for k in [k for k in headers if k.lower() == name.lower()]:
            del headers[k]
        headers[name] = value
    if len(headers) > MAX_HEADERS:
        raise HTTPException(400, f"At most {MAX_HEADERS} headers are allowed")
    if "request_body" in data:
        body = data["request_body"]
        if body is not None and not body.strip():
            body = None
    method = data.get("method") or api.method
    if method in NO_BODY_METHODS:
        body = None
    return method, headers, body

SLA_DAILY = text("""
    SELECT date_trunc('day', time AT TIME ZONE 'UTC') AS day,
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE success) AS ok
    FROM check_results
    WHERE api_id = :api_id AND time > now() - CAST(:win AS interval)
    GROUP BY 1
    ORDER BY 1
""")
SLA_FIRST = text("""
    SELECT MIN(time) FROM check_results
    WHERE api_id = :api_id AND time > now() - CAST(:win AS interval)
""")


def get_owned(db: Session, api_id: int, user: User) -> MonitoredAPI:
    api = db.get(MonitoredAPI, api_id)
    if not api or (api.user_id != user.id and user.role != "admin"):
        raise HTTPException(404, "API not found")
    return api


@router.post("", response_model=APIOut, status_code=201)
def create_api(payload: APICreate, db: Session = Depends(get_db),
               user: User = Depends(get_current_user)):
    if user.role != "admin":
        used = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).count()
        if used >= user.api_quota:
            raise HTTPException(
                403, f"API limit reached ({user.api_quota}). Contact the admin to raise it."
            )
    if payload.request_body and payload.method in NO_BODY_METHODS:
        raise HTTPException(400, "A request body needs the POST, PUT, PATCH or DELETE method")
    _guard_url(str(payload.url), user)
    api = MonitoredAPI(
        name=payload.name,
        url=str(payload.url),
        method=payload.method,
        headers={},
        interval_seconds=payload.interval_seconds,
        group_name=payload.group_name,
        user_id=user.id,
    )
    set_request(api, payload.headers, payload.request_body)
    db.add(api)
    log_action(db, user.email, "API_ENDPOINT_CREATED", payload.name)
    db.commit()
    db.refresh(api)
    return api


@router.get("/quota")
def my_quota(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    used = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).count()
    return {"used": used, "quota": None if user.role == "admin" else user.api_quota}


@router.get("", response_model=List[APIOut])
def list_apis(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return (db.query(MonitoredAPI)
            .filter(MonitoredAPI.user_id == user.id)
            .order_by(MonitoredAPI.id).all())


@router.get("/{api_id}", response_model=APIOut)
def get_api(api_id: int, db: Session = Depends(get_db),
            user: User = Depends(get_current_user)):
    return get_owned(db, api_id, user)


@router.post("/{api_id}/check-now")
def check_now(api_id: int, db: Session = Depends(get_db),
              user: User = Depends(get_current_user)):
    """Runs one check immediately. Owner or admin only; rate limited."""
    api = get_owned(db, api_id, user)  # 404 for someone else's API
    if api.check_type not in ("tcp", "dns"):
        _http_only(api)
    if not api.is_active:
        raise HTTPException(409, "This API is paused, so it can't be checked right now.")
    if cfg.get(db, "maintenance_enabled"):
        raise HTTPException(409, "Checks are on hold during platform maintenance.")
    until = active_until(db, api)
    if until:
        raise HTTPException(409, f"This API is in a maintenance window until {until:%Y-%m-%d %H:%M} UTC.")

    blocked = reserve_manual_check(user.id, api.id, user.role == "admin")
    if blocked:
        wait, reason = blocked
        if reason == "limit":
            minutes = max(1, round(wait / 60))
            message = (f"You've used all {USER_LIMIT} manual checks for this hour. "
                       f"Try again in about {minutes} min.")
        else:
            message = f"Please wait {wait}s before checking again."
        raise HTTPException(
            429,
            detail={"message": message, "retry_after": wait},
            headers={"Retry-After": str(wait)},
        )

    r = run_manual_check(db, api)
    return {
        "time": r.time.isoformat(),
        "status_code": r.status_code,
        "response_time_ms": r.response_time_ms,
        "success": r.success,
        "error_message": r.error_message,
        "next_check_in": API_COOLDOWN,
    }


@router.get("/{api_id}/sla")
def get_sla(api_id: int, days: int = Query(30, ge=1, le=90),
            db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Uptime against the SLA goal, plus how much of the error budget is used."""
    api = get_owned(db, api_id, user)
    target = api.sla_target or DEFAULT_SLA
    win = f"{days} days"
    rows = db.execute(SLA_DAILY, {"api_id": api.id, "win": win}).all()
    first = db.execute(SLA_FIRST, {"api_id": api.id, "win": win}).scalar()

    total = sum(r.total for r in rows)
    ok = sum(r.ok for r in rows)
    failed = total - ok
    interval = api.interval_seconds or 60
    allowed = total * (1 - target / 100)          # failed checks the goal allows

    if total == 0:
        status, uptime, used = "no_data", None, None
    else:
        uptime = round(ok / total * 100, 3)
        used = round(failed / allowed * 100, 1) if allowed > 0 else 0.0
        status = "breached" if uptime < target else ("at_risk" if used >= 80 else "met")

    return {
        "days": days,
        "target": target,
        "status": status,
        "uptime_percent": uptime,
        "total_checks": total,
        "failed_checks": failed,
        "data_since": first.isoformat() if first else None,
        "budget": {
            "allowed_failures": round(allowed, 1),
            "used_percent": used,
            "remaining_percent": None if used is None else round(max(0.0, 100 - used), 1),
            "allowed_downtime_minutes": round(allowed * interval / 60, 1),
            "est_downtime_minutes": round(failed * interval / 60, 1),
        },
        "daily": [
            {
                "day": r.day.date().isoformat(),
                "total": r.total,
                "failed": r.total - r.ok,
                "uptime_percent": round(r.ok / r.total * 100, 3),
            }
            for r in rows
        ],
    }


@router.patch("/{api_id}/options", response_model=APIOut)
def update_options(api_id: int, payload: APIOptions, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    """Owner (or admin) changes check settings, SLA goal and public-page visibility."""
    api = get_owned(db, api_id, user)
    data = payload.model_dump(exclude_unset=True)
    if not data:
        raise HTTPException(400, "Nothing to change")
    if "keyword" in data:
        data["keyword"] = (data["keyword"] or "").strip() or None
    if "group_name" in data:
        data["group_name"] = (data["group_name"] or "").strip() or None
    if "assertions" in data:
        data["assertions"] = data["assertions"] or None
    for key in ("is_public", "ssl_monitor"):      # these two cannot be null
        if key in data and data[key] is None:
            data.pop(key)
    if any(k in data for k in ("method", "request_body", "headers_set", "headers_remove")):
        method, headers, body = _merged_request(api, data)
        api.method = method
        set_request(api, headers, body)
    if data.get("ssl_monitor") is True and not api.ssl_monitor:
        api.ssl_checked_at = None                  # read the certificate again soon
    for key in ("method", "request_body", "headers_set", "headers_remove"):
        data.pop(key, None)
    for key, value in data.items():
        setattr(api, key, value)
    log_action(db, user.email, "API_OPTIONS_UPDATED", api.name)
    db.commit()
    db.refresh(api)
    return api


@router.post("/{api_id}/options/test")
def test_options(api_id: int, payload: APIOptions, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    """Runs one check with the settings from the form WITHOUT saving anything,
    so a bad keyword or status code is caught before it marks the API down."""
    api = get_owned(db, api_id, user)
    _http_only(api)
    wait = allow(f"optest:{user.id}", 10, 60)
    if wait:
        raise HTTPException(
            429,
            detail={"message": f"Too many tests. Try again in {wait}s.", "retry_after": wait},
            headers={"Retry-After": str(wait)},
        )
    data = payload.model_dump(exclude_unset=True)
    method, headers, body = _merged_request(api, data)
    probe = SimpleNamespace(
        id=api.id, method=method, url=api.url, headers=headers, request_body=body,
        timeout_seconds=data.get("timeout_seconds", api.timeout_seconds),
        expected_status=data.get("expected_status", api.expected_status),
        keyword=(data.get("keyword", api.keyword) or None),
        assertions=data.get("assertions", api.assertions),
    )
    r = check_one(probe)
    return {
        "success": r.success,
        "status_code": r.status_code,
        "response_time_ms": r.response_time_ms,
        "error_message": r.error_message,
    }


@router.post("/{api_id}/ssl-check")
def ssl_check(api_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Reads the HTTPS certificate expiry date now (rate limited)."""
    api = get_owned(db, api_id, user)
    if not (api.url or "").lower().startswith("https://"):
        raise HTTPException(409, "This API does not use HTTPS")
    wait = allow(f"ssl:{user.id}", 6, 60)
    if wait:
        raise HTTPException(
            429,
            detail={"message": f"Please wait {wait}s before checking the certificate again.",
                    "retry_after": wait},
            headers={"Retry-After": str(wait)},
        )
    r = check_api_ssl(db, api)
    return {
        "expires_at": r["expires_at"].isoformat() if r["expires_at"] else None,
        "days_left": r["days_left"],
        "error": r["error"],
    }


# Edit / pause / delete are admin-only
@router.patch("/{api_id}", response_model=APIOut)
def update_api(api_id: int, payload: APIUpdate, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)):
    api = get_owned(db, api_id, admin)
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        if key == "url":
            value = str(value)
            if value != api.url:
                _guard_url(value, admin)
                api.ssl_expires_at = api.ssl_error = api.ssl_alert_level = api.ssl_checked_at = None
        if key == "method":
            value = value.upper()
            if value in NO_BODY_METHODS:
                method, headers, body = _merged_request(api, {"method": value})
                set_request(api, headers, body)
        setattr(api, key, value)
    if set(data) == {"is_active"}:
        action = "API_MONITOR_RESUMED" if api.is_active else "API_MONITOR_PAUSED"
    else:
        action = "API_UPDATED"
    log_action(db, admin.email, action, api.name)
    db.commit()
    db.refresh(api)
    return api


@router.delete("/{api_id}", status_code=204)
def delete_api(api_id: int, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)):
    api = get_owned(db, api_id, admin)
    name = api.name
    db.query(CheckResult).filter(CheckResult.api_id == api_id).delete()
    db.query(Incident).filter(Incident.api_id == api_id).delete()
    db.query(AlertRule).filter(AlertRule.api_id == api_id).delete()
    db.delete(api)
    log_action(db, admin.email, "API_DELETED", name)
    db.commit()
