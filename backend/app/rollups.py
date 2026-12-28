
"""Daily API statistics rollups and historical backfill."""

import logging
import threading
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import func

from .database import SessionLocal, engine
from .models import (
    CheckResult,
    DailyRollup,
    Incident,
    MaintenanceWindow,
    MonitoredAPI,
)

logger = logging.getLogger("apiwatch.rollups")

_rollup_lock = threading.Lock()
_backfill_started = False


def _utc(dt):
    """Normalize a datetime to UTC."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _day_bounds(day):
    start = datetime.combine(day, time.min, tzinfo=timezone.utc)
    return start, start + timedelta(days=1)


def _percentile_95(values):
    """Calculate p95 using linear interpolation."""
    if not values:
        return None

    values = sorted(values)

    if len(values) == 1:
        return float(values[0])

    position = (len(values) - 1) * 0.95
    lower = int(position)
    upper = min(lower + 1, len(values) - 1)
    fraction = position - lower

    return float(
        values[lower] * (1 - fraction)
        + values[upper] * fraction
    )


def _maintenance_minutes(api, windows, day_start, day_end):
    """Calculate the union of maintenance intervals for one API."""
    intervals = []

    for window in windows:
        applies_to_api = (
            window.api_id == api.id
            or (
                window.api_id is None
                and window.user_id == api.user_id
            )
        )

        if not applies_to_api:
            continue

        start = max(_utc(window.starts_at), day_start)
        end = min(_utc(window.ends_at), day_end)

        if start < end:
            intervals.append((start, end))

    if not intervals:
        return 0

    intervals.sort(key=lambda item: item[0])

    merged = []
    for start, end in intervals:
        if not merged or start > merged[-1][1]:
            merged.append([start, end])
        else:
            merged[-1][1] = max(merged[-1][1], end)

    total_seconds = sum(
        (end - start).total_seconds()
        for start, end in merged
    )

    return int(round(total_seconds / 60))


def _calculate_day(db, day):
    day_start, day_end = _day_bounds(day)

    apis = db.query(MonitoredAPI).all()

    checks = (
        db.query(CheckResult)
        .filter(
            CheckResult.time >= day_start,
            CheckResult.time < day_end,
        )
        .all()
    )

    windows = (
        db.query(MaintenanceWindow)
        .filter(
            MaintenanceWindow.starts_at < day_end,
            MaintenanceWindow.ends_at > day_start,
        )
        .all()
    )

    checks_by_api = {}
    for check in checks:
        checks_by_api.setdefault(check.api_id, []).append(check)

    for api in apis:
        api_checks = checks_by_api.get(api.id, [])

        applicable_windows = [
            window for window in windows
            if (
                window.api_id == api.id
                or (
                    window.api_id is None
                    and window.user_id == api.user_id
                )
            )
        ]

        valid_checks = []

        for check in api_checks:
            check_time = _utc(check.time)

            inside_maintenance = any(
                _utc(window.starts_at) <= check_time
                < _utc(window.ends_at)
                for window in applicable_windows
            )

            if not inside_maintenance:
                valid_checks.append(check)

        response_times = [
            float(check.response_time_ms)
            for check in valid_checks
            if check.response_time_ms is not None
        ]

        total = len(valid_checks)
        ok = sum(1 for check in valid_checks if check.success)

        incident_count = (
            db.query(func.count(Incident.id))
            .filter(
                Incident.api_id == api.id,
                Incident.started_at >= day_start,
                Incident.started_at < day_end,
            )
            .scalar()
            or 0
        )

        avg_ms = (
            sum(response_times) / len(response_times)
            if response_times else None
        )

        p95_ms = _percentile_95(response_times)

        maintenance_minutes = _maintenance_minutes(
            api,
            applicable_windows,
            day_start,
            day_end,
        )

        row = DailyRollup(
            api_id=api.id,
            day=day,
            total=total,
            ok=ok,
            avg_ms=avg_ms,
            p95_ms=p95_ms,
            incidents=incident_count,
            maintenance_minutes=maintenance_minutes,
            computed_at=datetime.now(timezone.utc),
        )

        # Insert or update the existing API/day record.
        db.merge(row)

    db.commit()


def _process_day(day):
    db = SessionLocal()

    try:
        _calculate_day(db, day)
        logger.info("Daily rollup completed for %s", day)
    except Exception:
        db.rollback()
        logger.exception("Daily rollup failed for %s", day)
        raise
    finally:
        db.close()


def run_rollup_job():
    """Scheduled job: calculate yesterday's UTC statistics."""
    if not _rollup_lock.acquire(blocking=False):
        logger.info("Rollup already running; skipping scheduled run.")
        return

    try:
        DailyRollup.__table__.create(bind=engine, checkfirst=True)

        yesterday = datetime.now(timezone.utc).date() - timedelta(days=1)
        _process_day(yesterday)

    except Exception:
        logger.exception("Scheduled rollup job failed.")
    finally:
        _rollup_lock.release()


def _backfill_history():
    """Build daily rollups for historical check-result dates."""
    if not _rollup_lock.acquire(blocking=False):
        logger.info("Another rollup is running; backfill skipped.")
        return

    try:
        DailyRollup.__table__.create(bind=engine, checkfirst=True)

        db = SessionLocal()
        try:
            first_check = (
                db.query(func.min(CheckResult.time)).scalar()
            )
        finally:
            db.close()

        if first_check is None:
            logger.info("No check history found; backfill not needed.")
            return

        first_day = _utc(first_check).date()
        last_day = datetime.now(timezone.utc).date() - timedelta(days=1)

        current_day = first_day

        while current_day <= last_day:
            _process_day(current_day)
            current_day += timedelta(days=1)

        logger.info("Historical rollup backfill completed.")

    except Exception:
        logger.exception("Historical rollup backfill failed.")
    finally:
        _rollup_lock.release()


def start_backfill_thread():
    """Start historical backfill once in a background thread."""
    global _backfill_started

    if _backfill_started:
        return

    _backfill_started = True

    thread = threading.Thread(
        target=_backfill_history,
        name="apiwatch-rollup-backfill",
        daemon=True,
    )
    thread.start()
