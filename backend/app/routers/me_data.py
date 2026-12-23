"""The user's own live view, analytics and CSV export. Only their own APIs, never anyone else's."""
import csv
import io
from datetime import timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models import MonitoredAPI, User
from ..ratelimit import allow

router = APIRouter(prefix="/me", tags=["me-data"])

LIVE_POINTS = 30
EXPORT_ROWS = 50000
EXPORT_MAX_HOURS_RAW = 168

LIVE = text("""
    SELECT api_id, time, response_time_ms, success, status_code, error_message FROM (
        SELECT api_id, time, response_time_ms, success, status_code, error_message,
               ROW_NUMBER() OVER (PARTITION BY api_id ORDER BY time DESC) AS rn
        FROM check_results
        WHERE api_id IN :ids AND time > now() - interval '2 hours'
    ) t WHERE rn <= :n
    ORDER BY time
""").bindparams(bindparam("ids", expanding=True))

SUMMARY = text("""
    SELECT api_id,
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE success) AS ok,
           AVG(response_time_ms) FILTER (WHERE success) AS avg_ms,
           PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY response_time_ms) FILTER (WHERE success) AS p95_ms,
           MIN(response_time_ms) FILTER (WHERE success) AS min_ms,
           MAX(response_time_ms) FILTER (WHERE success) AS max_ms
    FROM check_results
    WHERE api_id IN :ids AND time > now() - CAST(:win AS interval)
    GROUP BY api_id
""").bindparams(bindparam("ids", expanding=True))

SERIES = text("""
    SELECT api_id,
           date_trunc(CAST(:unit AS text), time AT TIME ZONE 'UTC') AS bucket,
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE success) AS ok,
           AVG(response_time_ms) FILTER (WHERE success) AS avg_ms
    FROM check_results
    WHERE api_id IN :ids AND time > now() - CAST(:win AS interval)
    GROUP BY 1, 2
    ORDER BY 2
""").bindparams(bindparam("ids", expanding=True))

INCIDENTS = text("""
    SELECT api_id, COUNT(*) AS n FROM incidents
    WHERE api_id IN :ids AND started_at > now() - CAST(:win AS interval)
    GROUP BY api_id
""").bindparams(bindparam("ids", expanding=True))

RAW = text("""
    SELECT time, api_id, status_code, response_time_ms, success, error_message
    FROM check_results
    WHERE api_id IN :ids AND time > now() - CAST(:win AS interval)
    ORDER BY time DESC
    LIMIT :lim
""").bindparams(bindparam("ids", expanding=True))


def _iso(dt):
    return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).isoformat()


def _my_apis(db: Session, user: User, api_id: Optional[int]):
    q = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id)
    if api_id is not None:
        q = q.filter(MonitoredAPI.id == api_id)
    apis = q.order_by(MonitoredAPI.name, MonitoredAPI.id).all()
    if api_id is not None and not apis:
        raise HTTPException(404, "API not found")
    return apis


@router.get("/live")
def live(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """The last checks of every API of mine, for the Real-Time page."""
    apis = _my_apis(db, user, None)
    if not apis:
        return {"apis": [], "feed": []}
    names = {a.id: a.name for a in apis}
    per = {a.id: [] for a in apis}
    for r in db.execute(LIVE, {"ids": list(names), "n": LIVE_POINTS}).all():
        per[r.api_id].append({"time": _iso(r.time), "ms": r.response_time_ms, "ok": bool(r.success),
                              "code": r.status_code, "error": r.error_message})
    feed = sorted(
        ({**p, "api_id": i, "api_name": names[i]} for i, pts in per.items() for p in pts[-10:]),
        key=lambda x: x["time"], reverse=True)[:25]
    return {
        "apis": [{"id": a.id, "name": a.name, "is_active": bool(a.is_active),
                  "last": per[a.id][-1] if per[a.id] else None, "recent": per[a.id]} for a in apis],
        "feed": feed,
    }


@router.get("/analytics")
def analytics(hours: int = Query(24, ge=1, le=720), api_id: Optional[int] = None,
              db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    apis = _my_apis(db, user, api_id)
    if not apis:
        return {"hours": hours, "bucket": "hour", "apis": [], "latency": [], "uptime": []}
    ids = [a.id for a in apis]
    win = f"{hours} hours"
    unit = "hour" if hours <= 72 else "day"
    summary = {r.api_id: r for r in db.execute(SUMMARY, {"ids": ids, "win": win}).all()}
    incidents = {r.api_id: r.n for r in db.execute(INCIDENTS, {"ids": ids, "win": win}).all()}
    rows = []
    for a in apis:
        s = summary.get(a.id)
        total, ok = (s.total, s.ok) if s else (0, 0)
        rows.append({
            "id": a.id, "name": a.name, "checks": total, "failed": total - ok,
            "uptime_percent": round(ok / total * 100, 3) if total else None,
            "avg_ms": round(float(s.avg_ms), 1) if s and s.avg_ms is not None else None,
            "p95_ms": round(float(s.p95_ms), 1) if s and s.p95_ms is not None else None,
            "min_ms": round(float(s.min_ms), 1) if s and s.min_ms is not None else None,
            "max_ms": round(float(s.max_ms), 1) if s and s.max_ms is not None else None,
            "incidents": incidents.get(a.id, 0),
        })
    latency, uptime = {}, {}
    for r in db.execute(SERIES, {"ids": ids, "win": win, "unit": unit}).all():
        t = _iso(r.bucket)
        latency.setdefault(t, {"t": t})[f"a{r.api_id}"] = round(float(r.avg_ms), 1) if r.avg_ms is not None else None
        uptime.setdefault(t, {"t": t})[f"a{r.api_id}"] = round(r.ok / r.total * 100, 3) if r.total else None
    return {"hours": hours, "bucket": unit, "apis": rows,
            "latency": [latency[k] for k in sorted(latency)], "uptime": [uptime[k] for k in sorted(uptime)]}


def _safe(value):
    """Stops spreadsheet formula injection: a cell that starts with = + - @ is shown as text."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


@router.get("/analytics/export")
def export_csv(hours: int = Query(24, ge=1, le=720), kind: Literal["summary", "checks"] = "summary",
               api_id: Optional[int] = None, db: Session = Depends(get_db),
               user: User = Depends(get_current_user)):
    wait = allow(f"csv:{user.id}", 10, 60)
    if wait:
        raise HTTPException(429, f"Too many exports. Try again in {wait}s.", headers={"Retry-After": str(wait)})
    apis = _my_apis(db, user, api_id)
    names = {a.id: a.name for a in apis}
    out = io.StringIO()
    w = csv.writer(out)
    headers = {}
    if kind == "summary":
        data = analytics(hours=hours, api_id=api_id, db=db, user=user)
        w.writerow(["api", "checks", "failed", "uptime_percent", "avg_ms", "p95_ms", "min_ms", "max_ms", "incidents"])
        for r in data["apis"]:
            w.writerow([_safe(r["name"]), r["checks"], r["failed"], r["uptime_percent"], r["avg_ms"],
                        r["p95_ms"], r["min_ms"], r["max_ms"], r["incidents"]])
    else:
        if hours > EXPORT_MAX_HOURS_RAW:
            raise HTTPException(400, f"Raw checks can be exported for up to {EXPORT_MAX_HOURS_RAW} hours (7 days)")
        w.writerow(["time_utc", "api", "status_code", "response_time_ms", "success", "error"])
        rows = (db.execute(RAW, {"ids": list(names), "win": f"{hours} hours", "lim": EXPORT_ROWS + 1}).all()
                if names else [])
        for r in rows[:EXPORT_ROWS]:
            w.writerow([_iso(r.time), _safe(names[r.api_id]), r.status_code, r.response_time_ms,
                        "yes" if r.success else "no", _safe(r.error_message or "")])
        if len(rows) > EXPORT_ROWS:
            headers["X-Truncated"] = "true"      # the newest 50000 rows are included
    headers["Content-Disposition"] = f'attachment; filename="apiwatch-{kind}-{hours}h.csv"'
    headers["Access-Control-Expose-Headers"] = "Content-Disposition, X-Truncated"
    return Response(content="\ufeff" + out.getvalue(), media_type="text/csv; charset=utf-8", headers=headers)
