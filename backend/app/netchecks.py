"""TCP port and DNS checks. Private addresses are refused by netguard on every run."""
import ipaddress
import socket
from urllib.parse import urlsplit

from .netguard import BlockedTarget, Unresolvable, resolve_public

RECORDS = ("MX", "CNAME", "TXT")


def _record(api, host: str, timeout: float):
    """keyword is "MX mail.example.com", "CNAME target" or "TXT part of the text"."""
    import dns.exception
    import dns.resolver
    kind, _, expected = api.keyword.partition(" ")
    try:
        resolve_public(host, 443)          # refuse names that point to private addresses
    except Unresolvable:
        pass                               # MX or TXT only names have no address
    try:
        answers = dns.resolver.resolve(host, kind, lifetime=timeout)
    except dns.resolver.NoAnswer:
        return f"No {kind} record"
    except dns.resolver.NXDOMAIN:
        return "The name does not exist"
    except dns.exception.Timeout:
        return "Timed out"
    except dns.exception.DNSException:
        return "DNS lookup failed"
    if kind == "TXT":
        found = any(expected in b"".join(r.strings).decode(errors="replace") for r in answers)
    else:
        want = expected.lower().rstrip(".")
        found = any(str(r.exchange if kind == "MX" else r.target).lower().rstrip(".") == want for r in answers)
    return None if found else f"{kind} record does not match"


def run(api, timeout: float):
    """Returns None when the check passes, otherwise a short error message."""
    try:
        p = urlsplit(api.url)
        if api.check_type == "dns" and (api.keyword or "").split(" ")[0] in RECORDS:
            return _record(api, p.hostname, timeout)
        ip = resolve_public(p.hostname, p.port or 443)      # also rejects private targets
        if api.check_type == "tcp":
            # connect to the checked IP so a second DNS answer cannot redirect us; send nothing
            with socket.create_connection((ip, p.port), timeout=timeout):
                return None
        expected = (api.keyword or "").strip()
        if not expected:
            return None
        found = {ipaddress.ip_address(r[4][0].split("%")[0]) for r in socket.getaddrinfo(p.hostname, None)}
        return None if ipaddress.ip_address(expected) in found else f"DNS does not return {expected}"
    except BlockedTarget as e:
        return f"Blocked or unresolved: {e}"[:200]
    except socket.timeout:
        return "Timed out"
    except (OSError, ValueError):
        return "Connection failed" if api.check_type == "tcp" else "DNS lookup failed"
