"""Admin account recovery for two-factor login (a user lost the phone AND the recovery codes)."""
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from ..audit import client_ip, log_action
from ..auth import require_admin
from ..database import get_db
from ..emailer import send_email
from ..models import User
from ..notify import add_notification
from ..ratelimit import allow

router = APIRouter(prefix="/admin/users", tags=["admin-security"])


def _get_user(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(404, "User not found")
    return user


@router.get("/{user_id}/2fa")
def two_factor_status(user_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    user = _get_user(db, user_id)
    return {"enabled": bool(user.totp_enabled)}


@router.post("/{user_id}/2fa/reset")
def reset_two_factor(user_id: int, request: Request, db: Session = Depends(get_db),
                     admin: User = Depends(require_admin)):
    """Turns two-factor login off for a user, logs them out everywhere and tells them by email.
    After this the user logs in with the password only and can turn 2FA on again."""
    wait = allow(f"admin2fa:{admin.id}", 20, 3600)
    if wait:
        raise HTTPException(429, f"Too many resets. Try again in {wait}s.", headers={"Retry-After": str(wait)})
    user = _get_user(db, user_id)
    if user.id == admin.id:
        raise HTTPException(400, "You cannot reset your own two-factor login here. Use your recovery codes.")
    if not user.totp_enabled:
        raise HTTPException(409, "This user has not turned on two-factor login")

    user.totp_enabled = False
    user.totp_secret_enc = None
    user.recovery_hashes = None
    user.totp_last_step = 0
    user.token_version = (user.token_version or 0) + 1      # every device is logged out
    log_action(db, admin.email, "USER_2FA_RESET", user.email, ip=client_ip(request))
    add_notification(db, user.id, "incident", "Two-factor login was reset by an admin",
                     "Turn it on again in Profile > Security.", "/profile")
    db.commit()

    send_email(
        user.email,
        "[APIWatch] Two-factor login was reset on your account",
        "An administrator reset two-factor login on your APIWatch account because you asked for help "
        "getting back in.\n\n"
        "You were logged out on every device. Log in with your password, then turn two-factor login "
        "back on in Profile > Security.\n\n"
        "If you did not ask for this, change your password now and contact your administrator.",
    )
    return {"detail": "Two-factor login was reset", "user_id": user.id}
