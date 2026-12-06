import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createRelay } from '../tools/model-relay.mjs';

const source = fs.readFileSync(new URL('../entry/src/main/resources/rawfile/platform/bootstrap.js', import.meta.url), 'utf8');
function page() {
  const messages = [];
  const listeners = new Map();
  const window = {
    P25Native: { postMessage: raw => { messages.push(JSON.parse(raw)); return 'OK'; } },
    addEventListener: (name, fn) => listeners.set(name, fn),
    dispatchEvent: event => listeners.get(event.type)?.(event)
  };
  window.top = window;
  const context = vm.createContext({ window, document: { title: 'fixture' }, location: { href: 'https://example.test' },
    AbortController, setTimeout, clearTimeout,
    CustomEvent: class { constructor(type) { this.type = type; } } });
  vm.runInContext(source, context);
  window.__P25Install('s1');
  return { window, messages, listeners, context };
}
const message = (type, payload = '{}', id = '1', session = 's1') => JSON.stringify({
  version: 1, session, id, type, payload, ok: true, error: ''
});
const flush = () => new Promise(resolve => setImmediate(resolve));

test('typed demo messages enforce limits, stale session and disposal', () => {
  const p = page();
  const { BrowserPlatform } = nativeModule('BrowserPlatform', {});
  const incoming = [];
  const native = new BrowserPlatform({}, () => {}, text => incoming.push(text));
  native.reset();
  for (const value of ['', ' ', 'x'.repeat(161), null]) {
    assert.throws(() => p.window.P25Platform.emitDemoMessage(value), /BAD_DEMO_MESSAGE/);
  }
  p.window.P25Platform.emitDemoMessage('中文😀');
  const wire = p.messages.pop();
  assert.equal(wire.payload, '中文😀');
  assert.equal(native.receive(JSON.stringify(wire)), 'REJECTED_ENVELOPE');
  assert.deepEqual(incoming, []);
  p.window.P25Platform.dispose();
  assert.equal(p.window.P25Platform.emitDemoMessage('late'), 'PAGE_CHANGED');
});

test('actual home page + native transport show typed messages and safely render App replies', async () => {
  const p = page();
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '', disabled: true, hidden: true, textContent: '',
      classList: { add() {} }, blur() {}, focus() {}, scrollIntoView() {},
      set innerHTML(_) { throw new Error('UNSAFE_HTML'); }
    });
    return elements.get(id);
  };
  p.context.document = { title: 'demo', getElementById: element };
  const { BrowserPlatform } = nativeModule('BrowserPlatform', {});
  const incoming = [];
  const native = new BrowserPlatform({ runJavaScript: async code => vm.runInContext(code, p.context) }, () => {}, text => incoming.push(text));
  p.window.P25Native.postMessage = raw => native.receive(raw);
  native.reset();
  const html = fs.readFileSync(new URL('../entry/src/main/resources/rawfile/demo.html', import.meta.url), 'utf8');
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], p.context);
  await native.install(source);
  assert.equal(element('hello').disabled, false);
  assert.equal(element('bridge').textContent, '连接成功');
  const text = '<img src=x onerror=alert(1)> 中文😀';
  element('message').value = text;
  element('message-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(incoming, [text]);
  assert.equal(element('hello').disabled, true);
  const reply = '<svg onload=alert(1)>回复';
  assert.deepEqual(JSON.parse(await native.callModule('demo', 'reply', JSON.stringify({ text: reply }))), { delivered: true });
  assert.equal(element('reply').textContent, reply);
  assert.equal(element('receipt').hidden, false);
  assert.equal(element('hello').disabled, false);
  await assert.rejects(native.callModule('demo', 'reply', '{"text":"unsolicited"}'), /BAD_DEMO_REPLY/);
  assert.equal(element('reply').textContent, reply);
  assert.equal(native.receive(message('page.demo', 'x'.repeat(161), 'demo', p.window.P25Platform.session)), 'REJECTED_MESSAGE');
});

test('real bootstrap: ping round trip and page-initiated telemetry', async () => {
  const p = page();
  assert.equal(p.window.P25Platform.receive(message('platform.ping')), 'ACCEPTED');
  await flush();
  assert.equal(p.messages[0].ok, true);
  assert.equal(JSON.parse(p.messages[0].payload).pong, true);
  assert.equal(p.window.P25Platform.emitDemoEvent(), 'OK');
  assert.equal(p.messages[1].type, 'page.event');
});

test('B/D module dispatch handles async JSON result and rejects duplicate id', async () => {
  const p = page();
  let count = 0;
  p.window.P25Platform.registerModule('observer', async (method, args) => {
    count++; return { method, name: args.name };
  });
  const wire = message('module.call', JSON.stringify({ module: 'observer', method: 'snapshot', args: '{"name":"测试"}' }));
  assert.equal(p.window.P25Platform.receive(wire), 'ACCEPTED');
  assert.equal(p.window.P25Platform.receive(wire), 'IGNORED_DUPLICATE');
  await flush();
  assert.equal(count, 1);
  assert.deepEqual(JSON.parse(p.messages[0].payload), { method: 'snapshot', name: '测试' });
});

test('bad envelopes, stale session, huge input and missing module fail explicitly', async () => {
  const p = page();
  for (const [wire, expected] of [['{', 'REJECTED_JSON'], ['null', 'REJECTED_ENVELOPE'],
    ['x'.repeat(65537), 'REJECTED_SIZE'], [message('platform.ping', '{}', '2', 'old'), 'REJECTED_ENVELOPE']]) {
    assert.equal(p.window.P25Platform.receive(wire), expected);
  }
  p.window.P25Platform.receive(message('module.call', '{"module":"executor","method":"click","args":"{}"}'));
  await flush();
  assert.equal(p.messages[0].ok, false);
  assert.equal(p.messages[0].error, 'MODULE_NOT_INSTALLED');
});

test('module throw/undefined/huge output and unknown operation never report success', async () => {
  const p = page();
  p.window.P25Platform.registerModule('failing', (method) => {
    if (method === 'throw') throw new Error('FAIL');
    if (method === 'huge') return 'x'.repeat(70000);
    return undefined;
  });
  for (const method of ['throw', 'huge', 'undefined']) {
    p.window.P25Platform.receive(message('module.call', JSON.stringify({ module: 'failing', method, args: '{}' }), method));
  }
  p.window.P25Platform.receive(message('native.eval', '{}', 'eval'));
  await flush();
  assert.equal(p.messages.length, 4);
  assert(p.messages.every(m => m.ok === false));
});

test('pagehide prevents stale asynchronous callbacks, reinstall uses new session', async () => {
  const p = page();
  let finish;
  p.window.P25Platform.registerModule('slow', () => new Promise(resolve => { finish = resolve; }));
  p.window.P25Platform.receive(message('module.call', '{"module":"slow","method":"wait","args":"{}"}'));
  await flush();
  p.listeners.get('pagehide')();
  finish({ old: true });
  await flush();
  assert.equal(p.messages.length, 0);
  p.window.__P25Install('s2');
  assert.equal(p.window.P25Platform.receive(message('platform.ping')), 'REJECTED_ENVELOPE');
});

// Test the ACTUAL native transport implementation in Node with WebView replaced
// by a VM. This checks logic, not the ArkWeb runtime; device validation is separate.
const require = createRequire(import.meta.url);
const ts = require(process.env.P25_TYPESCRIPT || 'D:/DevEco Studio/tools/ohpm/node_modules/typescript/lib/typescript.js');
function nativeModule(name, mocks) {
  const filename = fileURLToPath(new URL(`../entry/src/main/ets/platform/${name}.ets`, import.meta.url));
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports,
    require: key => key === './Protocol' ? nativeModule('Protocol', mocks) : mocks[key],
    setTimeout: (fn, delay) => setTimeout(fn, Math.min(delay, 30)), clearTimeout, console }, { filename });
  return module.exports;
}

test('native + JS actual transport: readiness, async module, rejected message, navigation cancellation', async () => {
  const p = page();
  const { BrowserPlatform } = nativeModule('BrowserPlatform', {});
  const controller = { runJavaScript: async code => vm.runInContext(code, p.context) };
  const native = new BrowserPlatform(controller, () => {});
  p.window.P25Native.postMessage = raw => native.receive(raw);
  native.reset();
  await native.install(source);
  assert.equal(native.isReady(), true);
  p.window.P25Platform.registerModule('observer', async () => ({ elements: [] }));
  assert.equal(await native.callModule('observer', 'snapshot', '{}'), '{"elements":[]}');
  assert.equal(native.receive('null'), 'REJECTED_ENVELOPE');
  assert.equal(native.receive(message('page.event', 'DEMO_PAGE_HELLO', 'x', 'old')), 'REJECTED_ENVELOPE');
  p.window.P25Platform.registerModule('slow', () => new Promise(() => {}));
  const pending = native.callModule('slow', 'wait', '{}');
  native.reset();
  await assert.rejects(pending, /PAGE_CHANGED/);
  await assert.rejects(native.ping(), /BRIDGE_NOT_READY/);
});

test('native timeout clears pending request; invalid wire cannot resolve it', async () => {
  const p = page();
  const { BrowserPlatform } = nativeModule('BrowserPlatform', {});
  const native = new BrowserPlatform({ runJavaScript: async code => vm.runInContext(code, p.context) }, () => {});
  p.window.P25Native.postMessage = raw => native.receive(raw);
  native.reset(); await native.install(source);
  p.window.P25Platform.registerModule('slow', () => new Promise(() => {}));
  await assert.rejects(native.callModule('slow', 'wait', '{}'), /BRIDGE_TIMEOUT/);
  native.dispose();
});

async function serve(options, run) {
  const server = createRelay(options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/ask`;
  try { await run(endpoint); } finally { await new Promise(resolve => server.close(resolve)); }
}
const post = (url, body, headers = {}) => fetch(url, { method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('relay real loopback HTTP: mock explicitly labelled, invalid input and browser access rejected', async () => {
  await serve({ mode: 'mock' }, async url => {
    const response = await post(url, { prompt: '你好' });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).mode, 'mock');
    assert.equal((await post(url, { prompt: '' })).status, 400);
    assert.equal((await post(url, { prompt: 'test', url: 'https://evil.test' })).status, 400);
    assert.equal((await post(url, { prompt: 'test' }, { Origin: 'https://evil.test' })).status, 403);
    assert.equal((await post(url, { prompt: 'x'.repeat(41000) })).status, 413);
  });
});

test('relay live adapter contract with stub upstream: credentials stay upstream, no redirect, errors redacted', async () => {
  let request;
  await serve({ mode: 'live', upstream: 'https://provider.test/v1', key: 'test-secret', model: 'test-model',
    fetchImpl: async (url, options) => {
      request = { url, ...options };
      return new Response(JSON.stringify({ choices: [{ message: { content: 'hello' } }] }));
    } }, async url => {
    const response = await post(url, { prompt: 'question' });
    assert.deepEqual(await response.json(), { mode: 'live', text: 'hello' });
    assert.equal(request.headers.Authorization, 'Bearer test-secret');
    assert.equal(request.redirect, 'error');
    assert.equal(request.url, 'https://provider.test/v1/chat/completions');
  });
  await serve({ mode: 'live', upstream: 'https://provider.test/v1', key: 'test-secret', model: 'test-model',
    fetchImpl: async () => new Response('private error test-secret', { status: 401 }) }, async url => {
    const response = await post(url, { prompt: 'question' });
    assert.equal(response.status, 502);
    assert.equal((await response.text()).includes('test-secret'), false);
  });
});

test('actual native ModelGateway logic + real loopback relay; resource destroyed on success and HTTP failure', async () => {
  let destroyed = 0;
  const adapter = {
    RequestMethod: { POST: 'POST' }, HttpDataType: { STRING: 'STRING' },
    createHttp: () => ({
      request: async (url, options) => {
        const response = await fetch(url, { method: options.method, headers: options.header, body: options.extraData });
        return { responseCode: response.status, result: await response.text() };
      },
      destroy: () => { destroyed++; }
    })
  };
  const { ModelGateway } = nativeModule('ModelGateway', { '@ohos.net.http': { default: adapter } });
  const model = new ModelGateway();
  await serve({ mode: 'mock' }, async url => {
    const result = await model.ask(url, '你好');
    assert.equal(result.mode, 'mock');
    assert.equal(destroyed, 1);
    await assert.rejects(model.ask(url, ' '), /问题长度/);
    assert.equal(destroyed, 1);
    await assert.rejects(model.ask('http://evil.test/ask', 'hello'), /模型地址/);
  });
  const { ModelGateway: FailingGateway } = nativeModule('ModelGateway', { '@ohos.net.http': { default: {
    ...adapter, createHttp: () => ({ request: async () => ({ responseCode: 503, result: '' }),
      destroy: () => { destroyed++; } })
  } } });
  await assert.rejects(new FailingGateway().ask('https://relay.test/ask', 'hello'), /MODEL_HTTP_503/);
  assert.equal(destroyed, 2);
});

test('required packaged plugin handshake, exported methods and duplicate install', async () => {
  const p = page();
  const { BrowserPlatform } = nativeModule('BrowserPlatform', {});
  let installs = 0;
  const native = new BrowserPlatform({ runJavaScript: async code => {
    if (code.includes('window.__P25Install =')) installs++;
    return vm.runInContext(code, p.context);
  } }, () => {});
  p.window.P25Native.postMessage = raw => native.receive(raw);
  native.reset();
  const plugin = { name: 'platform_health', version: '1.0.0', source:
    fs.readFileSync(new URL('../entry/src/main/resources/rawfile/platform/health.js', import.meta.url), 'utf8') };
  await Promise.all([native.install(source, [plugin]), native.install(source, [plugin])]);
  assert.equal(installs, 1);
  assert.equal(native.isReady(), true);
  const info = JSON.parse(await native.describe());
  assert(info.modules.some(m => m.name === 'platform_health' && m.version === '1.0.0'));
  await assert.rejects(native.callModule('platform_health', 'not_exported', '{}'), /METHOD_NOT_EXPORTED/);
  assert.equal(JSON.parse(await native.callModule('platform_health', 'check', '{}')).available, true);
  assert.equal(native.snapshotMetrics().connections, 1);
});

test('missing required plugin fails closed rather than reporting ready', async () => {
  const p = page();
  const { BrowserPlatform } = nativeModule('BrowserPlatform', {});
  const native = new BrowserPlatform({ runJavaScript: async code => vm.runInContext(code, p.context) }, () => {});
  p.window.P25Native.postMessage = raw => native.receive(raw);
  native.reset();
  await assert.rejects(native.install(source, [{ name: 'missing', version: '1', source: ';' }]), /PLUGIN_HANDSHAKE_FAILED/);
  assert.equal(native.isReady(), false);
  await assert.rejects(native.ping(), /BRIDGE_NOT_READY/);
  assert.equal(native.snapshotMetrics().pending, 0);
});

test('cancellation reaches plugin AbortSignal and late response cannot complete a cancelled request', async () => {
  const p = page();
  const { BrowserPlatform } = nativeModule('BrowserPlatform', {});
  const native = new BrowserPlatform({ runJavaScript: async code => vm.runInContext(code, p.context) }, () => {});
  p.window.P25Native.postMessage = raw => { p.messages.push(JSON.parse(raw)); return native.receive(raw); };
  native.reset(); await native.install(source);
  let aborted = false, finish;
  p.window.P25Platform.registerModule('slow', (_method, _args, context) => new Promise(resolve => {
    finish = resolve;
    context.signal.addEventListener('abort', () => { aborted = true; });
  }));
  const request = native.callModule('slow', 'wait', '{}');
  await flush();
  const previous = p.messages.length;
  native.cancelAll();
  await assert.rejects(request, /CANCELLED/);
  finish({ shouldNotReturn: true }); await flush();
  assert.equal(aborted, true);
  assert.equal(p.messages.length, previous);
  assert.equal(native.snapshotMetrics().pending, 0);
  assert.equal(native.snapshotMetrics().cancelled, 1);
});

test('synchronous controller failure releases pending entry immediately', async () => {
  const p = page(); let fail = false;
  const { BrowserPlatform } = nativeModule('BrowserPlatform', {});
  const native = new BrowserPlatform({ runJavaScript: code => {
    if (fail) throw new Error('controller detached');
    return Promise.resolve(vm.runInContext(code, p.context));
  } }, () => {});
  p.window.P25Native.postMessage = raw => native.receive(raw);
  native.reset(); await native.install(source); fail = true;
  await assert.rejects(native.ping(), /JS_EXECUTION_FAILED/);
  assert.equal(native.snapshotMetrics().pending, 0);
  assert.equal(native.snapshotMetrics().failed, 1);
});

test('native pending limit rejects overflow and navigation clears all waits', async () => {
  const p = page();
  const { BrowserPlatform } = nativeModule('BrowserPlatform', {});
  const native = new BrowserPlatform({ runJavaScript: async code => vm.runInContext(code, p.context) }, () => {});
  p.window.P25Native.postMessage = raw => native.receive(raw);
  native.reset(); await native.install(source);
  p.window.P25Platform.registerModule('slow', () => new Promise(() => {}));
  const requests = Array.from({ length: 16 }, () => native.callModule('slow','wait','{}').catch(e => e));
  await assert.rejects(native.ping(), /TOO_MANY_REQUESTS/);
  native.reset();
  const results = await Promise.all(requests);
  assert(results.every(e => e.message === 'PAGE_CHANGED'));
  assert.equal(native.snapshotMetrics().pending, 0);
});

test('native navigation and engine caller URL policy rejects credentials and cross-frame callers', () => {
  const policy = nativeModule('NavigationPolicy', { '@ohos.url': { default: { URL } } });
  assert.equal(policy.normalizePage(' example.com/path '), 'https://example.com/path');
  assert.equal(policy.isAllowedPage('resource://rawfile/observer_fixture.html'), true);
  assert.throws(() => policy.normalizePage('resource://rawfile/observer_fixture.html'), /PAGE_URL_NOT_ALLOWED/);
  for (const bad of ['http://example.com','file:///etc/passwd','javascript:alert(1)',
    'https://user:password@example.com','resource://rawfile/untrusted.html']) {
    assert.equal(policy.isAllowedPage(bad), false, bad);
  }
  assert.equal(policy.matchesCaller('https://example.com/a#x','https://example.com/a'), true);
  assert.equal(policy.matchesCaller('https://frame.test/a','https://example.com/a'), false);
  assert.equal(policy.matchesCaller('https://example.com/iframe','https://example.com/a'), false);
  assert.equal(policy.matchesCaller('','https://example.com/a'), false);
  assert.equal(policy.isAllowedPage('http://127.0.0.1:8788/ok'), false);
  assert.equal(policy.isAllowedPage('http://127.0.0.1:8788/ok', true), true);
  assert.equal(policy.isAllowedPage('http://127.0.0.1:8788/unknown', true), false);
  assert.equal(policy.isAllowedPage('http://127.0.0.1:8787/ok', true), false);
  assert.equal(policy.isAllowedPage('http://localhost:8788/ok', true), false);
});

test('native exposed bridge checks caller, message size and rate before forwarding', () => {
  const { NativeBridge } = nativeModule('NativeBridge', {});
  let allowed = false, count = 0;
  const bridge = new NativeBridge(() => { count++; return 'OK'; }, () => allowed);
  assert.equal(bridge.postMessage('{}'), 'REJECTED_CALLER');
  allowed = true;
  assert.equal(bridge.postMessage('x'.repeat(65537)), 'REJECTED_SIZE');
  for (let i=0;i<64;i++) assert.equal(bridge.postMessage('{}'), 'OK');
  assert.equal(bridge.postMessage('{}'), 'REJECTED_RATE');
  assert.equal(count, 64);
});

test('native model cancellation destroys active request and rejects concurrent work', async () => {
  let rejectPending, destroyed = 0;
  const adapter = { RequestMethod: { POST: 'POST' }, HttpDataType: { STRING: 'STRING' },
    createHttp: () => ({ request: () => new Promise((_resolve,reject) => { rejectPending = reject; }),
      destroy: () => { destroyed++; rejectPending(new Error('HTTP_CANCELLED')); } }) };
  const { ModelGateway } = nativeModule('ModelGateway', { '@ohos.net.http': { default: adapter } });
  const model = new ModelGateway();
  const pending = model.ask('https://relay.test/ask', 'hello');
  await assert.rejects(model.ask('https://relay.test/ask', 'second'), /MODEL_BUSY/);
  const rejected = assert.rejects(pending, /HTTP_CANCELLED/);
  model.cancel(); await rejected;
  model.cancel();
  assert.equal(destroyed, 1);
});
