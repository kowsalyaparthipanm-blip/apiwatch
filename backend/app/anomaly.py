from statistics import median

MIN_POINTS = 30
Z_LIMIT = 3.5
RECENT_N = 20  # last ~10 min at 30s interval


def analyze(rows):
    """rows: check rows ordered by time ASC with .time, .response_time_ms, .success"""
    total = len(rows)
    if total < MIN_POINTS:
        return {"ready": False, "checks": total, "needed": MIN_POINTS}

    ok_times = [r.response_time_ms for r in rows
                if r.success and r.response_time_ms is not None]

    base = scale = None
    if len(ok_times) >= 10:
        base = median(ok_times)
        mad = median(abs(x - base) for x in ok_times)
        scale = mad if mad > 0 else max(base * 0.05, 1.0)

    anomalies = []
    if base is not None:
        for r in rows:
            if r.success and r.response_time_ms is not None:
                z = 0.6745 * (r.response_time_ms - base) / scale
                if z > Z_LIMIT and r.response_time_ms > base * 1.5:
                    anomalies.append({
                        "time": r.time.isoformat(),
                        "response_time_ms": round(r.response_time_ms, 1),
                        "z_score": round(z, 1),
                    })

    recent = rows[-RECENT_N:]
    recent_fail_pct = sum(1 for r in recent if not r.success) / len(recent) * 100
    recent_ok = [r.response_time_ms for r in recent
                 if r.success and r.response_time_ms is not None]
    recent_med = median(recent_ok) if recent_ok else None
    ratio = (recent_med / base) if (base and recent_med) else 1.0
    recent_anoms = sum(1 for a in anomalies if a["time"] >= recent[0].time.isoformat())

    score = (
        min(60, recent_fail_pct * 0.6)
        + min(30, max(0, ratio - 1) * 30)
        + min(10, recent_anoms * 2)
    )
    score = round(min(100, score))
    level = "low" if score < 25 else "medium" if score < 60 else "high"

    reasons = []
    if recent_fail_pct > 0:
        reasons.append(f"{round(recent_fail_pct)}% of recent checks failed")
    if ratio > 1.3:
        reasons.append(f"Recent response time is {round(ratio, 1)}x the normal baseline")
    if recent_anoms:
        reasons.append(f"{recent_anoms} latency spike(s) in recent checks")
    if not reasons:
        reasons.append("Behaving normally")

    return {
        "ready": True,
        "checks": total,
        "risk_score": score,
        "risk_level": level,
        "reasons": reasons,
        "baseline_ms": round(base, 1) if base is not None else None,
        "recent_ms": round(recent_med, 1) if recent_med is not None else None,
        "recent_fail_percent": round(recent_fail_pct, 1),
        "anomaly_count": len(anomalies),
        "anomalies": anomalies[-30:][::-1],  # latest first
    }