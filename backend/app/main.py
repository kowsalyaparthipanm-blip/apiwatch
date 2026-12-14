import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from .database import engine, Base
from . import models
from .routers import (
    apis, metrics, auth, admin, admin_settings, alerts,
    quota_requests, announcements, notifications, insights,
)
from .checker import start_scheduler, stop_scheduler, scheduler
from .platform_alert import run_platform_check
from .retention import run_retention_cleanup

app = FastAPI(title="APIWatch")

origins = os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",")

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(apis.router)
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


@app.on_event("startup")
def startup():
    Base.metadata.create_all(bind=engine)  # also creates the new audit_logs table
    with engine.begin() as conn:
        conn.execute(text(
            "SELECT create_hypertable('check_results', 'time', if_not_exists => TRUE);"
        ))
        # migration: add user_id to the already-existing table
        conn.execute(text(
            "ALTER TABLE monitored_apis "
            "ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id);"
        ))
        # migration: role column + make the oldest existing user an admin
        conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR NOT NULL DEFAULT 'user';"
        ))
        conn.execute(text(
            "UPDATE users SET role = 'admin' "
            "WHERE id = (SELECT MIN(id) FROM users) "
            "AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin');"
        ))
        # migration: per-user API quota
        conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS api_quota INTEGER NOT NULL DEFAULT 5;"
        ))
        # migration: suspend / activate users
        conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;"
        ))
        # migration: incident acknowledge (notes live in the new incident_notes table)
        conn.execute(text(
            "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ;"
        ))
        conn.execute(text(
            "ALTER TABLE incidents ADD COLUMN IF NOT EXISTS acknowledged_by VARCHAR;"
        ))
        # migration: failed-login lockout columns
        conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_count INTEGER NOT NULL DEFAULT 0;"
        ))
        conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_since TIMESTAMPTZ;"
        ))
        conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;"
        ))
        # migration: admin notification bell (last time the admin opened it)
        conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS notifications_seen_at TIMESTAMPTZ;"
        ))
        # migration: last login time + client IP on audit rows
        conn.execute(text(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;"
        ))
        conn.execute(text(
            "ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS ip VARCHAR;"
        ))
    start_scheduler()
    # "N APIs down at once" check, every 30 seconds
    scheduler.add_job(run_platform_check, "interval", seconds=30,
                      id="platform_alert", max_instances=1, coalesce=True)
    # delete old check results every night at 3 AM
    scheduler.add_job(run_retention_cleanup, "cron", hour=3, minute=0,
                      id="retention_cleanup", max_instances=1, coalesce=True)


@app.on_event("shutdown")
def shutdown():
    stop_scheduler()


@app.get("/")
def hello():
    return {"message": "APIWatch is running"}


@app.get("/health")
def health():
    return {"status": "ok"}
