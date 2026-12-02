import { test } from 'node:test';
import assert from 'node:assert/strict';

test('records actual server headers, excludes secrets, preserves responses and caps history', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    location: { href: 'https://modelmint.test/', origin: 'https://modelmint.test' },
    fetch: async url => {
      if (String(url).includes('network-error')) throw new Error('offline');
      return new Response('unchanged body', { status: 200, headers: { 'x-modelmint-instance': String(url).includes('secondary') ? 'secondary' : 'primary' } });
    },
  };
  try {
    const { installRequestTelemetry, getRequestEvents, subscribeRequests } = await import('../src/api/requestTelemetry.js');
    installRequestTelemetry();
    installRequestTelemetry(); // Does not double-wrap requests.
    let updates = 0;
    const unsubscribe = subscribeRequests(() => { updates++; });
    const badListener = subscribeRequests(() => { throw new Error('observer bug'); });
    const response = await window.fetch('/api/models?secret=never-log-this', { headers: { 'X-API-Key': 'private-key' } });
    assert.equal(await response.text(), 'unchanged body');
    assert.equal(updates, 1);
    assert.equal(getRequestEvents()[0].instance, 'primary');
    assert.equal(getRequestEvents()[0].path, '/api/models');
    assert.doesNotMatch(JSON.stringify(getRequestEvents()), /private-key|never-log-this/);
    await window.fetch('/ready?secondary');
    assert.equal(getRequestEvents()[0].instance, 'secondary');
    assert.equal(getRequestEvents()[0].source, 'Readiness probe');
    await assert.rejects(window.fetch('/api/network-error'), /offline/);
    assert.equal(getRequestEvents()[0].status, 0);
    assert.equal(getRequestEvents()[0].instance, 'unknown');
    const before = updates;
    await window.fetch('https://outside.test/api/models');
    assert.equal(updates, before);
    for (let i = 0; i < 65; i++) await window.fetch('/ready');
    assert.equal(getRequestEvents().length, 60);
    unsubscribe(); badListener();
  } finally { globalThis.window = originalWindow; }
});
