"""Status page branding: logo, footer, history length and per-service descriptions."""
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..models import MonitoredAPI, User
from ..ratelimit import allow
from .status_page import SLUG_RE, _cache

router = APIRouter(prefix="/status-page/me", tags=["status-page"])
public = APIRouter(prefix="/public", tags=["public"])
MAX_LOGO = 200 * 1024


def _sniff(data: bytes):
    """Type from the file's own bytes; the browser's Content-Type is never trusted. No SVG."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _out(db: Session, user: User):
    rows = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).order_by(MonitoredAPI.id)
    return {"footer": user.status_footer or "", "days": user.status_days or 30, "has_logo": bool(user.status_logo),
            "apis": [{"id": a.id, "name": a.name, "description": a.public_description or ""}
                     for a in rows if a.is_public]}


def _save(db: Session, user: User):
    db.commit()
    _cache.pop(user.status_slug, None)
    return _out(db, user)


class Branding(BaseModel):
    model_config = {"extra": "forbid"}
    footer: str = Field(default="", max_length=200)
    days: Literal[30, 60, 90] = 30
    descriptions: dict[int, str] = Field(default_factory=dict, max_length=500)


@router.get("/branding")
def read(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _out(db, user)


@router.put("/branding")
def write(payload: Branding, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    user.status_footer = payload.footer.strip() or None
    user.status_days = payload.days
    if payload.descriptions:
        # filtered by owner, so other people's ids are simply ignored
        for a in db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id,
                                               MonitoredAPI.id.in_(list(payload.descriptions))):
            a.public_description = payload.descriptions[a.id].strip()[:200] or None
    log_action(db, user.email, "STATUS_PAGE_BRANDING_UPDATED")
    return _save(db, user)


@router.put("/logo")
async def upload(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if allow(f"logo:{user.id}", 10, 600):
        raise HTTPException(429, "Too many uploads. Try again later.")
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_LOGO:
            raise HTTPException(413, "The logo must be 200 KB or smaller")
    kind = _sniff(bytes(data))
    if not kind:
        raise HTTPException(400, "Upload a PNG, JPEG or WebP image")
    user.status_logo, user.status_logo_type = bytes(data), kind
    return _save(db, user)


@router.delete("/logo")
def remove(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    user.status_logo = user.status_logo_type = None
    return _save(db, user)


@public.get("/status/{slug}/logo")
def logo(slug: str, request: Request, db: Session = Depends(get_db)):
    if allow(f"publogo:{request.client.host if request.client else '?'}", 120, 60):
        raise HTTPException(429, "Too many requests")
    user = (db.query(User).filter(User.status_slug == slug, User.is_active.is_(True)).first()
            if SLUG_RE.fullmatch(slug) else None)
    if not user or not user.status_logo:
        raise HTTPException(404, "Not found")
    return Response(user.status_logo, media_type=user.status_logo_type, headers={
        "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=60",
        "Cross-Origin-Resource-Policy": "cross-origin", "Content-Security-Policy": "default-src 'none'"})
