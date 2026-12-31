"""TCP port and DNS checks. Private addresses are refused by netguard on every run."""
import ipaddress
import socket
from urllib.parse import urlsplit

from .netguard import BlockedTarget, resolve_public


def run(api, timeout: float):
    """Returns None when the check passes, otherwise a short error message."""
    try:
        p = urlsplit(api.url)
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
