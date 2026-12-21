
"""Admin / platform Slack and Discord webhook notifications."""

import logging
from concurrent.futures import ThreadPoolExecutor

from . import settings_store as cfg
from .userwebhook import send

log = logging.getLogger("apiwatch.webhook")

_pool = ThreadPoolExecutor(
    max_workers=2,
    thread_name_prefix="platform-webhook"
)


def notify(db, kind: str, text: str):
    """
    Send admin-configured webhook notifications asynchronously.

    kind:
        incident -> Incident and recovery alerts
        platform -> Platform-wide alerts
    """

    try:
        url = cfg.get(db, "webhook_url")

        if not url:
            return

        if kind == "incident":
            enabled = cfg.get(db, "webhook_incidents")
        elif kind == "platform":
            enabled = cfg.get(db, "webhook_platform")
        else:
            log.warning("Unknown webhook notification type: %s", kind)
            return

        if not enabled:
            return

        _pool.submit(send, url, text)

    except Exception:
        log.exception("Platform webhook notification failed")
