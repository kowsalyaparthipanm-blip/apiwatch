"""Quiet hours: no email or Slack/Discord messages while it is night for the user."""
from datetime import datetime, timezone
from typing import Optional
from zoneinfo import ZoneInfo


def valid_tz(name: str) -> bool:
    try:
        ZoneInfo(name)
        return True
    except Exception:
        return False


def in_quiet_hours(user, now: Optional[datetime] = None) -> bool:
    if not user or not getattr(user, "quiet_enabled", False):
        return False
    start, end = user.quiet_start, user.quiet_end
    if start == end:
        return False
    try:
        tz = ZoneInfo(user.tz or "UTC")
    except Exception:
        tz = timezone.utc
    hour = (now or datetime.now(timezone.utc)).astimezone(tz).hour
    return start <= hour < end if start < end else (hour >= start or hour < end)
