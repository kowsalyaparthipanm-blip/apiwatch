from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import MonitoredAPI

router = APIRouter(prefix="/apis", tags=["metrics"])

WINDOWS = {"1h": "1 hour", "24h": "24 hours", "7d": "7 days"}

QUERY = text("""
    SELECT
        COUNT(*) AS total_checks,
        COUNT(*) FILTER (WHERE success) AS successful,
        AVG(response_time_ms) AS avg_ms,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms) AS p95_ms,
        percentile_cont(0.99) WITHIN GROUP (ORDER BY response_time_ms) AS p99_ms
    FROM check_results
    WHERE api_id = :api_id
      AND time > now() - CAST(:win AS interval)
""")


def _round(v):
    return round(float(v), 2) if v is not None else None


@router.get("/{api_id}/metrics")
def get_metrics(api_id: int, db: Session = Depends(get_db)):
    if not db.get(MonitoredAPI, api_id):
        raise HTTPException(404, "API not found")

    result = {"api_id": api_id}
    for label, interval in WINDOWS.items():
        row = db.execute(QUERY, {"api_id": api_id, "win": interval}).one()
        total = row.total_checks
        ok = row.successful
        result[label] = {
            "total_checks": total,
            "uptime_percent": round(ok / total * 100, 2) if total else None,
            "error_rate_percent": round((total - ok) / total * 100, 2) if total else None,
            "avg_ms": _round(row.avg_ms),
            "p95_ms": _round(row.p95_ms),
            "p99_ms": _round(row.p99_ms),
        }
    return result