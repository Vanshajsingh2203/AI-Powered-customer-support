"""
A small in-memory rate limiter for expensive AI endpoints.

It protects the free Gemini quota from being used up by one user. Like
FastAPI BackgroundTasks, it lives inside one server process: with
several worker processes each would count separately. That is fine for
this project's single-process setup.
"""

import time
from collections import deque
from threading import Lock


class SlidingWindowRateLimiter:
    """Allow at most `max_events` per key within `window_seconds`."""

    def __init__(self, window_seconds: float = 60.0, clock=time.monotonic):
        self.window_seconds = window_seconds
        self._clock = clock
        self._events: dict[str, deque[float]] = {}
        self._lock = Lock()

    def allow(self, key: str, max_events: int) -> bool:
        """Record one event for `key` and return True, or return False if
        the limit is already reached (nothing is recorded then)."""
        now = self._clock()
        with self._lock:
            events = self._events.setdefault(key, deque())
            while events and now - events[0] >= self.window_seconds:
                events.popleft()
            if len(events) >= max_events:
                return False
            events.append(now)
            # Forget keys that have been idle, so memory stays small.
            if len(self._events) > 10_000:
                self._events = {k: v for k, v in self._events.items() if v and now - v[-1] < self.window_seconds}
            return True

    def reset(self) -> None:
        with self._lock:
            self._events.clear()
