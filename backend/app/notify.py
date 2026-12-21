"""In-app notifications for the user's bell."""
from sqlalchemy import text
from sqlalchemy.orm import Session

from .models import UserNotification

KEEP = 100   # newest notifications kept per user


def add_notification(db: Session, user_id, kind: str, title: str, body=None, link=None):
    """Adds one notification. The caller commits (so it joins the caller's transaction)."""
    if not user_id:
        return
    db.add(UserNotification(user_id=user_id, kind=kind, title=title[:200],
                            body=(body or None) and body[:300], link=link))
    db.flush()
    db.execute(
        text("DELETE FROM user_notifications WHERE user_id = :u AND id NOT IN "
             "(SELECT id FROM user_notifications WHERE user_id = :u ORDER BY id DESC LIMIT :k)"),
        {"u": user_id, "k": KEEP},
    )
