from sqlalchemy import LargeBinary
from sqlalchemy.orm import deferred
from datetime import datetime, timezone
from sqlalchemy import (
    Column, Integer, String, Boolean, Float, DateTime, ForeignKey, JSON, Text, Date,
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
    deletion_at = Column(DateTime(timezone=True), nullable=True)   # account is deleted after this time
    # bumped by "force logout": every token issued before the bump stops working
    token_version = Column(Integer, nullable=False, default=0, server_default="0")
    # public status page: the page exists only while status_slug is set
    # weekly summary email about the user's own APIs
    # quiet hours: no email or Slack/Discord messages while it is night for the user
    quiet_enabled = Column(Boolean, nullable=False, default=False, server_default="false")
    quiet_start = Column(Integer, nullable=False, default=22, server_default="22")   # hour 0-23
    quiet_end = Column(Integer, nullable=False, default=7, server_default="7")
    tz = Column(String, nullable=False, default="UTC", server_default="UTC")
    # two-factor login (TOTP). The secret is encrypted, recovery codes are stored as hashes.
    totp_secret_enc = Column(Text, nullable=True)
    totp_enabled = Column(Boolean, nullable=False, default=False, server_default="false")
    totp_last_step = Column(Integer, nullable=False, default=0, server_default="0")
    recovery_hashes = Column(JSON, nullable=True)
    onboarding_dismissed = Column(Boolean, nullable=False, default=False, server_default="false")
    weekly_summary = Column(Boolean, nullable=False, default=True, server_default="true")
    last_summary_at = Column(DateTime(timezone=True), nullable=True)
    status_slug = Column(String, unique=True, index=True, nullable=True)
    status_title = Column(String, nullable=True)
    status_footer = Column(String(200), nullable=True)
    oncall_order = Column(JSON(none_as_null=True), nullable=True)   # user ids in paging order
    oncall_minutes = Column(Integer, nullable=True)
    oncall_rotate_days = Column(Integer, nullable=True)
    oncall_since = Column(DateTime(timezone=True), nullable=True)
    sla_email = Column(Boolean, nullable=True)
    sla_email_month = Column(String(7), nullable=True)
    status_days = Column(Integer, nullable=True)
    status_logo = deferred(Column(LargeBinary, nullable=True))
    status_logo_type = Column(String(20), nullable=True)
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
    assertions = Column(JSON(none_as_null=True), nullable=True)   # JSON path rules, all must pass
    timeout_seconds = Column(Integer, nullable=True)
    # SLA goal in percent (NULL = 99.9)
    sla_target = Column(Float, nullable=True)
    public_description = Column(String(200), nullable=True)
    tags = Column(JSON(none_as_null=True), nullable=True)     # short labels, owner only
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
    group_name = Column(String, nullable=True)         # free label such as Production or Staging
    # monitor type: "http" (we call the URL) or "heartbeat" (the user's job calls us). Later: tcp, dns.
    check_type = Column(String(16), nullable=False, default="http", server_default="http")
    # heartbeat only: seconds after the expected ping before it counts as missed
    grace_seconds = Column(Integer, nullable=True)
    # the ping URL secret: lookup by SHA-256 hash, full value kept encrypted so only the owner can show it again
    hb_token_hash = Column(String(64), unique=True, index=True, nullable=True)
    hb_token_enc = Column(Text, nullable=True)
    hb_last_ping_at = Column(DateTime(timezone=True), nullable=True)
    hb_last_status = Column(String(8), nullable=True)           # "ok" | "fail" (what the last ping said)
    hb_next_miss_at = Column(DateTime(timezone=True), nullable=True)   # when the next missing ping is recorded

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
    webhook_enabled = Column(Boolean, nullable=False, default=True, server_default="true")
    channel_ids = Column(JSON(none_as_null=True), nullable=True)   # None = all channels
    # repeat reminders while an incident stays open (minutes, NULL or 0 = off)
    remind_every_minutes = Column(Integer, nullable=True)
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
    # owner reminders (rule.remind_every_minutes): how many were sent and when the last one went out
    reminder_count = Column(Integer, nullable=False, default=0, server_default="0")
    last_reminded_at = Column(DateTime(timezone=True), nullable=True)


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


class IncidentUpdate(Base):
    """A message the owner writes on an incident ("Investigating", "Fixed by rollback").
    Public ones also appear on the public status page."""
    __tablename__ = "incident_updates"
    id = Column(Integer, primary_key=True, index=True)
    incident_id = Column(Integer, ForeignKey("incidents.id", ondelete="CASCADE"), index=True, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    message = Column(String(500), nullable=False)
    is_public = Column(Boolean, nullable=False, default=False, server_default="false")
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class UserSession(Base):
    """One login (one device). The JWT carries `sid`; a revoked row makes that token useless.
    `tv` is the user's token_version at login, so a force-logout hides older rows."""
    __tablename__ = "user_sessions"
    id = Column(Integer, primary_key=True, index=True)
    sid = Column(String(32), unique=True, index=True, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    tv = Column(Integer, nullable=False, default=0, server_default="0")
    ip = Column(String(64), nullable=True)
    user_agent = Column(String(200), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    last_seen_at = Column(DateTime(timezone=True), server_default=func.now())
    revoked_at = Column(DateTime(timezone=True), nullable=True)


class MaintenanceSchedule(Base):
    """Recurring maintenance, e.g. every Sunday 02:00 for 60 minutes in the user's time zone.
    `days_mask`: bit 0 = Monday ... bit 6 = Sunday."""
    __tablename__ = "maintenance_schedules"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    # NULL = all APIs of this user
    api_id = Column(Integer, ForeignKey("monitored_apis.id", ondelete="CASCADE"), index=True, nullable=True)
    days_mask = Column(Integer, nullable=False)
    start_minute = Column(Integer, nullable=False)       # minutes after local midnight, 0-1439
    duration_minutes = Column(Integer, nullable=False)   # 5-1440
    tz = Column(String, nullable=False, default="UTC", server_default="UTC")
    note = Column(String, nullable=True)                 # private, never shown publicly
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class DailyRollup(Base):
    """One row per API per UTC day, filled by the nightly roll-up job and kept far longer than the raw
    check_results rows. Checks that fall inside planned maintenance are NOT counted, so planned
    downtime never lowers uptime or the SLA. avg_ms / p95_ms are over all checks that have a response time
    (the same definition as the live metrics)."""
    __tablename__ = "daily_rollups"
    api_id = Column(Integer, ForeignKey("monitored_apis.id", ondelete="CASCADE"), primary_key=True)
    day = Column(Date, primary_key=True)                  # UTC day
    total = Column(Integer, nullable=False, default=0, server_default="0")
    ok = Column(Integer, nullable=False, default=0, server_default="0")
    avg_ms = Column(Float, nullable=True)
    p95_ms = Column(Float, nullable=True)
    incidents = Column(Integer, nullable=False, default=0, server_default="0")             # started that day
    maintenance_minutes = Column(Integer, nullable=False, default=0, server_default="0")   # excluded from the counts
    computed_at = Column(DateTime(timezone=True), server_default=func.now())


class ApiToken(Base):
    """CI/CD token. Only the SHA-256 hash is stored."""
    __tablename__ = "api_tokens"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name = Column(String, nullable=False)
    prefix = Column(String(8), nullable=False)
    token_hash = Column(String(64), unique=True, nullable=False)
    scopes = Column(String, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=True)
    last_used_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class NotificationChannel(Base):
    __tablename__ = "notification_channels"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    kind = Column(String(10), nullable=False)
    config_enc = Column(Text, nullable=False)
    enabled = Column(Boolean, nullable=False, default=True)
    last_error = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class TeamMember(Base):
    """A read-only viewer of another user's monitors."""
    __tablename__ = "team_members"
    id = Column(Integer, primary_key=True)
    owner_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    member_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=True)
    email = Column(String(200), nullable=False)
    role = Column(String(10), nullable=False, default="viewer", server_default="viewer")
    token_hash = Column(String(64), unique=True, nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)


class Subscriber(Base):
    __tablename__ = "status_subscribers"
    id = Column(Integer, primary_key=True)
    owner_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    email = Column(String(200), nullable=False)
    requested_at = Column(DateTime(timezone=True), nullable=False)
    confirmed_at = Column(DateTime(timezone=True), nullable=True)


class SentNotice(Base):
    """Which events were already mailed to a page's subscribers."""
    __tablename__ = "status_sent_notices"
    owner_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    key = Column(String(40), primary_key=True)


class DomainWatch(Base):
    __tablename__ = "domain_watches"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    domain = Column(String(253), nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=True)
    checked_at = Column(DateTime(timezone=True), nullable=True)
    warned_days = Column(Integer, nullable=True)
    error = Column(String, nullable=True)


class OncallPage(Base):
    __tablename__ = "oncall_pages"
    incident_id = Column(Integer, ForeignKey("incidents.id", ondelete="CASCADE"), primary_key=True)
    step = Column(Integer, primary_key=True)
