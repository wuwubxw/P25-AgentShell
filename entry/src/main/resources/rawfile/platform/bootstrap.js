/* P25 A transport only. B owns observation, D owns action/verification/safety. */
(function () {
  'use strict';
  window.__P25Install = function (session) {
    if (window !== window.top) throw new Error('TOP_FRAME_ONLY');
    if (typeof session !== 'string' || !session) throw new Error('BAD_SESSION');
    if (window.P25Platform && window.P25Platform.session === session) return;
    if (window.P25Platform) window.P25Platform.dispose();
    const MAX = 65536;
    const modules = new Map();
    const completed = new Set();
    const running = new Map();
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
      registerModule(name, handler, options = { version: '0.0.0', methods: [] }) {
        if (!/^[a-z][a-z0-9_]{0,31}$/.test(name) || typeof handler !== 'function') {
          throw new Error('BAD_MODULE');
        }
        if (modules.has(name)) throw new Error('MODULE_ALREADY_REGISTERED');
        if (typeof options.version !== 'string' || !Array.isArray(options.methods) ||
            !options.methods.every(method => typeof method === 'string')) throw new Error('BAD_MANIFEST');
        modules.set(name, { handler, version: options.version, methods: [...options.methods] });
      },
      dispose() {
        active = false;
        running.forEach(controller => controller.abort());
        running.clear();
        modules.clear();
      },
      // Page -> App telemetry only; it cannot ask native to run code or make HTTP calls.
      emitDemoEvent() {
        return send(envelope('page-hello', 'page.event', 'DEMO_PAGE_HELLO', true, ''));
      },
      emitDemoMessage(text) {
        if (!active) return 'PAGE_CHANGED';
        if (typeof text !== 'string' || !text.trim() || text.length > 160) throw new Error('BAD_DEMO_MESSAGE');
        return send(envelope('page-demo', 'page.demo', text, true, ''));
      },
      receive(raw) {
        if (!active) return 'PAGE_CHANGED';
        if (typeof raw !== 'string' || raw.length > MAX) return 'REJECTED_SIZE';
        let msg;
        try { msg = JSON.parse(raw); } catch (_) { return 'REJECTED_JSON'; }
        if (!msg || msg.version !== 1 || msg.session !== session ||
            typeof msg.id !== 'string' || msg.id.length > 100 ||
            typeof msg.payload !== 'string') return 'REJECTED_ENVELOPE';
        if (msg.type === 'platform.cancel') {
          const task = running.get(msg.payload);
          if (task) task.abort();
          return 'CANCEL_REQUESTED';
        }
        if (completed.has(msg.id)) return 'IGNORED_DUPLICATE';
        if (running.size >= 16) return 'TOO_MANY_REQUESTS';
        // Bound memory. Native issues monotonic ids; this is deduplication, not authentication.
        completed.add(msg.id);
        if (completed.size > 256) completed.delete(completed.values().next().value);
        const controller = new AbortController();
        running.set(msg.id, controller);
        Promise.resolve().then(async () => {
          if (controller.signal.aborted) throw new Error('CANCELLED');
          if (msg.type === 'platform.ping') {
            return JSON.stringify({ pong: true, title: document.title, href: location.href });
          }
          if (msg.type === 'platform.describe') {
            return JSON.stringify({ protocol: 1, modules: [...modules].map(([name, entry]) =>
              ({ name, version: entry.version, methods: entry.methods })) });
          }
          if (msg.type !== 'module.call') throw new Error('UNKNOWN_TYPE');
          const call = JSON.parse(msg.payload);
          if (!call || typeof call.module !== 'string' || typeof call.method !== 'string' ||
              typeof call.args !== 'string') throw new Error('BAD_MODULE_CALL');
          const entry = modules.get(call.module);
          if (!entry) throw new Error('MODULE_NOT_INSTALLED');
          if (entry.methods.length && !entry.methods.includes(call.method)) throw new Error('METHOD_NOT_EXPORTED');
          const context = { signal: controller.signal, requestId: msg.id, session };
          // Synchronous preflight in the same JS turn as the action. No public DOM resolver.
          if (call.module === 'executor') {
            context.observe = page => modules.get('observer').handler('snapshot', page, context);
          }
          const value = await entry.handler(call.method, JSON.parse(call.args), context);
          const serialized = JSON.stringify(value);
          if (typeof serialized !== 'string') throw new Error('MODULE_RESULT_NOT_JSON');
          return serialized;
        }).then(
          payload => { if (!controller.signal.aborted) result(msg.id, payload, true, ''); },
          error => { if (!controller.signal.aborted) result(msg.id, '', false, String(error.message || 'MODULE_ERROR').slice(0, 120)); }
        ).finally(() => running.delete(msg.id));
        return 'ACCEPTED';
      }
    });
    Object.defineProperty(window, 'P25Platform', { value: api, configurable: true });
    window.addEventListener('pagehide', () => api.dispose(), { once: true });
    window.dispatchEvent(new CustomEvent('p25:ready'));
  };
})();
