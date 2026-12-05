import os
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..auth import hash_password, verify_password, create_token, get_current_user
from ..database import get_db
from ..models import User, MonitoredAPI

router = APIRouter(prefix="/auth", tags=["auth"])

ADMIN_SIGNUP_CODE = os.getenv("ADMIN_SIGNUP_CODE", "")


class LoginIn(BaseModel):
    email: str = Field(min_length=3, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=6, max_length=72)


class SignupIn(LoginIn):
    role: Literal["admin", "user"] = "user"
    admin_code: Optional[str] = None


def session_payload(user: User) -> dict:
    return {"access_token": create_token(user.id), "email": user.email, "role": user.role}


@router.post("/signup")
def signup(payload: SignupIn, db: Session = Depends(get_db)):
    email = payload.email.lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(400, "Email already registered")

    role = "user"
    if payload.role == "admin":
        if not ADMIN_SIGNUP_CODE or payload.admin_code != ADMIN_SIGNUP_CODE:
            raise HTTPException(403, "Invalid admin code")
        if db.query(User).filter(User.role == "admin").first():
            raise HTTPException(400, "An admin already exists")
        role = "admin"

    user = User(email=email, password_hash=hash_password(payload.password), role=role)
    db.add(user)
    db.commit()
    db.refresh(user)

    # The admin inherits APIs created before auth existed
    if role == "admin":
        db.query(MonitoredAPI).filter(MonitoredAPI.user_id.is_(None)).update(
            {"user_id": user.id}
        )
        db.commit()

    return session_payload(user)


@router.post("/login")
def login(payload: LoginIn, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower()).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(401, "Wrong email or password")
    return session_payload(user)


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return {"id": user.id, "email": user.email, "role": user.role}

class EmailChangeIn(BaseModel):
    email: str = Field(min_length=3, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=6, max_length=72)  # current password confirm


class PasswordChangeIn(BaseModel):
    old_password: str = Field(min_length=6, max_length=72)
    new_password: str = Field(min_length=6, max_length=72)


@router.patch("/me")
def update_me(payload: EmailChangeIn, db: Session = Depends(get_db),
              user: User = Depends(get_current_user)):
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(401, "Wrong password")
    email = payload.email.lower()
    if email != user.email and db.query(User).filter(User.email == email).first():
        raise HTTPException(400, "Email already registered")
    user.email = email
    db.commit()
    db.refresh(user)
    return {"id": user.id, "email": user.email, "role": user.role}


@router.post("/change-password")
def change_password(payload: PasswordChangeIn, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    if not verify_password(payload.old_password, user.password_hash):
        raise HTTPException(401, "Current password is wrong")
    if payload.old_password == payload.new_password:
        raise HTTPException(400, "New password must be different")
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    return {"detail": "Password updated"}