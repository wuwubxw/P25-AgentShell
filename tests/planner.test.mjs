import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require(process.env.P25_TYPESCRIPT || 'D:/DevEco Studio/tools/ohpm/node_modules/typescript/lib/typescript.js');
const cache = new Map();

function load(name) {
  if (cache.has(name)) return cache.get(name);
  const source = fs.readFileSync(new URL('../entry/src/main/ets/platform/' + name + '.ets', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: path => load(path.replace('./', '')) });
  cache.set(name, module.exports);
  return module.exports;
}

const { IntentPlanner } = load('IntentPlanner');

function snapshot(elements) {
  return {
    version: 1, pageSession: 'page-c', url: 'https://shop.test/', title: '测试商城',
    revision: 'rev-c', summary: '商城测试页', elements
  };
}

const element = (id, role, name, operation) => ({ id, role, name, operations: [operation] });

test('C splits a shopping sentence into bounded DSL steps and honors do-not-pay', () => {
  const planner = new IntentPlanner();
  const page = snapshot([
    element('search-input', 'searchbox', '搜索商品', 'fill'),
    element('search-button', 'button', '搜索', 'click'),
    element('add-cart', 'button', '加入购物车', 'click'),
    element('pay', 'button', '立即付款', 'click')
  ]);
  const decision = planner.plan('搜索“无线耳机”，点击搜索，然后加入购物车，不要付款', page);
  assert.equal(decision.status, 'ready');
  assert.deepEqual(Array.from(decision.actions, item => [item.type, item.sid, item.args]), [
    ['fill', 'search-input', '无线耳机'],
    ['click', 'search-button', ''],
    ['click', 'add-cart', '']
  ]);
  assert.equal(decision.actions.some(item => item.sid === 'pay'), false);
  assert.equal(decision.actions.find(item => item.type === 'click').maxRetries, 0);
});

test('C produces fill/select/check DSL with explicit preconditions and expectations', () => {
  const planner = new IntentPlanner();
  const page = snapshot([
    element('name', 'textbox', '姓名', 'fill'),
    element('city', 'combobox', '城市', 'select'),
    element('terms', 'checkbox', '同意条款', 'check')
  ]);
  const decision = planner.plan('填写姓名张三，选择城市上海，勾选同意条款', page);
  assert.equal(decision.status, 'ready');
  assert.deepEqual(Array.from(decision.actions, item => item.args), ['张三', '上海', 'true']);
  assert.equal(decision.actions[0].precondition.kind, 'target_supports');
  assert.equal(decision.actions[1].expect.kind, 'selected_value');
  assert.equal(decision.actions[2].expect.kind, 'checked_state');
});

test('C keeps value characters such as the 先 in a person title', () => {
  const planner = new IntentPlanner();
  const page = snapshot([element('salutation', 'textbox', '称呼', 'fill')]);
  const decision = planner.plan('请先填写称呼张先生', page);
  assert.equal(decision.status, 'ready');
  assert.equal(decision.actions[0].args, '张先生');
});

test('C asks for disambiguation instead of guessing between equal targets', () => {
  const planner = new IntentPlanner();
  const page = snapshot([
    element('left', 'button', '左侧按钮', 'click'),
    element('right', 'button', '右侧按钮', 'click')
  ]);
  const decision = planner.plan('点击按钮', page);
  assert.equal(decision.status, 'clarify');
  assert.equal(decision.actions.length, 0);
  assert.deepEqual(Array.from(decision.candidates), ['左侧按钮', '右侧按钮']);
});

test('C refuses a payment target when the same request says not to pay', () => {
  const planner = new IntentPlanner();
  const page = snapshot([element('pay', 'button', '去结算付款', 'click')]);
  const decision = planner.plan('点击去结算，但是不要付款', page);
  assert.equal(decision.status, 'clarify');
  assert.equal(decision.actions.length, 0);
});

test('C replanning excludes the failed target and never repeats completed actions', () => {
  const planner = new IntentPlanner();
  const page = snapshot([
    element('failed-cart', 'button', '加入购物车', 'click'),
    element('alternate-cart', 'button', '加入购物车', 'click')
  ]);
  const decision = planner.replan('加入购物车', page, 'failed-cart', []);
  assert.equal(decision.status, 'ready');
  assert.equal(decision.actions.length, 1);
  assert.equal(decision.actions[0].sid, 'alternate-cart');
  assert.match(decision.actions[0].id, /^c-retry-/);
});
