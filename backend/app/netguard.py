"""Stops the server from being used to reach private networks (SSRF protection).

Monitored URLs are typed by users, so the server must not call addresses such as
127.0.0.1, 10.x, 192.168.x or the cloud metadata address 169.254.169.254.

Local development: set ALLOW_PRIVATE_TARGETS=true in .env to allow private and loopback
addresses. Link-local addresses (cloud metadata) stay blocked either way.
"""
import ipaddress
import os
import socket


class BlockedTarget(ValueError):
    pass


class Unresolvable(BlockedTarget):
    """The host name has no address (yet). Not an attack, so callers may let it pass."""


def allow_private() -> bool:
    return os.getenv("ALLOW_PRIVATE_TARGETS", "").strip().lower() in ("1", "true", "yes")


def _check_ip(ip):
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if ip.is_link_local or ip.is_multicast or ip.is_unspecified or ip.is_reserved:
        raise BlockedTarget("this address is not allowed")
    if not allow_private() and not ip.is_global:
        raise BlockedTarget("private and internal addresses are not allowed")


def resolve_public(host: str, port: int = 443) -> str:
    """Resolves `host`, makes sure EVERY address it points to is allowed, and returns the
    first one so the caller can connect to exactly that address."""
    host = (host or "").strip("[]").rstrip(".")
    if not host:
        raise BlockedTarget("missing host name")
    try:
        _check_ip(ipaddress.ip_address(host))
        return host
    except ValueError as e:
        if isinstance(e, BlockedTarget):
            raise
    try:
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        raise Unresolvable("the host name does not resolve")
    first = None
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        _check_ip(ip)
        first = first or str(ip)
    if not first:
        raise Unresolvable("the host name does not resolve")
    return first


def ensure_host_allowed(host: str, port=None):
    resolve_public(host, port or 443)
