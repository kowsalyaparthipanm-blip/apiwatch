"""Teams, Telegram and generic webhook senders. Config is secret: never log or return it."""
import hashlib
import hmac
import json
import logging
import re
from datetime import datetime, timezone
from urllib.parse import urlparse

import httpx

from .database import SessionLocal
from .netguard import resolve_public
from .ratelimit import allow
from .secrets_box import decrypt_text

log = logging.getLogger("apiwatch.channels")
logging.getLogger("httpx").setLevel(logging.WARNING)   # its INFO lines print URLs, which hold tokens

TEAMS_SUFFIXES = (".webhook.office.com", ".logic.azure.com", ".api.powerplatform.com")
MAX_PAYLOAD = 10 * 1024


def _url(url: str):
    url = (url or "").strip()
    if len(url) > 1000 or any(ord(c) < 33 or ord(c) == 127 or c == "\\" for c in url):
        raise ValueError("Invalid webhook URL")
    p = urlparse(url)
    if p.scheme != "https" or not p.hostname or p.username or p.password or p.fragment:
        raise ValueError("The URL must be a plain https:// address")
    if httpx.URL(url).host.lower() != p.hostname.lower():
        raise ValueError("Invalid webhook URL")
    return url, p


def validate(kind: str, url: str = "", bot_token: str = "", chat_id: str = "") -> dict:
    if kind == "telegram":
        bot_token, chat_id = bot_token.strip(), chat_id.strip()
        if not re.fullmatch(r"[0-9]{5,15}:[A-Za-z0-9_-]{30,60}", bot_token):
            raise ValueError("That does not look like a Telegram bot token")
        if not re.fullmatch(r"-?[0-9]{5,20}|@[A-Za-z0-9_]{5,32}", chat_id):
            raise ValueError("Invalid chat id")
        return {"bot_token": bot_token, "chat_id": chat_id}
    url, p = _url(url)
    if kind == "teams":
        if not p.hostname.lower().endswith(TEAMS_SUFFIXES) or p.port not in (None, 443):
            raise ValueError("Only Microsoft Teams webhook addresses are accepted")
    else:
        resolve_public(p.hostname, p.port or 443)      # raises for private addresses
    return {"url": url}


def _post(url: str, content: bytes, headers: dict, pin: bool):
    target, extensions = httpx.URL(url), {}
    if pin:       # connect to the checked IP, but keep the real name for TLS and Host
        ip = resolve_public(target.host, target.port or 443)
        headers = {**headers, "Host": target.netloc.decode()}
        extensions = {"sni_hostname": target.host}
        target = target.copy_with(host=ip)
    with httpx.Client(timeout=5.0, follow_redirects=False, trust_env=False) as client:
        # stream: the answer body is never downloaded
        with client.stream("POST", target, content=content, headers=headers, extensions=extensions) as r:
            return r.status_code


def send(kind: str, config: dict, text: str):
    """Returns (ok, short_error). Never raises."""
    try:
        if kind in ("slack", "discord"):
            from .userwebhook import send as send_chat      # same strict host allow-list as before
            return send_chat(config["url"], text)
        headers = {"Content-Type": "application/json"}
        if kind == "telegram":
            url = f"https://api.telegram.org/bot{config['bot_token']}/sendMessage"
            body = {"chat_id": config["chat_id"], "text": text[:3500]}
        elif kind == "teams":
            url = validate("teams", config["url"])["url"]
            card = {"type": "AdaptiveCard", "version": "1.4",
                    "body": [{"type": "TextBlock", "text": text[:2000], "wrap": True}]}
            body = {"type": "message", "attachments": [
                {"contentType": "application/vnd.microsoft.card.adaptive", "content": card}]}
        else:
            url = _url(config["url"])[0]
            body = {"source": "apiwatch", "text": text[:2000],
                    "sent_at": datetime.now(timezone.utc).isoformat()}
        data = json.dumps(body).encode()
        if len(data) > MAX_PAYLOAD:
            return False, "Message too large"
        if kind == "webhook":
            sig = hmac.new(config["secret"].encode(), data, hashlib.sha256).hexdigest()
            headers["X-APIWatch-Signature"] = f"sha256={sig}"
        status = _post(url, data, headers, pin=kind == "webhook")
        return (True, None) if status < 300 else (False, f"HTTP {status}")
    except ValueError:
        return False, "The address is not allowed"
    except httpx.TimeoutException:
        return False, "Timed out"
    except Exception as e:
        log.warning("Channel delivery failed: %s", type(e).__name__)
        return False, "Could not deliver"


def deliver(channel_id: int, text: str):
    """Runs in a worker thread: send, then remember the last error."""
    from .models import NotificationChannel
    db = SessionLocal()
    try:
        c = db.get(NotificationChannel, channel_id)
        if not c or not c.enabled or allow(f"chan:{c.user_id}", 30, 60):
            return
        _, error = send(c.kind, json.loads(decrypt_text(c.config_enc)), text)
        c.last_error = error
        db.commit()
    except Exception:
        log.exception("Channel %s failed", channel_id)
    finally:
        db.close()
