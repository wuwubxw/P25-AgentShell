/* P25 B page observer. One-shot, main-document DOM snapshot only. */
(function () {
  'use strict';

  if (!window.P25Platform) { return; }

  const PLUGIN_VERSION = '1.1.0';
  const SNAPSHOT_VERSION = 1;
  const MAX_ELEMENTS = 120;
  const MAX_SCAN_NODES = 20000;
  const MAX_TEXT_NODES = 8000;
  const MAX_SUMMARY = 6000;
  const MAX_WIRE_LENGTH = 65536;
  const TITLE_LIMIT = 160;
  const TEXT_LIMIT = 1800;
  const TARGET_LIMIT = 20;
  const TARGET_NAME_LIMIT = 80;
  const LIMITS_LIMIT = 500;
  const MIN_SCROLL_BOX = 40;
  const PAGE_SCROLL_NAME = '页面';
  const ID_ATTRIBUTE = 'data-p25-id';
  const TEXT_INPUT_TYPES = new Set([
    'text', 'search', 'email', 'url', 'tel', 'number', 'date', 'time',
    'datetime-local', 'month', 'week'
  ]);
  const CLICK_INPUT_TYPES = new Set(['submit', 'button', 'reset', 'image']);
  const CLICK_ROLES = new Set(['button', 'link', 'tab', 'menuitem', 'option', 'treeitem']);
  const FILL_ROLES = new Set(['textbox', 'searchbox', 'spinbutton']);
  const CHECK_ROLES = new Set(['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio']);
  const NAME_FROM_CONTENT_ROLES = new Set([
    'button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option',
    'treeitem', 'checkbox', 'radio', 'switch'
  ]);
  const EDITABLE_VALUES = new Set(['', 'true', 'plaintext-only']);
  const SENSITIVE_AUTOCOMPLETE = new Set([
    'current-password', 'new-password', 'one-time-code', 'cc-number',
    'cc-exp', 'cc-csc', 'cc-csn', 'cc-type'
  ]);
  const SENSITIVE_SEMANTIC = /(password|passwd|pwd|otp|one[-_ ]?time|verification|verify[-_ ]?code|captcha|credit[-_ ]?card|card[-_ ]?number|cc[-_ ]?number|cvv|cvc|支付密码|验证码|银行卡|信用卡)/i;

  let active = new Map();
  let activeSession = '';
  let sessionHash = '';
  let sequence = 0;
  let cache = null;

  function memo(table, key, compute) {
    if (!cache) { return compute(); }
    const store = cache[table];
    if (store.has(key)) { return store.get(key); }
    const value = compute();
    store.set(key, value);
    return value;
  }

  function fnv1a32(value) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function normalizeSpace(value) {
    return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function truncate(value, limit) {
    const text = String(value === undefined || value === null ? '' : value);
    return text.length <= limit ? text : text.slice(0, Math.max(0, limit - 1)) + '…';
  }

  function escapeTarget(value) {
    return normalizeSpace(value).replace(/\|/g, '\\|');
  }

  function styleOf(element) {
    return memo('style', element, () => {
      if (window.getComputedStyle) { return window.getComputedStyle(element); }
      return element.style || {};
    });
  }

  function attr(element, name) {
    return element.getAttribute ? String(element.getAttribute(name) || '') : '';
  }

  function hasAttr(element, name) {
    return !!(element.hasAttribute && element.hasAttribute(name));
  }

  function tagOf(element) {
    return String(element.tagName || '').toLowerCase();
  }

  function isContentEditableHost(element) {
    return hasAttr(element, 'contenteditable') &&
      EDITABLE_VALUES.has(attr(element, 'contenteditable').trim().toLowerCase());
  }

  function resetSession(session) {
    if (session === activeSession) { return; }
    for (const [element] of active) {
      try { element.removeAttribute(ID_ATTRIBUTE); } catch (_) {}
    }
    active = new Map();
    activeSession = session;
    sessionHash = fnv1a32(session);
    sequence = 0;
  }

  function nextId() {
    sequence++;
    if (sequence > 999999) { throw new Error('OBSERVER_ID_SPACE_EXHAUSTED'); }
    return `p25-${sessionHash}-${String(sequence).padStart(6, '0')}`;
  }

  function isSrOnly(style) {
    const width = parseFloat(style.width);
    const height = parseFloat(style.height);
    return (style.position === 'absolute' || style.position === 'fixed') &&
      Number.isFinite(width) && Number.isFinite(height) && width <= 1 && height <= 1 &&
      style.overflow === 'hidden' && !!(style.clip || style.clipPath);
  }

  function isHidden(element) {
    for (let node = element; node; node = node.parentElement) {
      const style = styleOf(node);
      if (style.display === 'none') { return true; }
      if (style.opacity !== undefined && style.opacity !== '' && Number(style.opacity) === 0) { return true; }
      if (String(attr(node, 'aria-hidden')).toLowerCase() === 'true') { return true; }
      if (hasAttr(node, 'hidden') || hasAttr(node, 'inert') || node.inert === true) { return true; }
      if (isSrOnly(style)) { return true; }
    }
    const style = styleOf(element);
    if (style.visibility === 'hidden' || style.visibility === 'collapse') { return true; }
    if (style.pointerEvents === 'none') { return true; }
    if (isSrOnly(style)) { return true; }
    if (typeof element.getClientRects === 'function' && element.getClientRects().length === 0) { return true; }
    const rect = element.getBoundingClientRect();
    return !rect || !(rect.width > 0) || !(rect.height > 0);
  }

  function inFirstLegend(fieldset, element) {
    const legend = fieldset.children ? Array.from(fieldset.children).find((child) =>
      String(child.tagName || '').toLowerCase() === 'legend') : undefined;
    if (!legend) { return false; }
    for (let node = element.parentElement; node && node !== fieldset; node = node.parentElement) {
      if (String(node.tagName || '').toLowerCase() === 'legend') { return node === legend; }
    }
    return false;
  }

  function inDisabledFieldset(element) {
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (String(node.tagName || '').toLowerCase() === 'fieldset' &&
          (node.disabled === true || hasAttr(node, 'disabled')) && !inFirstLegend(node, element)) {
        return true;
      }
    }
    return false;
  }

  function isDisabled(element) {
    if (element.disabled === true || hasAttr(element, 'disabled')) { return true; }
    if (String(attr(element, 'aria-disabled')).toLowerCase() === 'true') { return true; }
    return inDisabledFieldset(element);
  }

  function allLabels() {
    if (!document.querySelectorAll) { return []; }
    if (cache && cache.labels) { return cache.labels; }
    const labels = Array.from(document.querySelectorAll('label'));
    if (cache) { cache.labels = labels; }
    return labels;
  }

  function associatedLabels(element) {
    if (element.labels && typeof element.labels.length === 'number') { return Array.from(element.labels); }
    const labels = [];
    for (const label of allLabels()) {
      if ((attr(label, 'for') && attr(label, 'for') === attr(element, 'id')) || label.contains(element)) {
        labels.push(label);
      }
    }
    return labels;
  }

  function descendantImages(element) {
    if (typeof element.querySelectorAll === 'function') { return Array.from(element.querySelectorAll('img')); }
    if (!document.querySelectorAll) { return []; }
    return Array.from(document.querySelectorAll('img')).filter((image) => element.contains(image));
  }

  function hitTarget(element, info) {
    const tag = tagOf(element);
    if (info.operation !== 'check' || tag !== 'input' || !isHidden(element)) { return element; }
    return associatedLabels(element).find((label) => !isHidden(label)) || element;
  }

  function accessibleName(element) {
    const labelledBy = normalizeSpace(attr(element, 'aria-labelledby'));
    if (labelledBy) {
      const names = labelledBy.split(/\s+/).map((id) => {
        const target = document.getElementById ? document.getElementById(id) : null;
        return target ? normalizeSpace(target.textContent) : '';
      }).filter(Boolean);
      if (names.length) { return truncate(names.join(' '), 100); }
    }
    const ariaLabel = normalizeSpace(attr(element, 'aria-label'));
    if (ariaLabel) { return truncate(ariaLabel, 100); }
    const labels = associatedLabels(element).map((label) => normalizeSpace(label.textContent)).filter(Boolean);
    if (labels.length) { return truncate(labels.join(' '), 100); }

    const role = normalizeSpace(attr(element, 'role')).toLowerCase().split(/\s+/)[0];
    if (role && NAME_FROM_CONTENT_ROLES.has(role)) {
      const text = normalizeSpace(element.innerText || element.textContent);
      if (text) { return truncate(text, 100); }
    }

    const tag = tagOf(element);
    if (tag === 'input' && String(attr(element, 'type')).toLowerCase() === 'image') {
      const alt = normalizeSpace(attr(element, 'alt'));
      if (alt) { return truncate(alt, 100); }
    }
    if (tag === 'input' && CLICK_INPUT_TYPES.has(String(attr(element, 'type') || 'text').toLowerCase())) {
      const value = normalizeSpace(element.value);
      if (value) { return truncate(value, 100); }
    }
    if (tag === 'button' || tag === 'a' || tag === 'summary') {
      const text = normalizeSpace(element.innerText || element.textContent);
      if (text) { return truncate(text, 100); }
      const alt = descendantImages(element)
        .map((image) => normalizeSpace(attr(image, 'alt'))).filter(Boolean).join(' ');
      if (alt) { return truncate(alt, 100); }
    }
    const placeholder = normalizeSpace(attr(element, 'placeholder'));
    if (placeholder) { return truncate(placeholder, 100); }
    return truncate(normalizeSpace(attr(element, 'title')), 100);
  }

  function isSensitive(element) {
    const tag = String(element.tagName || '').toLowerCase();
    if (tag === 'input') {
      const type = String(attr(element, 'type') || 'text').toLowerCase();
      if (type === 'password' || type === 'hidden') { return true; }
      const autocomplete = String(attr(element, 'autocomplete')).toLowerCase().split(/\s+/);
      if (autocomplete.some((token) => SENSITIVE_AUTOCOMPLETE.has(token))) { return true; }
    } else if (tag !== 'textarea' && !isContentEditableHost(element)) {
      return false;
    }
    const semantic = [
      attr(element, 'id'), attr(element, 'name'), attr(element, 'placeholder'),
      attr(element, 'aria-label'),
      ...associatedLabels(element).map((label) => normalizeSpace(label.textContent))
    ].join(' ');
    return SENSITIVE_SEMANTIC.test(semantic);
  }

  function isEditableHost(element) {
    const tag = String(element.tagName || '').toLowerCase();
    if (tag === 'textarea') { return true; }
    if (tag === 'input') { return TEXT_INPUT_TYPES.has(String(attr(element, 'type') || 'text').toLowerCase()); }
    return isContentEditableHost(element);
  }

  function classify(element) {
    const tag = tagOf(element);
    const explicitRole = normalizeSpace(attr(element, 'role')).toLowerCase().split(/\s+/)[0];
    const role = explicitRole || '';
    const type = String(attr(element, 'type') || (tag === 'input' ? 'text' : '')).toLowerCase();

    if (role === 'button' || role === 'link' || role === 'tab') { return { role, operation: 'click' }; }
    if (role === 'textbox') { return { role, operation: 'fill' }; }
    if (role === 'combobox') {
      const editable = isEditableHost(element) && !isReadonlyFill(element, 'fill');
      return { role, operation: editable ? 'fill' : 'select' };
    }
    if (role === 'listbox') { return { role, operation: 'select' }; }
    if (role === 'checkbox' || role === 'radio' || role === 'switch') { return { role, operation: 'check' }; }
    if (role === 'scrollbar') { return { role, operation: 'scroll' }; }

    if (role && CLICK_ROLES.has(role)) { return { role, operation: 'click' }; }
    if (role && FILL_ROLES.has(role)) { return { role, operation: 'fill' }; }
    if (role && CHECK_ROLES.has(role)) { return { role, operation: 'check' }; }

    if (tag === 'button') { return { role: 'button', operation: 'click' }; }
    if (tag === 'input' && CLICK_INPUT_TYPES.has(type)) { return { role: 'button', operation: 'click' }; }
    if (tag === 'input' && (type === 'checkbox' || type === 'radio')) { return { role: type, operation: 'check' }; }
    if (tag === 'input' && TEXT_INPUT_TYPES.has(type)) { return { role: 'textbox', operation: 'fill' }; }
    if (tag === 'textarea') { return { role: 'textbox', operation: 'fill' }; }
    if (tag === 'select') { return { role: 'combobox', operation: 'select' }; }
    if (tag === 'a' && hasAttr(element, 'href')) { return { role: 'link', operation: 'click' }; }
    if (tag === 'summary') { return { role: 'button', operation: 'click' }; }
    if (isContentEditableHost(element)) {
      return { role: 'textbox', operation: 'fill' };
    }

    if (hasAttr(element, 'tabindex') && Number(attr(element, 'tabindex')) >= 0 && accessibleName(element)) {
      const scrollable = (element.scrollHeight > element.clientHeight) || (element.scrollWidth > element.clientWidth);
      if (scrollable) { return { role: 'scrollbar', operation: 'scroll' }; }
    }
    if (isScrollContainer(element)) { return { role: 'scrollbar', operation: 'scroll' }; }
    return null;
  }

  function isScrollContainer(element) {
    if (!(element.clientHeight >= MIN_SCROLL_BOX) || !(element.clientWidth >= MIN_SCROLL_BOX)) { return false; }
    const style = styleOf(element);
    const scrolls = (value) => value === 'auto' || value === 'scroll';
    const overflowY = style.overflowY || style.overflow;
    const overflowX = style.overflowX || style.overflow;
    return (scrolls(overflowY) && element.scrollHeight > element.clientHeight + 1) ||
      (scrolls(overflowX) && element.scrollWidth > element.clientWidth + 1);
  }

  function pageScroller() {
    const root = document.scrollingElement || document.documentElement;
    if (!root || !(root.scrollHeight > root.clientHeight + 1)) { return null; }
    return root;
  }

  function viewportInfo() {
    const root = document.scrollingElement || document.documentElement;
    const y = Math.round(window.scrollY || window.pageYOffset || (root && root.scrollTop) || 0);
    const height = Math.round(window.innerHeight || 0);
    const pageHeight = Math.round(Math.max(root && root.scrollHeight ? root.scrollHeight : 0, height));
    return `scroll_y=${y} viewport_h=${height} page_h=${pageHeight} ` +
      `more_above=${y > 0} more_below=${y + height < pageHeight - 1}`;
  }

  function isReadonlyFill(element, operation) {
    if (operation !== 'fill') { return false; }
    return element.readOnly === true || hasAttr(element, 'readonly') ||
      String(attr(element, 'aria-readonly')).toLowerCase() === 'true';
  }

  function visibleIntersectionRect(element) {
    const rect = element.getBoundingClientRect();
    if (!rect) { return null; }
    let left = Math.max(0, rect.left);
    let top = Math.max(0, rect.top);
    let right = Math.min(window.innerWidth, rect.right);
    let bottom = Math.min(window.innerHeight, rect.bottom);
    for (let node = element.parentElement; node; node = node.parentElement) {
      const style = styleOf(node);
      const clips = [style.overflow, style.overflowX, style.overflowY]
        .some((value) => value === 'hidden' || value === 'clip' || value === 'scroll' || value === 'auto');
      if (!clips) { continue; }
      const parentRect = node.getBoundingClientRect();
      left = Math.max(left, parentRect.left);
      top = Math.max(top, parentRect.top);
      right = Math.min(right, parentRect.right);
      bottom = Math.min(bottom, parentRect.bottom);
    }
    if (!(right - left > 0) || !(bottom - top > 0)) { return null; }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function isOccluded(element, rect) {
    if (typeof document.elementFromPoint !== 'function') { return false; }
    const x = rect.left;
    const y = rect.top;
    const points = [
      [x + rect.width / 2, y + rect.height / 2],
      [x + rect.width * 0.25, y + rect.height * 0.25],
      [x + rect.width * 0.75, y + rect.height * 0.25],
      [x + rect.width * 0.25, y + rect.height * 0.75],
      [x + rect.width * 0.75, y + rect.height * 0.75]
    ];
    for (const [px, py] of points) {
      const hit = document.elementFromPoint(px, py);
      if (hit && (hit === element || element.contains(hit))) { return false; }
    }
    return true;
  }

  function eachElement(root, visit) {
    let stopped = false;
    const stop = () => { stopped = true; };
    if (document.createTreeWalker) {
      const walker = document.createTreeWalker(root, 1, null, false);
      let node = walker.nextNode();
      while (node && !stopped) {
        visit(node, stop);
        node = walker.nextNode();
      }
      return;
    }
    const nodes = document.querySelectorAll ? document.querySelectorAll('*') : [];
    for (const node of nodes) {
      if (stopped) { break; }
      visit(node, stop);
    }
  }

  function collectSensitiveNodes(context) {
    const sensitive = new Set();
    let scanned = 0;
    let truncated = false;
    eachElement(document.body || document.documentElement, (element, stop) => {
      if (++scanned > MAX_SCAN_NODES) { truncated = true; stop(); return; }
      if ((scanned & 255) === 0) { assertCancelled(context); }
      if (!isSensitive(element)) { return; }
      sensitive.add(element);
      for (const label of associatedLabels(element)) { sensitive.add(label); }
    });
    return { sensitive, truncated };
  }

  function extractVisibleText(sensitive, excluded) {
    const root = document.body || document.documentElement;
    if (!root) { return { text: '', truncated: false }; }
    const parts = [];
    let truncated = false;
    let visited = 0;
    const walk = (node) => {
      if (truncated) { return; }
      if (++visited > MAX_TEXT_NODES) { truncated = true; return; }
      if (node.nodeType === 3) {
        const text = normalizeSpace(node.nodeValue);
        if (text) { parts.push(text); }
        return;
      }
      if (node.nodeType !== 1) { return; }
      const tag = String(node.tagName || '').toLowerCase();
      if (['script', 'style', 'noscript', 'template', 'input', 'select', 'textarea'].includes(tag) ||
          isContentEditableHost(node)) { return; }
      if (sensitive.has(node) || excluded.has(node)) { return; }
      const style = styleOf(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' ||
          (style.opacity !== undefined && style.opacity !== '' && Number(style.opacity) === 0) ||
          String(attr(node, 'aria-hidden')).toLowerCase() === 'true' || hasAttr(node, 'hidden') ||
          hasAttr(node, 'inert') || node.inert === true || isSrOnly(style)) { return; }
      for (const child of node.childNodes || []) { walk(child); }
    };
    walk(root);
    return { text: truncate(parts.join(' '), TEXT_LIMIT), truncated };
  }

  function stateOf(element) {
    const tag = String(element.tagName || '').toLowerCase();
    const checked = element.checked === true ? 'true' : (element.checked === false ? 'false' : '');
    const selectedIndex = tag === 'select' && Number.isFinite(element.selectedIndex) ? String(element.selectedIndex) : '-1';
    let valueLength = 0;
    if (tag === 'input' || tag === 'textarea') {
      valueLength = String(element.value || '').length;
    }
    return [
      checked,
      selectedIndex,
      attr(element, 'aria-checked'),
      attr(element, 'aria-selected'),
      attr(element, 'aria-expanded'),
      String(valueLength)
    ];
  }

  function encodeRevisionField(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '\\n');
  }

  function buildRevision(entries) {
    const canonical = entries.map((entry) => {
      const fields = [entry.id, entry.role, entry.name, entry.operations.join(',')].concat(entry.state);
      return fields.map(encodeRevisionField).join('|');
    }).join('\n');
    return `rev-${fnv1a32(canonical)}`;
  }

  function buildSummary(title, text, elements, truncated, hitTestAvailable, viewport, scanMs) {
    const counts = { click: 0, fill: 0, select: 0, check: 0, scroll: 0 };
    for (const element of elements) {
      if (counts[element.operations[0]] !== undefined) { counts[element.operations[0]]++; }
    }
    let clipped = elements.length > TARGET_LIMIT;
    const targets = elements.slice(0, TARGET_LIMIT).map((element) => {
      const name = escapeTarget(element.name);
      if (name.length > TARGET_NAME_LIMIT) { clipped = true; }
      return `${truncate(name, TARGET_NAME_LIMIT)}|${element.role}|${element.operations[0]}`;
    }).join('; ') || '无';
    const titleText = normalizeSpace(title) || '未命名页面';
    const bodyText = normalizeSpace(text) || '无可读正文';
    if (titleText.length > TITLE_LIMIT || bodyText.length > TEXT_LIMIT || targets.length > 2400) { clipped = true; }
    const effectiveTruncated = truncated || clipped;
    const limits = [
      'shadow_dom=skipped', 'canvas=skipped', 'iframe=skipped',
      `hit_test=${hitTestAvailable ? 'ok' : 'unavailable'}`,
      viewport,
      `scan_ms=${scanMs}`,
      `truncated=${effectiveTruncated ? 'true' : 'false'}`
    ].join(' ');
    if (limits.length > LIMITS_LIMIT) { clipped = true; }
    let summary = [
      `title: ${truncate(titleText, TITLE_LIMIT)}`,
      `text: ${truncate(bodyText, TEXT_LIMIT)}`,
      `counts: click=${counts.click} fill=${counts.fill} select=${counts.select} check=${counts.check} scroll=${counts.scroll}`,
      `targets: ${truncate(targets, 2400)}`,
      `limits: ${truncate(limits, LIMITS_LIMIT)}`
    ].join('\n');
    if (summary.length > MAX_SUMMARY) { summary = summary.slice(0, MAX_SUMMARY); clipped = true; }
    return { summary, truncated: clipped };
  }

  function toPageElement(entry) {
    return { id: entry.id, role: entry.role, name: entry.name, operations: entry.operations.slice() };
  }

  function envelopeLength(snapshot, context, args) {
    const envelope = {
      version: 1,
      session: context && context.session ? context.session : args.session,
      id: context && context.requestId ? context.requestId : 'observer-test',
      type: 'bridge.result',
      payload: JSON.stringify(snapshot),
      ok: true,
      error: ''
    };
    return JSON.stringify(envelope).length;
  }

  function assertUrl(args) {
    let current;
    let expected;
    try {
      current = new URL(location.href).href;
      expected = new URL(args.url).href;
    } catch (_) {
      throw new Error('BAD_OBSERVER_INPUT');
    }
    if (current !== expected) { throw new Error('PAGE_URL_CHANGED'); }
  }

  function assertCancelled(context) {
    if (context && context.signal && context.signal.aborted) { throw new Error('CANCELLED'); }
  }

  function snapshot(method, args, context) {
    if (method !== 'snapshot') { throw new Error('UNSUPPORTED_OBSERVER_METHOD'); }
    if (!args || typeof args.session !== 'string' || !args.session ||
        typeof args.url !== 'string' || !args.url || typeof args.title !== 'string') {
      throw new Error('BAD_OBSERVER_INPUT');
    }
    if (!context || context.session !== args.session) { throw new Error('PAGE_CHANGED'); }
    assertCancelled(context);
    assertUrl(args);
    resetSession(args.session);
    cache = { style: new Map() };
    try {
      return scan(args, context);
    } finally {
      cache = null;
    }
  }

  function scan(args, context) {
    const startedAt = Date.now();
    const previous = active;
    const current = new Map();
    const candidates = [];
    const excluded = new Set();
    const sensitiveResult = collectSensitiveNodes(context);
    const sensitive = sensitiveResult.sensitive;
    let scanBudgetExceeded = sensitiveResult.truncated;
    let truncated = sensitiveResult.truncated;
    let scanned = 0;
    const root = document.body || document.documentElement;

    const include = (element, role, name, operation) => {
      const id = previous.get(element) || nextId();
      current.set(element, id);
      candidates.push({ element, id, role, name, operations: [operation], state: stateOf(element) });
    };

    try {
      const page = pageScroller();
      if (page) { include(page, 'scrollbar', PAGE_SCROLL_NAME, 'scroll'); }
      eachElement(root, (element, stop) => {
        if (++scanned > MAX_SCAN_NODES) { scanBudgetExceeded = true; truncated = true; stop(); return; }
        if ((scanned & 255) === 0) { assertCancelled(context); }
        const info = classify(element);
        if (!info) { return; }
        if (isSensitive(element) || isDisabled(element) || isReadonlyFill(element, info.operation)) {
          excluded.add(element); return;
        }
        const target = hitTarget(element, info);
        if (isHidden(target)) { excluded.add(element); return; }
        const rect = visibleIntersectionRect(target);
        if (!rect || isOccluded(target, rect)) { excluded.add(element); return; }
        include(element, info.role, accessibleName(element), info.operation);
        if (candidates.length >= MAX_ELEMENTS) { truncated = true; stop(); }
      });
      assertCancelled(context);
      assertUrl(args);

      const textResult = scanBudgetExceeded ? { text: '', truncated: true } : extractVisibleText(sensitive, excluded);
      truncated = truncated || textResult.truncated;
      const hitTestAvailable = typeof document.elementFromPoint === 'function';
      const viewport = viewportInfo();
      const scanMs = Math.max(0, Date.now() - startedAt);
      let entries = candidates.slice(0, MAX_ELEMENTS);
      let summaryText = textResult.text;
      let snapshotValue = {
        version: SNAPSHOT_VERSION,
        pageSession: args.session,
        url: args.url,
        title: truncate(normalizeSpace(document.title || args.title), 300),
        revision: '',
        summary: '',
        elements: entries.map(toPageElement)
      };

      const rebuild = () => {
        snapshotValue.revision = buildRevision(entries);
        const built = buildSummary(snapshotValue.title, summaryText,
          snapshotValue.elements, truncated, hitTestAvailable, viewport, scanMs);
        snapshotValue.summary = built.summary;
        truncated = truncated || built.truncated;
      };
      rebuild();

      while (envelopeLength(snapshotValue, context, args) > MAX_WIRE_LENGTH && entries.length > 0) {
        entries = entries.slice(0, -1);
        snapshotValue.elements = entries.map(toPageElement);
        truncated = true;
        rebuild();
      }
      if (envelopeLength(snapshotValue, context, args) > MAX_WIRE_LENGTH && summaryText.length > 0) {
        summaryText = truncate(summaryText, 400);
        truncated = true;
        rebuild();
      }
      if (envelopeLength(snapshotValue, context, args) > MAX_WIRE_LENGTH) {
        throw new Error('OBSERVER_RESULT_TOO_LARGE');
      }

      for (const [element] of previous) {
        if (!current.has(element)) {
          try { element.removeAttribute(ID_ATTRIBUTE); } catch (_) {}
        }
      }
      const returnedElements = new Set(entries.map((entry) => entry.element));
      for (const [element, id] of current) {
        if (returnedElements.has(element)) {
          try { element.setAttribute(ID_ATTRIBUTE, id); } catch (_) {}
        } else {
          try { element.removeAttribute(ID_ATTRIBUTE); } catch (_) {}
        }
      }
      active = new Map(entries.map((entry) => [entry.element, entry.id]));
      return snapshotValue;
    } catch (error) {
      for (const [element, id] of current) {
        if (!previous.has(element)) {
          try { element.removeAttribute(ID_ATTRIBUTE); } catch (_) {}
        }
      }
      throw error;
    }
  }

  window.P25Platform.registerModule('observer', snapshot, {
    version: PLUGIN_VERSION,
    methods: ['snapshot']
  });
})();
