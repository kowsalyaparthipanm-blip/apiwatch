"""Status page email subscribers: double opt-in, signed unsubscribe links, one-by-one sending."""
import hashlib
import hmac
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import emailer
from ..database import SessionLocal, get_db
from ..models import Incident, MaintenanceWindow, MonitoredAPI, SentNotice, Subscriber, User
from ..ratelimit import allow
from .status_page import SLUG_RE

router = APIRouter(prefix="/public", tags=["public"])
log = logging.getLogger("apiwatch.subscribers")
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
MAX_PER_PAGE = 200
CONFIRM_DAYS = 2


def sign(action: str, sub) -> str:
    msg = f"sub:{action}:{sub.id}:{sub.email}".encode()
    return hmac.new(os.environ["SECRET_KEY"].encode(), msg, hashlib.sha256).hexdigest()


def _link(slug: str, action: str, sub) -> str:
    return f"{FRONTEND_URL}/status/{slug}#{action}={sub.id}.{sign(action, sub)}"


def _page(db, slug):
    user = (db.query(User).filter(User.status_slug == slug, User.is_active.is_(True)).first()
            if SLUG_RE.fullmatch(slug) else None)
    if not user:
        raise HTTPException(404, "Status page not found")
    return user


def _limit(key, count, window):
    if allow(key, count, window):
        raise HTTPException(429, "Too many requests. Try again later.")


class SubscribeIn(BaseModel):
    email: str = Field(max_length=200, pattern=r"^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$")


class ActionIn(BaseModel):
    id: int = Field(ge=1, le=2_000_000_000)
    action: Literal["confirm", "unsubscribe"]
    sig: str = Field(pattern=r"^[0-9a-f]{64}$")


@router.post("/status/{slug}/subscribe")
def subscribe(slug: str, payload: SubscribeIn, request: Request, db: Session = Depends(get_db)):
    _limit(f"subip:{request.client.host if request.client else '?'}", 5, 3600)
    owner = _page(db, slug)
    if not emailer.configured():
        raise HTTPException(503, "Email is not set up on this server")
    email = payload.email.lower()
    _limit(f"submail:{email}", 3, 3600)
    sub = db.query(Subscriber).filter(Subscriber.owner_id == owner.id, Subscriber.email == email).first()
    if not sub and db.query(Subscriber).filter(Subscriber.owner_id == owner.id).count() < MAX_PER_PAGE:
        sub = Subscriber(owner_id=owner.id, email=email)
        db.add(sub)
    if sub and not sub.confirmed_at:
        sub.requested_at = datetime.now(timezone.utc)
        db.commit()
        emailer.send_email(email, "Confirm your status updates",
                           "Open this link to get incident and maintenance emails:\n"
                           f"{_link(slug, 'confirm', sub)}\nIf you did not ask for this, ignore this email.")
    # same answer whether or not the address is already on the list
    return {"message": "Check your email to confirm."}


@router.post("/subscription")
def act(payload: ActionIn, request: Request, db: Session = Depends(get_db)):
    """POST only, so mail scanners that open links cannot confirm or unsubscribe anyone."""
    _limit(f"subact:{request.client.host if request.client else '?'}", 20, 600)
    sub = db.get(Subscriber, payload.id)
    if not sub or not hmac.compare_digest(sign(payload.action, sub), payload.sig):
        raise HTTPException(404, "This link is not valid")
    if payload.action == "unsubscribe":
        db.delete(sub)
    elif not sub.confirmed_at:
        now = datetime.now(timezone.utc)
        if sub.requested_at < now - timedelta(days=CONFIRM_DAYS):
            raise HTTPException(404, "This link has expired. Subscribe again.")
        sub.confirmed_at = now
    db.commit()
    return {"ok": True}


def _events(db, owner, now):
    """(key, time, subject, text) for the public services of one page."""
    names = {a.id: " ".join(a.name.split()) for a in db.query(MonitoredAPI).filter(
        MonitoredAPI.user_id == owner.id, MonitoredAPI.is_public.is_(True))}
    day = now - timedelta(days=1)
    for i in db.query(Incident).filter(Incident.api_id.in_(list(names)),
                                       (Incident.started_at > day) | (Incident.resolved_at > day)):
        n = names[i.api_id]
        if i.resolved_at:
            yield f"res-{i.id}", i.resolved_at, f"Resolved: {n}", f"{n} is working again."
        else:
            yield f"open-{i.id}", i.started_at, f"Incident: {n}", f"{n} has a problem. We are looking into it."
    for w in db.query(MaintenanceWindow).filter(MaintenanceWindow.user_id == owner.id,
                                                MaintenanceWindow.ends_at > now,
                                                MaintenanceWindow.starts_at < now + timedelta(days=1)):
        if not names or (w.api_id is not None and w.api_id not in names):
            continue
        n = names[w.api_id] if w.api_id is not None else ", ".join(names.values())
        yield (f"mw-{w.id}", now, "Scheduled maintenance",
               f"{n}: {w.starts_at.astimezone(timezone.utc):%d %b %H:%M} to "
               f"{w.ends_at.astimezone(timezone.utc):%d %b %H:%M} UTC.")


def run_subscriber_notices():
    if not emailer.configured():
        return
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        db.query(Subscriber).filter(Subscriber.confirmed_at.is_(None),
                                    Subscriber.requested_at < now - timedelta(days=CONFIRM_DAYS)).delete()
        db.commit()
        owners = db.query(User).filter(User.status_slug.isnot(None), User.is_active.is_(True), User.id.in_(
            db.query(Subscriber.owner_id).filter(Subscriber.confirmed_at.isnot(None)))).all()
        for owner in owners:
            sent = {k for (k,) in db.query(SentNotice.key).filter(SentNotice.owner_id == owner.id)}
            new = [e for e in _events(db, owner, now) if e[0] not in sent]
            if not new:
                continue
            subs = db.query(Subscriber).filter(Subscriber.owner_id == owner.id,
                                               Subscriber.confirmed_at.isnot(None)).all()
            mails = [(s.email, subject, f"{text}\n\nStatus page: {FRONTEND_URL}/status/{owner.status_slug}"
                      f"\nUnsubscribe: {_link(owner.status_slug, 'unsubscribe', s)}")
                     for key, at, subject, text in new for s in subs if s.confirmed_at <= at]
            # mark first: a crash may lose a mail but can never send it twice
            db.add_all([SentNotice(owner_id=owner.id, key=e[0]) for e in new])
            db.commit()
            for mail in mails:
                try:
                    emailer._send(*mail)
                except Exception:
                    log.warning("Subscriber mail failed")
    finally:
        db.close()
