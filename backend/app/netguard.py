
"""
Stops the server from being used to reach private networks (SSRF protection).

Monitored URLs are typed by users, so the server must not call addresses such as:
127.0.0.1, 10.x, 192.168.x or cloud metadata addresses.

Local development:
Set ALLOW_PRIVATE_TARGETS=true in .env to allow private and loopback
addresses. Link-local and metadata addresses remain blocked.
"""

import ipaddress
import os
import socket


class BlockedTarget(ValueError):
    """Raised when a target IP address is not allowed."""
    pass


class Unresolvable(BlockedTarget):
    """Raised when a hostname cannot be resolved."""
    pass


# Well-known NAT64 prefix
NAT64_PREFIX = ipaddress.IPv6Network("64:ff9b::/96")


def allow_private() -> bool:
    """Check whether private addresses are allowed."""
    return (
        os.getenv("ALLOW_PRIVATE_TARGETS", "")
        .strip()
        .lower()
        in ("1", "true", "yes")
    )


def _check_ip(ip):
    """
    Validate an IP address.

    Supports:
    - IPv4
    - IPv6
    - IPv4-mapped IPv6
    - Well-known NAT64 IPv6
    """

    # Handle NAT64 IPv6 addresses.
    # Example: 64:ff9b::14cf:4955 -> 20.207.73.85
    if isinstance(ip, ipaddress.IPv6Address) and ip in NAT64_PREFIX:
        embedded_ipv4 = ipaddress.IPv4Address(
            int(ip) & 0xFFFFFFFF
        )

        # Validate the actual embedded IPv4 address.
        _check_ip(embedded_ipv4)
        return

    # Handle IPv4-mapped IPv6 addresses.
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped

    # Always block dangerous address types.
    if (
        ip.is_link_local
        or ip.is_multicast
        or ip.is_unspecified
        or ip.is_reserved
    ):
        raise BlockedTarget("this address is not allowed")

    # Block private and internal addresses.
    if not allow_private() and not ip.is_global:
        raise BlockedTarget(
            "private and internal addresses are not allowed"
        )


def resolve_public(host: str, port: int = 443) -> str:
    """
    Resolve hostname and validate EVERY returned IP address.

    Returns the first validated IP address.
    The caller must connect to this exact IP rather than
    resolving the hostname again.
    """

    host = (host or "").strip().strip("[]").rstrip(".")

    if not host:
        raise BlockedTarget("missing host name")

    # If host is already an IP address, validate directly.
    try:
        ip = ipaddress.ip_address(host)
        _check_ip(ip)
        return str(ip)

    except ValueError as error:
        if isinstance(error, BlockedTarget):
            raise

    # Resolve hostname.
    try:
        infos = socket.getaddrinfo(
            host,
            port,
            family=socket.AF_UNSPEC,
            type=socket.SOCK_STREAM,
            proto=socket.IPPROTO_TCP,
        )

    except socket.gaierror:
        raise Unresolvable("the host name does not resolve")

    first = None

    # Validate every resolved IP.
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            raise BlockedTarget("invalid resolved IP address")

        _check_ip(ip)

        if first is None:
            first = str(ip)

    if first is None:
        raise Unresolvable("the host name does not resolve")

    return first


def ensure_host_allowed(host: str, port=None):
    """
    Simple hostname validation helper.
    """

    return resolve_public(host, port or 443)
