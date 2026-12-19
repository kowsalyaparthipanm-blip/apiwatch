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


class APIOptions(BaseModel):
    """Owner-editable options. Send only the fields you want to change; null clears one."""
    model_config = {"extra": "forbid"}

    expected_status: Optional[int] = Field(default=None, ge=100, le=599)
    keyword: Optional[str] = Field(default=None, max_length=200)
    timeout_seconds: Optional[int] = Field(default=None, ge=1, le=30)
    sla_target: Optional[float] = Field(default=None, ge=90, lt=100)
    is_public: Optional[bool] = None


class APIOut(BaseModel):
    id: int
    name: str
    url: str
    method: str
    headers: dict
    interval_seconds: int
    is_active: bool
    created_at: datetime
    expected_status: Optional[int] = None
    keyword: Optional[str] = None
    timeout_seconds: Optional[int] = None
    sla_target: Optional[float] = None
    is_public: bool = False

    model_config = {"from_attributes": True}