from .models import AuditLog


def log_action(db, actor: str, action: str, target: str | None = None, result: str = "Success"):
    """Queue an audit row. The caller commits (so it is saved together with the change itself)."""
    db.add(AuditLog(actor=actor, action=action, target=target, result=result))