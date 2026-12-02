"""Traffic-distribution diagnostics are explicitly enabled per node."""
import asyncio
from starlette.requests import Request
from starlette.responses import Response
from app.security.headers import security_headers_middleware


def test_instance_header_is_opt_in(monkeypatch):
    async def call_next(_request):
        return Response()

    def invoke():
        return asyncio.run(security_headers_middleware(
            Request({'type': 'http', 'headers': []}), call_next))

    monkeypatch.delenv('INSTANCE_ID', raising=False)
    assert 'X-ModelMint-Instance' not in invoke().headers
    monkeypatch.setenv('INSTANCE_ID', 'secondary')
    response = invoke()
    assert response.headers['X-ModelMint-Instance'] == 'secondary'
    assert response.headers['X-Request-ID']
