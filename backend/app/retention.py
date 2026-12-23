import logging
from datetime import datetime, timedelta, timezone

from . import settings_store as cfg
from .audit import log_action
from .database import SessionLocal
from .models import CheckResult
from .usersessions import purge_old

log = logging.getLogger(__name__)


def run_retention_cleanup():
    """Delete check results older than the admin's retention setting."""
    db = SessionLocal()
    try:
        try:                                   # old login sessions are cleaned up even if retention is off
            purge_old(db)
            db.commit()
        except Exception:
            db.rollback()
            log.exception("session clean-up failed")
        if not cfg.get(db, "retention_enabled"):
            return
        days = cfg.get(db, "retention_days")
        cutoff = datetime.now(timezone.utc) - timedelta(days=days)
        deleted = (db.query(CheckResult)
                   .filter(CheckResult.time < cutoff)
                   .delete(synchronize_session=False))
        if deleted:
            log_action(db, "system", "RETENTION_CLEANUP",
                       f"deleted {deleted} checks older than {days} days")
        db.commit()
    except Exception:
        db.rollback()
        log.exception("retention cleanup failed")
    finally:
        db.close()
