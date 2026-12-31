import re
from typing import List, Literal, Optional
from datetime import datetime
from pydantic import BaseModel, HttpUrl, Field, field_validator

from .assertions import MAX_RULES, clean_rule

Method = Literal["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]

MAX_HEADERS = 20
MAX_HEADER_VALUE = 2000
MAX_BODY = 10000
_HEADER_NAME = re.compile(r"^[A-Za-z0-9-]{1,64}$")
# headers the HTTP client or the network layer must control itself
FORBIDDEN_HEADERS = {
    "host", "content-length", "transfer-encoding", "connection", "upgrade", "te",
    "trailer", "keep-alive", "proxy-authorization", "proxy-connection",
}


def clean_header_name(name: str) -> str:
    name = (name or "").strip()
    if not _HEADER_NAME.match(name):
        raise ValueError("Header names may only contain letters, digits and hyphens (max 64)")
    if name.lower() in FORBIDDEN_HEADERS:
        raise ValueError(f"The {name} header cannot be set")
    return name


def clean_header_value(name: str, value: str) -> str:
    value = (value or "").strip()
    if len(value) > MAX_HEADER_VALUE:
        raise ValueError(f"Value of {name} is too long (max {MAX_HEADER_VALUE} characters)")
    if any(ord(c) < 32 or ord(c) == 127 for c in value):
        raise ValueError(f"Value of {name} contains invalid characters")
    return value


def clean_headers(d: dict) -> dict:
    out = {}
    for name, value in (d or {}).items():
        name = clean_header_name(name)
        if name.lower() in {k.lower() for k in out}:
            raise ValueError(f"Header {name} is listed twice")
        out[name] = clean_header_value(name, value)
    if len(out) > MAX_HEADERS:
        raise ValueError(f"At most {MAX_HEADERS} headers are allowed")
    return out


class APICreate(BaseModel):
    name: str
    url: HttpUrl
    method: Method = "GET"
    headers: dict[str, str] = Field(default_factory=dict)
    request_body: Optional[str] = Field(default=None, max_length=MAX_BODY)
    interval_seconds: int = Field(default=60, ge=10)
    group_name: Optional[str] = Field(default=None, max_length=40)

    @field_validator("group_name")
    @classmethod
    def _group(cls, v):
        return (v or "").strip() or None

    @field_validator("method", mode="before")
    @classmethod
    def _upper(cls, v):
        return v.upper() if isinstance(v, str) else v

    @field_validator("headers")
    @classmethod
    def _headers(cls, v):
        return clean_headers(v)


class APIUpdate(BaseModel):
    """Admin edit. Headers and body are owner-only and go through /apis/{id}/options."""
    name: Optional[str] = None
    url: Optional[HttpUrl] = None
    method: Optional[Method] = None
    interval_seconds: Optional[int] = Field(default=None, ge=10)
    is_active: Optional[bool] = None

    @field_validator("method", mode="before")
    @classmethod
    def _upper(cls, v):
        return v.upper() if isinstance(v, str) else v


class Assertion(BaseModel):
    model_config = {"extra": "forbid"}

    path: str = Field(max_length=100)
    op: str = Field(max_length=10)
    value: str | int | float | bool | None = None


class APIOptions(BaseModel):
    """Owner-editable options. Send only the fields you want to change; null clears one."""
    model_config = {"extra": "forbid"}

    expected_status: Optional[int] = Field(default=None, ge=100, le=599)
    keyword: Optional[str] = Field(default=None, max_length=200)
    assertions: Optional[List[Assertion]] = Field(default=None, max_length=MAX_RULES)
    timeout_seconds: Optional[int] = Field(default=None, ge=1, le=30)
    sla_target: Optional[float] = Field(default=None, ge=90, lt=100)
    is_public: Optional[bool] = None
    ssl_monitor: Optional[bool] = None
    group_name: Optional[str] = Field(default=None, max_length=40)
    # request: headers are add/replace (headers_set) or remove (headers_remove) so secret
    # values never have to travel back to the browser. request_body null or "" clears it.
    method: Optional[Method] = None
    request_body: Optional[str] = Field(default=None, max_length=MAX_BODY)
    headers_set: Optional[dict[str, str]] = None
    headers_remove: Optional[List[str]] = None

    @field_validator("method", mode="before")
    @classmethod
    def _upper(cls, v):
        return v.upper() if isinstance(v, str) else v

    @field_validator("assertions")
    @classmethod
    def _rules(cls, v):
        # checked and typed here, stored as plain dicts
        return None if v is None else [Assertion(**clean_rule(a.path, a.op, a.value)) for a in v]

    @field_validator("headers_set")
    @classmethod
    def _set(cls, v):
        return None if v is None else clean_headers(v)

    @field_validator("headers_remove")
    @classmethod
    def _remove(cls, v):
        if v is None:
            return None
        if len(v) > MAX_HEADERS:
            raise ValueError("Too many headers to remove")
        return [clean_header_name(n) for n in v]


class APIOut(BaseModel):
    id: int
    name: str
    url: str
    method: str
    header_names: List[str] = Field(default_factory=list)   # names only, values stay on the server
    has_body: bool = False
    interval_seconds: int
    is_active: bool
    created_at: datetime
    expected_status: Optional[int] = None
    keyword: Optional[str] = None
    assertions: Optional[List[dict]] = None
    timeout_seconds: Optional[int] = None
    sla_target: Optional[float] = None
    is_public: bool = False
    ssl_monitor: bool = True
    ssl_expires_at: Optional[datetime] = None
    ssl_checked_at: Optional[datetime] = None
    ssl_error: Optional[str] = None
    group_name: Optional[str] = None
    check_type: str = "http"
    grace_seconds: Optional[int] = None
    hb_last_ping_at: Optional[datetime] = None
    hb_last_status: Optional[str] = None

    model_config = {"from_attributes": True}