// Only records non-secret routing metadata. No query strings, bodies or headers.
let events = [];
const listeners = new Set();
let installed = false;
let nextId = 0;
export const getRequestEvents = () => events;
export function subscribeRequests(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function installRequestTelemetry() {
  if (installed) return;
  installed = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    let url;
    try { url = new URL(input instanceof Request ? input.url : String(input), window.location.href); } catch { return originalFetch(input, init); }
    const observed = url.origin === window.location.origin && (url.pathname.startsWith('/api/') || url.pathname === '/ready');
    if (!observed) return originalFetch(input, init);
    const started = performance.now();
    const event = { id: ++nextId, method: init?.method || (input instanceof Request ? input.method : 'GET'), path: url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ':id'), source: url.pathname === '/ready' ? 'Readiness probe' : 'Application request' };
    function publish(status, instance) {
      const item = { ...event, status, instance: instance === 'primary' || instance === 'secondary' ? instance : 'unknown', duration: Math.round(performance.now() - started), at: Date.now() };
      events = [item, ...events].slice(0, 60);
      for (const listener of listeners) {
        try { listener(events); } catch { /* Observers must never break application requests. */ }
      }
    }
    try {
      const response = await originalFetch(input, init);
      publish(response.status, response.headers.get('x-modelmint-instance'));
      return response;
    } catch (error) {
      publish(0, null);
      throw error;
    }
  };
}
