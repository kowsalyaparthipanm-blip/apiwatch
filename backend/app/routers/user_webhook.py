"""A user's own Slack / Discord webhook for incident alerts."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import chat_channel
from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..models import User
from ..ratelimit import allow
from ..userwebhook import kind_of, mask, send, validate_url

router = APIRouter(prefix="/me/webhook", tags=["webhook"])


class WebhookIn(BaseModel):
    model_config = {"extra": "forbid"}
    url: str = Field(max_length=500)


def _state(db: Session, user: User) -> dict:
    url = chat_channel.url_of(chat_channel.find(db, user.id))
    if not url:
        return {"configured": False, "kind": None, "masked": None}
    return {"configured": True, "kind": kind_of(url), "masked": mask(url)}


@router.get("")
def get_webhook(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    # the full URL is a secret, so it is never sent back
    return _state(db, user)


@router.put("")
def set_webhook(payload: WebhookIn, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    try:
        url = validate_url(payload.url)
    except ValueError as e:
        raise HTTPException(400, str(e))
    chat_channel.save(db, user.id, url)
    log_action(db, user.email, "WEBHOOK_CONFIGURED", kind_of(url))
    db.commit()
    return _state(db, user)


@router.delete("", status_code=204)
def remove_webhook(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = chat_channel.find(db, user.id)
    if row:
        db.delete(row)
        log_action(db, user.email, "WEBHOOK_REMOVED")
        db.commit()


@router.post("/test")
def test_webhook(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    url = chat_channel.url_of(chat_channel.find(db, user.id))
    if not url:
        raise HTTPException(409, "Save a webhook URL first")
    wait = allow(f"whtest:{user.id}", 5, 60)
    if wait:
        raise HTTPException(
            429,
            detail={"message": f"Too many tests. Try again in {wait}s.", "retry_after": wait},
            headers={"Retry-After": str(wait)},
        )
    ok, error = send(url, "[APIWatch] Test message. Your alerts will arrive here.")
    return {"ok": ok, "error": error}
