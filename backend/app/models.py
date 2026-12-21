from datetime import datetime, timezone
from sqlalchemy import (
    Column, Integer, String, Boolean, Float, DateTime, ForeignKey, JSON, Text,
)
from sqlalchemy.sql import func
from .database import Base


def utcnow():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    email = Column(String, unique=True, nullable=False, index=True)
    password_hash = Column(String, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    role = Column(String, nullable=False, default="user", server_default="user")
    # max number of APIs a normal user may add (admins are unlimited)
    api_quota = Column(Integer, nullable=False, default=5, server_default="5")
    # suspended users cannot log in and their APIs are not checked
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    # failed-login lockout
    failed_login_count = Column(Integer, nullable=False, default=0, server_default="0")
    failed_login_since = Column(DateTime(timezone=True), nullable=True)   # start of the counting window
    locked_until = Column(DateTime(timezone=True), nullable=True)         # login blocked until this time
    # admin notification bell: everything newer than this counts as unread
    notifications_seen_at = Column(DateTime(timezone=True), nullable=True)
    # last successful login (shown on the admin Users page)
    last_login_at = Column(DateTime(timezone=True), nullable=True)
    # bumped by "force logout": every token issued before the bump stops working
    token_version = Column(Integer, nullable=False, default=0, server_default="0")
    # public status page: the page exists only while status_slug is set
    # weekly summary email about the user's own APIs
    weekly_summary = Column(Boolean, nullable=False, default=True, server_default="true")
    last_summary_at = Column(DateTime(timezone=True), nullable=True)
    status_slug = Column(String, unique=True, index=True, nullable=True)
    status_title = Column(String, nullable=True)
    # Slack / Discord webhook that receives this user's incident alerts
    notify_webhook_url = Column(String, nullable=True)


class AppSetting(Base):
    """Key/value admin settings. Keys starting with '_' are internal state, not shown as settings."""
    __tablename__ = "app_settings"
    key = Column(String, primary_key=True)
    value = Column(Text, nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class MonitoredAPI(Base):
    __tablename__ = "monitored_apis"

    id = Column(Integer, primary_key=True)
    name = Column(String, nullable=False)
    url = Column(String, nullable=False)
    method = Column(String, default="GET")
    headers = Column(JSON, default=dict)
    interval_seconds = Column(Integer, default=60)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    # advanced check settings (NULL = old behaviour: any 2xx/3xx is up, 10s timeout)
    expected_status = Column(Integer, nullable=True)
    keyword = Column(String, nullable=True)          # text the response body must contain
    timeout_seconds = Column(Integer, nullable=True)
    # SLA goal in percent (NULL = 99.9)
    sla_target = Column(Float, nullable=True)
    # shown on the owner's public status page (opt-in)
    is_public = Column(Boolean, nullable=False, default=False, server_default="false")
    # custom request: headers and body are stored encrypted (see secrets_box.py).
    # The old plain `headers` column is emptied by the startup migration.
    request_enc = Column(Text, nullable=True)
    # SSL certificate expiry watching (https URLs only)
    ssl_monitor = Column(Boolean, nullable=False, default=True, server_default="true")
    ssl_expires_at = Column(DateTime(timezone=True), nullable=True)
    ssl_checked_at = Column(DateTime(timezone=True), nullable=True)
    ssl_error = Column(String, nullable=True)
    ssl_alert_level = Column(Integer, nullable=True)   # last warning sent: 14, 7, 3, 1 or 0 days left

    @property
    def header_names(self):
        from .secrets_box import header_names
        return header_names(self)

    @property
    def has_body(self):
        from .secrets_box import has_body
        return has_body(self)


class CheckResult(Base):
    __tablename__ = "check_results"

    # Composite PK with time: required for TimescaleDB hypertable
    time = Column(DateTime(timezone=True), primary_key=True, default=utcnow)
    api_id = Column(Integer, ForeignKey("monitored_apis.id"), primary_key=True)
    status_code = Column(Integer, nullable=True)
    response_time_ms = Column(Float, nullable=True)
    success = Column(Boolean, nullable=False)
    error_message = Column(String, nullable=True)


class AlertRule(Base):
    __tablename__ = "alert_rules"
    id = Column(Integer, primary_key=True, index=True)
    api_id = Column(Integer, ForeignKey("monitored_apis.id", ondelete="CASCADE"), index=True, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    rule_type = Column(String(20), nullable=False)       # "down" | "slow"
    threshold_ms = Column(Integer, nullable=True)        # only for "slow"
    consecutive = Column(Integer, nullable=False, default=3)
    email_enabled = Column(Boolean, default=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class Incident(Base):
    __tablename__ = "incidents"
    id = Column(Integer, primary_key=True, index=True)
    api_id = Column(Integer, ForeignKey("monitored_apis.id", ondelete="CASCADE"), index=True, nullable=False)
    rule_id = Column(Integer, ForeignKey("alert_rules.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    status = Column(String(20), default="open", index=True)   # open | resolved
    reason = Column(Text)
    started_at = Column(DateTime(timezone=True), server_default=func.now())
    resolved_at = Column(DateTime(timezone=True), nullable=True)
    # acknowledged = an admin has seen the incident and is working on it
    acknowledged_at = Column(DateTime(timezone=True), nullable=True)
    acknowledged_by = Column(String, nullable=True)           # admin email
    # escalation: reminder emails sent while nobody acknowledges the incident
    escalated_at = Column(DateTime(timezone=True), nullable=True)
    escalation_count = Column(Integer, nullable=False, default=0, server_default="0")


class IncidentNote(Base):
    __tablename__ = "incident_notes"
    id = Column(Integer, primary_key=True, index=True)
    incident_id = Column(Integer, ForeignKey("incidents.id", ondelete="CASCADE"), index=True, nullable=False)
    author = Column(String, nullable=False)                   # admin email
    body = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = Column(Integer, primary_key=True, index=True)
    actor = Column(String, nullable=False)                 # who did it (email)
    action = Column(String, nullable=False, index=True)    # e.g. USER_SUSPENDED
    target = Column(String, nullable=True)                 # e.g. user email / API name
    result = Column(String, nullable=False, default="Success")
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)
    ip = Column(String, nullable=True)                     # client IP for login / signup events


class QuotaRequest(Base):
    """A user asking the admin for a higher API limit."""
    __tablename__ = "quota_requests"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    extra_apis = Column(Integer, nullable=False)                  # how many MORE APIs they want
    reason = Column(Text, nullable=True)
    status = Column(String(20), nullable=False, default="pending", index=True)  # pending | approved | rejected
    admin_note = Column(Text, nullable=True)
    granted_quota = Column(Integer, nullable=True)                # the user's new limit after approval
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)
    resolved_by = Column(String, nullable=True)                   # admin email


class Announcement(Base):
    """Admin message shown to every signed-in user as a banner."""
    __tablename__ = "announcements"
    id = Column(Integer, primary_key=True, index=True)
    message = Column(Text, nullable=False)
    level = Column(String(10), nullable=False, default="info")    # info | warning | critical
    is_active = Column(Boolean, nullable=False, default=True)
    created_by = Column(String, nullable=False)                   # admin email
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=True)   # None = until the admin removes it


class MaintenanceWindow(Base):
    """Planned downtime. While a window is active the API is not checked, so no incident,
    no alert and no failed checks that would hurt uptime or the SLA."""
    __tablename__ = "maintenance_windows"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    # NULL = all APIs of this user
    api_id = Column(Integer, ForeignKey("monitored_apis.id", ondelete="CASCADE"), index=True, nullable=True)
    starts_at = Column(DateTime(timezone=True), nullable=False, index=True)
    ends_at = Column(DateTime(timezone=True), nullable=False, index=True)
    note = Column(String, nullable=True)      # private, never shown on the public status page
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class UserNotification(Base):
    """In-app notification shown in the user's bell."""
    __tablename__ = "user_notifications"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    kind = Column(String(20), nullable=False)    # incident | recovered | ssl | quota
    title = Column(String, nullable=False)
    body = Column(String, nullable=True)
    link = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)
    read_at = Column(DateTime(timezone=True), nullable=True)
