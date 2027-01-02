
import os
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from .database import engine, Base
from . import models
from . import chat_channel
from .database import SessionLocal
from .routers import ai_summary
from .routers import oncall
from .routers import tokens
from .routers import netmonitors
from .routers import status_branding
from .routers import sla_report
from .routers import team
from .routers import subscribers
from .routers import domains
from .routers import dashboard
from .routers import account as account_routes
from .routers import channels as channel_routes
from .routers import (
    apis,
    metrics,
    auth,
    admin,
    admin_settings,
    alerts,
    quota_requests,
    announcements,
    notifications,
    insights,
    status_page,
    user_webhook,
    maintenance,
    me,
    me_data,
    twofa,
    incident_detail,
    me_sessions,
    admin_security,
    maintenance_schedules,
    rollups,
    heartbeats,
)
from .checker import start_scheduler, stop_scheduler, scheduler
from .platform_alert import run_platform_check
from .retention import run_retention_cleanup
from .digest import run_digest_job
from .ssl_monitor import run_ssl_checks
from .summary import run_summary_job
from .secrets_box import set_request
from .models import MonitoredAPI
from .database import SessionLocal
from .escalation import run_escalation_check
from .reminders import run_reminders
from .rollups import run_rollup_job, start_backfill_thread
from .heartbeat import run_heartbeat_checks


logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("APIWatch")


# -----------------------------
# CORS CONFIGURATION
# -----------------------------

default_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5174",
]

env_origins = os.getenv("CORS_ORIGINS")

origins = (
    [origin.strip().rstrip("/") for origin in env_origins.split(",") if origin.strip()]
    if env_origins
    else default_origins
)


# -----------------------------
# STARTUP AND SHUTDOWN
# -----------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):

    logger.info("Starting APIWatch backend...")

    try:
        # Create database tables
        Base.metadata.create_all(bind=engine)

        # Database migrations
        with engine.begin() as conn:

            conn.execute(text(
                "SELECT create_hypertable('check_results', 'time', if_not_exists => TRUE);"
            ))

            migrations = [
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id)",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR NOT NULL DEFAULT 'user'",
                """
                UPDATE users SET role = 'admin'
                WHERE id = (SELECT MIN(id) FROM users)
                AND NOT EXISTS (
                    SELECT 1 FROM users WHERE role = 'admin'
                )
                """,
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS api_quota INTEGER NOT NULL DEFAULT 5",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ",
                "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS acknowledged_by VARCHAR",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_since TIMESTAMPTZ",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS notifications_seen_at TIMESTAMPTZ",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ",
                "ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS ip VARCHAR",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMPTZ",
                "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS escalation_count INTEGER NOT NULL DEFAULT 0",
                # advanced check settings, SLA goal, public status page, user webhook
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS expected_status INTEGER",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS keyword VARCHAR",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS oncall_order JSON",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS oncall_minutes INTEGER",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS oncall_rotate_days INTEGER",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS oncall_since TIMESTAMPTZ",
                "ALTER TABLE team_members ADD COLUMN IF NOT EXISTS role VARCHAR(10) NOT NULL DEFAULT 'viewer'",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS tags JSON",
                "ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS channel_ids JSON",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS sla_email BOOLEAN",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS sla_email_month VARCHAR(7)",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS status_footer VARCHAR(200)",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS status_days INTEGER",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS status_logo BYTEA",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS status_logo_type VARCHAR(20)",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS public_description VARCHAR(200)",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_at TIMESTAMPTZ",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS assertions JSON",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS timeout_seconds INTEGER",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS sla_target DOUBLE PRECISION",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS status_slug VARCHAR",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS status_title VARCHAR",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_webhook_url VARCHAR",
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_status_slug ON users (status_slug)",
                # encrypted request headers/body, SSL expiry watching, weekly summary email
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS request_enc TEXT",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS ssl_monitor BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS ssl_expires_at TIMESTAMPTZ",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS ssl_checked_at TIMESTAMPTZ",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS ssl_error VARCHAR",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS ssl_alert_level INTEGER",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS weekly_summary BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_summary_at TIMESTAMPTZ",
                # groups, quiet hours, 2FA, onboarding, per-rule Slack/Discord switch
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS group_name VARCHAR",
                "ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS webhook_enabled BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS quiet_enabled BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS quiet_start INTEGER NOT NULL DEFAULT 22",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS quiet_end INTEGER NOT NULL DEFAULT 7",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS tz VARCHAR NOT NULL DEFAULT 'UTC'",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_hashes JSON",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarding_dismissed BOOLEAN NOT NULL DEFAULT FALSE",
                # repeat reminders for open incidents
                "ALTER TABLE alert_rules ADD COLUMN IF NOT EXISTS remind_every_minutes INTEGER",
                "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS reminder_count INTEGER NOT NULL DEFAULT 0",
                "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS last_reminded_at TIMESTAMPTZ",
                # heartbeat monitors (check_type 'http' keeps every existing monitor exactly as it was)
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS check_type VARCHAR(16) NOT NULL DEFAULT 'http'",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS grace_seconds INTEGER",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS hb_token_hash VARCHAR(64)",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS hb_token_enc TEXT",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS hb_last_ping_at TIMESTAMPTZ",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS hb_last_status VARCHAR(8)",
                "ALTER TABLE monitored_apis ADD COLUMN IF NOT EXISTS hb_next_miss_at TIMESTAMPTZ",
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_monitored_apis_hb_token_hash ON monitored_apis (hb_token_hash)",
            ]

            for migration in migrations:
                conn.execute(text(migration))

        logger.info("Database connected and migrations completed.")

        # Headers used to be stored as plain JSON. Encrypt every old row once.
        with SessionLocal() as sdb:
            moved = 0
            for a in sdb.query(MonitoredAPI).filter(MonitoredAPI.request_enc.is_(None)).all():
                if a.headers:
                    set_request(a, dict(a.headers), None)
                    moved += 1
            sdb.commit()
            if moved:
                logger.warning("Encrypted the saved request headers of %s API(s).", moved)

        with SessionLocal() as db:
            chat_channel.migrate(db)
        # Start scheduler
        start_scheduler()

        jobs = [
            (
                run_platform_check,
                "interval",
                {"seconds": 30},
                "platform_alert",
            ),
            (
                run_retention_cleanup,
                "cron",
                {"hour": 3, "minute": 0},
                "retention_cleanup",
            ),
            (
                run_escalation_check,
                "interval",
                {"seconds": 60},
                "escalation",
            ),
            (
                run_reminders,
                "interval",
                {"seconds": 60},
                "incident_reminders",
            ),
            (
                run_heartbeat_checks,
                "interval",
                {"seconds": 30},
                "heartbeat_checks",
            ),
            (
                run_rollup_job,
                "cron",
                {"hour": 0, "minute": 10, "timezone": "UTC", "misfire_grace_time": 3600},
                "daily_rollup",
            ),
            (
                run_digest_job,
                "cron",
                {"minute": "*/15", "timezone": "UTC"},
                "digest",
            ),
            (
                run_ssl_checks,
                "interval",
                {"minutes": 10},
                "ssl_expiry",
            ),
            (
                run_summary_job,
                "cron",
                {"day_of_week": "mon", "hour": 9, "minute": 0, "timezone": "UTC",
                 "misfire_grace_time": 10800},
                "weekly_summary",
            ),
            (
                account_routes.run_account_deletions,
                "interval",
                {"hours": 1},
                "account_deletion",
            ),
            (
                subscribers.run_subscriber_notices,
                "interval",
                {"minutes": 1},
                "subscriber_notices",
            ),
            (
                domains.run_domain_checks,
                "interval",
                {"hours": 1},
                "domain_expiry",
            ),
            (
                sla_report.run_monthly_reports,
                "interval",
                {"hours": 6},
                "monthly_sla_email",
            ),
            (
                oncall.run_oncall,
                "interval",
                {"minutes": 1},
                "oncall",
            ),
        ]

        for job_func, trigger, options, job_id in jobs:
            scheduler.add_job(
                job_func,
                trigger,
                id=job_id,
                replace_existing=True,
                max_instances=1,
                coalesce=True,
                **options,
            )

        logger.info("APIWatch scheduler started successfully.")

        start_backfill_thread()   # fills missing roll-up days (the one-time backfill) in the background

    except Exception:
        logger.exception("APIWatch startup failed.")
        raise

    yield

    # Shutdown
    logger.info("Stopping APIWatch...")

    stop_scheduler()
    engine.dispose()

    logger.info("APIWatch stopped.")


# -----------------------------
# CREATE FASTAPI APP
# -----------------------------

app = FastAPI(
    title="APIWatch",
    description="API Monitoring and Alert Management Platform",
    version="1.0.0",
    lifespan=lifespan,
)


# -----------------------------
# ADD CORS MIDDLEWARE
# -----------------------------

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# -----------------------------
# REGISTER ROUTERS
# -----------------------------

app.include_router(auth.router)
app.include_router(apis.router)
app.include_router(tokens.manage)
app.include_router(tokens.v1)
app.include_router(channel_routes.router)
app.include_router(account_routes.router)
app.include_router(account_routes.public)
app.include_router(netmonitors.router)
app.include_router(status_branding.router)
app.include_router(status_branding.public)
app.include_router(sla_report.router)
app.include_router(team.router)
app.include_router(subscribers.router)
app.include_router(domains.router)
app.include_router(dashboard.router)
app.include_router(ai_summary.router)
app.include_router(oncall.router)
app.include_router(metrics.router)
app.include_router(metrics.summary_router)
app.include_router(admin.router)
app.include_router(admin_settings.router)
app.include_router(alerts.router)
app.include_router(quota_requests.router)
app.include_router(quota_requests.admin_router)
app.include_router(announcements.router)
app.include_router(announcements.admin_router)
app.include_router(notifications.router)
app.include_router(insights.router)
app.include_router(status_page.router)
app.include_router(status_page.public_router)
app.include_router(user_webhook.router)
app.include_router(maintenance.router)
app.include_router(me.router)
app.include_router(me_data.router)
app.include_router(twofa.router)
app.include_router(incident_detail.router)
app.include_router(me_sessions.router)
app.include_router(admin_security.router)
app.include_router(maintenance_schedules.router)
app.include_router(rollups.router)
app.include_router(heartbeats.router)
app.include_router(heartbeats.ping_router)


# -----------------------------
# HEALTH CHECK
# -----------------------------

@app.get("/")
def hello():
    return {
        "message": "APIWatch is running",
        "status": "success",
    }


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "APIWatch Backend",
    }
