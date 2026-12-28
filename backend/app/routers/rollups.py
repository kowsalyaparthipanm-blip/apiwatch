
"""Admin endpoints for daily API rollup statistics."""

from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..auth import require_admin
from ..database import get_db
from ..models import DailyRollup

router = APIRouter(
    prefix="/admin/rollups",
    tags=["Admin Rollups"],
)


@router.get("")
def get_daily_rollups(
    days: int = Query(default=30, ge=1, le=365),
    api_id: Optional[int] = Query(default=None, gt=0),
    db: Session = Depends(get_db),
    admin=Depends(require_admin),
):
    """Return daily rollup records for the requested period."""

    start_day = (
        datetime.now(timezone.utc).date()
        - timedelta(days=days - 1)
    )

    query = db.query(DailyRollup).filter(
        DailyRollup.day >= start_day
    )

    if api_id is not None:
        query = query.filter(DailyRollup.api_id == api_id)

    rows = query.order_by(
        DailyRollup.day.desc(),
        DailyRollup.api_id.asc(),
    ).all()

    return {
        "days": days,
        "count": len(rows),
        "items": [
            {
                "api_id": row.api_id,
                "day": row.day.isoformat(),
                "total": row.total,
                "ok": row.ok,
                "failed": row.total - row.ok,
                "uptime_percent": (
                    round(row.ok / row.total * 100, 2)
                    if row.total else None
                ),
                "avg_ms": row.avg_ms,
                "p95_ms": row.p95_ms,
                "incidents": row.incidents,
                "maintenance_minutes": row.maintenance_minutes,
                "computed_at": (
                    row.computed_at.isoformat()
                    if row.computed_at else None
                ),
            }
            for row in rows
        ],
    }
