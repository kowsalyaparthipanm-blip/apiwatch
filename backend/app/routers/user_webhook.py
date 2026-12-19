"""A user's own Slack / Discord webhook for incident alerts."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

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


def _state(user: User) -> dict:
    url = user.notify_webhook_url
    if not url:
        return {"configured": False, "kind": None, "masked": None}
    return {"configured": True, "kind": kind_of(url), "masked": mask(url)}


@router.get("")
def get_webhook(user: User = Depends(get_current_user)):
    # the full URL is a secret, so it is never sent back
    return _state(user)


@router.put("")
def set_webhook(payload: WebhookIn, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    try:
        url = validate_url(payload.url)
    except ValueError as e:
        raise HTTPException(400, str(e))
    user.notify_webhook_url = url
    log_action(db, user.email, "WEBHOOK_CONFIGURED", kind_of(url))
    db.commit()
    return _state(user)


@router.delete("", status_code=204)
def remove_webhook(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.notify_webhook_url:
        user.notify_webhook_url = None
        log_action(db, user.email, "WEBHOOK_REMOVED")
        db.commit()


@router.post("/test")
def test_webhook(user: User = Depends(get_current_user)):
    if not user.notify_webhook_url:
        raise HTTPException(409, "Save a webhook URL first")
    wait = allow(f"whtest:{user.id}", 5, 60)
    if wait:
        raise HTTPException(
            429,
            detail={"message": f"Too many tests. Try again in {wait}s.", "retry_after": wait},
            headers={"Retry-After": str(wait)},
        )
    ok, error = send(user.notify_webhook_url, "[APIWatch] Test message. Your alerts will arrive here.")
    return {"ok": ok, "error": error}
