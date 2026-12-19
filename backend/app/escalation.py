
"""Reminder emails for incidents nobody has acknowledged."""

import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import or_

from . import settings_store as cfg
from .audit import log_action
from .database import SessionLocal
from .digest import admin_emails
from .emailer import send_email
from .models import Incident, MonitoredAPI, User

log = logging.getLogger("apiwatch.escalation")

MAX_REMINDERS = 3


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def run_escalation_check():
    """Scheduler entry (every minute). Never raises."""

    db = SessionLocal()

    try:
        if cfg.get(db, "maintenance_enabled") or not cfg.get(
            db, "escalation_enabled"
        ):
            return

        minutes = cfg.get(db, "escalation_minutes")

        now = datetime.now(timezone.utc)
        due_before = now - timedelta(minutes=minutes)

        rows = (
            db.query(Incident, MonitoredAPI.name, User.email)
            .join(
                MonitoredAPI,
                MonitoredAPI.id == Incident.api_id
            )
            .outerjoin(
                User,
                User.id == Incident.user_id
            )
            .filter(
                Incident.status == "open",
                Incident.acknowledged_at.is_(None),
                Incident.started_at < due_before,
                Incident.escalation_count < MAX_REMINDERS,
                or_(
                    Incident.escalated_at.is_(None),
                    Incident.escalated_at < due_before
                )
            )
            .order_by(Incident.started_at)
            .limit(50)
            .all()
        )

        if not rows:
            return

        lines = []

        for inc, api_name, owner in rows:
            waiting = int(
                (now - _aware(inc.started_at)).total_seconds() // 60
            )

            lines.append(
                f"- {api_name} (owner: {owner or 'unknown'}) "
                f"open for {waiting} min: {(inc.reason or '')[:90]}"
            )

            inc.escalated_at = now
            inc.escalation_count = (inc.escalation_count or 0) + 1

        log_action(
            db,
            "system",
            "INCIDENT_ESCALATED",
            f"{len(rows)} unacknowledged incident(s)"
        )

        db.commit()

        subject = (
            f"[APIWatch] ESCALATION: {len(rows)} "
            "incident(s) not acknowledged"
        )

        body = (
            f"These incidents have been open for more than {minutes} "
            "minutes and nobody has acknowledged them:\n\n"
            + "\n".join(lines)
            + "\n\nOpen Admin > Incidents & Alerts and click "
            "Acknowledge to stop these reminders."
        )

        for to in admin_emails(db):
            try:
                send_email(to, subject, body)
            except Exception:
                log.exception("Failed to send escalation email to %s", to)

    except Exception:
        db.rollback()
        log.exception("Escalation check failed")

    finally:
        db.close()
