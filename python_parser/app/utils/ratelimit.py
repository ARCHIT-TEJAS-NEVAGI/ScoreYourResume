"""In-memory token-bucket rate limiter.

Good enough for a single-worker deployment behind n8n; if this ever runs with
multiple workers, move the state to Redis/shared storage.
"""

from __future__ import annotations

import threading
import time

from app.config import get_settings


class RateLimiter:
    """Token-bucket limiter keyed by client IP."""

    def __init__(self) -> None:
        self._buckets: dict[str, tuple[float, float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        """Return ``True`` if a request from ``key`` fits within the limit."""
        settings = get_settings()
        capacity = settings.rate_limit_max_requests
        window = settings.rate_limit_window_seconds
        refill_rate = capacity / max(window, 1)
        now = time.monotonic()

        with self._lock:
            tokens, last_refill = self._buckets.get(key, (capacity, now))
            tokens = min(capacity, tokens + (now - last_refill) * refill_rate)

            if tokens >= 1:
                self._buckets[key] = (tokens - 1, now)
                return True

            self._buckets[key] = (tokens, now)
            self._prune(now, window)
            return False

    def _prune(self, now: float, window: int) -> None:
        """Drop buckets that have been idle for longer than a window."""
        if len(self._buckets) < 10_000:
            return
        cutoff = now - window
        self._buckets = {
            key: value for key, value in self._buckets.items() if value[1] >= cutoff
        }
