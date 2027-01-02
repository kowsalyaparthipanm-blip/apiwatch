from datetime import datetime, timezone
from sqlalchemy.orm import Session
from . import models
from .emailer import send_email
from .webhook import notify
from .userwebhook import notify_user
from .notify import add_notification
from .quiet import in_quiet_hours


def _is_breach(rule, r) -> bool:
    if rule.rule_type == "down":
        return not r.success
    if rule.rule_type == "slow":
        return bool(r.success) and r.response_time_ms is not None \
            and r.response_time_ms > (rule.threshold_ms or 0)
    return False


def _is_healthy(rule, r) -> bool:
    if rule.rule_type == "down":
        return bool(r.success)
    if rule.rule_type == "slow":
        return bool(r.success) and (r.response_time_ms or 0) <= (rule.threshold_ms or 0)
    return False


def evaluate_rules(db: Session, api: models.MonitoredAPI):
    rules = db.query(models.AlertRule).filter(
        models.AlertRule.api_id == api.id,
        models.AlertRule.is_active.is_(True),
    ).all()
    if not rules:
        return

    max_n = max(r.consecutive for r in rules)
    recent = (db.query(models.CheckResult)
                .filter(models.CheckResult.api_id == api.id)
                .order_by(models.CheckResult.time.desc())
                .limit(max_n).all())

    owner = db.get(models.User, api.user_id)
    label = api.name or api.url
    quiet = in_quiet_hours(owner)        # at night: bell only, no email and no Slack/Discord

    for rule in rules:
        window = recent[:rule.consecutive]
        if len(window) < rule.consecutive:
            continue  # innum podhumana data illa

        breached = all(_is_breach(rule, r) for r in window)
        recovered = _is_healthy(rule, window[0])  # latest check healthy

        open_inc = db.query(models.Incident).filter(
            models.Incident.rule_id == rule.id,
            models.Incident.status == "open",
        ).first()

        if breached and not open_inc:
            reason = (f"{label} DOWN - {rule.consecutive} consecutive failures"
                      if rule.rule_type == "down"
                      else f"{label} SLOW - >{rule.threshold_ms}ms for {rule.consecutive} checks")
            inc = models.Incident(api_id=api.id, rule_id=rule.id,
                                  user_id=api.user_id, reason=reason)
            db.add(inc)
            db.commit()
            notify(db, "incident", f"[APIWatch] ALERT: {reason}\nURL: {api.url}")
            if rule.webhook_enabled and not quiet:
                notify_user(owner, f"[APIWatch] ALERT: {reason}", rule.channel_ids)
            _bell(db, api, "incident", f"Incident: {label}", reason, f"/incidents/{inc.id}")
            if rule.email_enabled and owner and not quiet:
                send_email(
                    owner.email,
                    f"[APIWatch] ALERT: {label}",
                    f"{reason}\n\nURL: {api.url}\n"
                    f"Time: {datetime.now(timezone.utc):%Y-%m-%d %H:%M UTC}",
                )

        elif open_inc and recovered:
            open_inc.status = "resolved"
            open_inc.resolved_at = datetime.now(timezone.utc)
            db.commit()
            notify(db, "incident", f"[APIWatch] RECOVERED: {label} is healthy again.\nURL: {api.url}")
            if rule.webhook_enabled and not quiet:
                notify_user(owner, f"[APIWatch] RECOVERED: {label} is healthy again.", rule.channel_ids)
            _bell(db, api, "recovered", f"Recovered: {label}", "Healthy again.", f"/incidents/{open_inc.id}")
            if rule.email_enabled and owner and not quiet:
                send_email(
                    owner.email,
                    f"[APIWatch] RECOVERED: {label}",
                    f"{label} is healthy again.\n\nURL: {api.url}",
                )


def _bell(db, api, kind, title, body, link=None):
    """In-app notification for the owner. Never lets a bell problem break alerting."""
    try:
        add_notification(db, api.user_id, kind, title, body, link or f"/apis/{api.id}")
        db.commit()
    except Exception:
        db.rollback()
