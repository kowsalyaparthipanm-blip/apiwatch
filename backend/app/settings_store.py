"""Admin settings stored in the app_settings table.

Every public setting has a type, a default and limits, so bad values are rejected
before they reach the database. Internal state keys start with '_' and are never
listed as settings.
"""
from typing import Any

from sqlalchemy.orm import Session

from .models import AppSetting

# key -> (type, default, min, max, label)
SPEC: dict[str, dict] = {
    "platform_alert_enabled": {"type": "bool", "default": True},
    "platform_alert_threshold": {"type": "int", "default": 3, "min": 2, "max": 100},
    "platform_alert_cooldown_minutes": {"type": "int", "default": 30, "min": 5, "max": 1440},
    "default_api_quota": {"type": "int", "default": 5, "min": 0, "max": 100},
    "lockout_enabled": {"type": "bool", "default": True},
    "lockout_max_attempts": {"type": "int", "default": 5, "min": 3, "max": 20},
    "lockout_window_minutes": {"type": "int", "default": 15, "min": 1, "max": 1440},
    "lockout_duration_minutes": {"type": "int", "default": 15, "min": 1, "max": 1440},
    "maintenance_enabled": {"type": "bool", "default": False},
    "retention_enabled": {"type": "bool", "default": True},
    "retention_days": {"type": "int", "default": 30, "min": 1, "max": 365},
}


def _encode(v: Any) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    return str(v)


def _decode(key: str, raw: str):
    spec = SPEC[key]
    try:
        if spec["type"] == "bool":
            return raw == "true"
        return int(raw)
    except ValueError:
        return spec["default"]  # corrupted row: fall back to the default


def get_all(db: Session) -> dict:
    """All public settings, defaults filled in for anything never saved."""
    rows = {r.key: r.value for r in db.query(AppSetting).all()}
    return {k: (_decode(k, rows[k]) if k in rows else spec["default"]) for k, spec in SPEC.items()}


def get(db: Session, key: str):
    if key not in SPEC:
        raise KeyError(key)
    row = db.get(AppSetting, key)
    return _decode(key, row.value) if row else SPEC[key]["default"]


def validate(updates: dict) -> dict:
    """Return cleaned updates or raise ValueError with a readable message."""
    if not isinstance(updates, dict) or not updates:
        raise ValueError("Send at least one setting")
    clean = {}
    for key, value in updates.items():
        spec = SPEC.get(key)
        if spec is None:
            raise ValueError(f"Unknown setting: {key}")
        if spec["type"] == "bool":
            if not isinstance(value, bool):
                raise ValueError(f"{key} must be true or false")
        else:
            if isinstance(value, bool) or not isinstance(value, int):
                raise ValueError(f"{key} must be a whole number")
            if not spec["min"] <= value <= spec["max"]:
                raise ValueError(f"{key} must be between {spec['min']} and {spec['max']}")
        clean[key] = value
    return clean


def save(db: Session, updates: dict) -> dict:
    """Validate and stage the changes (caller commits). Returns {key: (old, new)} for changed keys."""
    clean = validate(updates)
    current = get_all(db)
    changed = {}
    for key, value in clean.items():
        if current[key] != value:
            changed[key] = (current[key], value)
            set_raw(db, key, _encode(value))
    return changed


# ---- internal state (not validated, not listed) ----

def get_raw(db: Session, key: str, default: str | None = None) -> str | None:
    row = db.get(AppSetting, key)
    return row.value if row else default


def set_raw(db: Session, key: str, value: str):
    row = db.get(AppSetting, key)
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=key, value=value))
