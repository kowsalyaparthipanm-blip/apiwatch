from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, Float, DateTime, ForeignKey, JSON
from .database import Base

def utcnow():
    return datetime.now(timezone.utc)

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    email = Column(String, unique=True, nullable=False, index=True)
    password_hash = Column(String, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    role = Column(String, nullable=False, default="user", server_default="user")

class MonitoredAPI(Base):
    __tablename__ = "monitored_apis"

    id = Column(Integer, primary_key=True)
    name = Column(String, nullable=False)
    url = Column(String, nullable=False)
    method = Column(String, default="GET")
    headers = Column(JSON, default=dict)
    interval_seconds = Column(Integer, default=60)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    


class CheckResult(Base):
    __tablename__ = "check_results"

    # Composite PK with time: required for TimescaleDB hypertable
    time = Column(DateTime(timezone=True), primary_key=True, default=utcnow)
    api_id = Column(Integer, ForeignKey("monitored_apis.id"), primary_key=True)
    status_code = Column(Integer, nullable=True)
    response_time_ms = Column(Float, nullable=True)
    success = Column(Boolean, nullable=False)
    error_message = Column(String, nullable=True)