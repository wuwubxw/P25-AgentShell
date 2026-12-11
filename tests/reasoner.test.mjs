import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require(process.env.P25_TYPESCRIPT || 'D:/DevEco Studio/tools/ohpm/node_modules/typescript/lib/typescript.js');
const cache = new Map();
let gatewayReply = { text: '模型回答', mode: 'live' };
let gatewayError = undefined;
let gatewayCancelled = false;

class StubGateway {
  async ask() {
    if (gatewayError) throw gatewayError;
    return gatewayReply;
  }
  cancel() { gatewayCancelled = true; }
}

function load(name) {
  if (name === 'ModelGateway') return { ModelGateway: StubGateway };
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

const { PlannerReasoner } = load('PlannerReasoner');
const elements = [
  { id: 'query', role: 'searchbox', name: '搜索商品', operations: ['fill'] },
  { id: 'search', role: 'button', name: '搜索', operations: ['click'] },
  { id: 'pay', role: 'button', name: '立即付款', operations: ['click'] }
];
const snapshot = { version: 1, pageSession: 'p1', url: 'https://shop.test/', title: '商城',
  revision: 'r1', summary: '商城摘要', elements };
const request = (question, endpoint = '') => ({ version: 1, question, mode: 'task', snapshot,
  modelEndpoint: endpoint, history: [] });

test('C reasoner binds deterministic plans without requiring a model endpoint', async () => {
  const reply = await new PlannerReasoner().respond(request('搜索“键盘”，点击搜索'));
  assert.equal(reply.kind, 'plan');
  assert.equal(reply.source, 'local');
  assert.deepEqual(Array.from(reply.steps, item => item.targetId), ['query', 'search']);
});

test('C accepts only constrained live-model JSON for unsupported local intents', async () => {
  gatewayReply = { mode: 'live', text: JSON.stringify({ text: '点击搜索按钮', steps: [
    { id: 'm1', operation: 'click', targetId: 'search', value: '', expected: '出现搜索结果' }
  ] }) };
  const reply = await new PlannerReasoner().respond(request('完成页面里的主要操作', 'https://relay.test/ask'));
  assert.equal(reply.kind, 'plan');
  assert.equal(reply.source, 'live');
  assert.equal(reply.steps[0].targetId, 'search');
});

test('C blocks invented targets, unsafe payment targets and mock plans', async () => {
  const reasoner = new PlannerReasoner();
  gatewayReply = { mode: 'live', text: JSON.stringify({ text: '错误目标', steps: [
    { id: 'm1', operation: 'click', targetId: 'invented', value: '', expected: '完成' }
  ] }) };
  let reply = await reasoner.respond(request('完成页面里的主要操作', 'https://relay.test/ask'));
  assert.equal(reply.kind, 'answer');assert.equal(reply.steps.length, 0);

  gatewayReply = { mode: 'live', text: JSON.stringify({ text: '付款', steps: [
    { id: 'm2', operation: 'click', targetId: 'pay', value: '', expected: '付款成功' }
  ] }) };
  reply = await reasoner.respond(request('完成页面操作但不要付款', 'https://relay.test/ask'));
  assert.equal(reply.kind, 'answer');assert.equal(reply.steps.length, 0);

  gatewayReply = { mode: 'mock', text: '{}' };
  reply = await reasoner.respond(request('完成页面里的主要操作', 'https://relay.test/ask'));
  assert.equal(reply.kind, 'answer');assert.equal(reply.source, 'mock');assert.equal(reply.steps.length, 0);
});

test('C cancellation reaches the active inference gateway', () => {
  gatewayCancelled = false;
  new PlannerReasoner().cancel();
  assert.equal(gatewayCancelled, true);
});

test('C uses the previous clarification turn to resolve a target', async () => {
  const reasoner = new PlannerReasoner();
  const ambiguousSnapshot = { ...snapshot, elements: [
    { id: 'left', role: 'button', name: '左侧按钮', operations: ['click'] },
    { id: 'right', role: 'button', name: '右侧按钮', operations: ['click'] }
  ] };
  const first = await reasoner.respond({ ...request('点击按钮'), snapshot: ambiguousSnapshot });
  assert.equal(first.kind, 'answer');
  const second = await reasoner.respond({ ...request('左侧按钮'), snapshot: ambiguousSnapshot, history: [
    { role: 'user', text: '点击按钮' }, { role: 'assistant', text: first.text }
  ] });
  assert.equal(second.kind, 'plan');
  assert.equal(second.steps[0].targetId, 'left');
});

test('TeamBindings exports the real C reasoner and answer failures fall back locally', async () => {
  const { TEAM_REASONER } = load('TeamBindings');
  assert.equal(TEAM_REASONER.name, 'C 混合意图规划器');
  gatewayError = new Error('offline');
  const reply = await TEAM_REASONER.respond({ ...request('页面是什么？', 'https://relay.test/ask'), mode: 'answer' });
  gatewayError = undefined;
  assert.equal(reply.kind, 'answer');assert.equal(reply.source, 'local');assert.match(reply.text, /通道不可用/);
});
