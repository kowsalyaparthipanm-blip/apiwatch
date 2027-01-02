"""Short incident summary. Only numbers and status codes are used: no URL, headers or response text."""
import logging
import os
from collections import Counter
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import get_db
from ..models import CheckResult, Incident, MonitoredAPI, User
from ..ratelimit import allow

router = APIRouter(prefix="/me/incidents", tags=["ai"])
log = logging.getLogger("apiwatch.ai")


def facts_for(db: Session, incident: Incident) -> str:
    start = incident.started_at - timedelta(minutes=10)
    end = incident.resolved_at or datetime.now(timezone.utc)
    rows = (db.query(CheckResult.success, CheckResult.status_code, CheckResult.response_time_ms)
            .filter(CheckResult.api_id == incident.api_id, CheckResult.time >= start, CheckResult.time <= end)
            .order_by(CheckResult.time).limit(2000).all())
    failed = [r for r in rows if not r.success]
    codes = Counter(r.status_code or "no response" for r in failed)
    times = [r.response_time_ms for r in rows if r.response_time_ms is not None]
    minutes = int((end - incident.started_at).total_seconds() // 60)
    return (f"Duration: {minutes} minutes ({'resolved' if incident.resolved_at else 'still open'}). "
            f"Checks from 10 minutes before the start: {len(rows)}, failed: {len(failed)}. "
            f"Failure status codes: {', '.join(f'{k} x{v}' for k, v in codes.most_common(5)) or 'none'}. "
            f"Response time: average {round(sum(times) / len(times)) if times else 'unknown'} ms, "
            f"highest {round(max(times)) if times else 'unknown'} ms.")


def ask_ai(facts: str, key: str) -> str:
    r = httpx.post("https://api.anthropic.com/v1/messages", timeout=20.0,
                   headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
                   json={"model": os.getenv("AI_MODEL", "claude-haiku-5-5"), "max_tokens": 1000,
                         "messages": [{"role": "user", "content":
                                       "Write a 3 sentence incident summary for the owner of a monitored service, "
                                       "then one thing to check next. Use only these facts and do not guess a cause "
                                       "as if it were certain. Plain text.\n" + facts}]})
    r.raise_for_status()
    return "".join(b.get("text", "") for b in r.json()["content"] if b.get("type") == "text").strip()


@router.post("/{incident_id}/summary")
def summary(incident_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    incident = db.get(Incident, incident_id)
    api = db.get(MonitoredAPI, incident.api_id) if incident else None
    if not api or api.user_id != user.id:
        raise HTTPException(404, "Incident not found")
    if allow(f"aisum:{user.id}", 10, 3600):
        raise HTTPException(429, "Summary limit reached. Try again later.")
    facts = facts_for(db, incident)
    key = os.getenv("ANTHROPIC_API_KEY")
    if key:
        try:
            text = ask_ai(facts, key)
            if text:
                return {"text": text, "ai": True}
        except Exception as e:
            log.warning("AI summary failed: %s", type(e).__name__)
    return {"text": facts, "ai": False}       # still useful without a key
