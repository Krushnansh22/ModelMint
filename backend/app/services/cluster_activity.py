"""Recent successful predictions for the architecture dashboard."""
from collections import deque
from datetime import datetime, timezone
from threading import Lock
from uuid import uuid4

_events = deque(maxlen=24)
_lock = Lock()


def record_prediction(slug: str, node: str, latency_ms: float, instances: int) -> None:
    event = {
        "id": uuid4().hex,
        "at": datetime.now(timezone.utc).isoformat(),
        "model": slug,
        "node": node,
        "latency_ms": round(latency_ms, 3),
        "instances": instances,
    }
    with _lock:
        _events.appendleft(event)


def recent_predictions() -> list[dict]:
    with _lock:
        return list(_events)
