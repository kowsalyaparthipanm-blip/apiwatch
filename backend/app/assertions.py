"""JSON response assertions. A tiny path subset ($.a.b[0].length); nothing is ever evaluated."""
import json
import re

MAX_RULES = 5
MAX_PATH = 100
MAX_STEPS = 10
MAX_VALUE = 200
MAX_JSON_BYTES = 256 * 1024
OPS = ("==", "!=", ">", ">=", "<", "<=", "exists", "contains")
NUMERIC = (">", ">=", "<", "<=")

_STEP = re.compile(r"\.([A-Za-z_][A-Za-z0-9_-]*)|\[([0-9]{1,6})\]")
_SENSITIVE = re.compile(r"token|secret|passw|key|auth|session|cookie|email|phone", re.I)
_MISSING = object()


def parse_path(path: str) -> list:
    if not isinstance(path, str) or len(path) > MAX_PATH or not path.startswith("$"):
        raise ValueError("Path must start with $ and be at most 100 characters")
    steps, pos = [], 1
    while pos < len(path):
        m = _STEP.match(path, pos)
        if not m:
            raise ValueError(f"Unsupported path: {path}. Use .name, [0] and .length")
        steps.append(m.group(1) if m.group(1) is not None else int(m.group(2)))
        pos = m.end()
    if len(steps) > MAX_STEPS:
        raise ValueError("Path is too deep")
    return steps


def clean_rule(path: str, op: str, value) -> dict:
    path = (path or "").strip()
    parse_path(path)
    if op not in OPS:
        raise ValueError("Unknown operator")
    if op == "exists":
        return {"path": path, "op": op, "value": None}
    if isinstance(value, str):
        if len(value) > MAX_VALUE:
            raise ValueError("Value is too long")
        try:                       # 100, true, null, "200" keep their JSON type
            value = json.loads(value)
        except (ValueError, RecursionError):
            pass                   # plain text such as ok
    if isinstance(value, (dict, list)):
        raise ValueError("Value must be text, a number, true, false or null")
    if op in NUMERIC and not _is_number(value):
        raise ValueError(f"{op} needs a number")
    return {"path": path, "op": op, "value": value}


def _is_number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _walk(data, steps):
    for step in steps:
        if isinstance(step, int):
            if not isinstance(data, list) or step >= len(data):
                return _MISSING
            data = data[step]
        elif isinstance(data, dict) and step in data:
            data = data[step]
        elif step == "length" and isinstance(data, (list, str)):
            data = len(data)
        else:
            return _MISSING
    return data


def _same(a, b) -> bool:
    if _is_number(a) and _is_number(b):
        return a == b
    return type(a) is type(b) and a == b


def _passes(actual, op, expected) -> bool:
    if op == "exists":
        return True
    if op == "==":
        return _same(actual, expected)
    if op == "!=":
        return not _same(actual, expected)
    if op == "contains":
        if isinstance(actual, str):
            return isinstance(expected, str) and expected in actual
        return isinstance(actual, list) and any(_same(x, expected) for x in actual)
    if not _is_number(actual):
        return False
    return {">": actual > expected, ">=": actual >= expected,
            "<": actual < expected, "<=": actual <= expected}[op]


def _show(value, path) -> str:
    """Short, safe description of a response value for error messages."""
    if _SENSITIVE.search(path):
        return "(hidden)"
    if isinstance(value, dict):
        return "an object"
    if isinstance(value, list):
        return "a list"
    text = value if isinstance(value, str) else json.dumps(value)
    text = "".join(c for c in text if c.isprintable() and c not in "<>&@`")
    return text[:40] + ("..." if len(text) > 40 else "")


def evaluate(rules, body: bytes):
    """Returns None when every rule passes, otherwise the first failure message."""
    if not rules:
        return None
    if len(body) > MAX_JSON_BYTES:
        return "Response is too large for JSON rules (limit 256 KB)"
    try:
        data = json.loads(body)
    except (ValueError, RecursionError):
        return "Response is not valid JSON"
    for rule in rules[:MAX_RULES]:
        path, op, expected = rule["path"], rule["op"], rule.get("value")
        actual = _walk(data, parse_path(path))
        if actual is _MISSING:
            return f"`{path}` was not found"
        if not _passes(actual, op, expected):
            want = json.dumps(expected) if op != "==" else str(_show(expected, ""))
            sign = "" if op == "==" else f"{op} "
            return f"`{path}` is `{_show(actual, path)}`, expected {sign}`{want[:40]}`"
    return None
