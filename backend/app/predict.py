from datetime import timedelta

BUCKET_MIN = 10
MIN_BUCKETS = 12
HORIZON = 6  # next 6 buckets = 1 hour


def _linreg(ys):
    n = len(ys)
    xs = list(range(n))
    mx = sum(xs) / n
    my = sum(ys) / n
    den = sum((x - mx) ** 2 for x in xs)
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / den if den else 0.0
    return slope, my - slope * mx


def forecast(rows):
    """rows: ordered by time ASC with .time, .response_time_ms, .success"""
    if not rows:
        return {"ready": False, "buckets": 0, "needed": MIN_BUCKETS}

    start = rows[0].time
    span = timedelta(minutes=BUCKET_MIN)
    buckets = {}
    for r in rows:
        idx = int((r.time - start) / span)
        b = buckets.setdefault(idx, {"ms": [], "total": 0, "fail": 0})
        b["total"] += 1
        if not r.success:
            b["fail"] += 1
        if r.success and r.response_time_ms is not None:
            b["ms"].append(r.response_time_ms)

    idxs = sorted(i for i, b in buckets.items() if b["ms"])
    if len(idxs) < MIN_BUCKETS:
        return {"ready": False, "buckets": len(idxs), "needed": MIN_BUCKETS}

    series = [sum(buckets[i]["ms"]) / len(buckets[i]["ms"]) for i in idxs]
    fails = [buckets[i]["fail"] / buckets[i]["total"] * 100 for i in idxs]

    slope, intercept = _linreg(series)
    n = len(series)
    mean_ms = sum(series) / n

    # forecast next hour
    pred = []
    last_time = start + span * (idxs[-1] + 1)
    for k in range(HORIZON):
        v = max(0.0, intercept + slope * (n + k))
        pred.append({
            "time": (last_time + span * k).isoformat(),
            "predicted_ms": round(v, 1),
        })

    # trend label: change over the forecast horizon relative to mean
    change_pct = (slope * HORIZON) / mean_ms * 100 if mean_ms else 0
    trend = "degrading" if change_pct > 10 else "improving" if change_pct < -10 else "stable"

    fail_slope, _ = _linreg(fails)
    recent_fail = sum(fails[-3:]) / min(3, len(fails))
    predicted_fail = max(0.0, min(100.0, recent_fail + fail_slope * HORIZON))

    risk = round(min(100, predicted_fail * 0.7 + max(0, change_pct) * 0.6))
    level = "low" if risk < 25 else "medium" if risk < 60 else "high"

    history = [
        {"time": (start + span * i).isoformat(), "avg_ms": round(v, 1)}
        for i, v in zip(idxs, series)
    ]

    return {
        "ready": True,
        "buckets": n,
        "bucket_minutes": BUCKET_MIN,
        "trend": trend,
        "change_percent": round(change_pct, 1),
        "predicted_fail_percent": round(predicted_fail, 1),
        "downtime_risk": risk,
        "risk_level": level,
        "history": history[-24:],
        "forecast": pred,
    }