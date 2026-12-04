/* P25 A transport only. B owns observation, D owns action/verification/safety. */
(function () {
  'use strict';
  window.__P25Install = function (session) {
    if (window !== window.top) throw new Error('TOP_FRAME_ONLY');
    if (typeof session !== 'string' || !session) throw new Error('BAD_SESSION');
    if (window.P25Platform && window.P25Platform.session === session) return;
    const MAX = 65536;
    const modules = new Map();
    const completed = new Set();
    let active = true;
    const bridge = window.P25Native;
    const post = bridge && bridge.postMessage.bind(bridge);
    if (!post) throw new Error('NATIVE_BRIDGE_MISSING');
    const envelope = (id, type, payload, ok, error) => ({
      version: 1, session, id, type, payload, ok, error
    });
    function send(message) {
      const wire = JSON.stringify(message);
      if (wire.length > MAX) throw new Error('MESSAGE_TOO_LARGE');
      return post(wire);
    }
    function result(id, payload, ok, error) {
      if (!active) return;
      let message = envelope(id, 'bridge.result', payload, ok, error);
      if (JSON.stringify(message).length > MAX) {
        message = envelope(id, 'bridge.result', '', false, 'MESSAGE_TOO_LARGE');
      }
      send(message);
    }
    const api = Object.freeze({
      session,
      registerModule(name, handler) {
        if (!/^[a-z][a-z0-9_]{0,31}$/.test(name) || typeof handler !== 'function') {
          throw new Error('BAD_MODULE');
        }
        if (modules.has(name)) throw new Error('MODULE_ALREADY_REGISTERED');
        modules.set(name, handler);
      },
      // Page -> App telemetry only; it cannot ask native to run code or make HTTP calls.
      emitDemoEvent() {
        return send(envelope('page-hello', 'page.event', 'DEMO_PAGE_HELLO', true, ''));
      },
      receive(raw) {
        if (!active) return 'PAGE_CHANGED';
        if (typeof raw !== 'string' || raw.length > MAX) return 'REJECTED_SIZE';
        let msg;
        try { msg = JSON.parse(raw); } catch (_) { return 'REJECTED_JSON'; }
        if (!msg || msg.version !== 1 || msg.session !== session ||
            typeof msg.id !== 'string' || msg.id.length > 100 ||
            typeof msg.payload !== 'string') return 'REJECTED_ENVELOPE';
        if (completed.has(msg.id)) return 'IGNORED_DUPLICATE';
        // Bound memory. Native issues monotonic ids; this is deduplication, not authentication.
        completed.add(msg.id);
        if (completed.size > 256) completed.delete(completed.values().next().value);
        Promise.resolve().then(async () => {
          if (msg.type === 'platform.ping') {
            return JSON.stringify({ pong: true, title: document.title, href: location.href });
          }
          if (msg.type !== 'module.call') throw new Error('UNKNOWN_TYPE');
          const call = JSON.parse(msg.payload);
          if (!call || typeof call.module !== 'string' || typeof call.method !== 'string' ||
              typeof call.args !== 'string') throw new Error('BAD_MODULE_CALL');
          const handler = modules.get(call.module);
          if (!handler) throw new Error('MODULE_NOT_INSTALLED');
          const value = await handler(call.method, JSON.parse(call.args));
          const serialized = JSON.stringify(value);
          if (typeof serialized !== 'string') throw new Error('MODULE_RESULT_NOT_JSON');
          return serialized;
        }).then(
          payload => result(msg.id, payload, true, ''),
          error => result(msg.id, '', false, String(error.message || 'MODULE_ERROR').slice(0, 120))
        );
        return 'ACCEPTED';
      }
    });
    Object.defineProperty(window, 'P25Platform', { value: api, configurable: true });
    window.addEventListener('pagehide', () => { active = false; }, { once: true });
    window.dispatchEvent(new CustomEvent('p25:ready'));
  };
})();
