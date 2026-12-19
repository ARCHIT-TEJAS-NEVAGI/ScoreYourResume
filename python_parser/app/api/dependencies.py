"""Shared request dependencies: optional API-key auth and rate limiting.

Both are FastAPI dependencies so they run before the route body — an
unauthorized or throttled request never reaches the upload/parsing pipeline.
"""

from __future__ import annotations

from fastapi import Request, Security
from fastapi.security import APIKeyHeader

from app.config import get_settings
from app.core.exceptions import RateLimitExceededError, UnauthorizedError
from app.utils.ratelimit import RateLimiter

_limiter = RateLimiter()

# Declared as a security scheme (auto_error=False) so the Swagger UI advertises
# the header, while enforcement stays in our dependency to keep the custom
# 401 + ``WWW-Authenticate: ApiKey`` challenge behaviour.
api_key_header = APIKeyHeader(
    name="X-API-Key",
    auto_error=False,
    description="Shared secret required when RESUME_API_KEY is configured.",
)


def require_api_key(
    api_key: str | None = Security(api_key_header),
) -> str | None:
    """Require ``X-API-Key`` when ``RESUME_API_KEY`` is configured.

    With no configured key (local dev) this is a no-op. When enabled, a
    missing or wrong key yields ``401`` with a ``WWW-Authenticate: ApiKey``
    challenge header.
    """
    expected = get_settings().api_key
    if not expected:
        return api_key
    if api_key != expected:
        raise UnauthorizedError()
    return api_key


def rate_limiter(request: Request) -> None:
    """Reject requests that exceed the per-IP token-bucket limit."""
    if not get_settings().rate_limit_enabled:
        return
    client_ip = request.client.host if request.client else "unknown"
    if not _limiter.allow(client_ip):
        raise RateLimitExceededError()
