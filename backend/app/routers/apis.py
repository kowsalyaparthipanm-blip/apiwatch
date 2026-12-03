from typing import List
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import MonitoredAPI, CheckResult
from ..schemas import APICreate, APIUpdate, APIOut

router = APIRouter(prefix="/apis", tags=["apis"])


@router.post("", response_model=APIOut, status_code=201)
def create_api(payload: APICreate, db: Session = Depends(get_db)):
    api = MonitoredAPI(
        name=payload.name,
        url=str(payload.url),
        method=payload.method.upper(),
        headers=payload.headers,
        interval_seconds=payload.interval_seconds,
    )
    db.add(api)
    db.commit()
    db.refresh(api)
    return api


@router.get("", response_model=List[APIOut])
def list_apis(db: Session = Depends(get_db)):
    return db.query(MonitoredAPI).order_by(MonitoredAPI.id).all()


@router.get("/{api_id}", response_model=APIOut)
def get_api(api_id: int, db: Session = Depends(get_db)):
    api = db.get(MonitoredAPI, api_id)
    if not api:
        raise HTTPException(404, "API not found")
    return api


@router.patch("/{api_id}", response_model=APIOut)
def update_api(api_id: int, payload: APIUpdate, db: Session = Depends(get_db)):
    api = db.get(MonitoredAPI, api_id)
    if not api:
        raise HTTPException(404, "API not found")
    for key, value in payload.model_dump(exclude_unset=True).items():
        if key == "url":
            value = str(value)
        if key == "method":
            value = value.upper()
        setattr(api, key, value)
    db.commit()
    db.refresh(api)
    return api


@router.delete("/{api_id}", status_code=204)
def delete_api(api_id: int, db: Session = Depends(get_db)):
    api = db.get(MonitoredAPI, api_id)
    if not api:
        raise HTTPException(404, "API not found")
    db.query(CheckResult).filter(CheckResult.api_id == api_id).delete()
    db.delete(api)
    db.commit()