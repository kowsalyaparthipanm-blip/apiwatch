import ipaddress
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user
from ..database import get_db
from ..models import MonitoredAPI, User
from ..netguard import BlockedTarget, Unresolvable, resolve_public

router = APIRouter(prefix="/network-monitors", tags=["network monitors"])


class NetIn(BaseModel):
    model_config = {"extra": "forbid"}
    name: str = Field(min_length=1, max_length=100)
    kind: Literal["tcp", "dns"]
    host: str = Field(min_length=1, max_length=253)
    port: Optional[int] = Field(default=None, ge=1, le=65535)
    expected_ip: str = Field(default="", max_length=190)     # the expected value for any record type
    record_type: Literal["IP", "MX", "CNAME", "TXT"] = "IP"
    interval_seconds: int = Field(default=60, ge=30, le=86400)


def _target(payload, user):
    host = payload.host.strip().lower().rstrip(".")
    if not re.fullmatch(r"[a-z0-9_]([a-z0-9_.-]*[a-z0-9_])?", host):
        raise HTTPException(400, "Enter a host name or IPv4 address, without http://")
    expected = payload.expected_ip.strip()
    if payload.kind == "tcp" and not payload.port:
        raise HTTPException(400, "A TCP monitor needs a port")
    record = payload.kind == "dns" and payload.record_type != "IP"
    if record and not expected:
        raise HTTPException(400, f"Enter the expected {payload.record_type} value")
    if expected and not record:
        try:
            ipaddress.ip_address(expected)
        except ValueError:
            raise HTTPException(400, "Expected record must be an IP address")
    try:
        resolve_public(host, payload.port or 443)
    except Unresolvable:
        pass                    # may not be online yet
    except BlockedTarget as e:
        raise HTTPException(400, f"This address is not allowed: {e}")
    url = f"tcp://{host}:{payload.port}" if payload.kind == "tcp" else f"dns://{host}"
    if record:
        return url, f"{payload.record_type} {expected}"
    return url, (expected or None) if payload.kind == "dns" else None


class NetEdit(NetIn):
    timeout_seconds: Optional[int] = Field(default=None, ge=1, le=30)
    sla_target: Optional[float] = Field(default=None, ge=90, lt=100)


@router.put("/{api_id}")
def edit(api_id: int, payload: NetEdit, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    api = db.get(MonitoredAPI, api_id)
    if not api or api.user_id != user.id or api.check_type != payload.kind:
        raise HTTPException(404, "Monitor not found")
    api.url, api.keyword = _target(payload, user)
    api.name, api.interval_seconds = payload.name.strip(), payload.interval_seconds
    api.timeout_seconds, api.sla_target = payload.timeout_seconds, payload.sla_target
    log_action(db, user.email, "API_ENDPOINT_UPDATED", api.name)
    db.commit()
    return {"id": api.id}


@router.post("", status_code=201)
def create(payload: NetIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if user.role != "admin":
        used = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).count()
        if used >= user.api_quota:
            raise HTTPException(403, f"API limit reached ({user.api_quota}). Contact the admin to raise it.")
    url, expected = _target(payload, user)
    api = MonitoredAPI(name=payload.name.strip(), url=url, method="GET", headers={}, user_id=user.id,
                       check_type=payload.kind, interval_seconds=payload.interval_seconds,
                       keyword=expected)
    db.add(api)
    log_action(db, user.email, "API_ENDPOINT_CREATED", api.name)
    db.commit()
    return {"id": api.id}
