import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const observerSource = fs.readFileSync(new URL('../entry/src/main/resources/rawfile/modules/observer.js', import.meta.url), 'utf8');
const bootstrapSource = fs.readFileSync(new URL('../entry/src/main/resources/rawfile/platform/bootstrap.js', import.meta.url), 'utf8');
const defaultUrl = 'https://example.test/';
const jsonClone = (value) => JSON.parse(JSON.stringify(value));
function fnv1a32(value) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

class FakeText {
  constructor(text, parent = null) {
    this.nodeType = 3;
    this.nodeValue = text;
    this.parentElement = parent;
  }
  get textContent() { return this.nodeValue; }
}

class FakeElement {
  constructor(tag, options = {}) {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.attributes = new Map();
    this.childNodes = [];
    this.parentElement = null;
    this.style = {
      display: 'inline-block', visibility: 'visible', opacity: '1',
      pointerEvents: 'auto', overflow: 'visible', position: 'static',
      width: '', height: '', clip: '', clipPath: '',
      ...(options.style || {})
    };
    this.rect = options.rect || { left: 0, top: 0, right: 100, bottom: 30, width: 100, height: 30 };
    this.clientRects = options.clientRects;
    this.id = options.id || '';
    this.value = options.value || '';
    this.checked = options.checked === true;
    this.disabled = options.disabled === true;
    this.readOnly = options.readOnly === true;
    this.inert = options.inert === true;
    this.selectedIndex = Number.isFinite(options.selectedIndex) ? options.selectedIndex : -1;
    this.scrollHeight = options.scrollHeight || 0;
    this.clientHeight = options.clientHeight || 0;
    this.scrollWidth = options.scrollWidth || 0;
    this.clientWidth = options.clientWidth || 0;
    this.tabIndex = options.tabIndex;
    this.innerText = options.innerText;
    this.labels = options.labels;
    this._text = '';
    for (const [name, value] of Object.entries(options.attrs || {})) { this.setAttribute(name, value); }
    if (options.text) { this.appendChild(new FakeText(options.text)); }
    for (const child of options.children || []) { this.appendChild(child); }
  }
  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  get textContent() { return this._text + this.childNodes.map((node) => node.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.childNodes = []; }
  appendChild(node) {
    if (node.parentElement) { node.parentElement.removeChild(node); }
    node.parentElement = this;
    this.childNodes.push(node);
    return node;
  }
  append(...nodes) { for (const node of nodes) { this.appendChild(node); } }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) { this.childNodes.splice(index, 1); node.parentElement = null; }
    return node;
  }
  contains(node) {
    for (let current = node; current; current = current.parentElement) {
      if (current === this) { return true; }
    }
    return false;
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  getBoundingClientRect() { return this.rect; }
  getClientRects() { return this.clientRects || [this.rect]; }
}

class FakeDocument {
  constructor(title = '测试页面') {
    this.title = title;
    this.documentElement = new FakeElement('html', {
      rect: { left: 0, top: 0, right: 1024, bottom: 768, width: 1024, height: 768 }
    });
    this.body = new FakeElement('body', {
      rect: { left: 0, top: 0, right: 1024, bottom: 768, width: 1024, height: 768 },
      style: { display: 'block' }
    });
    this.documentElement.appendChild(this.body);
  }
  allElements() {
    const result = [];
    const walk = (node) => {
      if (node.nodeType === 1) { result.push(node); }
      for (const child of node.childNodes || []) { walk(child); }
    };
    walk(this.documentElement);
    return result;
  }
  getElementById(id) { return this.allElements().find((element) => element.id === id || element.getAttribute('id') === id) || null; }
  querySelectorAll(selector) {
    if (selector === '*') { return this.allElements(); }
    const tag = selector.toLowerCase();
    return this.allElements().filter((element) => element.tagName.toLowerCase() === tag);
  }
  createTreeWalker(root) {
    const nodes = [];
    const walk = (node) => {
      if (node.nodeType === 1) { nodes.push(node); }
      for (const child of node.childNodes || []) { walk(child); }
    };
    walk(root);
    let index = -1;
    return { nextNode() { index++; return nodes[index] || null; } };
  }
  elementFromPoint(x, y) {
    const elements = this.allElements();
    for (let i = elements.length - 1; i >= 0; i--) {
      const element = elements[i];
      const style = element.style;
      const rect = element.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
          style.pointerEvents === 'none' || rect.width <= 0 || rect.height <= 0) { continue; }
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) { return element; }
    }
    return null;
  }
}

function rect(x, y, width, height) {
  return { left: x, top: y, right: x + width, bottom: y + height, width, height };
}

function createHarness(options = {}) {
  const document = new FakeDocument(options.title || '测试页面');
  for (const child of options.children || []) { document.body.appendChild(child); }
  const sandbox = {
    document,
    location: { href: options.url || defaultUrl },
    URL,
    console,
    AbortController,
    innerWidth: 1024,
    innerHeight: 768,
    getComputedStyle: (element) => element.style
  };
  sandbox.window = sandbox;
  sandbox.history = {
    pushState(_state, _title, url) { sandbox.location.href = new URL(url, sandbox.location.href).href; },
    replaceState(_state, _title, url) { sandbox.location.href = new URL(url, sandbox.location.href).href; }
  };
  let registered;
  sandbox.P25Platform = {
    registerModule(name, handler, manifest) { registered = { name, handler, manifest }; }
  };
  vm.createContext(sandbox);
  vm.runInContext(observerSource, sandbox, { filename: 'observer.js' });
  const page = { session: 'session-1', url: options.url || defaultUrl, title: options.title || '测试页面' };
  const call = (patch = {}, contextPatch = {}) => registered.handler('snapshot', { ...page, ...patch }, {
    session: page.session,
    requestId: 'a-1',
    signal: new AbortController().signal,
    ...contextPatch
  });
  return { document, sandbox, registered, page, call };
}

function createIntegrationHarness(children = []) {
  const document = new FakeDocument('联调页面');
  for (const child of children) { document.body.appendChild(child); }
  const messages = [];
  let listener;
  const sandbox = {
    document,
    location: { href: defaultUrl },
    URL,
    console,
    AbortController,
    innerWidth: 1024,
    innerHeight: 768,
    getComputedStyle: (element) => element.style,
    addEventListener() {},
    dispatchEvent() {},
    CustomEvent: class CustomEvent { constructor(type) { this.type = type; } },
    P25Native: {
      postMessage(raw) {
        const message = JSON.parse(raw);
        messages.push(message);
        if (listener) { listener(message); }
        return 'OK';
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.top = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(bootstrapSource, sandbox, { filename: 'bootstrap.js' });
  sandbox.__P25Install('session-1');
  vm.runInContext(observerSource, sandbox, { filename: 'observer.js' });
  const rpc = (type, payload, id = 'a-1') => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { listener = undefined; reject(new Error('RPC_TIMEOUT')); }, 1000);
    listener = (message) => {
      if (message.type === 'bridge.result' && message.id === id) {
        clearTimeout(timer);
        listener = undefined;
        resolve(message);
      }
    };
    const accepted = sandbox.P25Platform.receive(JSON.stringify({
      version: 1, session: 'session-1', id, type, payload, ok: true, error: ''
    }));
    assert.equal(accepted, 'ACCEPTED');
  });
  return { document, sandbox, messages, rpc };
}

function names(snapshot) { return snapshot.elements.map((element) => element.name); }

test('observer registers v1 and maps native controls to one normalized operation', () => {
  const children = [
    new FakeElement('button', { text: '保存', rect: rect(0, 0, 100, 30) }),
    new FakeElement('input', { attrs: { type: 'submit', value: '提交' }, rect: rect(110, 0, 100, 30) }),
    new FakeElement('input', { attrs: { id: 'name' }, value: 'secret-value', rect: rect(220, 0, 100, 30) }),
    new FakeElement('textarea', { attrs: { id: 'note' }, rect: rect(330, 0, 100, 30) }),
    new FakeElement('select', { attrs: { id: 'city' }, rect: rect(440, 0, 100, 30) }),
    new FakeElement('input', { attrs: { type: 'checkbox' }, checked: true, rect: rect(550, 0, 100, 30) }),
    new FakeElement('input', { attrs: { type: 'radio' }, rect: rect(660, 0, 100, 30) }),
    new FakeElement('div', { attrs: { contenteditable: 'true', role: 'textbox' }, rect: rect(770, 0, 100, 30) }),
    new FakeElement('a', { attrs: { href: '/next' }, text: '下一页', rect: rect(0, 40, 100, 30) }),
    new FakeElement('div', { attrs: { role: 'switch' }, rect: rect(110, 40, 100, 30) }),
    new FakeElement('div', { attrs: { role: 'scrollbar' }, rect: rect(220, 40, 100, 30) })
  ];
  const h = createHarness({ children });
  assert.equal(h.registered.name, 'observer');
  assert.deepEqual(jsonClone(h.registered.manifest), { version: '1.2.0', methods: ['snapshot'] });
  const snapshot = h.call();
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.pageSession, 'session-1');
  assert.equal(snapshot.url, defaultUrl);
  assert.equal(snapshot.elements.length, children.length);
  assert.deepEqual(jsonClone(snapshot.elements.map((element) => element.operations[0])), [
    'click', 'click', 'fill', 'fill', 'select', 'check', 'check', 'fill', 'click', 'check', 'scroll'
  ]);
  assert.ok(snapshot.elements.every((element) => /^p25-[0-9a-f]{8}-[0-9]{6}$/.test(element.id)));
  assert.equal(new Set(snapshot.elements.map((element) => element.id)).size, children.length);
  assert.match(snapshot.summary, /^title: /);
  assert.match(snapshot.summary, /counts: click=3 fill=3 select=1 check=3 scroll=1/);
});

test('role precedence, input variants, comboboxes and scroll containers are normalized', () => {
  const children = [
    new FakeElement('input', { attrs: { type: 'button' }, value: 'Button', rect: rect(0, 0, 100, 30) }),
    new FakeElement('input', { attrs: { type: 'reset' }, value: 'Reset', rect: rect(110, 0, 100, 30) }),
    new FakeElement('input', { attrs: { type: 'text', role: 'button', 'aria-label': 'ARIA button' }, rect: rect(220, 0, 100, 30) }),
    new FakeElement('div', { attrs: { role: 'combobox', contenteditable: 'true', 'aria-label': '编辑 combobox' }, rect: rect(330, 0, 100, 30) }),
    new FakeElement('div', { attrs: { role: 'combobox', 'aria-readonly': 'true', 'aria-label': '选择 combobox' }, rect: rect(440, 0, 100, 30) }),
    new FakeElement('div', { attrs: { role: 'listbox', 'aria-label': '列表' }, rect: rect(550, 0, 100, 30) }),
    new FakeElement('div', { attrs: { role: 'textbox', 'aria-label': '角色文本框' }, rect: rect(660, 0, 100, 30) }),
    new FakeElement('div', { attrs: { tabindex: '0', 'aria-label': '滚动区' }, scrollHeight: 200, clientHeight: 50, rect: rect(770, 0, 100, 30) }),
    new FakeElement('input', { attrs: { type: 'image', alt: '图片按钮' }, rect: rect(0, 40, 100, 30) }),
    new FakeElement('button', { attrs: { role: 'menuitem' }, text: '未知角色', rect: rect(110, 40, 100, 30) })
  ];
  const textTypes = ['text', 'search', 'email', 'url', 'tel', 'number', 'date', 'time', 'datetime-local', 'month', 'week'];
  textTypes.forEach((type, index) => children.push(new FakeElement('input', {
    attrs: { type, 'aria-label': `text-${type}` }, rect: rect((index % 6) * 110, 80 + Math.floor(index / 6) * 40, 100, 30)
  })));
  const h = createHarness({ children });
  const snapshot = h.call();
  const byName = new Map(snapshot.elements.map((element) => [element.name, element]));
  assert.equal(byName.get('Button')?.operations[0], 'click', JSON.stringify(snapshot));
  assert.equal(byName.get('Reset').operations[0], 'click');
  assert.equal(byName.get('ARIA button').role, 'button');
  assert.equal(byName.get('ARIA button').operations[0], 'click');
  assert.equal(byName.get('编辑 combobox').operations[0], 'fill');
  assert.equal(byName.get('选择 combobox').operations[0], 'select');
  assert.equal(byName.get('列表').operations[0], 'select');
  assert.equal(byName.get('角色文本框').operations[0], 'fill');
  assert.equal(byName.get('滚动区').operations[0], 'scroll');
  assert.equal(byName.get('图片按钮')?.operations[0], 'click');
  assert.equal(byName.get('图片按钮').role, 'button');
  assert.equal(byName.get('未知角色')?.role, 'menuitem');
  assert.equal(byName.get('未知角色').operations[0], 'click');
  for (const type of textTypes) { assert.equal(byName.get(`text-${type}`).operations[0], 'fill'); }
});

test('accessible names follow priority and ordinary input values never enter output', () => {
  const label = new FakeElement('label', { attrs: { for: 'name' }, text: '姓名' });
  const input = new FakeElement('input', {
    attrs: { id: 'name', placeholder: '占位', title: '标题' }, value: 'do-not-leak', rect: rect(0, 0, 100, 30)
  });
  const labelled = new FakeElement('span', { attrs: { id: 'labelled' }, text: 'aria 名称', rect: rect(500, 0, 100, 30) });
  const button = new FakeElement('button', {
    attrs: { 'aria-labelledby': 'labelled', 'aria-label': 'aria-label' }, text: '正文', rect: rect(110, 0, 100, 30)
  });
  const h = createHarness({ children: [label, input, labelled, button] });
  const snapshot = h.call();
  assert.equal(snapshot.elements.find((element) => element.name === '姓名')?.operations[0], 'fill', JSON.stringify(snapshot));
  assert.ok(names(snapshot).includes('aria 名称'));
  assert.ok(!JSON.stringify(snapshot).includes('do-not-leak'));
  assert.ok(!JSON.stringify(snapshot).includes('占位'));
});

test('visibility filters respect CSS override and viewport clipping', () => {
  const visible = new FakeElement('button', { text: '可见', rect: rect(0, 0, 100, 30) });
  const hiddenParent = new FakeElement('div', {
    style: { visibility: 'hidden' }, rect: rect(110, 0, 200, 60),
    children: [new FakeElement('button', { text: '恢复可见', style: { visibility: 'visible' }, rect: rect(110, 0, 100, 30) })]
  });
  const hidden = new FakeElement('button', { text: '隐藏', style: { visibility: 'hidden' }, rect: rect(320, 0, 100, 30) });
  const transparent = new FakeElement('button', { text: '透明', style: { opacity: '0' }, rect: rect(430, 0, 100, 30) });
  const offscreen = new FakeElement('button', { text: '屏外', rect: rect(2000, 0, 100, 30) });
  const zero = new FakeElement('button', { text: '零尺寸', rect: rect(0, 40, 0, 0) });
  const srOnly = new FakeElement('button', {
    text: ' SR ', style: { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0,0,0,0)' },
    rect: rect(540, 0, 1, 1)
  });
  const srOnlyParent = new FakeElement('div', {
    style: { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0,0,0,0)' },
    rect: rect(560, 0, 1, 1), children: [new FakeElement('button', { text: '祖先裁剪', rect: rect(560, 0, 1, 1) })]
  });
  const h = createHarness({ children: [visible, hiddenParent, hidden, transparent, offscreen, zero, srOnly, srOnlyParent] });
  const snapshot = h.call();
  assert.deepEqual(jsonClone(names(snapshot).sort()), ['恢复可见', '可见'].sort());
  for (const banned of ['隐藏', '透明', '屏外', '零尺寸', ' SR ', '祖先裁剪']) { assert.ok(!snapshot.summary.includes(banned)); }
});

test('disabled, inert, readonly and pointer-events controls are excluded', () => {
  const disabled = new FakeElement('button', { text: 'disabled', disabled: true, rect: rect(0, 0, 100, 30) });
  const ariaDisabled = new FakeElement('button', { text: 'aria', attrs: { 'aria-disabled': 'true' }, rect: rect(110, 0, 100, 30) });
  const inert = new FakeElement('div', {
    attrs: { inert: '' }, rect: rect(220, 0, 200, 60),
    children: [new FakeElement('button', { text: 'inert', rect: rect(220, 0, 100, 30) })]
  });
  const readonly = new FakeElement('input', { attrs: { readonly: '' }, value: 'x', rect: rect(430, 0, 100, 30) });
  const noPointer = new FakeElement('button', { text: 'no-pointer', style: { pointerEvents: 'none' }, rect: rect(540, 0, 100, 30) });
  const h = createHarness({ children: [disabled, ariaDisabled, inert, readonly, noPointer] });
  const snapshot = h.call();
  assert.deepEqual(jsonClone(snapshot.elements), []);
  for (const banned of ['disabled', 'aria', 'inert', 'no-pointer']) { assert.ok(!snapshot.summary.includes(banned)); }
});

test('disabled fieldset only exempts controls in its first direct legend', () => {
  const allowed = new FakeElement('button', { text: 'legend 内', rect: rect(0, 0, 100, 30) });
  const blocked = new FakeElement('button', { text: 'fieldset 内', rect: rect(220, 0, 100, 30) });
  const nestedLegend = new FakeElement('legend', {
    rect: rect(110, 0, 100, 30), children: [new FakeElement('button', { text: '嵌套 legend', rect: rect(110, 0, 100, 30) })]
  });
  const secondLegend = new FakeElement('legend', {
    rect: rect(330, 0, 100, 30), children: [new FakeElement('button', { text: '第二个 legend', rect: rect(330, 0, 100, 30) })]
  });
  const firstLegend = new FakeElement('legend', { rect: rect(0, 0, 400, 30), children: [allowed, nestedLegend] });
  const fieldset = new FakeElement('fieldset', {
    disabled: true, rect: rect(0, 0, 440, 100), children: [firstLegend, blocked, secondLegend]
  });
  const h = createHarness({ children: [fieldset] });
  assert.deepEqual(jsonClone(names(h.call())), ['legend 内']);
});

test('overflow clipping and coordinate-based occlusion are enforced', () => {
  const inside = new FakeElement('button', { text: '部分可见', rect: rect(40, 40, 100, 30) });
  const outside = new FakeElement('button', { text: '裁剪屏外', rect: rect(100, 100, 100, 30) });
  const clip = new FakeElement('div', {
    style: { overflow: 'hidden' }, rect: rect(0, 0, 50, 50), children: [inside, outside]
  });
  const covered = new FakeElement('button', { text: '全遮挡', rect: rect(200, 0, 100, 30) });
  const fullOverlay = new FakeElement('div', { style: { background: 'black' }, rect: rect(200, 0, 100, 30) });
  const partial = new FakeElement('button', { text: '部分遮挡', rect: rect(320, 0, 100, 30) });
  const partialOverlay = new FakeElement('div', { rect: rect(350, 0, 20, 30) });
  const through = new FakeElement('button', { text: '穿透遮罩', rect: rect(440, 0, 100, 30) });
  const pointerOverlay = new FakeElement('div', { style: { pointerEvents: 'none' }, rect: rect(440, 0, 100, 30) });
  const h = createHarness({ children: [clip, covered, fullOverlay, partial, partialOverlay, through, pointerOverlay] });
  const snapshot = h.call();
  assert.deepEqual(jsonClone(names(snapshot).sort()), ['部分可见', '部分遮挡', '穿透遮罩'].sort());
  assert.ok(!snapshot.summary.includes('全遮挡'));
  assert.ok(!snapshot.summary.includes('裁剪屏外'));
});

test('sensitive controls and labels are excluded while payment buttons remain', () => {
  const passwordLabel = new FakeElement('label', { attrs: { for: 'password' }, text: '密码 secret-label' });
  const password = new FakeElement('input', { attrs: { id: 'password', type: 'password' }, value: 'secret-value', rect: rect(0, 0, 100, 30) });
  const otp = new FakeElement('input', { attrs: { name: 'otp' }, value: '123456', rect: rect(110, 0, 100, 30) });
  const card = new FakeElement('input', { attrs: { autocomplete: 'cc-number' }, value: '4111111111111111', rect: rect(220, 0, 100, 30) });
  const hidden = new FakeElement('input', { attrs: { type: 'hidden' }, value: 'hidden-secret', rect: rect(330, 0, 100, 30) });
  const cardLabel = new FakeElement('label', { attrs: { for: 'card-by-label' }, text: '银行卡号' });
  const cardByLabel = new FakeElement('input', { attrs: { id: 'card-by-label' }, value: 'card-by-label-secret', rect: rect(550, 0, 100, 30) });
  const sectionCard = new FakeElement('input', { attrs: { autocomplete: 'section-cc cc-number' }, value: 'section-card-secret', rect: rect(660, 0, 100, 30) });
  const editable = new FakeElement('div', { attrs: { contenteditable: 'true', 'aria-label': '备注' }, text: 'editable-secret', rect: rect(770, 0, 100, 30) });
  const pay = new FakeElement('button', { text: '去付款', rect: rect(440, 0, 100, 30) });
  const h = createHarness({ children: [passwordLabel, password, otp, card, hidden, cardLabel, cardByLabel, sectionCard, editable, pay] });
  const snapshot = h.call();
  assert.deepEqual(jsonClone(names(snapshot)), ['备注', '去付款']);
  assert.ok(!JSON.stringify(snapshot).includes('secret-value'));
  assert.ok(!JSON.stringify(snapshot).includes('123456'));
  assert.ok(!JSON.stringify(snapshot).includes('4111111111111111'));
  assert.ok(!JSON.stringify(snapshot).includes('card-by-label-secret'));
  assert.ok(!JSON.stringify(snapshot).includes('section-card-secret'));
  assert.ok(!snapshot.summary.includes('secret-label'));
  assert.ok(!snapshot.summary.includes('银行卡号'));
  assert.ok(!snapshot.summary.includes('editable-secret'));
});

test('data-p25-id is stable while continuously included and is not reused after exclusion', () => {
  const button = new FakeElement('button', { text: '稳定', rect: rect(0, 0, 100, 30) });
  const h = createHarness({ children: [button] });
  const first = h.call();
  const id = first.elements[0].id;
  assert.equal(button.getAttribute('data-p25-id'), id);
  assert.equal(h.call().elements[0].id, id);
  button.style.display = 'none';
  assert.deepEqual(jsonClone(h.call().elements), []);
  assert.equal(button.getAttribute('data-p25-id'), null);
  button.style.display = 'inline-block';
  const third = h.call();
  assert.notEqual(third.elements[0].id, id);
  assert.match(third.elements[0].id, /^p25-[0-9a-f]{8}-[0-9]{6}$/);
});

test('revision is deterministic and changes with non-sensitive element state', () => {
  const checkbox = new FakeElement('input', { attrs: { type: 'checkbox' }, checked: false, rect: rect(0, 0, 100, 30) });
  const h = createHarness({ children: [checkbox] });
  const first = h.call();
  assert.match(first.revision, /^rev-[0-9a-f]{8}$/);
  const element = first.elements[0];
  const canonical = [element.id, element.role, element.name, element.operations.join(','),
    'false', '-1', '', '', '', '0'].join('|');
  assert.equal(first.revision, `rev-${fnv1a32(canonical)}`);
  assert.equal(h.call().revision, first.revision);
  checkbox.checked = true;
  assert.notEqual(h.call().revision, first.revision);
});

test('summary uses five structured lines and escapes target delimiters', () => {
  const button = new FakeElement('button', { text: '加入|购物车\n测试', rect: rect(0, 0, 100, 30) });
  const h = createHarness({ children: [button], title: '结构化页面' });
  const snapshot = h.call();
  const lines = snapshot.summary.split('\n');
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^title: 结构化页面$/);
  assert.match(lines[1], /^text: /);
  assert.match(lines[2], /^counts: /);
  assert.match(lines[3], /^targets: /);
  assert.ok(lines[3].includes('加入\\|购物车 测试'));
  assert.match(lines[4], /^limits: .*truncated=false/);
  assert.ok(snapshot.summary.length < 6000);
});

test('summary line budgets mark truncation and cap target names at 80 characters', () => {
  const button = new FakeElement('button', { text: '名'.repeat(100), rect: rect(0, 0, 100, 30) });
  const body = new FakeElement('div', { text: '文'.repeat(2000), rect: rect(110, 0, 100, 30) });
  const h = createHarness({ children: [button, body], title: '标'.repeat(200) });
  const snapshot = h.call();
  const lines = snapshot.summary.split('\n');
  assert.match(lines[4], /truncated=true/);
  assert.ok(lines[0].length <= 'title: '.length + 160);
  assert.ok(lines[1].length <= 'text: '.length + 1800);
  const targetName = lines[3].slice('targets: '.length).split('|')[0];
  assert.ok(targetName.length <= 80);
});

test('summary marks target-list truncation after twenty elements', () => {
  const children = Array.from({ length: 25 }, (_, index) => new FakeElement('button', {
    text: `按钮${index}`, rect: rect((index % 5) * 110, Math.floor(index / 5) * 40, 100, 30)
  }));
  const h = createHarness({ children });
  const snapshot = h.call();
  assert.equal(snapshot.elements.length, 25);
  assert.match(snapshot.summary, /truncated=true/);
  assert.equal(snapshot.summary.split('\n')[3].split('; ').length, 20);
});

test('SPA URL changes and session mismatches fail closed', () => {
  const h = createHarness({ children: [new FakeElement('button', { text: '按钮', rect: rect(0, 0, 100, 30) })] });
  h.sandbox.history.pushState({}, '', '/next');
  assert.throws(() => h.call(), /PAGE_URL_CHANGED/);
  h.sandbox.location.href = defaultUrl;
  h.sandbox.history.replaceState({}, '', '/replaced');
  assert.throws(() => h.call(), /PAGE_URL_CHANGED/);
  h.sandbox.location.href = `${defaultUrl}#route`;
  assert.throws(() => h.call(), /PAGE_URL_CHANGED/);
  h.sandbox.location.href = defaultUrl;
  assert.throws(() => h.call({}, { session: 'other' }), /PAGE_CHANGED/);
  assert.throws(() => h.call({ url: 'not a url' }), /BAD_OBSERVER_INPUT/);
});

test('cancelled observer calls do not return a snapshot', () => {
  const h = createHarness({ children: [new FakeElement('button', { text: '按钮', rect: rect(0, 0, 100, 30) })] });
  const controller = new AbortController();
  controller.abort();
  assert.throws(() => h.call({}, { signal: controller.signal }), /CANCELLED/);
});

test('outer bridge envelope is deterministically truncated below 65536 JS characters', () => {
  const children = [];
  for (let i = 0; i < 120; i++) {
    children.push(new FakeElement('button', {
      text: '"'.repeat(100), rect: rect((i % 12) * 80, Math.floor(i / 12) * 30, 70, 25)
    }));
  }
  children.push(new FakeElement('div', { text: '\\'.repeat(1800), rect: rect(0, 400, 100, 20) }));
  const h = createHarness({ children });
  const snapshot = h.call();
  const envelope = {
    version: 1, session: 'session-1', id: 'a-1', type: 'bridge.result',
    payload: JSON.stringify(snapshot), ok: true, error: ''
  };
  assert.ok(JSON.stringify(envelope).length <= 65536);
  assert.ok(snapshot.elements.length < 120);
  assert.match(snapshot.summary, /truncated=true/);
});

test('real bootstrap and observer register, describe and execute module.call', async () => {
  const button = new FakeElement('button', { text: '联调按钮', rect: rect(0, 0, 100, 30) });
  const h = createIntegrationHarness([button]);
  const described = await h.rpc('platform.describe', '{}', 'a-describe');
  assert.equal(described.ok, true);
  const manifest = JSON.parse(described.payload);
  assert.deepEqual(manifest.modules, [{ name: 'observer', version: '1.2.0', methods: ['snapshot'] }]);
  const args = JSON.stringify({ session: 'session-1', url: defaultUrl, title: '联调页面' });
  const called = await h.rpc('module.call', JSON.stringify({ module: 'observer', method: 'snapshot', args }), 'a-call');
  assert.equal(called.ok, true);
  const snapshot = JSON.parse(called.payload);
  assert.equal(snapshot.pageSession, 'session-1');
  assert.deepEqual(names(snapshot), ['联调按钮']);
});

test('bootstrap cancellation suppresses a late observer result', async () => {
  const h = createIntegrationHarness([new FakeElement('button', { text: '取消', rect: rect(0, 0, 100, 30) })]);
  const args = JSON.stringify({ session: 'session-1', url: defaultUrl, title: '取消页面' });
  h.sandbox.P25Platform.receive(JSON.stringify({
    version: 1, session: 'session-1', id: 'a-cancel', type: 'module.call',
    payload: JSON.stringify({ module: 'observer', method: 'snapshot', args }), ok: true, error: ''
  }));
  h.sandbox.P25Platform.receive(JSON.stringify({
    version: 1, session: 'session-1', id: 'c-cancel', type: 'platform.cancel',
    payload: 'a-cancel', ok: true, error: ''
  }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.messages.some((message) => message.type === 'bridge.result' && message.id === 'a-cancel'), false);
});

test('bootstrap observer result respects the outer envelope limit', async () => {
  const children = [];
  for (let i = 0; i < 120; i++) {
    children.push(new FakeElement('button', {
      text: '"'.repeat(100), rect: rect((i % 12) * 80, Math.floor(i / 12) * 30, 70, 25)
    }));
  }
  const h = createIntegrationHarness(children);
  const args = JSON.stringify({ session: 'session-1', url: defaultUrl, title: '信封页面' });
  const called = await h.rpc('module.call', JSON.stringify({ module: 'observer', method: 'snapshot', args }), 'a-large');
  assert.equal(called.ok, true);
  assert.ok(JSON.stringify(called).length <= 65536);
  const snapshot = JSON.parse(called.payload);
  assert.ok(snapshot.elements.length < 120);
  assert.match(snapshot.summary, /truncated=true/);
});

test('pages reaching MAX_ELEMENTS still preserve visible body text in summary', () => {
  const children = Array.from({ length: 125 }, (_, index) => new FakeElement('button', {
    text: `商品${index}`, rect: rect((index % 10) * 90, Math.floor(index / 10) * 35, 80, 28)
  }));
  children.push(new FakeElement('p', { text: '商品详情正文保留', rect: rect(0, 500, 300, 30) }));
  const h = createHarness({ children, title: '大列表页面' });
  const snapshot = h.call();
  const lines = snapshot.summary.split('\n');
  assert.equal(snapshot.elements.length, 120);
  assert.match(lines[1], /^text: .*商品详情正文保留/);
  assert.match(lines[4], /truncated=true/);
});

test('observer_fixture.html visible labels do not collide with excluded button names', () => {
  const html = fs.readFileSync(new URL('../entry/src/main/resources/rawfile/observer_fixture.html', import.meta.url), 'utf8');
  const labels = [...html.matchAll(/<span class="label">([^<]+)<\/span>/g)].map((match) => match[1].trim());
  for (const excludedName of ['禁用按钮', '透明按钮', '屏外按钮', '遮挡按钮', '隐藏按钮']) {
    assert.equal(labels.includes(excludedName), false, `Visible label collides with excluded button: ${excludedName}`);
  }
});

test('phase 5 improvements: role extensions and hidden inputs with visible labels', () => {
  const label1 = new FakeElement('label', { rect: rect(660, 0, 100, 30) });
  const input1 = new FakeElement('input', {
    attrs: { type: 'checkbox', id: 'c1' },
    style: { opacity: '0', position: 'absolute', width: '1px', height: '1px' },
    rect: rect(660, 0, 1, 1)
  });
  const span1 = new FakeElement('span', { text: '同意协议', rect: rect(661, 0, 99, 30) });
  label1.appendChild(input1);
  label1.appendChild(span1);

  const label2 = new FakeElement('label', { rect: rect(770, 0, 100, 30) });
  const input2 = new FakeElement('input', {
    attrs: { type: 'radio', id: 'r1' },
    style: { opacity: '0', position: 'absolute', width: '1px', height: '1px' },
    rect: rect(770, 0, 1, 1)
  });
  const span2 = new FakeElement('span', { text: '快递', rect: rect(771, 0, 99, 30) });
  label2.appendChild(input2);
  label2.appendChild(span2);

  const children = [
    new FakeElement('div', { attrs: { role: 'menuitem', tabindex: '0' }, text: '菜单项', rect: rect(0, 0, 100, 30) }),
    new FakeElement('div', { attrs: { role: 'option', tabindex: '0' }, text: '规格-红', rect: rect(110, 0, 100, 30) }),
    new FakeElement('div', { attrs: { role: 'option', tabindex: '0' }, text: '规格-蓝', rect: rect(220, 0, 100, 30) }),
    new FakeElement('input', { attrs: { type: 'search', role: 'searchbox', 'aria-label': '站内搜索' }, rect: rect(330, 0, 100, 30) }),
    new FakeElement('div', { attrs: { role: 'spinbutton', contenteditable: '', 'aria-label': '购买数量' }, rect: rect(440, 0, 100, 30) }),
    new FakeElement('input', { attrs: { type: 'image', alt: '图片提交' }, rect: rect(550, 0, 100, 30) }),
    label1,
    label2,
    new FakeElement('div', {
      attrs: { 'aria-label': '商品列表滚动区' }, style: { overflow: 'auto' },
      rect: rect(0, 40, 100, 60), clientWidth: 100, clientHeight: 60, scrollHeight: 200,
      children: [new FakeElement('div', { text: '内容很长', rect: rect(0, 40, 100, 200) })]
    }),
    new FakeElement('div', { style: { display: 'none' }, attrs: { role: 'button' }, text: '隐藏项不应出现', rect: rect(0, 100, 100, 30) }),
    new FakeElement('button', { text: '禁用项不应出现', disabled: true, rect: rect(0, 130, 100, 30) })
  ];
  const h = createHarness({ children });
  const snapshot = h.call();
  const found = names(snapshot);
  const byName = new Map(snapshot.elements.map((e) => [e.name, e]));
  assert.ok(byName.has('菜单项'), JSON.stringify(snapshot.elements.map((e) => `${e.name}|${e.role}`)));
  assert.equal(byName.get('菜单项').role, 'menuitem');
  assert.equal(byName.get('菜单项').operations[0], 'click');
  assert.ok(byName.has('规格-红'));
  assert.ok(byName.has('规格-蓝'));
  assert.equal(byName.get('规格-红').role, 'option');
  assert.equal(byName.get('站内搜索').role, 'searchbox');
  assert.equal(byName.get('站内搜索').operations[0], 'fill');
  assert.equal(byName.get('购买数量').role, 'spinbutton');
  assert.equal(byName.get('购买数量').operations[0], 'fill');
  assert.equal(byName.get('图片提交').role, 'button');
  assert.equal(byName.get('图片提交').operations[0], 'click');
  assert.ok(byName.has('同意协议'));
  assert.equal(byName.get('同意协议').role, 'checkbox');
  assert.equal(byName.get('同意协议').operations[0], 'check');
  assert.ok(byName.has('快递'));
  assert.equal(byName.get('快递').role, 'radio');
  assert.equal(byName.get('快递').operations[0], 'check');
  assert.equal(byName.get('商品列表滚动区')?.operations[0], 'scroll');
  assert.ok(!found.includes('隐藏项不应出现'));
  assert.ok(!found.includes('禁用项不应出现'));
});

test('empty contenteditable, page scroller and viewport limits are reported', () => {
  const h = createHarness({
    children: [
      new FakeElement('div', { attrs: { contenteditable: '', 'aria-label': '空属性编辑区' }, rect: rect(0, 0, 100, 30) }),
      new FakeElement('div', { attrs: { contenteditable: 'false', 'aria-label': '不可编辑' }, rect: rect(110, 0, 100, 30) })
    ]
  });
  h.document.documentElement.scrollHeight = 3000;
  h.document.documentElement.clientHeight = 768;
  h.sandbox.scrollY = 200;
  const snapshot = h.call();
  const byName = new Map(snapshot.elements.map((e) => [e.name, e]));
  assert.equal(byName.get('空属性编辑区')?.operations[0], 'fill');
  assert.equal(byName.has('不可编辑'), false);
  assert.equal(snapshot.elements[0].name, '页面');
  assert.equal(snapshot.elements[0].operations[0], 'scroll');
  assert.equal(h.document.documentElement.getAttribute('data-p25-id'), snapshot.elements[0].id);
  const limits = snapshot.summary.split('\n')[4];
  assert.match(limits, /scroll_y=200 viewport_h=768 page_h=3000 more_above=true more_below=true/);
  assert.match(limits, /scan_ms=\d+ truncated=false$/);
});

test('custom checkbox stays excluded when its label is also hidden or the input is disabled', () => {
  const hiddenLabel = new FakeElement('label', { style: { display: 'none' }, children: [
    new FakeElement('input', { attrs: { type: 'checkbox' }, style: { opacity: '0' }, rect: rect(0, 0, 20, 20) }),
    new FakeElement('span', { text: '标签也隐藏', rect: rect(0, 0, 100, 30) })
  ] });
  const disabledLabel = new FakeElement('label', { rect: rect(0, 40, 100, 30), children: [
    new FakeElement('input', { attrs: { type: 'checkbox' }, disabled: true, style: { opacity: '0' }, rect: rect(0, 40, 20, 20) }),
    new FakeElement('span', { text: '输入禁用', rect: rect(20, 40, 80, 30) })
  ] });
  const snapshot = createHarness({ children: [hiddenLabel, disabledLabel] }).call();
  assert.deepEqual(jsonClone(snapshot.elements), []);
});

test('v1.2.0: associated label overlay does not occlude input, while modal overlay still does', () => {
  const input1 = new FakeElement('input', {
    attrs: { id: 'index-kw', type: 'search', placeholder: '输入关键词' },
    rect: rect(10, 10, 200, 40)
  });
  const label1 = new FakeElement('label', {
    attrs: { for: 'index-kw' },
    text: '输入关键词',
    rect: rect(10, 10, 200, 40)
  });
  const input2 = new FakeElement('input', {
    attrs: { id: 'covered-kw', type: 'search', placeholder: '被弹窗盖住' },
    rect: rect(240, 10, 200, 40)
  });
  const label2 = new FakeElement('label', {
    attrs: { for: 'covered-kw' },
    text: '被弹窗盖住',
    rect: rect(240, 10, 200, 40)
  });
  const modal = new FakeElement('div', {
    style: { background: 'rgba(0,0,0,0.6)' },
    rect: rect(240, 10, 200, 40)
  });
  const h = createHarness({ children: [input1, label1, input2, label2, modal] });
  const snapshot = h.call();
  assert.deepEqual(jsonClone(names(snapshot)), ['输入关键词']);
  assert.equal(snapshot.elements[0].role, 'textbox');
  assert.equal(snapshot.elements[0].operations[0], 'fill');
});

test('v1.2.0: custom cursor-pointer buttons deduplicate wrappers/children and href-less links get semantic names', () => {
  const headerBar = new FakeElement('div', {
    style: { cursor: 'pointer' },
    rect: rect(0, 0, 390, 44),
    children: [
      new FakeElement('input', { attrs: { id: 'msKeyWord', placeholder: '搜索商品' }, rect: rect(50, 4, 240, 36) }),
      new FakeElement('div', {
        style: { cursor: 'pointer' },
        rect: rect(310, 4, 60, 36),
        children: [new FakeElement('span', { style: { cursor: 'pointer' }, text: '登录', rect: rect(320, 10, 40, 24) })]
      })
    ]
  });
  const searchLink = new FakeElement('a', {
    attrs: { href: '/search', class: 'search' },
    rect: rect(0, 60, 40, 40)
  });
  const cartLink = new FakeElement('a', {
    attrs: { href: 'https://p.m.jd.com/cart/cart.action', 'report-eventid': 'MCommonBottom_Cart' },
    rect: rect(50, 60, 40, 40)
  });
  const loginLinkNoHref = new FakeElement('a', {
    attrs: { class: 'user-login' },
    rect: rect(100, 60, 40, 40),
    children: [new FakeElement('em', { attrs: { class: 'layout-icons_new-login' }, rect: rect(108, 68, 24, 24) })]
  });
  const plainAnchor = new FakeElement('a', {
    attrs: { id: 'section-anchor' },
    text: '普通锚点',
    rect: rect(160, 60, 80, 30)
  });
  const svgIconBtn = new FakeElement('button', {
    rect: rect(260, 60, 40, 40),
    children: [new FakeElement('svg', {
      rect: rect(268, 68, 24, 24),
      children: [new FakeElement('title', { text: '收藏图标' })]
    })]
  });
  const unnamedScroll = new FakeElement('div', {
    style: { overflowY: 'auto' },
    innerText: '必应热门资讯\n第一条新闻',
    rect: rect(0, 120, 300, 100),
    clientWidth: 300, clientHeight: 100, scrollHeight: 600
  });
  const h = createHarness({
    children: [headerBar, searchLink, cartLink, loginLinkNoHref, plainAnchor, svgIconBtn, unnamedScroll]
  });
  const snapshot = h.call();
  const list = snapshot.elements.map((e) => `${e.name}|${e.role}|${e.operations[0]}`);
  assert.ok(list.includes('搜索商品|textbox|fill'), JSON.stringify(list));
  assert.equal(list.filter((item) => item === '登录|button|click').length, 1, JSON.stringify(list));
  assert.ok(list.includes('搜索|link|click'), JSON.stringify(list));
  assert.ok(list.includes('购物车|link|click'), JSON.stringify(list));
  assert.ok(list.includes('登录|link|click'), JSON.stringify(list));
  assert.ok(list.includes('收藏图标|button|click'), JSON.stringify(list));
  assert.ok(list.includes('滚动区: 必应热门资讯|scrollbar|scroll'), JSON.stringify(list));
  assert.ok(!list.some((item) => item.includes('普通锚点')), JSON.stringify(list));
});
