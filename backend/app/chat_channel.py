"""The user's Slack / Discord webhook, stored encrypted as a notification channel."""
import json

from .models import AlertRule, NotificationChannel, User
from .secrets_box import decrypt_text, encrypt_text
from .userwebhook import kind_of

KINDS = ("slack", "discord")


def find(db, user_id):
    return db.query(NotificationChannel).filter(
        NotificationChannel.user_id == user_id, NotificationChannel.kind.in_(KINDS)).first()


def url_of(channel):
    return json.loads(decrypt_text(channel.config_enc))["url"] if channel else None


def save(db, user_id, url):
    row = find(db, user_id)
    is_new = row is None
    if is_new:
        row = NotificationChannel(user_id=user_id)
        db.add(row)
    row.kind, row.enabled, row.last_error = kind_of(url), True, None
    row.config_enc = encrypt_text(json.dumps({"url": url}))
    db.flush()
    return row, is_new


def migrate(db):
    """Moves old users.notify_webhook_url values across. Safe to run on every start."""
    for user in db.query(User).filter(User.notify_webhook_url.isnot(None)).with_for_update():
        row, is_new = save(db, user.id, user.notify_webhook_url)
        if is_new:    # rules with a chosen list used to reach Slack too, so keep it that way
            for rule in db.query(AlertRule).filter(AlertRule.user_id == user.id, AlertRule.channel_ids.isnot(None)):
                rule.channel_ids = [*rule.channel_ids, row.id]
        user.notify_webhook_url = None
    db.commit()
