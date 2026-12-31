import time
import logging
import httpx
from datetime import datetime, timezone
from apscheduler.schedulers.background import BackgroundScheduler
from sqlalchemy import or_

from . import settings_store as cfg
from .database import SessionLocal
from .models import MonitoredAPI, CheckResult, User
from .alert_engine import evaluate_rules
from . import netchecks
from .assertions import evaluate as check_assertions
from .maint import active_scope, in_maintenance
from .netguard import BlockedTarget, Unresolvable, ensure_host_allowed
from .secrets_box import SecretError, get_request

logger = logging.getLogger("apiwatch.checker")
scheduler = BackgroundScheduler()

# api_id -> last check time (monotonic seconds)
_last_run = {}

# read by the admin System health page
state = {
    "started_at": datetime.now(timezone.utc),
    "last_loop": None,    # last time the scheduler loop ran
    "last_check": None,   # last time an API was actually checked
    "last_error": None,
    "checks_since_start": 0,
}


DEFAULT_TIMEOUT = 10.0


def _guard_request(request):
    """Runs for the first request and for every redirect: private addresses are refused."""
    try:
        ensure_host_allowed(request.url.host, request.url.port)
    except Unresolvable:
        pass        # let the HTTP client report the DNS failure in its usual words


def check_one(api) -> CheckResult:
    """Runs one check. `api` only needs: id, method, url and headers (optionally also
    timeout_seconds, expected_status, keyword, request_enc or request_body).
    Unset options keep the old behaviour."""
    start = time.perf_counter()
    status_code = None
    success = False
    error = None
    timeout = float(getattr(api, "timeout_seconds", None) or DEFAULT_TIMEOUT)
    expected = getattr(api, "expected_status", None)
    keyword = (getattr(api, "keyword", None) or "").strip()
    if getattr(api, "check_type", None) in ("tcp", "dns"):
        error = netchecks.run(api, timeout)
        return CheckResult(api_id=api.id, success=error is None, error_message=error,
                           response_time_ms=round((time.perf_counter() - start) * 1000, 2))
    try:
        headers, body = get_request(api)
        headers = dict(headers)
        method = (api.method or "GET").upper()
        kwargs = {}
        if body and method in ("POST", "PUT", "PATCH", "DELETE"):
            kwargs["content"] = body.encode("utf-8")
            if not any(k.lower() == "content-type" for k in headers):
                headers["Content-Type"] = "application/json" if body.lstrip().startswith(("{", "[")) else "text/plain"
        with httpx.Client(timeout=timeout, follow_redirects=True,
                          event_hooks={"request": [_guard_request]}) as client:
            resp = client.request(method, api.url, headers=headers, **kwargs)
        status_code = resp.status_code
        success = (status_code == expected) if expected else (200 <= status_code < 400)
        if not success:
            error = f"HTTP {status_code}" + (f" (expected {expected})" if expected else "")
        elif keyword and keyword.lower() not in resp.text.lower():
            success = False
            error = f'Keyword not found: "{keyword[:40]}"'
        if success and getattr(api, "assertions", None):
            # HEAD answers have no body, so the rules would always fail there
            error = check_assertions(api.assertions, resp.content) if method != "HEAD" else None
            success = error is None
    except BlockedTarget as e:
        error = f"Blocked: {e}"
    except SecretError:
        error = "Saved request settings could not be read. Save the headers again."
    except httpx.TimeoutException:
        error = "Timeout"
    except httpx.RequestError as e:
        error = f"{type(e).__name__}: {e}"
    elapsed_ms = (time.perf_counter() - start) * 1000

    return CheckResult(
        time=datetime.now(timezone.utc),
        api_id=api.id,
        status_code=status_code,
        response_time_ms=round(elapsed_ms, 2),
        success=success,
        error_message=error,
    )


def run_manual_check(db, api: MonitoredAPI) -> CheckResult:
    """Checks one API right now (the "Check now" button).

    The result is saved like a scheduled check, so charts and alert rules see it.
    The scheduler then waits a full interval before checking this API again.
    """
    _last_run[api.id] = time.monotonic()
    result = check_one(api)
    db.add(result)
    db.commit()
    state["last_check"] = datetime.now(timezone.utc)
    state["checks_since_start"] += 1
    try:
        evaluate_rules(db, api)
    except Exception:
        db.rollback()
        logger.exception("Alert evaluation failed for api %s", api.id)
    return result


def run_due_checks():
    """Runs every 5 seconds; checks only APIs whose interval has elapsed."""
    db = SessionLocal()
    state["last_loop"] = datetime.now(timezone.utc)
    try:
        # maintenance mode: no checks, so no incidents and no alert emails
        if cfg.get(db, "maintenance_enabled"):
            return
        # skip paused APIs and APIs owned by suspended users
        apis = (db.query(MonitoredAPI)
                .outerjoin(User, User.id == MonitoredAPI.user_id)
                .filter(MonitoredAPI.is_active.is_(True),
                        or_(MonitoredAPI.check_type.is_(None), MonitoredAPI.check_type.in_(["http", "tcp", "dns"])),
                        or_(User.id.is_(None), User.is_active.is_(True)))
                .all())
        now = time.monotonic()
        scope = active_scope(db)     # planned maintenance: no checks, so no incidents or alerts
        for api in apis:
            last = _last_run.get(api.id, 0)
            if now - last < api.interval_seconds:
                continue
            if in_maintenance(api, scope):
                continue
            _last_run[api.id] = now
            try:
                result = check_one(api)
                db.add(result)
                db.commit()
                state["last_check"] = datetime.now(timezone.utc)
                state["checks_since_start"] += 1
                logger.warning(
                    "Checked %s -> %s, %sms, success=%s",
                    api.name, result.status_code, result.response_time_ms, result.success,
                )
            except Exception:
                db.rollback()
                logger.exception("Saving check failed for api %s", api.id)
                continue

            try:
                evaluate_rules(db, api)
            except Exception:
                db.rollback()
                logger.exception("Alert evaluation failed for api %s", api.id)
    except Exception as e:
        db.rollback()
        state["last_error"] = str(e)[:200]
        logger.exception("Checker loop failed")
    finally:
        db.close()


def start_scheduler():
    scheduler.add_job(run_due_checks, "interval", seconds=5,
                      id="due_checks", max_instances=1, coalesce=True)
    scheduler.start()


def stop_scheduler():
    scheduler.shutdown(wait=False)
