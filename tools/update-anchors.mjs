import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const anchors = [
  ['entry/src/main/ets/entryability/EntryAbility.ets', 'EntryAbility.onWindowStageCreate', 'onWindowStageCreate(', '加载 ArkUI 主页面'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.build', '  build() {', '原生 App 与 Web 组件'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.installBridge', 'private async installBridge(', '读取打包脚本并在页面完成后注入'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.openPage', 'private openPage(', 'HTTPS 地址输入与打开'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.onPageBegin', '.onPageBegin(', '跳转时取消旧页面通信'],
  ['entry/src/main/ets/platform/NativeBridge.ets', 'NativeBridge.postMessage', '  postMessage(', '网页唯一暴露的原生入口'],
  ['entry/src/main/ets/platform/BrowserPlatform.ets', 'BrowserPlatform.reset', '  reset()', '会话轮换与挂起请求取消'],
  ['entry/src/main/ets/platform/BrowserPlatform.ets', 'BrowserPlatform.install', '  install(', '注入与版本握手的幂等入口'],
  ['entry/src/main/ets/platform/BrowserPlatform.ets', 'BrowserPlatform.callModule', '  callModule(', 'B/D 的原生调用入口'],
  ['entry/src/main/ets/platform/BrowserPlatform.ets', 'BrowserPlatform.request', '  private request(', '编号、大小限制、并发上限、超时'],
  ['entry/src/main/ets/platform/BrowserPlatform.ets', 'BrowserPlatform.receive', '  receive(', '解析网页结果并关联原请求'],
  ['entry/src/main/ets/platform/BrowserPlatform.ets', 'BrowserPlatform.connect', '  private async connect(', '必需插件名称与版本握手'],
  ['entry/src/main/ets/platform/BrowserPlatform.ets', 'BrowserPlatform.cancelAll', '  cancelAll(', '取消原生挂起请求并向页面发送信号'],
  ['entry/src/main/ets/platform/NavigationPolicy.ets', 'matchesCaller', 'export function matchesCaller(', '系统调用者URL与当前页面边界'],
  ['entry/src/main/ets/platform/PluginAssets.ets', 'PLUGIN_ASSETS', 'export const PLUGIN_ASSETS', '团队可信资源清单'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.checkConnection', '  private async checkConnection(', '真实NAPI与页面组件运行检查'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.failPage', '  private failPage(', '主文档失败状态与URL锁存'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.checkFrame', '  private async checkFrame(', '真实子页面隔离验收'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.replyToDemo', '  private async replyToDemo(', '原生收件箱回复网页并核对送达'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.assistantPanel', '  assistantPanel()', '完整原生助手前端与确认、结果、撤销入口'],
  ['entry/src/main/ets/platform/AssistantContracts.ets', 'AssistantPorts', 'export interface AssistantPorts', 'B/C/D 原生端口契约'],
  ['entry/src/main/ets/platform/AssistantSession.ets', 'AssistantSession.submit', '  async submit(', '问题、快照、同页历史与 C 接线'],
  ['entry/src/main/ets/platform/AssistantSession.ets', 'AssistantSession.tryReplan', '  private async tryReplan(', 'D 失败后重新观察并请求 C 替代计划'],
  ['entry/src/main/ets/platform/AssistantSession.ets', 'AssistantSession.confirm', '  async confirm(', '原生确认后逐步调用 D 并核对结果'],
  ['entry/src/main/ets/platform/AssistantSession.ets', 'AssistantSession.undo', '  async undo(', '使用 D 回执撤销最近一步并核对结果'],
  ['entry/src/main/ets/platform/AssistantSession.ets', 'AssistantSession.pageChanged', '  pageChanged()', '跳页取消、旧结果隔离与前端恢复'],
  ['entry/src/main/ets/platform/AssistantAdapters.ets', 'WebObserverAdapter', 'export class WebObserverAdapter', 'B 的网页 RPC 适配器'],
  ['entry/src/main/ets/platform/AssistantAdapters.ets', 'WebExecutorAdapter', 'export class WebExecutorAdapter', 'D 的执行与撤销适配器'],
  ['entry/src/main/ets/platform/TeamBindings.ets', 'TEAM_REASONER', 'export const TEAM_REASONER', 'C 原生实现的单一接入位置'],
  ['entry/src/main/ets/platform/IntentPlanner.ets', 'ActionSpec', 'export interface ActionSpec', 'C 含前置/后置条件与重试语义的内部动作 DSL'],
  ['entry/src/main/ets/platform/IntentPlanner.ets', 'IntentPlanner.plan', '  plan(', '自然语言拆步、目标匹配、消歧与付款排除'],
  ['entry/src/main/ets/platform/IntentPlanner.ets', 'IntentPlanner.replan', '  replan(', '排除失败目标和已完成动作的替代规划'],
  ['entry/src/main/ets/platform/PlannerReasoner.ets', 'PlannerReasoner.validateModelSteps', '  private validateModelSteps(', '模型 JSON 的动作白名单、目标与安全约束校验'],
  ['entry/src/main/ets/platform/PlannerReasoner.ets', 'PlannerReasoner.respond', '  async respond(', 'C 本地优先、模型兜底的 ReasonerPort 入口'],
  ['entry/src/main/ets/platform/AssistantFixtures.ets', 'FixtureReasoner', 'export class FixtureReasoner', '只在专用验收页启用的模拟接口'],
  ['entry/src/main/resources/rawfile/workspace.html', 'workspace', '<div class="tag">', '正式首页网页区与助手区的说明'],
  ['entry/src/main/resources/rawfile/demo.html', 'demo.messageForm', "document.getElementById('message-form').onsubmit", '体验页真实文本发送入口'],
  ['entry/src/main/resources/rawfile/demo.html', 'demo.reply', "window.P25Platform.registerModule('demo'", '网页以纯文本显示原生回复'],
  ['entry/src/main/resources/rawfile/platform/bootstrap.js', 'P25Platform.emitDemoMessage', '      emitDemoMessage(', '有长度与生命周期限制的文本演示事件'],
  ['entry/src/main/cpp/napi_init.cpp', 'InspectText', 'static napi_value InspectText(', 'C++ NAPI字符串转换与UTF-8字节数'],
  ['entry/src/main/cpp/napi_init.cpp', 'RegisterP25Bridge', 'extern "C" __attribute__((constructor))', '应用原生模块注册'],
  ['entry/src/main/resources/rawfile/platform/health.js', 'platform_health', 'window.P25Platform.registerModule', '平台插件与可取消、隔离自检'],
  ['entry/src/main/resources/rawfile/platform/bootstrap.js', '__P25Install', 'window.__P25Install =', '主页面脚本初始化'],
  ['entry/src/main/resources/rawfile/platform/bootstrap.js', 'P25Platform.registerModule', '      registerModule(', 'B/D 的 JS 模块注册入口'],
  ['entry/src/main/resources/rawfile/platform/bootstrap.js', 'P25Platform.receive', '      receive(', '异步消息分派与结果回传'],
  ['entry/src/main/ets/platform/ModelGateway.ets', 'ModelGateway.ask', '  async ask(', '原生 HTTP、超时、响应校验与资源释放'],
  ['tools/model-relay.mjs', 'createRelay', 'export function createRelay(', 'mock/live 网络中转，密钥仅在进程环境'],
  ['tools/build.ps1', 'ASCII_staging', '$buildRoot =', '中文源码目录的英文临时构建适配'],
  ['entry/src/main/resources/rawfile/modules/observer.js', 'observer.snapshot', '  function snapshot(', 'B 一次性 DOM 快照入口与 SPA/会话校验'],
  ['entry/src/main/resources/rawfile/modules/observer.js', 'observer.accessibleName', '  function accessibleName(', 'B 可访问名称提取与输入值隔离'],
  ['entry/src/main/resources/rawfile/modules/observer.js', 'observer.visibility', '  function isHidden(', 'B 可见性、禁用与敏感交互过滤'],
  ['entry/src/main/resources/rawfile/modules/observer.js', 'observer.occlusion', '  function isOccluded(', 'B 基于坐标采样的遮挡判定'],
  ['entry/src/main/resources/rawfile/modules/observer.js', 'observer.revision', '  function buildRevision(', 'B 规范化状态拼接与 FNV-1a revision'],
  ['entry/src/main/resources/rawfile/modules/observer.js', 'observer.summary', '  function buildSummary(', 'B 五行结构化摘要与传输预算'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.inspectCurrentObserver', '  private inspectCurrentObserver(', 'B 当前网页实时 DOM 快照开发验收入口'],
  ['entry/src/main/ets/pages/Index.ets', 'Index.checkObserver', '  private async checkObserver(', 'B 真实 DOM 快照开发验收入口']
];
const rows = anchors.map(([file, symbol, needle, purpose]) => {
  const lines = fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/);
  const line = lines.findIndex(value => value.includes(needle)) + 1;
  if (!line) throw new Error(`Missing anchor: ${file}#${symbol}`);
  return `| \`${file}:${line}#${symbol}\` | ${purpose} |`;
});
fs.writeFileSync(path.join(root, 'docs/源码锚点.md'), '# P25 工程源码锚点\n\n由 `node tools/update-anchors.mjs` 从当前源码生成；改代码后重新运行。这里只证明对应实现存在，运行效果仍须引用验证记录。`evidence/source-sha256.txt` 按 UTF-8、LF 换行计算，避免 Windows/Git 换行转换造成摘要不一致。\n\n| 文件:行号#符号 | 用途 |\n|---|---|\n' + rows.join('\n') + '\n');
const codeFiles = [...new Set(anchors.map(a => a[0]))];
const hashes = codeFiles.map(file => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n')).digest('hex')}  ${file}`);
fs.mkdirSync(path.join(root, 'evidence'), { recursive: true });
fs.writeFileSync(path.join(root, 'evidence/source-sha256.txt'), hashes.join('\n') + '\n');
console.log(`Generated ${rows.length} source anchors.`);
