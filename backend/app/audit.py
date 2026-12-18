
from .models import AuditLog


def client_ip(request) -> str | None:
    """Best guess of the caller's IP."""
    if request is None:
        return None

    fwd = request.headers.get("x-forwarded-for")

    if fwd:
        return fwd.split(",")[0].strip()[:64] or None

    return request.client.host if request.client else None


def log_action(
    db,
    actor: str,
    action: str,
    target: str | None = None,
    result: str = "Success",
    ip: str | None = None,
):
    """Queue an audit row."""
    db.add(
        AuditLog(
            actor=actor,
            action=action,
            target=target,
            result=result,
            ip=ip,
        )
    )
