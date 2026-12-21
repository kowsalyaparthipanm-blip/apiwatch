"""Weekly summary email for every user about their own APIs."""
import logging
import os
from datetime import datetime, timedelta, timezone

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from . import settings_store as cfg
from .database import SessionLocal
from .emailer import configured, send_email, _send as send_blocking
from .models import MonitoredAPI, User

log = logging.getLogger("apiwatch.summary")

FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
MAX_LISTED = 25
DEFAULT_SLA = 99.9

STATS = text("""
    SELECT api_id,
           COUNT(*) FILTER (WHERE time > now() - interval '7 days') AS total,
           COUNT(*) FILTER (WHERE time > now() - interval '7 days' AND success) AS ok,
           AVG(response_time_ms) FILTER (WHERE time > now() - interval '7 days' AND success) AS avg_ms,
           PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY response_time_ms)
               FILTER (WHERE time > now() - interval '7 days' AND success) AS p95_ms,
           COUNT(*) FILTER (WHERE time <= now() - interval '7 days') AS prev_total,
           COUNT(*) FILTER (WHERE time <= now() - interval '7 days' AND success) AS prev_ok
    FROM check_results
    WHERE api_id IN :ids AND time > now() - interval '14 days'
    GROUP BY api_id
""").bindparams(bindparam("ids", expanding=True))

INCIDENTS = text("""
    SELECT api_id, COUNT(*) AS n FROM incidents
    WHERE api_id IN :ids AND started_at > now() - interval '7 days'
    GROUP BY api_id
""").bindparams(bindparam("ids", expanding=True))


def build_user_summary(db: Session, user: User, now=None):
    """Returns (subject, body), or None when the user has no APIs."""
    now = now or datetime.now(timezone.utc)
    apis = (db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id)
            .order_by(MonitoredAPI.name).all())
    if not apis:
        return None
    ids = [a.id for a in apis]
    stats = {r.api_id: r for r in db.execute(STATS, {"ids": ids}).all()}
    incidents = {r.api_id: r.n for r in db.execute(INCIDENTS, {"ids": ids}).all()}

    total = sum(s.total for s in stats.values())
    ok = sum(s.ok for s in stats.values())
    prev_total = sum(s.prev_total for s in stats.values())
    prev_ok = sum(s.prev_ok for s in stats.values())
    n_inc = sum(incidents.values())
    uptime = ok / total * 100 if total else None

    lines = [f"Here is how your APIs did in the last 7 days ({now - timedelta(days=7):%b %d} to {now:%b %d}).", ""]
    if uptime is None:
        lines.append("OVERALL: no checks were recorded this week.")
    else:
        line = f"OVERALL: uptime {uptime:.2f}%"
        if prev_total:
            diff = uptime - prev_ok / prev_total * 100
            line += f" ({'+' if diff >= 0 else ''}{diff:.2f} points vs the week before)"
        lines.append(line)
    lines.append(f"INCIDENTS: {n_inc}")
    lines.append("")
    lines.append("YOUR APIS")
    for a in apis[:MAX_LISTED]:
        s = stats.get(a.id)
        if not a.is_active:
            lines.append(f"- {a.name}: paused")
            continue
        if not s or not s.total:
            lines.append(f"- {a.name}: no data this week")
            continue
        up = s.ok / s.total * 100
        goal = a.sla_target or DEFAULT_SLA
        part = [f"uptime {up:.2f}% (goal {goal}% {'met' if up >= goal else 'missed'})"]
        if s.avg_ms is not None:
            part.append(f"avg {float(s.avg_ms):.0f} ms")
        if s.p95_ms is not None:
            part.append(f"p95 {float(s.p95_ms):.0f} ms")
        n = incidents.get(a.id, 0)
        part.append(f"{n} incident{'s' if n != 1 else ''}")
        if a.ssl_expires_at:
            exp = a.ssl_expires_at if a.ssl_expires_at.tzinfo else a.ssl_expires_at.replace(tzinfo=timezone.utc)
            left = int((exp - now).total_seconds() // 86400)
            if left <= 30:
                part.append(f"SSL certificate {'expired' if left < 0 else f'expires in {left} days'}")
        lines.append(f"- {a.name}: " + ", ".join(part))
    if len(apis) > MAX_LISTED:
        lines.append(f"... and {len(apis) - MAX_LISTED} more")
    lines += [
        "",
        f"Open your dashboard: {FRONTEND_URL}/",
        f"Stop these emails any time on your profile page: {FRONTEND_URL}/profile",
    ]
    subject = ("[APIWatch] Your weekly summary" +
               (f": uptime {uptime:.2f}%" if uptime is not None else ""))
    return subject, "\n".join(lines)


def run_summary_job():
    """Scheduler entry (Mondays 09:00 UTC, catches up within 3 hours). Never raises."""
    db = SessionLocal()
    try:
        if cfg.get(db, "maintenance_enabled") or not configured():
            return
        now = datetime.now(timezone.utc)
        due_before = now - timedelta(days=6)         # protects against double sends
        users = (db.query(User).filter(User.is_active.is_(True), User.weekly_summary.is_(True))
                 .order_by(User.id).all())
        sent = 0
        for u in users:
            last = u.last_summary_at
            if last is not None:
                last = last if last.tzinfo else last.replace(tzinfo=timezone.utc)
                if last > due_before:
                    continue
            try:
                built = build_user_summary(db, u, now)
                u.last_summary_at = now              # mark first, so a crash cannot send it twice
                db.commit()
                if built:
                    send_blocking(u.email, built[0], built[1])   # one by one, no burst of connections
                    sent += 1
            except Exception:
                db.rollback()
                log.exception("Weekly summary failed for user %s", u.id)
        log.warning("Weekly summaries sent: %s", sent)
    except Exception:
        db.rollback()
        log.exception("Summary job failed")
    finally:
        db.close()
