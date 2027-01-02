"""Repeat reminders: while an incident stays open (and nobody acknowledged it), remind the owner
through the same channels as the first alert. Runs every minute."""
import logging
from datetime import datetime, timedelta, timezone

from . import settings_store as cfg
from .database import SessionLocal
from .emailer import send_email
from .maint import active_scope, in_maintenance
from .models import AlertRule, Incident, MonitoredAPI, User
from .notify import add_notification
from .quiet import in_quiet_hours
from .userwebhook import notify_user

log = logging.getLogger("apiwatch.reminders")

MAX_REMINDERS = 10       # per incident, so a forgotten incident cannot mail forever
BATCH = 100


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def due_reminders(db, now=None):
    """Open, unacknowledged incidents whose rule wants reminders and whose next one is due."""
    now = now or datetime.now(timezone.utc)
    rows = (db.query(Incident, AlertRule, MonitoredAPI, User)
            .join(AlertRule, AlertRule.id == Incident.rule_id)
            .join(MonitoredAPI, MonitoredAPI.id == Incident.api_id)
            .join(User, User.id == Incident.user_id)
            .filter(Incident.status == "open",
                    Incident.acknowledged_at.is_(None),
                    Incident.reminder_count < MAX_REMINDERS,
                    AlertRule.is_active.is_(True),
                    AlertRule.remind_every_minutes.isnot(None),
                    AlertRule.remind_every_minutes > 0,
                    MonitoredAPI.is_active.is_(True),
                    User.is_active.is_(True))
            .order_by(Incident.started_at).limit(BATCH * 5).all())
    out = []
    for inc, rule, api, owner in rows:
        last = _aware(inc.last_reminded_at) or _aware(inc.started_at)
        if last is None:
            continue
        if now >= last + timedelta(minutes=rule.remind_every_minutes):
            out.append((inc, rule, api, owner))
        if len(out) >= BATCH:
            break
    return out


def run_reminders():
    """Scheduler entry. Never raises."""
    db = SessionLocal()
    try:
        if cfg.get(db, "maintenance_enabled"):
            return
        now = datetime.now(timezone.utc)
        scope = active_scope(db, now)
        for inc, rule, api, owner in due_reminders(db, now):
            if in_maintenance(api, scope):
                continue                      # checks are paused, so the incident cannot recover now
            if in_quiet_hours(owner, now):
                continue                      # not counted: it goes out as soon as the quiet hours end
            n = (inc.reminder_count or 0) + 1
            label = api.name or api.url
            minutes = max(1, int((now - _aware(inc.started_at)).total_seconds() // 60))
            text = f"[APIWatch] REMINDER {n}/{MAX_REMINDERS}: {label} - incident still open after {minutes} min. {inc.reason or ''}"
            if rule.webhook_enabled:
                notify_user(owner, text[:400], rule.channel_ids)
            if rule.email_enabled:
                send_email(owner.email, f"[APIWatch] REMINDER: {label} is still having problems",
                           f"{inc.reason or label}\n\nThis incident has been open for {minutes} minutes.\n"
                           f"URL: {api.url}\n\nReminder {n} of at most {MAX_REMINDERS}. "
                           "It stops when the incident recovers or is acknowledged, or when you turn reminders off "
                           "in your alert rule.")
            add_notification(db, owner.id, "incident", f"Still open: {label}",
                             f"Open for {minutes} min (reminder {n}).", f"/incidents/{inc.id}")
            inc.reminder_count = n
            inc.last_reminded_at = now
            db.commit()
    except Exception:
        db.rollback()
        log.exception("reminder job failed")
    finally:
        db.close()
