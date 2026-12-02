import asyncio

import httpx
import pytest

from app.api import architecture
from app.config import get_settings
from app.security.auth import create_api_key


def test_architecture_requires_scope_and_only_admin_can_reveal_token(client, db, monkeypatch):
    token = "test-cluster-token-" + "a" * 32
    monkeypatch.setattr(get_settings(), "sqlite_cluster_token", token)
    monkeypatch.setattr(get_settings(), "sqlite_inference_peer", None)
    _, monitor_key = create_api_key(db, name="monitor", scopes=["monitoring:read"])
    _, admin_key = create_api_key(db, name="admin", scopes=["admin"])

    assert client.get("/api/architecture").status_code == 401
    monitor = {"X-API-Key": monitor_key}
    response = client.get("/api/architecture", headers=monitor)
    assert response.status_code == 200
    assert response.json()["secondary"]["status"] == "not_configured"
    assert response.json()["database"]["online"] is True
    assert token not in response.text
    assert client.get("/api/architecture/token", headers=monitor).status_code == 403

    reveal = client.get("/api/architecture/token", headers={"X-API-Key": admin_key})
    assert reveal.json() == {"token": token}
    assert reveal.headers["cache-control"] == "no-store"


@pytest.mark.parametrize(("internal_response", "expected"), [
    (200, "online"), (403, "token_mismatch"), (404, "unverified"), (503, "offline"),
])
def test_peer_status_distinguishes_authenticated_and_legacy_peers(monkeypatch, internal_response, expected):
    token = "test-cluster-token-" + "a" * 32
    monkeypatch.setattr(get_settings(), "sqlite_cluster_token", token)

    def respond(request):
        if request.url.path == "/internal/status":
            assert request.headers[architecture.CLUSTER_HEADER] == token
            return httpx.Response(internal_response, json={"status": "ok"})
        assert request.url.path == "/health"
        assert architecture.CLUSTER_HEADER not in request.headers
        return httpx.Response(200, json={"status": "ok"})

    original_client = httpx.AsyncClient
    monkeypatch.setattr(architecture.httpx, "AsyncClient", lambda **kwargs: original_client(
        transport=httpx.MockTransport(respond), **kwargs
    ))
    assert asyncio.run(architecture.peer_status("http://peer:8000")) == expected
