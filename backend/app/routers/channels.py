import json
import secrets
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import channels as senders
from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..models import NotificationChannel, User
from ..ratelimit import allow
from ..secrets_box import decrypt_text, encrypt_text

router = APIRouter(prefix="/me/channels", tags=["channels"])
MAX_CHANNELS = 5


class ChannelIn(BaseModel):
    model_config = {"extra": "forbid"}
    kind: Literal["teams", "telegram", "webhook"]
    url: str = Field(default="", max_length=1000)
    bot_token: str = Field(default="", max_length=100)
    chat_id: str = Field(default="", max_length=40)


class Toggle(BaseModel):
    enabled: bool


def _out(c):
    return {"id": c.id, "kind": c.kind, "enabled": c.enabled, "last_error": c.last_error}


def _own(db, cid, user):
    c = db.get(NotificationChannel, cid)
    if not c or c.user_id != user.id:
        raise HTTPException(404, "Channel not found")
    return c


def _limit(user):
    wait = allow(f"chantest:{user.id}", 10, 60)
    if wait:
        raise HTTPException(429, detail={"message": f"Please wait {wait}s.", "retry_after": wait},
                            headers={"Retry-After": str(wait)})


@router.get("")
def list_channels(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(NotificationChannel).filter(NotificationChannel.user_id == user.id)
    return [_out(c) for c in rows.order_by(NotificationChannel.id)]


@router.post("", status_code=201)
def add_channel(payload: ChannelIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _limit(user)
    if db.query(NotificationChannel).filter(NotificationChannel.user_id == user.id).count() >= MAX_CHANNELS:
        raise HTTPException(400, f"You can have at most {MAX_CHANNELS} channels")
    try:
        config = senders.validate(payload.kind, payload.url, payload.bot_token, payload.chat_id)
    except ValueError as e:
        raise HTTPException(400, str(e))
    secret = None
    if payload.kind == "webhook":
        secret = config["secret"] = secrets.token_hex(32)
    c = NotificationChannel(user_id=user.id, kind=payload.kind, config_enc=encrypt_text(json.dumps(config)))
    db.add(c)
    log_action(db, user.email, "CHANNEL_ADDED", payload.kind)
    db.commit()
    db.refresh(c)
    return {**_out(c), "signing_secret": secret}     # shown once


@router.patch("/{cid}")
def toggle(cid: int, payload: Toggle, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = _own(db, cid, user)
    c.enabled = payload.enabled
    db.commit()
    return _out(c)


@router.delete("/{cid}", status_code=204)
def remove(cid: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = _own(db, cid, user)
    log_action(db, user.email, "CHANNEL_REMOVED", c.kind)
    db.delete(c)
    db.commit()


@router.post("/{cid}/test")
def test_channel(cid: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = _own(db, cid, user)
    _limit(user)
    ok, error = senders.send(c.kind, json.loads(decrypt_text(c.config_enc)),
                             "[APIWatch] Test message. Your alerts will arrive here.")
    c.last_error = error
    db.commit()
    return {"ok": ok, "error": error}
