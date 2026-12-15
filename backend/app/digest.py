"""Summary email ("digest") for admins: daily or weekly."""
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import func
from sqlalchemy.orm import Session

from . import settings_store as cfg
from .audit import log_action
from .database import SessionLocal
from .emailer import send_email
from .models import CheckResult, Incident, MonitoredAPI, QuotaRequest, User
from .routers.insights import slowest_apis, suspicious_summary

log = logging.getLogger("apiwatch.digest")

LAST_SENT_KEY = "_digest_last_sent"      # ISO date of the last scheduled digest
CATCH_UP_HOURS = 3                       # if the server was down at the exact hour, still send within 3 hours


def admin_emails(db: Session) -> list[str]:
    return [r[0] for r in db.query(User.email).filter(User.role == "admin", User.is_active.is_(True)).all()]


def build_digest(db: Session, frequency: str | None = None) -> tuple[str, str]:
    """Returns (subject, plain-text body)."""
    frequency = frequency or cfg.get(db, "digest_frequency")
    hours = 168 if frequency == "weekly" else 24
    label = "last 7 days" if frequency == "weekly" else "last 24 hours"
    now = datetime.now(timezone.utc)
    since = now - timedelta(hours=hours)

    total, ok, avg_ms = (
        db.query(
            func.count(CheckResult.api_id),
            func.count(CheckResult.api_id).filter(CheckResult.success.is_(True)),
            func.avg(CheckResult.response_time_ms),
        ).filter(CheckResult.time > since).one()
    )
    uptime = f"{ok / total * 100:.2f}%" if total else "no data"
    avg = f"{float(avg_ms):.0f} ms" if avg_ms is not None else "-"

    opened = db.query(func.count(Incident.id)).filter(Incident.started_at > since).scalar() or 0
    resolved = db.query(func.count(Incident.id)).filter(Incident.resolved_at > since).scalar() or 0
    open_rows = (db.query(Incident, MonitoredAPI.name)
                 .join(MonitoredAPI, MonitoredAPI.id == Incident.api_id)
                 .filter(Incident.status == "open").order_by(Incident.started_at).limit(5).all())
    open_total = db.query(func.count(Incident.id)).filter(Incident.status == "open").scalar() or 0
    unacked = (db.query(func.count(Incident.id))
               .filter(Incident.status == "open", Incident.acknowledged_at.is_(None)).scalar() or 0)

    pending_quota = db.query(func.count(QuotaRequest.id)).filter(QuotaRequest.status == "pending").scalar() or 0
    signups = db.query(func.count(User.id)).filter(User.created_at > since).scalar() or 0
    sus = suspicious_summary(db)

    lines = [
        f"APIWatch summary - {label}",
        f"Generated {now:%Y-%m-%d %H:%M UTC}",
        "",
        "HEALTH",
        f"- Checks run: {total:,}",
        f"- Uptime: {uptime}",
        f"- Average response: {avg}",
        "",
        "INCIDENTS",
        f"- Opened: {opened}   Resolved: {resolved}",
        f"- Open right now: {open_total} ({unacked} not acknowledged)",
    ]
    for inc, name in open_rows:
        lines.append(f"    * {name}: {(inc.reason or '')[:90]}")
    lines += [
        "",
        "ADMIN TODO",
        f"- Quota requests waiting: {pending_quota}",
        f"- New signups: {signups}",
        f"- Suspicious activity items (last 24h): {sus['total']}",
    ]
    slow = slowest_apis(db)[:3]
    if slow:
        lines += ["", "SLOWEST APIS (24h)"]
        lines += [f"- {a['name']}: {a['avg_ms']:.0f} ms average" for a in slow]
    lines += ["", "You get this email because you are an APIWatch admin. Change it in Settings."]

    subject = f"[APIWatch] {'Weekly' if frequency == 'weekly' else 'Daily'} summary - uptime {uptime}"
    return subject, "\n".join(lines)


def run_digest_job():
    """Scheduler entry (every 15 minutes). Sends at most one digest per day. Never raises."""
    db = SessionLocal()
    try:
        if cfg.get(db, "maintenance_enabled") or not cfg.get(db, "digest_enabled"):
            return
        now = datetime.now(timezone.utc)
        if cfg.get(db, "digest_frequency") == "weekly" and now.weekday() != 0:   # Mondays only
            return
        if not 0 <= now.hour - cfg.get(db, "digest_hour") < CATCH_UP_HOURS:
            return
        today = now.date().isoformat()
        if cfg.get_raw(db, LAST_SENT_KEY) == today:
            return
        cfg.set_raw(db, LAST_SENT_KEY, today)          # mark first, so a crash cannot send it twice
        recipients = admin_emails(db)
        log_action(db, "system", "DIGEST_SENT", f"{cfg.get(db, 'digest_frequency')} summary to {len(recipients)} admin(s)")
        db.commit()
        subject, body = build_digest(db)
        for to in recipients:
            send_email(to, subject, body)
    except Exception:
        db.rollback()
        log.exception("Digest job failed")
    finally:
        db.close()
