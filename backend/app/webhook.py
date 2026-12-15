"""Slack / Discord (or any https webhook) notifications. Never raises into the caller."""
import logging
import threading
from datetime import datetime, timezone

import httpx

from . import settings_store as cfg

log = logging.getLogger("apiwatch.webhook")

# shown on the System health page if you want it later
stats = {"sent": 0, "failed": 0, "last_error": None, "last_sent_at": None}


def _body(url: str, text: str) -> dict:
    if "discord.com/api/webhooks" in url or "discordapp.com/api/webhooks" in url:
        return {"content": text[:1900]}      # Discord limit is 2000 characters
    return {"text": text[:3500]}             # Slack and most other tools


def post(url: str, text: str):
    """Send one message. Returns (ok, error_text)."""
    try:
        r = httpx.post(url, json=_body(url, text), timeout=10.0, follow_redirects=False)
        if r.status_code >= 300:
            raise RuntimeError(f"HTTP {r.status_code}")
        stats["sent"] += 1
        stats["last_sent_at"] = datetime.now(timezone.utc).isoformat()
        return True, None
    except Exception as e:
        stats["failed"] += 1
        stats["last_error"] = str(e)[:200]
        log.error("Webhook failed: %s", e)
        return False, str(e)[:200]


def notify(db, kind: str, text: str):
    """kind: 'incident' or 'platform'. Sent in a background thread so checks never wait."""
    try:
        url = cfg.get(db, "webhook_url")
        if not url:
            return
        if kind == "incident" and not cfg.get(db, "webhook_incidents"):
            return
        if kind == "platform" and not cfg.get(db, "webhook_platform"):
            return
        threading.Thread(target=post, args=(url, text), daemon=True).start()
    except Exception:
        log.exception("Webhook notify failed")
