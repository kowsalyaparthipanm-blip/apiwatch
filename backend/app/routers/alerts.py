from datetime import datetime, timezone
from typing import Optional, Literal
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from .. import models
from ..database import get_db
from ..auth import get_current_user

router = APIRouter(prefix="/alerts", tags=["alerts"])


class RuleIn(BaseModel):
    api_id: int
    rule_type: Literal["down", "slow"]
    threshold_ms: Optional[int] = Field(None, ge=1)
    consecutive: int = Field(3, ge=1, le=20)
    email_enabled: bool = True


class RuleOut(RuleIn):
    id: int
    is_active: bool

    class Config:
        from_attributes = True


def _own_api(db, api_id, user):
    api = db.get(models.MonitoredAPI, api_id)
    if not api or (api.user_id != user.id and user.role != "admin"):
        raise HTTPException(404, "API not found")
    return api


@router.post("/rules", response_model=RuleOut)
def create_rule(data: RuleIn, db: Session = Depends(get_db), user=Depends(get_current_user)):
    api = _own_api(db, data.api_id, user)
    if data.rule_type == "slow" and not data.threshold_ms:
        raise HTTPException(422, "threshold_ms required for slow rule")
    rule = models.AlertRule(**data.model_dump(), user_id=api.user_id)
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return rule


@router.get("/rules", response_model=list[RuleOut])
def list_rules(api_id: int, db: Session = Depends(get_db), user=Depends(get_current_user)):
    _own_api(db, api_id, user)
    return db.query(models.AlertRule).filter(models.AlertRule.api_id == api_id).all()


@router.patch("/rules/{rule_id}/toggle", response_model=RuleOut)
def toggle_rule(rule_id: int, db: Session = Depends(get_db), user=Depends(get_current_user)):
    rule = db.get(models.AlertRule, rule_id)
    if not rule:
        raise HTTPException(404, "Rule not found")
    _own_api(db, rule.api_id, user)
    rule.is_active = not rule.is_active
    db.commit()
    db.refresh(rule)
    return rule


@router.delete("/rules/{rule_id}", status_code=204)
def delete_rule(rule_id: int, db: Session = Depends(get_db), user=Depends(get_current_user)):
    rule = db.get(models.AlertRule, rule_id)
    if not rule:
        raise HTTPException(404, "Rule not found")
    _own_api(db, rule.api_id, user)

    # rule poga pogudhu, so adhoda open incidents-a close pannidrom
    db.query(models.Incident).filter(
        models.Incident.rule_id == rule_id,
        models.Incident.status == "open",
    ).update({"status": "resolved", "resolved_at": datetime.now(timezone.utc)})

    db.delete(rule)
    db.commit()


@router.get("/incidents")
def list_incidents(
    api_id: Optional[int] = None,
    status: Optional[str] = None,
    db: Session = Depends(get_db),
    user=Depends(get_current_user),
):
    q = db.query(models.Incident)
    if user.role != "admin":
        q = q.filter(models.Incident.user_id == user.id)  # admin = ellam paakalam
    if api_id:
        q = q.filter(models.Incident.api_id == api_id)
    if status:
        q = q.filter(models.Incident.status == status)
    return q.order_by(models.Incident.started_at.desc()).limit(100).all()


@router.get("/admin/rules")
def admin_all_rules(db: Session = Depends(get_db), user=Depends(get_current_user)):
    if user.role != "admin":
        raise HTTPException(403, "Admin only")
    rows = (
        db.query(models.AlertRule, models.MonitoredAPI.name, models.User.email)
        .join(models.MonitoredAPI, models.MonitoredAPI.id == models.AlertRule.api_id)
        .join(models.User, models.User.id == models.AlertRule.user_id)
        .order_by(models.AlertRule.id.desc())
        .all()
    )
    return [
        {
            "id": r.id,
            "api_id": r.api_id,
            "api_name": api_name,
            "owner": email,
            "rule_type": r.rule_type,
            "threshold_ms": r.threshold_ms,
            "consecutive": r.consecutive,
            "email_enabled": r.email_enabled,
            "is_active": r.is_active,
        }
        for r, api_name, email in rows
    ]