from typing import Optional
from datetime import datetime
from pydantic import BaseModel, HttpUrl, Field


class APICreate(BaseModel):
    name: str
    url: HttpUrl
    method: str = "GET"
    headers: dict = Field(default_factory=dict)
    interval_seconds: int = Field(default=60, ge=10)


class APIUpdate(BaseModel):
    name: Optional[str] = None
    url: Optional[HttpUrl] = None
    method: Optional[str] = None
    headers: Optional[dict] = None
    interval_seconds: Optional[int] = Field(default=None, ge=10)
    is_active: Optional[bool] = None


class APIOut(BaseModel):
    id: int
    name: str
    url: str
    method: str
    headers: dict
    interval_seconds: int
    is_active: bool
    created_at: datetime

    model_config = {"from_attributes": True}