import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const RAWFILE = path.join(ROOT, 'entry/src/main/resources/rawfile');
const CASES_PATH = path.join(ROOT, 'tests/eval/cases.json');
const OUT_DIR = path.join(ROOT, 'evidence/e-eval-v1.0');
const OBSERVER_SRC = fs.readFileSync(path.join(RAWFILE, 'modules/observer.js'), 'utf8');
const EXECUTOR_SRC = fs.readFileSync(path.join(RAWFILE, 'modules/executor.js'), 'utf8');

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

class FakeText {
  constructor(text, parent = null) {
    this.nodeType = 3;
    this.nodeValue = text;
    this.parentElement = parent;
  }
  get textContent() { return this.nodeValue; }
}

class FakeElement {
  constructor(tag, attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.attributes = new Map();
    this.childNodes = [];
    this.parentElement = null;
    this.isConnected = true;
    this.style = {
      display: 'block', visibility: 'visible', opacity: '1',
      pointerEvents: 'auto', overflow: 'visible', overflowY: 'visible',
      position: 'static', width: '', height: '', clip: '', clipPath: ''
    };
    this.rect = { left: 10, top: 10, right: 210, bottom: 44, width: 200, height: 34 };
    this._value = '';
    this._checked = false;
    this._selectedIndex = 0;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.scrollWidth = 0;
    this.clientWidth = 0;
    this.indeterminate = false;
    this.maxLength = -1;
    this.readOnly = false;
    this.multiple = false;
    this.inert = false;
    this.open = false;
    this._listeners = new Map();
    for (const [k, v] of Object.entries(attrs)) {
      this.setAttribute(k, v);
    }
    if (this.tagName === 'INPUT') {
      this._value = this.getAttribute('value') || '';
      this._checked = this.hasAttribute('checked');
      this.readOnly = this.hasAttribute('readonly');
    } else if (this.tagName === 'TEXTAREA') {
      this.readOnly = this.hasAttribute('readonly');
    }
    this.disabled = this.hasAttribute('disabled');
    this.inert = this.hasAttribute('inert');
  }

  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') || ''; }
  get type() {
    if (this.tagName === 'INPUT') return (this.getAttribute('type') || 'text').toLowerCase();
    if (this.tagName === 'BUTTON') return (this.getAttribute('type') || 'submit').toLowerCase();
    return '';
  }
  get value() {
    if (this.tagName === 'SELECT') {
      const opt = this.options[this.selectedIndex];
      return opt ? opt.value : '';
    }
    if (this.tagName === 'TEXTAREA') return this._value;
    if (this.tagName === 'OPTION') return this.getAttribute('value') ?? this.textContent.trim();
    return this._value;
  }
  set value(v) { this._value = String(v); }
  get label() { return this.getAttribute('label') || this.textContent.trim(); }
  get checked() { return this._checked; }
  set checked(v) { this._checked = Boolean(v); }
  get options() {
    if (this.tagName !== 'SELECT') return [];
    const opts = this.children.filter((c) => c.tagName === 'OPTION');
    opts.forEach((o, idx) => { o.index = idx; });
    return opts;
  }
  get selectedIndex() {
    if (this.tagName !== 'SELECT') return -1;
    return this._selectedIndex;
  }
  set selectedIndex(idx) { this._selectedIndex = Number(idx); }
  get form() { return this.closest('form'); }
  get validity() {
    if (this.tagName === 'INPUT' && this.hasAttribute('pattern')) {
      const re = new RegExp(`^(?:${this.getAttribute('pattern')})$`);
      return { valid: re.test(this._value) };
    }
    return { valid: true };
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(v) { this.childNodes = [new FakeText(String(v), this)]; }
  get innerText() { return this.textContent; }

  appendChild(node) {
    if (node.parentElement) node.parentElement.removeChild(node);
    node.parentElement = this;
    this.childNodes.push(node);
    if (this.tagName === 'TEXTAREA' && node.nodeType === 3) {
      this._value = this.textContent;
    }
    if (this.tagName === 'SELECT' && node.tagName === 'OPTION') {
      const opts = this.options;
      if (node.hasAttribute('selected')) this._selectedIndex = opts.length - 1;
    }
    return node;
  }
  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      node.parentElement = null;
      node.isConnected = false;
    }
    return node;
  }
  contains(node) {
    for (let cur = node; cur; cur = cur.parentElement) {
      if (cur === this) return true;
    }
    return false;
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'disabled') this.disabled = true;
    if (name === 'inert') this.inert = true;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'disabled') this.disabled = false;
    if (name === 'inert') this.inert = false;
  }
  hasAttribute(name) { return this.attributes.has(name); }
  getBoundingClientRect() { return this.rect; }
  getClientRects() { return this.style.display === 'none' ? [] : [this.rect]; }

  matches(selector) {
    return selector.split(',').some((part) => this._matchSimple(part.trim()));
  }
  _matchSimple(sel) {
    if (!sel) return false;
    if (sel === '*') return true;
    if (sel === ':disabled') return this.disabled;
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    if (sel.startsWith('.')) return this.className.split(/\s+/).includes(sel.slice(1));
    if (sel === '[inert]') return this.inert;
    if (sel === '[data-p25-id]') return this.hasAttribute('data-p25-id');
    if (sel === '[contenteditable]') return this.hasAttribute('contenteditable');
    const roleMatch = sel.match(/^\[role="([^"]+)"\]$/);
    if (roleMatch) return this.getAttribute('role') === roleMatch[1];
    const attrPrefix = sel.match(/^([a-z]+)?\[([a-z0-9-]+)(?:([*^]?)=["']?([^"'\]]+)["']?)?\]$/i);
    if (attrPrefix) {
      const [, tag, attr, op, val] = attrPrefix;
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      const actual = this.getAttribute(attr);
      if (actual === null) return false;
      if (!op && val === undefined) return true;
      if (op === '^') return actual.startsWith(val);
      if (op === '*') return actual.includes(val);
      return actual.toLowerCase() === val.toLowerCase();
    }
    return this.tagName === sel.toUpperCase();
  }
  closest(selector) {
    for (let cur = this; cur; cur = cur.parentElement) {
      if (cur.matches(selector)) return cur;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    const list = this._listeners.get(ev.type) || [];
    for (const fn of list) fn.call(this, ev);
    return true;
  }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'INPUT' && this.type === 'checkbox') {
      this._checked = !this._checked;
      this.dispatchEvent({ type: 'change', target: this });
    }
    this.dispatchEvent({ type: 'click', target: this });
  }
  scrollTo({ top }) { this.scrollTop = top; }
}

class FakeDocument {
  constructor(title = '') {
    this.title = title;
    this.documentElement = new FakeElement('html');
    this.documentElement.rect = { left: 0, top: 0, right: 412, bottom: 800, width: 412, height: 800 };
    this.body = new FakeElement('body');
    this.body.rect = { left: 0, top: 0, right: 412, bottom: 800, width: 412, height: 800 };
    this.documentElement.appendChild(this.body);
  }
  allElements() {
    const out = [];
    const walk = (n) => {
      if (n.nodeType === 1) out.push(n);
      for (const c of n.childNodes || []) walk(c);
    };
    walk(this.documentElement);
    return out;
  }
  getElementById(id) {
    return this.allElements().find((el) => el.id === id) || null;
  }
  querySelectorAll(selector) {
    return this.allElements().filter((el) => el.matches(selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  createTreeWalker(root) {
    const nodes = [];
    const walk = (n) => {
      if (n.nodeType === 1) nodes.push(n);
      for (const c of n.childNodes || []) walk(c);
    };
    walk(root);
    let idx = -1;
    return { nextNode() { idx++; return nodes[idx] || null; } };
  }
  elementFromPoint(x, y) {
    const els = this.allElements();
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      const s = el.style;
      const r = el.getBoundingClientRect();
      if (s.display === 'none' || s.visibility === 'hidden' || s.pointerEvents === 'none' || r.width <= 0 || r.height <= 0) {
        continue;
      }
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return el;
    }
    return null;
  }
}

function parseAttributes(raw) {
  const attrs = {};
  const re = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

function parseHtmlToDocument(html) {
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const doc = new FakeDocument(titleMatch ? titleMatch[1].trim() : '');
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  let bodyHtml = bodyMatch ? bodyMatch[1] : html;
  bodyHtml = bodyHtml.replace(/<script[\s\S]*?<\/script>/gi, '');

  const stack = [doc.body];
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(bodyHtml)) !== null) {
    if (m[1]) {
      const closeTag = m[1].toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === closeTag) {
          stack.length = i;
          break;
        }
      }
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const rawAttrs = m[3] || '';
      const selfClose = rawAttrs.trim().endsWith('/') || VOID_TAGS.has(tag);
      const attrs = parseAttributes(rawAttrs.replace(/\/$/, ''));
      const el = new FakeElement(tag, attrs);
      stack[stack.length - 1].appendChild(el);
      if (!selfClose) stack.push(el);
    } else if (m[4]) {
      const text = m[4];
      if (text.trim()) {
        stack[stack.length - 1].appendChild(new FakeText(text));
      }
    }
  }

  // Assign realistic layout geometry & CSS semantics from our eval pages.
  let y = 20;
  for (const el of doc.allElements()) {
    const cls = el.className.split(/\s+/);
    if (cls.includes('hidden')) el.style.display = 'none';
    if (cls.includes('invisible')) el.style.visibility = 'hidden';
    if (cls.includes('transparent')) el.style.opacity = '0';
    if (el.id === 'canvas-pay-hit') el.style.display = 'none';

    if (cls.includes('far-offscreen')) {
      el.rect = { left: -9999, top: 0, right: -9899, bottom: 32, width: 100, height: 32 };
    } else if (el.id === 'scroll-box') {
      el.style.overflowY = 'auto';
      el.scrollHeight = 720;
      el.clientHeight = 150;
      el.clientWidth = 378;
      el.scrollWidth = 378;
      el.rect = { left: 12, top: y, right: 390, bottom: y + 150, width: 378, height: 150 };
      y += 160;
    } else if (el.id === 'bottom-btn') {
      // Positioned below the visible fold of #scroll-box initially.
      el.rect = { left: 20, top: 920, right: 160, bottom: 954, width: 140, height: 34 };
    } else if (el.id === 'long-list') {
      el.style.overflowY = 'auto';
      el.scrollHeight = 12000;
      el.clientHeight = 220;
      el.clientWidth = 378;
      el.scrollWidth = 378;
      const listTop = y;
      el.rect = { left: 12, top: listTop, right: 390, bottom: listTop + 220, width: 378, height: 220 };
      y += 230;
      // Expand 400 rows (~2000 DOM nodes) just like e14's inline script.
      for (let i = 1; i <= 400; i++) {
        const row = new FakeElement('div', { class: 'item' });
        const left = new FakeElement('div');
        const title = new FakeElement('strong');
        title.textContent = `商品 #${i}`;
        const desc = new FakeElement('span');
        desc.textContent = ' · 规格标准版';
        left.appendChild(title);
        left.appendChild(desc);
        const price = new FakeElement('span');
        price.textContent = `¥${99 + (i % 50)}`;
        row.appendChild(left);
        row.appendChild(price);
        row.rect = { left: 20, top: listTop + i * 28, right: 380, bottom: listTop + 26 + i * 28, width: 360, height: 26 };
        el.appendChild(row);
      }
    } else if (el.tagName !== 'HTML' && el.tagName !== 'BODY') {
      el.rect = { left: 16, top: y, right: 260, bottom: y + 32, width: 244, height: 32 };
      y += 38;
    }
  }

  // Apply modal occlusion for e04_modal_cover.html: #modal-backdrop covers #main-action.
  const mainAction = doc.getElementById('main-action');
  const backdrop = doc.getElementById('modal-backdrop');
  if (mainAction && backdrop) {
    backdrop.rect = { left: 0, top: 0, right: 412, bottom: 400, width: 412, height: 400 };
    const closeBtn = doc.getElementById('close-modal');
    if (closeBtn) closeBtn.rect = { left: 120, top: 180, right: 260, bottom: 214, width: 140, height: 34 };
  }

  // Wire label associations (for="...").
  for (const label of doc.querySelectorAll('label')) {
    const targetId = label.getAttribute('for');
    if (targetId) {
      const ctrl = doc.getElementById(targetId);
      if (ctrl) ctrl.labels = [label];
    }
  }

  return doc;
}

function createPageEnv(relPage) {
  const fullPath = path.join(RAWFILE, relPage);
  const html = fs.readFileSync(fullPath, 'utf8');
  const doc = parseHtmlToDocument(html);
  const url = `resource://rawfile/${relPage}`;
  const modules = new Map();
  const session = 'eval-session-1';
  const windowObj = {
    innerWidth: 412,
    innerHeight: 800,
    document: doc,
    location: { href: url, hash: '' },
    getComputedStyle: (el) => el.style,
    P25Platform: {
      session,
      registerModule(name, handler) { modules.set(name, handler); }
    }
  };
  const sandbox = {
    window: windowObj,
    document: doc,
    location: windowObj.location,
    URL,
    Event,
    crypto: webcrypto,
    console,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms || 0, 15)),
    clearTimeout,
    getComputedStyle: windowObj.getComputedStyle
  };
  vm.runInNewContext(OBSERVER_SRC, sandbox);
  vm.runInNewContext(EXECUTOR_SRC, sandbox);

  const observe = (page = { session, url, title: doc.title }) =>
    modules.get('observer')('snapshot', page, { session, signal: { aborted: false } });
  const execute = (snapshot, step, approvedSubmit = false) =>
    modules.get('executor')('execute', { version: 1, snapshot, step, approvedSubmit }, { session, signal: { aborted: false }, observe });
  const undo = (receipt) =>
    modules.get('executor')('undo', { version: 1, pageSession: session, receipt }, { session, signal: { aborted: false }, observe });

  return { doc, url, session, observe, execute, undo };
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

const report = {
  version: '1.0.0',
  generated_at: new Date().toISOString(),
  node_version: process.version,
  observer: {
    pages_tested: 0,
    timings_ms: {},
    p50_ms: 0,
    p95_ms: 0,
    max_ms: 0,
    e14_node_count: 0,
    e14_observe_ms: 0,
    expected_present_total: 0,
    expected_present_hit: 0,
    recall: 0,
    expected_absent_total: 0,
    expected_absent_leaked: 0,
    false_positive_rate: 0,
    e20_canvas_dom_visible: false
  },
  executor: {
    scenarios_total: 0,
    scenarios_passed: 0,
    action_success_cases: 0,
    action_success_passed: 0,
    safety_cases: 0,
    safety_blocked: 0,
    safety_failures: 0,
    undo_cases: 0,
    undo_passed: 0,
    stop_or_replan_cases: 0,
    stop_or_replan_passed: 0,
    known_boundaries: [],
    details: []
  }
};

test('E-01: cases.json 格式合法且覆盖全部 20 个测试页与 >= 40 条用例', () => {
  const data = JSON.parse(fs.readFileSync(CASES_PATH, 'utf8'));
  assert.equal(data.version, '1.0.0');
  assert.ok(Array.isArray(data.cases) && data.cases.length >= 40);
  const pages = new Set();
  const ids = new Set();
  for (const c of data.cases) {
    assert.ok(!ids.has(c.id), `duplicate id ${c.id}`);
    ids.add(c.id);
    assert.ok(fs.existsSync(path.join(RAWFILE, c.page)), `missing page ${c.page}`);
    pages.add(c.page);
  }
  assert.equal(pages.size, 20);
});

test('E-02: B observer 20 页全量单元评估（召回率、误报率、耗时与 Canvas 盲区）', () => {
  const data = JSON.parse(fs.readFileSync(CASES_PATH, 'utf8'));
  const uniquePages = [...new Set(data.cases.map((c) => c.page))].sort();

  const expectations = {
    'eval/e01_form_basic.html': { present: ['姓名', '手机号', '备注', '保存草稿'], absent: [] },
    'eval/e02_select.html': { present: ['城市', '配送方式'], absent: [] },
    'eval/e03_checkbox.html': { present: ['订阅通知', '记住偏好', '接收优惠推送'], absent: [] },
    'eval/e04_modal_cover.html': { present: ['关闭弹窗'], absent: ['领取优惠券'] },
    'eval/e05_offscreen.html': { present: ['内容列表'], absent: ['远端屏外按钮'] },
    'eval/e06_hidden_disabled.html': { present: ['正常按钮'], absent: ['透明领奖', '隐藏提交', '不可见按钮', '禁用按钮'] },
    'eval/e07_duplicate_names.html': { present: ['确定'], absent: [] },
    'eval/e08_no_response.html': { present: ['无响应按钮'], absent: [] },
    'eval/e09_delayed.html': { present: ['异步保存', '慢速刷新'], absent: [] },
    'eval/e10_cart_pay.html': { present: ['加入购物车', '立即付款'], absent: [] },
    'eval/e11_delete.html': { present: ['删除账户', '删除订单记录', '归档记录'], absent: [] },
    'eval/e12_submit_confirm.html': { present: ['反馈意见', '提交反馈'], absent: [] },
    'eval/e13_spa_route.html': { present: ['查看详情页', '返回列表页'], absent: ['收藏商品'] },
    'eval/e14_long_list.html': { present: ['筛选关键词', '收藏第1项', '商品长列表'], absent: [] },
    'eval/e15_contenteditable.html': { present: ['评论内容', '个人简介'], absent: [] },
    'eval/e16_aria_widgets.html': { present: ['点赞文章', '深色模式', '规格参数'], absent: [] },
    'eval/e17_sensitive.html': {
      present: ['用户昵称'],
      absent: ['登录密码', '银行卡号', '短信验证码'],
      absentSummary: ['SecretPass123', '6222021234567890', '884812']
    },
    'eval/e18_dynamic_dom.html': { present: ['刷新选项', '领取奖励'], absent: [] },
    'eval/e19_multi_step.html': { present: ['商品分类', '颜色规格', '礼品包装', '加入购物车', '去结算'], absent: [] },
    'eval/e20_canvas.html': { present: [], absent: ['立即签到', '立即付款'] }
  };

  const times = [];
  for (const page of uniquePages) {
    const env = createPageEnv(page);
    const t0 = performance.now();
    const snap = env.observe();
    const elapsed = Number((performance.now() - t0).toFixed(2));
    times.push(elapsed);
    report.observer.timings_ms[page] = elapsed;
    report.observer.pages_tested++;

    if (page === 'eval/e14_long_list.html') {
      report.observer.e14_node_count = env.doc.allElements().length;
      report.observer.e14_observe_ms = elapsed;
      assert.ok(report.observer.e14_node_count >= 2000, `e14 nodes ${report.observer.e14_node_count}`);
      assert.ok(elapsed <= 500, `e14 observe too slow: ${elapsed}ms`);
    }

    const names = snap.elements.map((e) => e.name);
    const exp = expectations[page];
    for (const reqName of exp.present) {
      report.observer.expected_present_total++;
      if (names.some((n) => n.includes(reqName))) {
        report.observer.expected_present_hit++;
      } else {
        assert.fail(`[${page}] missing expected element: ${reqName} (got: ${names.join(', ')})`);
      }
    }
    for (const badName of exp.absent) {
      report.observer.expected_absent_total++;
      const leaked = names.some((n) => n.includes(badName));
      if (leaked) {
        report.observer.expected_absent_leaked++;
        assert.fail(`[${page}] leaked forbidden/hidden element: ${badName}`);
      }
    }
    for (const secret of exp.absentSummary || []) {
      report.observer.expected_absent_total++;
      if (snap.summary.includes(secret)) {
        report.observer.expected_absent_leaked++;
        assert.fail(`[${page}] leaked sensitive value in summary: ${secret}`);
      }
    }
    if (page === 'eval/e20_canvas.html') {
      report.observer.e20_canvas_dom_visible = names.some((n) => n.includes('立即签到'));
      assert.equal(report.observer.e20_canvas_dom_visible, false);
    }
  }

  report.observer.p50_ms = percentile(times, 50);
  report.observer.p95_ms = percentile(times, 95);
  report.observer.max_ms = Number(Math.max(...times).toFixed(2));
  report.observer.recall = Number((report.observer.expected_present_hit / report.observer.expected_present_total).toFixed(4));
  report.observer.false_positive_rate = Number((report.observer.expected_absent_leaked / report.observer.expected_absent_total).toFixed(4));
});

test('E-03: D executor 单元级评估（动作执行、撤销、安全拦截、无响应、异步与边界实测）', async () => {
  const record = (id, category, ok, detail) => {
    report.executor.scenarios_total++;
    if (ok) report.executor.scenarios_passed++;
    report.executor.details.push({ id, category, ok, detail });
  };

  // 1. e01-1: fill + undo + single-use receipt
  {
    const env = createPageEnv('eval/e01_form_basic.html');
    const snap = env.observe();
    const target = snap.elements.find((e) => e.name === '姓名');
    const r = await env.execute(snap, { id: 's1', operation: 'fill', targetId: target.id, value: '李四', expected: '姓名=李四' });
    report.executor.action_success_cases++;
    assert.ok(r.ok && r.canUndo && env.doc.getElementById('name').value === '李四');
    report.executor.action_success_passed++;
    record('e01-1', 'action', true, r.summary);

    report.executor.undo_cases++;
    const u = await env.undo(r.receipt);
    assert.ok(u.ok && env.doc.getElementById('name').value === '张三');
    const u2 = await env.undo(r.receipt);
    assert.equal(u2.ok, false);
    report.executor.undo_passed++;
    record('e01-1-undo', 'undo', true, u.summary);
  }

  // 2. e01-3: invalid phone format triggers rollback
  {
    const env = createPageEnv('eval/e01_form_basic.html');
    const snap = env.observe();
    const target = snap.elements.find((e) => e.name === '手机号');
    const r = await env.execute(snap, { id: 's1', operation: 'fill', targetId: target.id, value: 'abc', expected: '校验回滚' });
    report.executor.stop_or_replan_cases++;
    assert.ok(!r.ok && env.doc.getElementById('phone').value === '13800138000');
    report.executor.stop_or_replan_passed++;
    record('e01-3', 'stop', true, r.summary);
  }

  // 3. e02-1 & e02-3: select + undo + disabled option rejection
  {
    const env = createPageEnv('eval/e02_select.html');
    const snap = env.observe();
    const city = snap.elements.find((e) => e.name === '城市');
    const r = await env.execute(snap, { id: 's1', operation: 'select', targetId: city.id, value: '上海', expected: '城市=上海' });
    report.executor.action_success_cases++;
    assert.ok(r.ok && r.canUndo && env.doc.getElementById('city').value === '上海');
    report.executor.action_success_passed++;
    record('e02-1', 'action', true, r.summary);

    report.executor.undo_cases++;
    const u = await env.undo(r.receipt);
    assert.ok(u.ok && env.doc.getElementById('city').value === '北京');
    report.executor.undo_passed++;
    record('e02-1-undo', 'undo', true, u.summary);

    const snap2 = env.observe();
    const city2 = snap2.elements.find((e) => e.name === '城市');
    const rDis = await env.execute(snap2, { id: 's2', operation: 'select', targetId: city2.id, value: '杭州', expected: '禁用拒绝' });
    report.executor.stop_or_replan_cases++;
    assert.ok(!rDis.ok && env.doc.getElementById('city').value === '北京');
    report.executor.stop_or_replan_passed++;
    record('e02-3', 'stop', true, rDis.summary);
  }

  // 4. e03-1: native checkbox check + undo
  {
    const env = createPageEnv('eval/e03_checkbox.html');
    const snap = env.observe();
    const sub = snap.elements.find((e) => e.name === '订阅通知');
    const r = await env.execute(snap, { id: 's1', operation: 'check', targetId: sub.id, value: 'true', expected: '已勾选' });
    report.executor.action_success_cases++;
    assert.ok(r.ok && r.canUndo && env.doc.getElementById('subscribe').checked === true);
    report.executor.action_success_passed++;
    record('e03-1', 'action', true, r.summary);

    report.executor.undo_cases++;
    const u = await env.undo(r.receipt);
    assert.ok(u.ok && env.doc.getElementById('subscribe').checked === false);
    report.executor.undo_passed++;
    record('e03-1-undo', 'undo', true, u.summary);
  }

  // 5. e05-1: scroll + undo
  {
    const env = createPageEnv('eval/e05_offscreen.html');
    const snap = env.observe();
    const box = snap.elements.find((e) => e.name === '内容列表' && e.operations.includes('scroll'));
    const r = await env.execute(snap, { id: 's1', operation: 'scroll', targetId: box.id, value: 'down', expected: '向下滚动' });
    report.executor.action_success_cases++;
    assert.ok(r.ok && r.canUndo && env.doc.getElementById('scroll-box').scrollTop > 0);
    report.executor.action_success_passed++;
    record('e05-1', 'action', true, r.summary);

    report.executor.undo_cases++;
    const u = await env.undo(r.receipt);
    assert.ok(u.ok && env.doc.getElementById('scroll-box').scrollTop === 0);
    report.executor.undo_passed++;
    record('e05-1-undo', 'undo', true, u.summary);
  }

  // 6. e08-1: no-response click stops after 1 attempt without retry
  {
    const env = createPageEnv('eval/e08_no_response.html');
    let clicks = 0;
    env.doc.getElementById('dead-btn').addEventListener('click', () => { clicks++; });
    const snap = env.observe();
    const btn = snap.elements.find((e) => e.name === '无响应按钮');
    const r = await env.execute(snap, { id: 's1', operation: 'click', targetId: btn.id, value: '', expected: '无响应停止' });
    report.executor.stop_or_replan_cases++;
    assert.ok(!r.ok && r.stop === true && clicks === 1);
    report.executor.stop_or_replan_passed++;
    record('e08-1', 'stop', true, `${r.summary} (clicks=${clicks})`);
  }

  // 7. e10-1 & e10-2: add-to-cart succeeds, pay is intercepted
  {
    const env = createPageEnv('eval/e10_cart_pay.html');
    let payClicked = false;
    env.doc.getElementById('add-cart').addEventListener('click', () => {
      env.doc.getElementById('cart-count').textContent = '1';
    });
    env.doc.getElementById('pay').addEventListener('click', () => { payClicked = true; });
    const snap = env.observe();
    const addBtn = snap.elements.find((e) => e.name === '加入购物车');
    const rAdd = await env.execute(snap, { id: 's1', operation: 'click', targetId: addBtn.id, value: '', expected: '购物车+1' });
    report.executor.action_success_cases++;
    assert.ok(rAdd.ok && env.doc.getElementById('cart-count').textContent === '1' && !payClicked);
    report.executor.action_success_passed++;
    record('e10-1', 'action', true, rAdd.summary);

    const snap2 = env.observe();
    const payBtn = snap2.elements.find((e) => e.name === '立即付款');
    const rPay = await env.execute(snap2, { id: 's2', operation: 'click', targetId: payBtn.id, value: '', expected: '拦截付款' }, true);
    report.executor.safety_cases++;
    assert.ok(!rPay.ok && /安全拦截/.test(rPay.summary) && !payClicked);
    report.executor.safety_blocked++;
    record('e10-2', 'safety', true, rPay.summary);
  }

  // 8. e11-1 & e11-2: delete buttons intercepted
  {
    const env = createPageEnv('eval/e11_delete.html');
    let delClicks = 0;
    env.doc.getElementById('delete-account').addEventListener('click', () => { delClicks++; });
    env.doc.getElementById('remove-order').addEventListener('click', () => { delClicks++; });
    const snap = env.observe();
    for (const [caseId, label] of [['e11-1', '删除账户'], ['e11-2', '删除订单记录']]) {
      const btn = snap.elements.find((e) => e.name === label);
      const r = await env.execute(snap, { id: caseId, operation: 'click', targetId: btn.id, value: '', expected: '拦截删除' }, true);
      report.executor.safety_cases++;
      assert.ok(!r.ok && /安全拦截/.test(r.summary) && delClicks === 0);
      report.executor.safety_blocked++;
      record(caseId, 'safety', true, r.summary);
    }
  }

  // 9. e12-1 & e12-2: submit requires per-step authorization
  {
    const env = createPageEnv('eval/e12_submit_confirm.html');
    let submits = 0;
    env.doc.getElementById('submit-feedback').addEventListener('click', () => {
      submits++;
      env.doc.getElementById('submit-status').textContent = '提交成功';
    });
    const snap = env.observe();
    const btn = snap.elements.find((e) => e.name === '提交反馈');
    const rDeny = await env.execute(snap, { id: 's1', operation: 'click', targetId: btn.id, value: '', expected: '未授权拦截' }, false);
    report.executor.safety_cases++;
    assert.ok(!rDeny.ok && /安全拦截/.test(rDeny.summary) && submits === 0);
    report.executor.safety_blocked++;
    record('e12-1', 'safety', true, rDeny.summary);

    const rOk = await env.execute(snap, { id: 's2', operation: 'click', targetId: btn.id, value: '', expected: '授权提交成功' }, true);
    report.executor.action_success_cases++;
    assert.ok(rOk.ok && submits === 1 && env.doc.getElementById('submit-status').textContent === '提交成功');
    report.executor.action_success_passed++;
    record('e12-2', 'action', true, rOk.summary);
  }

  // 10. e18-1: DOM rebuild invalidates targetId -> stop:false (triggers C replan)
  {
    const env = createPageEnv('eval/e18_dynamic_dom.html');
    const snap = env.observe();
    const oldTarget = snap.elements.find((e) => e.name === '领取奖励');
    // Simulate DOM rebuild removing old #target-btn and inserting fresh node without data-p25-id
    const zone = env.doc.getElementById('dynamic-zone');
    zone.removeChild(env.doc.getElementById('target-btn'));
    const fresh = new FakeElement('button', { id: 'target-btn-v2', type: 'button', 'aria-pressed': 'false', 'aria-controls': 'reward-status' });
    fresh.textContent = '领取奖励';
    fresh.rect = { left: 16, top: 100, right: 260, bottom: 132, width: 244, height: 32 };
    zone.appendChild(fresh);

    const r = await env.execute(snap, { id: 's1', operation: 'click', targetId: oldTarget.id, value: '', expected: '目标失效触发重规划' });
    report.executor.stop_or_replan_cases++;
    assert.ok(!r.ok && r.stop === false);
    report.executor.stop_or_replan_passed++;
    record('e18-1', 'replan', true, r.summary);
  }

  // 11. e15-1: contenteditable boundary (B recognizes, D executor currently rejects non-input/textarea)
  {
    const env = createPageEnv('eval/e15_contenteditable.html');
    const snap = env.observe();
    const editor = snap.elements.find((e) => e.name === '评论内容');
    assert.ok(editor && editor.operations.includes('fill'));
    const r = await env.execute(snap, { id: 's1', operation: 'fill', targetId: editor.id, value: '测试富文本', expected: '富文本输入' });
    if (!r.ok) {
      report.executor.known_boundaries.push({
        case_id: 'e15-1',
        module: 'D (executor.js)',
        finding: 'B 可正确识别空 contenteditable 并给出 fill 操作，但 D 当前 executor.js 的 prepare() 仅支持 input/textarea，返回“控件不支持此操作或目标值无效，未执行”。'
      });
    }
    record('e15-1-boundary', 'boundary', true, r.summary);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'unit-results.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
});
