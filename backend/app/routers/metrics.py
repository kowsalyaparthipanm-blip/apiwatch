from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models import MonitoredAPI, User
from ..anomaly import analyze
from ..predict import forecast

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

HISTORY = text("""
    SELECT time, status_code, response_time_ms, success, error_message
    FROM check_results
    WHERE api_id = :api_id
      AND time > now() - CAST(:win AS interval)
    ORDER BY time ASC
""")


def _round(v):
    return round(float(v), 2) if v is not None else None


def _get_visible(db: Session, api_id: int, user: User) -> MonitoredAPI:
    api = db.get(MonitoredAPI, api_id)
    if not api or (api.user_id != user.id and user.role != "admin"):
        raise HTTPException(404, "API not found")
    return api


@router.get("/{api_id}/metrics")
def get_metrics(api_id: int, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    _get_visible(db, api_id, user)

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


@router.get("/{api_id}/history")
def get_history(api_id: int, hours: int = Query(1, ge=1, le=168),
                db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    _get_visible(db, api_id, user)
    rows = db.execute(HISTORY, {"api_id": api_id, "win": f"{hours} hours"}).all()
    return [
        {
            "time": r.time.isoformat(),
            "status_code": r.status_code,
            "response_time_ms": r.response_time_ms,
            "success": r.success,
            "error_message": r.error_message,
        }
        for r in rows
    ]
ANALYSIS_HOURLY = text("""
    SELECT
        date_trunc('hour', time) AS bucket,
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE success) AS ok,
        AVG(response_time_ms) AS avg_ms
    FROM check_results
    WHERE api_id = :api_id
      AND time > now() - CAST(:win AS interval)
    GROUP BY bucket
    ORDER BY bucket
""")

ANALYSIS_CODES = text("""
    SELECT
        COALESCE(status_code::text, 'error') AS code,
        COUNT(*) AS count
    FROM check_results
    WHERE api_id = :api_id
      AND time > now() - CAST(:win AS interval)
    GROUP BY code
    ORDER BY count DESC
""")

ANALYSIS_SUMMARY = text("""
    SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE success) AS ok,
        AVG(response_time_ms) AS avg_ms,
        MIN(response_time_ms) AS min_ms,
        MAX(response_time_ms) AS max_ms,
        percentile_cont(0.50) WITHIN GROUP (ORDER BY response_time_ms) AS p50_ms,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY response_time_ms) AS p95_ms,
        percentile_cont(0.99) WITHIN GROUP (ORDER BY response_time_ms) AS p99_ms
    FROM check_results
    WHERE api_id = :api_id
      AND time > now() - CAST(:win AS interval)
""")

ANALYSIS_ERRORS = text("""
    SELECT COALESCE(error_message, 'unknown') AS msg, COUNT(*) AS count
    FROM check_results
    WHERE api_id = :api_id
      AND success = false
      AND time > now() - CAST(:win AS interval)
    GROUP BY msg
    ORDER BY count DESC
    LIMIT 5
""")


@router.get("/{api_id}/analysis")
def get_analysis(api_id: int, hours: int = Query(24, ge=1, le=168),
                 db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    _get_visible(db, api_id, user)
    p = {"api_id": api_id, "win": f"{hours} hours"}

    s = db.execute(ANALYSIS_SUMMARY, p).one()
    total = s.total
    hourly = db.execute(ANALYSIS_HOURLY, p).all()
    codes = db.execute(ANALYSIS_CODES, p).all()
    errors = db.execute(ANALYSIS_ERRORS, p).all()

    return {
        "hours": hours,
        "summary": {
            "total_checks": total,
            "uptime_percent": round(s.ok / total * 100, 2) if total else None,
            "error_rate_percent": round((total - s.ok) / total * 100, 2) if total else None,
            "avg_ms": _round(s.avg_ms),
            "min_ms": _round(s.min_ms),
            "max_ms": _round(s.max_ms),
            "p50_ms": _round(s.p50_ms),
            "p95_ms": _round(s.p95_ms),
            "p99_ms": _round(s.p99_ms),
        },
        "hourly": [
            {
                "time": r.bucket.isoformat(),
                "uptime_percent": round(r.ok / r.total * 100, 2) if r.total else None,
                "avg_ms": _round(r.avg_ms),
                "checks": r.total,
            }
            for r in hourly
        ],
        "status_codes": [{"code": r.code, "count": r.count} for r in codes],
        "top_errors": [{"message": r.msg, "count": r.count} for r in errors],
    }

ANOMALY_ROWS = text("""
    SELECT time, response_time_ms, success
    FROM check_results
    WHERE api_id = :api_id
      AND time > now() - CAST(:win AS interval)
    ORDER BY time ASC
""")


@router.get("/{api_id}/anomalies")
def get_anomalies(api_id: int, hours: int = Query(24, ge=1, le=168),
                  db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    _get_visible(db, api_id, user)
    rows = db.execute(ANOMALY_ROWS, {"api_id": api_id, "win": f"{hours} hours"}).all()
    return {"hours": hours, **analyze(rows)}

@router.get("/{api_id}/forecast")
def get_forecast(api_id: int, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    _get_visible(db, api_id, user)
    rows = db.execute(ANOMALY_ROWS, {"api_id": api_id, "win": "6 hours"}).all()
    return forecast(rows)

summary_router = APIRouter(prefix="/risk", tags=["risk"])


@summary_router.get("/summary")
def risk_summary(db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    ids = [r[0] for r in db.query(MonitoredAPI.id)
           .filter(MonitoredAPI.user_id == user.id).all()]
    out = {}
    for api_id in ids:
        rows = db.execute(ANOMALY_ROWS, {"api_id": api_id, "win": "24 hours"}).all()
        res = analyze(rows)
        if res["ready"]:
            out[api_id] = {"ready": True, "risk_level": res["risk_level"],
                           "risk_score": res["risk_score"]}
        else:
            out[api_id] = {"ready": False}
    return out