"""The logged-in user's own login sessions: list them and end one."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from datetime import datetime, timezone

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..models import User, UserSession
from ..usersessions import active_sessions, ua_label

router = APIRouter(prefix="/me/sessions", tags=["sessions"])


def _iso(dt):
    if dt is None:
        return None
    return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).isoformat()


@router.get("")
def list_sessions(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Active logins of this user. `current` marks the device that is asking.
    Logins from before sessions existed are not listed (they cannot be ended one by one)."""
    current = getattr(user, "current_sid", None)
    rows = active_sessions(db, user)
    return [{
        "id": r.id,
        "device": ua_label(r.user_agent),
        "ip": r.ip,
        "created_at": _iso(r.created_at),
        "last_seen_at": _iso(r.last_seen_at),
        "current": bool(current and r.sid == current),
    } for r in rows]


@router.delete("/{session_id}", status_code=204)
def revoke_session(session_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Ends one login. Somebody else's session looks like a missing one."""
    row = db.get(UserSession, session_id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "Session not found")
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        log_action(db, user.email, "SESSION_REVOKED", ua_label(row.user_agent))
        db.commit()
