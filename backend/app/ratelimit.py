"""Tiny in-memory rate limiter for the manual "Check now" button.

Counters live in this process only. That is fine while you run one uvicorn worker
(the scheduler is in-process too). If you ever run several workers, move this to Redis.
"""
import threading
import time
from collections import deque
from typing import Optional, Tuple

API_COOLDOWN = 10     # seconds between manual checks of the same API
USER_LIMIT = 20       # manual checks per user ...
USER_WINDOW = 3600    # ... per hour (admins are exempt from this cap)

_lock = threading.Lock()
_api_last: dict = {}      # api_id -> monotonic time of the last manual check
_user_hits: dict = {}     # user_id -> deque of monotonic times


def reserve_manual_check(user_id: int, api_id: int, is_admin: bool) -> Optional[Tuple[int, str]]:
    """Reserves a slot for one manual check.

    Returns None when the check may run, otherwise (seconds_to_wait, reason)
    where reason is "cooldown" or "limit".
    The slot is taken before the check runs, so a double click cannot start two checks.
    """
    now = time.monotonic()
    with _lock:
        last = _api_last.get(api_id)
        if last is not None:
            wait = last + API_COOLDOWN - now
            if wait > 0:
                return max(1, int(wait) + 1), "cooldown"

        if not is_admin:
            hits = _user_hits.setdefault(user_id, deque())
            while hits and now - hits[0] > USER_WINDOW:
                hits.popleft()
            if len(hits) >= USER_LIMIT:
                return max(1, int(hits[0] + USER_WINDOW - now) + 1), "limit"
            hits.append(now)

        _api_last[api_id] = now
        return None


_buckets: dict = {}   # key -> deque of monotonic times


def allow(key: str, limit: int, window: int) -> Optional[int]:
    """Sliding-window limiter. Returns None when allowed, else seconds until the next slot."""
    now = time.monotonic()
    with _lock:
        if len(_buckets) > 5000:   # forget idle keys so memory stays small
            for k in [k for k, d in _buckets.items() if not d or now - d[-1] > window]:
                del _buckets[k]
        hits = _buckets.setdefault(key, deque())
        while hits and now - hits[0] > window:
            hits.popleft()
        if len(hits) >= limit:
            return max(1, int(hits[0] + window - now) + 1)
        hits.append(now)
        return None


def peek(key: str, limit: int, window: int) -> Optional[int]:
    """Like allow(), but does not record a hit. None = there is room, else seconds until there is."""
    now = time.monotonic()
    with _lock:
        hits = _buckets.get(key)
        if not hits:
            return None
        while hits and now - hits[0] > window:
            hits.popleft()
        if len(hits) >= limit:
            return max(1, int(hits[0] + window - now) + 1)
        return None


def hit(key: str, window: int) -> None:
    """Records one event for `key` (use with peek() to count only failures, e.g. wrong passwords)."""
    now = time.monotonic()
    with _lock:
        _buckets.setdefault(key, deque()).append(now)
