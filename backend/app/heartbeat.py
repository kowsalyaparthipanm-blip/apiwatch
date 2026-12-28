"""Heartbeat (cron job) monitoring.

The user's job calls GET|POST /hb/{token}. A ping is stored as a normal check result (success, or
failure when the job says status=fail), so incidents, alert rules, bell, email, webhooks, quiet hours,
SLA and the status page all work without changes. When no ping arrives in time (expected interval +
grace), the scheduler job below stores a FAILED check result, one per missed interval.

hb_next_miss_at is the moment the next missing ping is recorded. It moves forward on every ping, and is
pushed forward while the monitor is paused, in maintenance, or its owner is suspended, so nothing alerts
and the grace period starts fresh when monitoring resumes.
"""
import hashlib
import logging
import math
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy import or_, update

from . import settings_store as cfg
from .alert_engine import evaluate_rules
from .database import SessionLocal
from .maint import active_scope, in_maintenance
from .models import CheckResult, MonitoredAPI, User
from .secrets_box import decrypt_text, encrypt_text

log = logging.getLogger("apiwatch.heartbeat")

HB_URL = "heartbeat://monitor"      # stored in `url`: it is shown in lists and mails and must never hold the token
MIN_INTERVAL, MAX_INTERVAL = 60, 7 * 24 * 3600
MAX_GRACE = 24 * 3600
DEFAULT_GRACE = 300
MAX_CATCHUP = 3                       # missed intervals recorded in one run (after a long outage of APIWatch itself)
MAX_DURATION_MS = 24 * 3600 * 1000


def is_heartbeat(api) -> bool:
    return (getattr(api, "check_type", None) or "http") == "heartbeat"


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def new_token() -> str:
    return secrets.token_urlsafe(16)          # 128 bits


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def set_token(api: MonitoredAPI, token: str | None = None) -> str:
    token = token or new_token()
    api.hb_token_hash = token_hash(token)
    api.hb_token_enc = encrypt_text(token)
    return token


def get_token(api: MonitoredAPI) -> str | None:
    if not api.hb_token_enc:
        return None
    try:
        return decrypt_text(api.hb_token_enc)
    except Exception:
        return None


def period(api: MonitoredAPI) -> timedelta:
    return timedelta(seconds=(api.interval_seconds or 60))


def arm(api: MonitoredAPI, now: datetime) -> None:
    """Deadline for the next ping: expected interval plus grace."""
    grace = api.grace_seconds if api.grace_seconds is not None else DEFAULT_GRACE
    api.hb_next_miss_at = now + period(api) + timedelta(seconds=grace)


def record_ping(db, api: MonitoredAPI, ok: bool, duration_ms=None, now=None) -> CheckResult:
    """Stores one ping as a check result and moves the deadline. The caller commits and evaluates the rules."""
    now = now or datetime.now(timezone.utc)
    api.hb_last_ping_at = now
    api.hb_last_status = "ok" if ok else "fail"
    arm(api, now)
    if not api.is_active:                     # paused: remember the ping, but store and alert nothing
        return None
    r = CheckResult(time=now, api_id=api.id, status_code=200 if ok else None,
                    response_time_ms=duration_ms, success=ok,
                    error_message=None if ok else "The job reported a failure")
    db.add(r)
    return r


def parse_duration(value):
    """duration_ms from the query string: a finite number from 0 to 24 h, else None."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(v) or v < 0 or v > MAX_DURATION_MS:
        return None
    return round(v, 2)


def run_heartbeat_checks():
    """Scheduler entry (every 30 s). Never raises."""
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        platform_off = bool(cfg.get(db, "maintenance_enabled"))
        scope = active_scope(db, now)
        rows = (db.query(MonitoredAPI)
                .outerjoin(User, User.id == MonitoredAPI.user_id)
                .filter(MonitoredAPI.check_type == "heartbeat")
                .all())
        suspended = {u for (u,) in db.query(User.id).filter(User.is_active.is_(False)).all()}
        for api in rows:
            try:
                if platform_off or not api.is_active or api.user_id in suspended or in_maintenance(api, scope):
                    arm(api, now)                 # nothing alerts now; the grace period restarts afterwards
                    db.commit()
                    continue
                if api.hb_next_miss_at is None:
                    arm(api, now)
                    db.commit()
                    continue
                recorded = 0
                while _aware(api.hb_next_miss_at) <= now and recorded < MAX_CATCHUP:
                    old = api.hb_next_miss_at
                    nxt = _aware(old) + period(api)
                    # claim this miss: if a ping moved the deadline in the meantime, the update matches no row
                    claimed = db.execute(update(MonitoredAPI)
                                         .where(MonitoredAPI.id == api.id, MonitoredAPI.hb_next_miss_at == old)
                                         .values(hb_next_miss_at=nxt)).rowcount
                    if claimed != 1:
                        db.rollback()
                        break
                    # stamped with the moment the ping was due: one row per missed interval (the table key is
                    # time + api_id, so they must differ), and the history shows when it really went missing
                    db.add(CheckResult(time=_aware(old), api_id=api.id, status_code=None, response_time_ms=None,
                                       success=False, error_message="No ping received in time"))
                    db.commit()
                    db.refresh(api)
                    recorded += 1
                if recorded:
                    if _aware(api.hb_next_miss_at) <= now:         # long outage: do not flood, start over
                        api.hb_next_miss_at = now + period(api)
                        db.commit()
                    evaluate_rules(db, api)
            except Exception:
                db.rollback()
                log.exception("heartbeat check failed for api %s", api.id)
    except Exception:
        db.rollback()
        log.exception("heartbeat loop failed")
    finally:
        db.close()
