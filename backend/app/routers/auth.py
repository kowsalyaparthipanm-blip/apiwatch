import os
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..auth import (
    hash_password, verify_password, create_token, get_current_user,
    create_reset_token, verify_reset_token,
)
from ..audit import log_action
from ..database import get_db
from ..emailer import send_email
from ..models import User, MonitoredAPI

router = APIRouter(prefix="/auth", tags=["auth"])

ADMIN_SIGNUP_CODE = os.getenv("ADMIN_SIGNUP_CODE", "")
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173")

EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"


class LoginIn(BaseModel):
    email: str = Field(min_length=3, pattern=EMAIL_PATTERN)
    password: str = Field(min_length=6, max_length=72)


class SignupIn(LoginIn):
    role: Literal["admin", "user"] = "user"
    admin_code: Optional[str] = None


class EmailChangeIn(BaseModel):
    email: str = Field(min_length=3, pattern=EMAIL_PATTERN)
    password: str = Field(min_length=6, max_length=72)  # current password confirm


class PasswordChangeIn(BaseModel):
    old_password: str = Field(min_length=6, max_length=72)
    new_password: str = Field(min_length=6, max_length=72)


class ForgotIn(BaseModel):
    email: str = Field(min_length=3, pattern=EMAIL_PATTERN)


class ResetIn(BaseModel):
    token: str
    new_password: str = Field(min_length=6, max_length=72)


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
    log_action(db, email, "USER_SIGNUP", role)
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
    email = payload.email.lower()
    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        log_action(db, email, "LOGIN_FAILED", None, "Failed")
        db.commit()
        raise HTTPException(401, "Wrong email or password")
    if not user.is_active:
        log_action(db, user.email, "LOGIN_BLOCKED", "Account suspended", "Failed")
        db.commit()
        raise HTTPException(403, "Account suspended. Contact the admin.")
    log_action(db, user.email, "LOGIN_SUCCESS", user.role)
    db.commit()
    return session_payload(user)


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return {"id": user.id, "email": user.email, "role": user.role}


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


@router.post("/forgot-password")
def forgot_password(payload: ForgotIn, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == payload.email.lower()).first()
    if user:
        token = create_reset_token(user)
        link = f"{FRONTEND_URL}/reset-password?token={token}"
        send_email(
            user.email,
            "[APIWatch] Reset your password",
            f"Someone asked to reset your APIWatch password.\n\n"
            f"Open this link within 15 minutes:\n{link}\n\n"
            f"If this wasn't you, ignore this email. Your password stays the same.",
        )
    # same answer either way, so nobody can probe which emails exist
    return {"detail": "If that email is registered, a reset link has been sent."}


@router.post("/reset-password")
def reset_password(payload: ResetIn, db: Session = Depends(get_db)):
    user = verify_reset_token(payload.token, db)
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    return {"detail": "Password updated. You can log in now."}
