from typing import List
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..audit import log_action
from ..auth import get_current_user, require_admin
from ..database import get_db
from ..models import MonitoredAPI, CheckResult, User, AlertRule, Incident
from ..schemas import APICreate, APIUpdate, APIOut

router = APIRouter(prefix="/apis", tags=["apis"])


def get_owned(db: Session, api_id: int, user: User) -> MonitoredAPI:
    api = db.get(MonitoredAPI, api_id)
    if not api or (api.user_id != user.id and user.role != "admin"):
        raise HTTPException(404, "API not found")
    return api


@router.post("", response_model=APIOut, status_code=201)
def create_api(payload: APICreate, db: Session = Depends(get_db),
               user: User = Depends(get_current_user)):
    if user.role != "admin":
        used = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).count()
        if used >= user.api_quota:
            raise HTTPException(
                403, f"API limit reached ({user.api_quota}). Contact the admin to raise it."
            )
    api = MonitoredAPI(
        name=payload.name,
        url=str(payload.url),
        method=payload.method.upper(),
        headers=payload.headers,
        interval_seconds=payload.interval_seconds,
        user_id=user.id,
    )
    db.add(api)
    log_action(db, user.email, "API_ENDPOINT_CREATED", payload.name)
    db.commit()
    db.refresh(api)
    return api


@router.get("/quota")
def my_quota(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    used = db.query(MonitoredAPI).filter(MonitoredAPI.user_id == user.id).count()
    return {"used": used, "quota": None if user.role == "admin" else user.api_quota}


@router.get("", response_model=List[APIOut])
def list_apis(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return (db.query(MonitoredAPI)
            .filter(MonitoredAPI.user_id == user.id)
            .order_by(MonitoredAPI.id).all())


@router.get("/{api_id}", response_model=APIOut)
def get_api(api_id: int, db: Session = Depends(get_db),
            user: User = Depends(get_current_user)):
    return get_owned(db, api_id, user)


# Edit / pause / delete are admin-only
@router.patch("/{api_id}", response_model=APIOut)
def update_api(api_id: int, payload: APIUpdate, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)):
    api = get_owned(db, api_id, admin)
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        if key == "url":
            value = str(value)
        if key == "method":
            value = value.upper()
        setattr(api, key, value)
    if set(data) == {"is_active"}:
        action = "API_MONITOR_RESUMED" if api.is_active else "API_MONITOR_PAUSED"
    else:
        action = "API_UPDATED"
    log_action(db, admin.email, action, api.name)
    db.commit()
    db.refresh(api)
    return api


@router.delete("/{api_id}", status_code=204)
def delete_api(api_id: int, db: Session = Depends(get_db),
               admin: User = Depends(require_admin)):
    api = get_owned(db, api_id, admin)
    name = api.name
    db.query(CheckResult).filter(CheckResult.api_id == api_id).delete()
    db.query(Incident).filter(Incident.api_id == api_id).delete()
    db.query(AlertRule).filter(AlertRule.api_id == api_id).delete()
    db.delete(api)
    log_action(db, admin.email, "API_DELETED", name)
    db.commit()
