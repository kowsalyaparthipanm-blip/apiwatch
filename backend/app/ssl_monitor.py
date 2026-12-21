"""Watches the HTTPS certificate expiry date of monitored APIs.

Only the TLS handshake is done (no request is sent). Warnings go out once per level
(14, 7, 3 and 1 days left, then expired) through the bell, the user's Slack/Discord
webhook and email. A renewed certificate resets the warnings.
"""
import logging
import socket
import ssl
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from cryptography import x509
from sqlalchemy import or_
from sqlalchemy.orm import Session

from . import settings_store as cfg
from .database import SessionLocal
from .emailer import send_email
from .models import MonitoredAPI, User
from .netguard import BlockedTarget, Unresolvable, resolve_public
from .notify import add_notification
from .userwebhook import notify_user

log = logging.getLogger("apiwatch.ssl")

THRESHOLDS = (14, 7, 3, 1, 0)
RECHECK_HOURS = 12
BATCH = 50


def level_for(days_left: int):
    """Smallest warning level that still applies, or None while the certificate is fine."""
    for t in sorted(THRESHOLDS):
        if days_left <= t:
            return t
    return None


def read_expiry(host: str, port: int = 443, timeout: float = 5.0) -> datetime:
    ip = resolve_public(host, port)          # we connect to the exact address that was checked
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname = False                # we only read the date, an invalid chain is still reported
    ctx.verify_mode = ssl.CERT_NONE
    with socket.create_connection((ip, port), timeout=timeout) as sock:
        with ctx.wrap_socket(sock, server_hostname=host) as tls:
            der = tls.getpeercert(binary_form=True)
    cert = x509.load_der_x509_certificate(der)
    exp = getattr(cert, "not_valid_after_utc", None)
    return exp or cert.not_valid_after.replace(tzinfo=timezone.utc)


def days_left(expires: datetime, now: datetime) -> int:
    return int((expires - now).total_seconds() // 86400)


def _message(api, left: int, expires: datetime):
    if left < 0:
        when = f"expired {-left} day{'s' if left < -1 else ''} ago"
    elif left == 0:
        when = "expires today"
    else:
        when = f"expires in {left} day{'s' if left > 1 else ''} ({expires:%Y-%m-%d})"
    return f"SSL certificate of {api.name} {when}."


def _alert(db: Session, api: MonitoredAPI, left: int, expires: datetime):
    owner = db.get(User, api.user_id) if api.user_id else None
    text = _message(api, left, expires)
    if owner:
        add_notification(db, owner.id, "ssl", f"SSL certificate: {api.name}", text, f"/apis/{api.id}")
        notify_user(owner, f"[APIWatch] {text}")
        send_email(owner.email, f"[APIWatch] SSL certificate warning: {api.name}",
                   f"{text}\n\nRenew the certificate to avoid browser warnings and failed requests.")


def check_api_ssl(db: Session, api: MonitoredAPI, now=None) -> dict:
    """Reads the certificate, saves the result, sends a warning when a new level is reached."""
    now = now or datetime.now(timezone.utc)
    parsed = urlparse(api.url or "")
    api.ssl_checked_at = now
    if parsed.scheme != "https" or not parsed.hostname:
        api.ssl_expires_at, api.ssl_error, api.ssl_alert_level = None, None, None
        db.commit()
        return {"expires_at": None, "days_left": None, "error": None}
    try:
        expires = read_expiry(parsed.hostname, parsed.port or 443)
        api.ssl_expires_at = expires
        api.ssl_error = None
    except Unresolvable:
        expires, api.ssl_error = None, "Host name does not resolve"
    except BlockedTarget as e:
        expires, api.ssl_error = None, f"Blocked: {e}"
    except Exception as e:                    # connection refused, timeout, no TLS ...
        log.info("SSL read failed for api %s: %s", api.id, type(e).__name__)
        expires, api.ssl_error = None, "Could not read the certificate"

    left = None
    if expires:
        left = days_left(expires, now)
        level = level_for(left)
        if level is None:
            api.ssl_alert_level = None         # renewed
        elif api.ssl_alert_level is None or level < api.ssl_alert_level:
            api.ssl_alert_level = level
            _alert(db, api, left, expires)
    db.commit()
    return {"expires_at": api.ssl_expires_at, "days_left": left, "error": api.ssl_error}


def run_ssl_checks():
    """Scheduler entry (every 10 minutes). Each API is re-read at most every 12 hours."""
    db = SessionLocal()
    try:
        if cfg.get(db, "maintenance_enabled"):
            return
        now = datetime.now(timezone.utc)
        apis = (db.query(MonitoredAPI)
                .outerjoin(User, User.id == MonitoredAPI.user_id)
                .filter(MonitoredAPI.ssl_monitor.is_(True), MonitoredAPI.is_active.is_(True),
                        MonitoredAPI.url.ilike("https://%"),
                        or_(MonitoredAPI.ssl_checked_at.is_(None),
                            MonitoredAPI.ssl_checked_at < now - timedelta(hours=RECHECK_HOURS)),
                        or_(User.id.is_(None), User.is_active.is_(True)))
                .order_by(MonitoredAPI.ssl_checked_at.asc().nullsfirst())
                .limit(BATCH).all())
        for api in apis:
            try:
                check_api_ssl(db, api, now)
            except Exception:
                db.rollback()
                log.exception("SSL check failed for api %s", api.id)
    except Exception:
        db.rollback()
        log.exception("SSL job failed")
    finally:
        db.close()
