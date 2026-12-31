"""Domain expiry watch through RDAP. Checked once a day; warns at 30, 14, 7, 3 and 1 days."""
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import urljoin, urlparse

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import SessionLocal, get_db
from ..emailer import send_email
from ..models import DomainWatch, User
from ..netguard import resolve_public
from ..notify import add_notification
from ..ratelimit import allow
from ..userwebhook import notify_user

router = APIRouter(prefix="/me/domains", tags=["domains"])
log = logging.getLogger("apiwatch.domains")
MAX_DOMAINS = 10
WARN = (1, 3, 7, 14, 30)
NAME = re.compile(r"(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,24}|xn--[a-z0-9-]{2,59})")


def fetch_expiry(domain: str):
    """Returns the expiry time, or None when the registry gives none. Every redirect hop is checked."""
    url = f"https://rdap.org/domain/{domain}"
    with httpx.Client(timeout=8.0, follow_redirects=False, trust_env=False) as client:
        for _ in range(4):
            p = urlparse(url)
            if p.scheme != "https" or p.port not in (None, 443):
                return None
            resolve_public(p.hostname, 443)
            with client.stream("GET", url, headers={"Accept": "application/rdap+json"}) as r:
                if r.status_code in (301, 302, 303, 307, 308):
                    url = urljoin(url, r.headers.get("location", ""))
                    continue
                if r.status_code != 200:
                    return None
                body = bytearray()
                for chunk in r.iter_bytes():
                    body += chunk
                    if len(body) > 200_000:
                        return None
            for event in json.loads(bytes(body)).get("events", []):
                if event.get("eventAction") == "expiration":
                    when = datetime.fromisoformat(event["eventDate"].replace("Z", "+00:00"))
                    return when if when.tzinfo else when.replace(tzinfo=timezone.utc)
            return None
    return None


def refresh(db: Session, watch: DomainWatch):
    watch.checked_at = datetime.now(timezone.utc)
    try:
        expires = fetch_expiry(watch.domain)
    except Exception as e:
        log.warning("RDAP lookup failed: %s", type(e).__name__)
        watch.error = "Lookup failed"
        return
    if not expires:
        watch.error = "This registry gives no expiry date"
        return
    if watch.expires_at != expires:
        watch.warned_days = None          # renewed: warn again next time
    watch.expires_at, watch.error = expires, None
    days = (expires - watch.checked_at).days
    level = next((w for w in WARN if days <= w), None)
    owner = db.get(User, watch.user_id)
    if level is None or not owner or not owner.is_active or (watch.warned_days or 999) <= level:
        return
    watch.warned_days = level
    text = (f"Domain {watch.domain} has expired." if days < 0
            else f"Domain {watch.domain} expires on {expires:%d %b %Y}, in {days} day(s).")
    add_notification(db, owner.id, "domain", f"Domain expiry: {watch.domain}", text, "/profile")
    notify_user(owner, f"[APIWatch] {text}")
    send_email(owner.email, f"[APIWatch] Domain expiry warning: {watch.domain}", text)


def run_domain_checks():
    db = SessionLocal()
    try:
        due = datetime.now(timezone.utc) - timedelta(hours=23)
        rows = (db.query(DomainWatch).filter((DomainWatch.checked_at.is_(None)) | (DomainWatch.checked_at < due))
                .order_by(DomainWatch.id).limit(20).all())     # small batches, gentle on RDAP servers
        for watch in rows:
            try:
                refresh(db, watch)
                db.commit()
            except Exception:
                db.rollback()
                log.exception("Domain check failed")
    finally:
        db.close()


class DomainIn(BaseModel):
    domain: str = Field(max_length=253)


def _out(w):
    return {"id": w.id, "domain": w.domain, "expires_at": w.expires_at, "checked_at": w.checked_at, "error": w.error}


@router.get("")
def list_domains(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return [_out(w) for w in db.query(DomainWatch).filter(DomainWatch.user_id == user.id).order_by(DomainWatch.id)]


@router.post("", status_code=201)
def add_domain(payload: DomainIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if allow(f"domain:{user.id}", 10, 3600):
        raise HTTPException(429, "Too many requests. Try again later.")
    name = payload.domain.strip().lower().rstrip(".")
    if not NAME.fullmatch(name):
        raise HTTPException(400, "Enter a domain such as example.com")
    mine = db.query(DomainWatch).filter(DomainWatch.user_id == user.id)
    if mine.count() >= MAX_DOMAINS or mine.filter(DomainWatch.domain == name).first():
        raise HTTPException(400, f"Already added, or the limit of {MAX_DOMAINS} domains is reached")
    watch = DomainWatch(user_id=user.id, domain=name)
    db.add(watch)
    db.flush()
    refresh(db, watch)
    db.commit()
    return _out(watch)


@router.delete("/{watch_id}", status_code=204)
def remove(watch_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    w = db.get(DomainWatch, watch_id)
    if not w or w.user_id != user.id:
        raise HTTPException(404, "Not found")
    db.delete(w)
    db.commit()
