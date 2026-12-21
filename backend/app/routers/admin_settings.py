
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from .. import settings_store as cfg
from ..audit import log_action
from ..auth import require_admin
from ..database import get_db
from ..emailer import configured as smtp_configured
from ..emailer import send_email
from ..models import User
from ..digest import build_digest
from .. import userwebhook
from ..platform_alert import status as platform_status


router = APIRouter(prefix="/admin", tags=["admin-settings"])


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _payload(db: Session) -> dict:
    return {
        "settings": cfg.get_all(db),
        "limits": {
            k: {kk: vv for kk, vv in v.items()}
            for k, v in cfg.SPEC.items()
        },
        "platform": {
            **platform_status(db),
            "smtp_configured": smtp_configured()
        },
    }


# ---------------- Admin settings ----------------

@router.get("/settings")
def get_settings(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    return _payload(db)


@router.put("/settings")
def update_settings(
    updates: dict = Body(...),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    try:
        changed = cfg.save(db, updates)

    except ValueError as e:
        raise HTTPException(422, str(e))

    if changed:

        def _show(k, v):
            return ("set" if v else "empty") if k == "webhook_url" else v

        summary = ", ".join(
            f"{k}: {_show(k, old)} -> {_show(k, new)}"
            for k, (old, new) in changed.items()
        )

        log_action(
            db,
            admin.email,
            "SETTINGS_UPDATED",
            summary[:500]
        )

    db.commit()

    return _payload(db)


# ---------------- Failed-login lockout ----------------

@router.get("/security/locked")
def locked_accounts(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    now = datetime.now(timezone.utc)

    rows = (
        db.query(User)
        .filter(User.locked_until.isnot(None))
        .order_by(User.locked_until.desc())
        .all()
    )

    return [
        {
            "id": u.id,
            "email": u.email,
            "role": u.role,
            "locked_until": u.locked_until
        }
        for u in rows
        if _aware(u.locked_until) > now
    ]


@router.post("/users/{user_id}/unlock")
def unlock_user(
    user_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    user = db.get(User, user_id)

    if not user:
        raise HTTPException(404, "User not found")

    user.locked_until = None
    user.failed_login_count = 0
    user.failed_login_since = None

    log_action(
        db,
        admin.email,
        "ACCOUNT_UNLOCKED",
        user.email
    )

    db.commit()

    return {
        "id": user.id,
        "email": user.email,
        "locked_until": None
    }


# ---------------- Summary email digest ----------------

@router.post("/digest/send")
def send_digest_preview(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    """Send the digest preview only to the admin who requested it."""

    subject, body = build_digest(db)

    emailed = smtp_configured()

    if emailed:
        send_email(admin.email, subject, body)

    return {
        "subject": subject,
        "body": body,
        "emailed": emailed,
        "to": admin.email
    }


# ---------------- Slack / Discord webhook test ----------------

class WebhookTest(BaseModel):
    url: Optional[str] = None


@router.post("/webhook/test")
def test_webhook(
    payload: WebhookTest,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    url = (
        payload.url
        if payload.url is not None
        else cfg.get(db, "webhook_url")
    ).strip()

    if not url:
        raise HTTPException(
            400,
            "Enter a webhook URL first"
        )

    try:
        cfg.check_webhook_url(url)

        # Validate Slack / Discord webhook URL
        userwebhook.validate_url(url)

    except ValueError as e:
        raise HTTPException(422, str(e))

    # Correct function: send(), not post()
    ok, error = userwebhook.send(
        url,
        f"APIWatch test message from {admin.email}. "
        "Webhook alerts are working."
    )

    if not ok:
        raise HTTPException(
            502,
            f"The webhook did not accept the message: {error}"
        )

    return {
        "ok": True,
        "message": "Webhook test successful"
    }
