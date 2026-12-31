"""Create, list and revoke your own API tokens. Login (JWT) only: a token cannot manage tokens."""
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from ..apitokens import (MAX_EXPIRY_DAYS, MAX_TOKENS, SCOPES, hash_token, new_token, scope_list, state_of)
from ..audit import log_action
from ..auth import get_current_user, verify_password
from ..database import get_db
from ..models import ApiToken, User
from ..ratelimit import hit, peek

router = APIRouter(prefix="/me/tokens", tags=["api-tokens"])


class TokenCreate(BaseModel):
    model_config = {"extra": "forbid"}
    name: str = Field(min_length=1, max_length=60)
    scopes: List[str] = Field(min_length=1, max_length=len(SCOPES))
    expires_in_days: Optional[int] = Field(default=None, ge=1, le=MAX_EXPIRY_DAYS)
    password: str = Field(min_length=1, max_length=200)      # re-entered: a stolen login must not mint tokens

    @field_validator("name")
    @classmethod
    def _name(cls, v):
        v = v.strip()
        if not v:
            raise ValueError("Give the token a name")
        return v

    @field_validator("scopes")
    @classmethod
    def _scopes(cls, v):
        if any(s not in SCOPES for s in v):
            raise ValueError("Unknown scope")
        return sorted(set(v))


def _out(row: ApiToken, now=None) -> dict:
    return {
        "id": row.id, "name": row.name, "prefix": row.prefix, "scopes": scope_list(row),
        "state": state_of(row, now),
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "last_used_at": row.last_used_at.isoformat() if row.last_used_at else None,
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
        "revoked_at": row.revoked_at.isoformat() if row.revoked_at else None,
    }


@router.get("")
def list_tokens(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    rows = db.query(ApiToken).filter(ApiToken.user_id == user.id).order_by(ApiToken.id.desc()).limit(50).all()
    return [_out(r, now) for r in rows]


@router.post("", status_code=201)
def create_token(payload: TokenCreate, response: Response, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    """The full token is in this response and nowhere else, ever."""
    key = f"tokpw:{user.id}"                      # only WRONG passwords count; a full bucket blocks even the right one
    wait = peek(key, 5, 900)
    if wait:
        raise HTTPException(429, detail={"message": f"Too many wrong passwords. Try again in {wait}s.", "retry_after": wait},
                            headers={"Retry-After": str(wait)})
    if not verify_password(payload.password, user.password_hash):
        hit(key, 900)
        raise HTTPException(403, "Wrong password")
    active = (db.query(ApiToken).filter(ApiToken.user_id == user.id, ApiToken.revoked_at.is_(None)).count())
    if active >= MAX_TOKENS:
        raise HTTPException(400, f"You can have at most {MAX_TOKENS} tokens. Revoke one you no longer use.")
    token = new_token()
    now = datetime.now(timezone.utc)
    row = ApiToken(user_id=user.id, name=payload.name, token_hash=hash_token(token), prefix=token[:8],
                   scopes=",".join(payload.scopes),
                   expires_at=(now + timedelta(days=payload.expires_in_days)) if payload.expires_in_days else None)
    db.add(row)
    db.flush()
    log_action(db, user.email, "API_TOKEN_CREATED", f"{row.name} (#{row.id}) [{row.scopes}]")
    db.commit()
    db.refresh(row)
    response.headers["Cache-Control"] = "no-store"
    return {**_out(row, now), "token": token}


@router.delete("/{token_id}", status_code=204)
def revoke_token(token_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = db.get(ApiToken, token_id)
    if not row or row.user_id != user.id:                # somebody else's token looks like a missing one
        raise HTTPException(404, "Token not found")
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        log_action(db, user.email, "API_TOKEN_REVOKED", f"{row.name} (#{row.id})")
        db.commit()
