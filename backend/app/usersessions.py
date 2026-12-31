"""Login sessions (one row per login). Lets a user see, and end, each device separately.

Old tokens that carry no `sid` keep working until they expire, so nobody is logged out by the upgrade."""
import re
import secrets
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from .models import User, UserSession

SESSION_HOURS = 24          # same as the JWT lifetime (auth.TOKEN_HOURS)
KEEP_PER_USER = 30          # newest rows kept per user
TOUCH_EVERY_SECONDS = 60    # last_seen is written at most once a minute per session


def _aware(dt):
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def ua_label(ua) -> str:
    """Short readable label such as 'Chrome on Windows'. Never returns the raw header."""
    if not ua:
        return "Unknown device"
    browser = "Browser"
    for name, pat in (("Edge", r"Edg/"), ("Opera", r"OPR/|Opera"), ("Firefox", r"Firefox/"),
                      ("Chrome", r"Chrome/|CriOS/"), ("Safari", r"Safari/")):
        if re.search(pat, ua):
            browser = name
            break
    os_name = "Unknown device"
    for name, pat in (("Android", r"Android"), ("iOS", r"iPhone|iPad|iPod"), ("Windows", r"Windows"),
                      ("macOS", r"Mac OS X|Macintosh"), ("Linux", r"Linux|X11")):
        if re.search(pat, ua):
            os_name = name
            break
    return f"{browser} on {os_name}"


from .emailer import send_email


def start_session(db: Session, user: User, request=None, ip=None) -> str:
    """Creates a session row and returns its id (the `sid` claim). The caller commits."""
    sid = secrets.token_urlsafe(16)
    ua = None
    if request is not None:
        ua = (request.headers.get("user-agent") or "")[:200] or None
    known = [r[0] for r in db.query(UserSession.user_agent).filter(UserSession.user_id == user.id)]
    # compare "Browser on OS", so a browser update is not reported as a new device
    if ua and known and ua_label(ua) not in {ua_label(k) for k in known if k}:
        send_email(user.email, "[APIWatch] New login from a new device",
                   f"Device: {ua_label(ua)}\nIP: {ip or 'unknown'}\n\nIf this was not you, change your password "
                   "and log out all devices from your profile. Also revoke any API tokens.")
    db.add(UserSession(sid=sid, user_id=user.id, tv=user.token_version or 0, ip=(ip or None), user_agent=ua))
    db.flush()
    # keep the table small: drop everything except the newest KEEP_PER_USER rows of this user
    old = (db.query(UserSession.id).filter(UserSession.user_id == user.id)
             .order_by(UserSession.id.desc()).offset(KEEP_PER_USER).all())
    if old:
        db.query(UserSession).filter(UserSession.id.in_([r[0] for r in old])).delete(synchronize_session=False)
    return sid


def check_session(db: Session, user: User, sid: str):
    """Returns the live session row for a token, or None when it was revoked, expired or never existed."""
    row = db.query(UserSession).filter(UserSession.sid == sid, UserSession.user_id == user.id).first()
    if row is None or row.revoked_at is not None:
        return None
    now = datetime.now(timezone.utc)
    if _aware(row.created_at) < now - timedelta(hours=SESSION_HOURS):
        return None
    last = _aware(row.last_seen_at)
    if last is None or (now - last).total_seconds() > TOUCH_EVERY_SECONDS:
        row.last_seen_at = now
        db.commit()
    return row


def active_sessions(db: Session, user: User):
    now = datetime.now(timezone.utc)
    return (db.query(UserSession)
            .filter(UserSession.user_id == user.id, UserSession.revoked_at.is_(None),
                    UserSession.tv == (user.token_version or 0),
                    UserSession.created_at > now - timedelta(hours=SESSION_HOURS))
            .order_by(UserSession.last_seen_at.desc(), UserSession.id.desc()).all())


def purge_old(db: Session, days: int = 7) -> int:
    """Nightly clean-up of rows that can no longer matter."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    return db.query(UserSession).filter(UserSession.created_at < cutoff).delete(synchronize_session=False)
