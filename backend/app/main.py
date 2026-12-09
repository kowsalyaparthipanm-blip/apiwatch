import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from .database import engine, Base
from . import models
from .routers import apis, metrics, auth, admin, alerts
from .checker import start_scheduler, stop_scheduler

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
app.include_router(alerts.router)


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
    start_scheduler()


@app.on_event("shutdown")
def shutdown():
    stop_scheduler()


@app.get("/")
def hello():
    return {"message": "APIWatch is running"}


@app.get("/health")
def health():
    return {"status": "ok"}
