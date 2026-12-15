"""Platform-wide alert: "N APIs are down at the same time".

One shared problem (DNS, network, a cloud region) can make many APIs fail together.
Each owner already gets their own alert; this sends the admin ONE email that says
"this looks platform-wide". It runs every 30 seconds from the scheduler.

State is kept in app_settings (keys start with '_'), so a backend restart does not
send a duplicate alert or forget an active one.
"""
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import or_
from sqlalchemy.orm import Session

from . import settings_store as cfg
from .audit import log_action
from .database import SessionLocal
from .emailer import send_email
from .webhook import notify
from .models import CheckResult, MonitoredAPI, User

logger = logging.getLogger("apiwatch.platform_alert")

CONSECUTIVE_FAILS = 2     # an API counts as down after this many failed checks in a row
MAX_LISTED = 20           # APIs named in the email

STATE_KEY = "_platform_state"          # "ok" | "active"
SINCE_KEY = "_platform_active_since"   # ISO time the current alert started
SENT_KEY = "_platform_last_sent"       # ISO time of the last alert / reminder email


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def current_down(db: Session, now: datetime | None = None) -> list[dict]:
    """Monitored APIs that are down right now (last CONSECUTIVE_FAILS checks failed and are recent)."""
    now = now or datetime.now(timezone.utc)
    apis = (
        db.query(MonitoredAPI, User.email)
        .outerjoin(User, User.id == MonitoredAPI.user_id)
        .filter(MonitoredAPI.is_active.is_(True),
                or_(User.id.is_(None), User.is_active.is_(True)))
        .all()
    )
    down = []
    for api, owner in apis:
        last = (
            db.query(CheckResult)
            .filter(CheckResult.api_id == api.id)
            .order_by(CheckResult.time.desc())
            .limit(CONSECUTIVE_FAILS)
            .all()
        )
        if len(last) < CONSECUTIVE_FAILS or any(c.success for c in last):
            continue
        # stale data (checker stopped?) must not keep an alert alive
        fresh_for = max(api.interval_seconds * 3, 120)
        if (now - _aware(last[0].time)).total_seconds() > fresh_for:
            continue
        down.append({"api_id": api.id, "name": api.name, "owner": owner,
                     "error": last[0].error_message or f"HTTP {last[0].status_code}"})
    return down


def _admin_emails(db: Session) -> list[str]:
    rows = db.query(User.email).filter(User.role == "admin", User.is_active.is_(True)).all()
    return [r[0] for r in rows]


def _list_text(down: list[dict]) -> str:
    lines = [f"- {d['name']} (owner: {d['owner'] or 'unknown'}) - {d['error']}" for d in down[:MAX_LISTED]]
    if len(down) > MAX_LISTED:
        lines.append(f"... and {len(down) - MAX_LISTED} more")
    return "\n".join(lines)


def _fmt_duration(seconds: float) -> str:
    m = int(seconds // 60)
    return f"{m // 60}h {m % 60}m" if m >= 60 else f"{m}m"


def check_platform(db: Session, now: datetime | None = None, send=send_email) -> str | None:
    """Run one evaluation. Returns what happened: 'alert', 'reminder', 'recovered' or None."""
    now = now or datetime.now(timezone.utc)
    conf = cfg.get_all(db)
    if not conf["platform_alert_enabled"]:
        return None

    threshold = conf["platform_alert_threshold"]
    cooldown = timedelta(minutes=conf["platform_alert_cooldown_minutes"])
    down = current_down(db, now)
    state = cfg.get_raw(db, STATE_KEY, "ok")
    admins = _admin_emails(db)

    def mail(subject: str, body: str):
        for to in admins:
            send(to, subject, body)
        notify(db, "platform", f"{subject}\n\n{body}")

    if state != "active":
        if len(down) >= threshold:
            cfg.set_raw(db, STATE_KEY, "active")
            cfg.set_raw(db, SINCE_KEY, now.isoformat())
            cfg.set_raw(db, SENT_KEY, now.isoformat())
            log_action(db, "system", "PLATFORM_ALERT_SENT", f"{len(down)} APIs down (threshold {threshold})")
            db.commit()
            mail(f"[APIWatch] PLATFORM ALERT: {len(down)} APIs down at once",
                 f"{len(down)} monitored APIs are failing at the same time "
                 f"(your threshold is {threshold}).\n"
                 f"This usually means a shared problem such as DNS, network or a cloud region, "
                 f"not many separate bugs.\n\nAPIs down now:\n{_list_text(down)}\n\n"
                 f"Owners also get their own alerts. You will get a RECOVERED email when the count "
                 f"drops below {threshold}.")
            return "alert"
        return None

    # state == "active"
    if len(down) < threshold:
        since = cfg.get_raw(db, SINCE_KEY)
        lasted = _fmt_duration((now - _aware(datetime.fromisoformat(since))).total_seconds()) if since else "unknown"
        cfg.set_raw(db, STATE_KEY, "ok")
        log_action(db, "system", "PLATFORM_ALERT_RECOVERED", f"{len(down)} APIs down now, lasted {lasted}")
        db.commit()
        mail("[APIWatch] RECOVERED: platform alert is over",
             f"Only {len(down)} API(s) are down now (threshold {threshold}).\n"
             f"The platform-wide alert lasted about {lasted}.")
        return "recovered"

    last_sent = cfg.get_raw(db, SENT_KEY)
    if not last_sent or now - _aware(datetime.fromisoformat(last_sent)) >= cooldown:
        cfg.set_raw(db, SENT_KEY, now.isoformat())
        log_action(db, "system", "PLATFORM_ALERT_SENT", f"Reminder: {len(down)} APIs still down")
        db.commit()
        mail(f"[APIWatch] STILL DOWN: {len(down)} APIs failing",
             f"The platform alert is still active: {len(down)} APIs are down "
             f"(threshold {threshold}).\n\nAPIs down now:\n{_list_text(down)}")
        return "reminder"
    return None


def status(db: Session) -> dict:
    """Live view for the admin settings page."""
    down = current_down(db)
    return {
        "state": cfg.get_raw(db, STATE_KEY, "ok"),
        "active_since": cfg.get_raw(db, SINCE_KEY) if cfg.get_raw(db, STATE_KEY, "ok") == "active" else None,
        "last_sent": cfg.get_raw(db, SENT_KEY),
        "down_now": len(down),
        "down_apis": down[:MAX_LISTED],
        "recipients": _admin_emails(db),
    }


def run_platform_check():
    """Scheduler entry point: never raises, so one bad run cannot stop the job."""
    db = SessionLocal()
    try:
        if cfg.get(db, "maintenance_enabled"):
            return
        check_platform(db)
    except Exception:
        db.rollback()
        logger.exception("Platform alert check failed")
    finally:
        db.close()
