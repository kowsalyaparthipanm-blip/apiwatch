"""Per-user Slack / Discord webhooks.

SSRF protection: the server calls a URL the user typed, so only a short allow-list of
Slack and Discord webhook addresses is accepted. No other host, no custom port,
no redirects, short timeout, and the response body is never read back to the user.
"""
import logging
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

import httpx
from sqlalchemy.orm import object_session

log = logging.getLogger("apiwatch.userwebhook")

# host -> required path prefix
ALLOWED = {
    "hooks.slack.com": "/services/",
    "discord.com": "/api/webhooks/",
    "discordapp.com": "/api/webhooks/",
    "ptb.discord.com": "/api/webhooks/",
    "canary.discord.com": "/api/webhooks/",
}
MAX_LEN = 500
_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="userwebhook")


def validate_url(url: str) -> str:
    """Returns the cleaned URL or raises ValueError with a readable message."""
    url = (url or "").strip()
    if not url:
        raise ValueError("Webhook URL is empty")
    if len(url) > MAX_LEN:
        raise ValueError(f"Webhook URL must be at most {MAX_LEN} characters")
    # no spaces, control characters or backslashes: parsers disagree about those
    if any(ord(c) < 33 or ord(c) == 127 or c == "\\" for c in url):
        raise ValueError("Webhook URL contains invalid characters")
    p = urlparse(url)
    host = (p.hostname or "").lower()
    if p.scheme != "https":
        raise ValueError("Webhook URL must start with https://")
    if host not in ALLOWED:
        raise ValueError("Only Slack (hooks.slack.com) and Discord (discord.com) webhooks are supported")
    if p.username or p.password or p.port not in (None, 443) or p.fragment:
        raise ValueError("Invalid webhook URL")
    if not p.path.startswith(ALLOWED[host]) or len(p.path) <= len(ALLOWED[host]) + 4:
        raise ValueError("That doesn't look like a complete Slack or Discord webhook URL")
    # the HTTP client must read the same host the checks above saw
    if (httpx.URL(url).host or "").lower() != host:
        raise ValueError("Invalid webhook URL")
    return url


def kind_of(url: str) -> str:
    return "slack" if (urlparse(url).hostname or "").lower() == "hooks.slack.com" else "discord"


def mask(url: str) -> str:
    """Shown in the UI instead of the secret URL."""
    p = urlparse(url)
    return f"{p.hostname}/...{url[-4:]}"


def _body(url: str, text: str) -> dict:
    if kind_of(url) == "discord":
        return {"content": text[:1900]}    # Discord limit is 2000 characters
    return {"text": text[:3500]}


def send(url: str, text: str):
    """Sends one message. Returns (ok, short_error). Never raises."""
    try:
        validate_url(url)  # check again at send time, in case old data is in the database
        r = httpx.post(url, json=_body(url, text), timeout=5.0, follow_redirects=False)
        if r.status_code >= 300:
            return False, f"HTTP {r.status_code}"
        return True, None
    except ValueError as e:
        return False, str(e)
    except httpx.TimeoutException:
        return False, "Timed out"
    except Exception as e:
        log.warning("User webhook failed: %s", type(e).__name__)
        return False, "Could not reach the webhook"


def notify_user(user, text: str):
    """Fire-and-forget, so the checker loop never waits on Slack or Discord."""
    _notify_channels(user, text)
    url = getattr(user, "notify_webhook_url", None)
    if not url:
        return
    try:
        _pool.submit(send, url, text)
    except Exception:
        log.exception("User webhook queue failed")


def _notify_channels(user, text: str):
    """Teams, Telegram and generic webhook channels. Never breaks the caller."""
    from .channels import deliver
    from .models import NotificationChannel
    try:
        db = object_session(user)
        if db is None:
            return
        rows = db.query(NotificationChannel.id).filter(
            NotificationChannel.user_id == user.id, NotificationChannel.enabled.is_(True))
        for (cid,) in rows.all():
            _pool.submit(deliver, cid, text)
    except Exception:
        log.exception("Channel queue failed")
