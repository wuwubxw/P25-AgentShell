# Research: B 页面理解模块

> 只描述调研时现状，不含实现方案。分支：`feature/b-page-observer`；调研时 HEAD：`3e3c701`。后续评审决策见 `proposal.md`，本文件保留调研时的未决问题作为证据。

## 结论摘要

- 仓库当前没有真实 B 实现：不存在 `entry/src/main/resources/rawfile/modules/`，`PLUGIN_ASSETS` 只注册了 `platform_health`。
- A 已提供完整的 `observer.snapshot` 类型化契约、网页插件注册/注入、异步调用、取消和页面身份校验，B 可以以自包含网页插件形式接入。
- B 的输入是 `{ session, url, title }`，输出是 `PageSnapshot`；A 会校验版本、页面身份、摘要、元素数量、ID 唯一性和字段长度。
- 普通模式当前还缺少 C：`TEAM_REASONER` 为 `undefined`。因此即使接入 B，完整问答链路仍会被 A 的缺失模块检查阻止，B 需要通过独立测试或专用验收路径验证。
- D 只接收 `PageSnapshot + step.targetId`，没有 selector 或坐标；元素 ID 与 DOM 的映射规则、revision 的语义仍需 B/C/D 共同确认。

## 关键文件与位置

| 关注点 | 文件:行号 | 说明 |
| --- | --- | --- |
| B 原生端口与快照类型 | `entry/src/main/ets/platform/AssistantContracts.ets:2-7` | `PageContext`、`PageSnapshot`、`PageElement`、`ObserverPort` |
| B 网页适配器 | `entry/src/main/ets/platform/AssistantAdapters.ets:5-11` | 将 `PageContext` 序列化后调用 `observer.snapshot` |
| 原生模块调用 | `entry/src/main/ets/platform/BrowserPlatform.ets:116-119` | `callModule` 封装 `module.call` 请求 |
| 网页模块分派 | `entry/src/main/resources/rawfile/platform/bootstrap.js:89-97` | 调用注册 handler，并传入 `signal/requestId/session` |
| 快照结构校验 | `entry/src/main/ets/platform/AssistantSession.ets:107-114` | 校验版本、页面身份、长度、数量和 ID 唯一性 |
| 助手提交流程 | `entry/src/main/ets/platform/AssistantSession.ets:129-170` | 缺失模块检查、观察、快照校验、调用 C |
| 计划执行入口 | `entry/src/main/ets/platform/AssistantSession.ets:180-200` | 确认后把同一 snapshot 和 step 交给 D |
| 普通模式端口创建 | `entry/src/main/ets/pages/Index.ets:81-91` | `WebObserverAdapter`、`TEAM_REASONER`、`WebExecutorAdapter` |
| 当前 C 绑定 | `entry/src/main/ets/platform/TeamBindings.ets:3-5` | `TEAM_REASONER` 当前为 `undefined` |
| 插件清单 | `entry/src/main/ets/platform/PluginAssets.ets:7-10` | 当前仅 `platform_health` |
| 注入与握手 | `entry/src/main/ets/platform/BrowserPlatform.ets:33-85` | 注入 bootstrap、按序注入插件、校验名称和版本 |
| 页面安装入口 | `entry/src/main/ets/pages/Index.ets:179-216` | 读取 rawfile 并安装 bridge/plugins |
| B 骨架 | `examples/observer.stub.js:1-11` | 明确未实现，默认不注入 |
| B 相关自动测试 | `tests/assistant.test.mjs:33-47`、`tests/assistant.test.mjs:63-67`、`tests/assistant.test.mjs:94-100` | 缺失 B、快照进入 C、错误身份/重复 ID、适配器路由 |
| 插件与传输测试 | `tests/platform.test.mjs:96-108`、`tests/platform.test.mjs:168-197`、`tests/platform.test.mjs:271-326` | 模块分派、插件握手、方法导出、取消、超时 |
| B 接入文档 | `docs/A助手接入指南.md:39`、`docs/A助手接入指南.md:77` | B/D 字段、版本、绑定和限制 |
| 协议文档 | `docs/PROTOCOL.md:59-65` | 当前 observer 调用示例仍为旧参数 `'{}'` |

## 数据流

1. 用户在原生助手面板提交问题。
2. `AssistantSession.submit` 检查 B/C/D 是否接入；缺失时进入 `blocked`，不调用假服务。
3. B 已接入时，`WebObserverAdapter.snapshot(page)` 将 `PageContext` 序列化。
4. `BrowserPlatform.callModule('observer', 'snapshot', args)` 生成带 `version/session/id/type/payload` 的传输信封。
5. 网页 `bootstrap.js` 校验信封和 session，调用 `observer` 模块的 `snapshot` handler。
6. B handler 接收 `{ session, url, title }` 及 `{ signal, requestId, session }`，返回 `PageSnapshot`。
7. 结果经 `bridge.result` 回到原生，`BrowserPlatform.receive` 关联 pending id。
8. `AssistantSession.validSnapshot` 校验结构，并要求 `pageSession/url` 与当前页面完全一致。
9. 校验后的 snapshot 交给 C；计划确认后，同一 snapshot 和单个 step 再交给 D。

当前缺少真实 `observer` 插件，且 `TEAM_REASONER` 未绑定，因此普通模式无法走完上述链路。

## 契约细节

### 输入

```ts
interface PageContext {
  session: string;
  url: string;
  title: string;
}
```

实际网页 handler 参数：

```js
{
  session,
  url,
  title
}
```

输入中没有 `version` 字段。

### 输出

```ts
interface PageSnapshot {
  version: number;       // 必须为 1
  pageSession: string;   // 必须等于输入 session
  url: string;           // 必须等于输入 url
  title: string;         // 最多 300，允许空
  revision: string;      // 非空，最多 128
  summary: string;       // 非空，最多 6000
  elements: PageElement[] // 最多 120
}

interface PageElement {
  id: string;            // 非空，最多 100，全局唯一
  role: string;          // 非空，最多 40
  name: string;          // 最多 100，允许空
  operations: string[];  // 最多 8 项，每项最多 30
}
```

A 当前不剥离额外字段，也不会在快照阶段把 `operations` 限制到 `click/fill/select/check/scroll`。任何额外返回值都会原样进入 C/D。

### 版本与错误

- App 版本：`v0.4.0`。
- 原生快照契约：`version: 1`。
- 网页传输信封：`version: 1`。
- 插件 manifest：字符串版本，安装时要求与 `PluginAssets` 完全相等。
- B 骨架版本为 `1.0.0`，但 `docs/PROTOCOL.md` 示例仍为 `0.1.0`。
- 网页 RPC 默认超时 5 秒；助手总 watchdog 为 30 秒。
- 传输层已有 `BRIDGE_NOT_READY`、`TOO_MANY_REQUESTS`、`MESSAGE_TOO_LARGE`、`BRIDGE_TIMEOUT`、`JS_EXECUTION_FAILED`、`PAGE_CHANGED`、`CANCELLED` 等错误。

## 可复用的现有能力

- `BrowserPlatform.install` 已处理 rawfile 读取、按序注入、session 校验和插件版本握手。
- `bootstrap.js` 已提供模块注册、异步分派、取消信号、重复请求处理和结果大小限制。
- `WebObserverAdapter` 已提供原生到网页的 observer 调用适配。
- `AssistantSession.validSnapshot` 已提供基础结构和页面身份校验。
- `examples/observer.stub.js` 可作为注册方式和返回结构的参考，但不是 DOM 实现。
- 当前没有真实 DOM 可见性、遮挡、透明、禁用、屏外、重名或敏感字段测试。

## 测试与验证方式

标准自动测试命令：

```powershell
node --test tests/*.test.mjs
```

依赖 Node 和 TypeScript。测试默认读取：

```text
D:/DevEco Studio/tools/ohpm/node_modules/typescript/lib/typescript.js
```

可通过 `P25_TYPESCRIPT` 指向其他 `typescript.js`。

本次调研实际执行结果：

```text
Cannot find module 'D:/DevEco Studio/tools/ohpm/node_modules/typescript/lib/typescript.js'

# tests 8
# pass 5
# fail 3
```

失败原因是当前环境缺少默认 DevEco TypeScript 路径。历史 34 项通过记录在 `evidence/v0.4.0-tests.log:35-42`。

构建命令：

```powershell
.\tools\build.ps1
```

设备验收命令：

```powershell
python -X utf8 tools\assistant-smoke.py
```

构建和设备验收依赖 DevEco Studio、HarmonyOS SDK、hdc 和已安装 HAP 的模拟器；当前机器未找到默认 DevEco 路径。

## 未确认事项 / 风险

1. **元素 ID 与 DOM 映射**：D 只有 `targetId`，没有 selector/坐标。需要确定 ID 的生成、稳定性和重排后的映射规则。**已解决**：`data-p25-id="p25-<8位sessionHash>-<6位seq>"` + `Map<Element,string>` 活跃注册表，同元素连续入选跨快照保持 ID（490 行），排除后清理属性（544-556 行）。
2. **revision 语义**：整份计划只观察一次；第一步执行后 DOM 可能变化。需要区分计划关联 revision 与当前 DOM 有效性。**已解决**：按入选元素文档顺序构造规范化字符串（385-391 行），C/D 可用 revision 检测 DOM 是否变化。
3. **可见性判定**：部分出屏、中心点遮挡、子元素命中、`pointer-events`、clip、transform、fixed/sticky 的处理标准未定义。**已解决**：交集矩形 + 5 个采样点 `elementFromPoint`（280-296 行），忽略 `pointer-events:none` 遮罩。
4. **不可交互判定**：`disabled`、`aria-disabled`、`inert`、disabled fieldset、`readonly`、`pointer-events:none`、`opacity:0`、`visibility:hidden`、零尺寸的阈值未定义。**已解决**：可见性（100-116 行）、禁用（138-142 行）、`readonly`（252-256 行）已实现。
5. **敏感内容策略**：password、OTP、支付、信用卡、hidden input、敏感 autocomplete 字段是否完全排除，以及摘要如何避免泄露相邻文本，尚未定义。**已解决**：`isSensitive` 函数（191-207 行）按 type/autocomplete/语义识别，`associatedLabels` 排除关联标签。
6. **不支持范围**：跨域 iframe、Shadow DOM、Canvas 是跳过、标记部分支持还是整页拒绝，尚未定义。**已解决**：首版跳过，`limits` 输出 `shadow_dom=skipped canvas=skipped iframe=skipped`（409 行）。
7. **插件必需性**：当前 `PLUGIN_ASSETS` 所有项都是必需项；observer 注册失败会导致整个 bridge 不 ready。**已解决**：`PluginAssets.ets` 注册 `observer` 为必需模块（`entry/src/main/ets/platform/PluginAssets.ets:10`）。
8. **方法握手**：安装阶段只校验名称/版本，不校验 `observer.methods` 是否包含 `snapshot`。**已解决**：`bootstrap.js` 校验方法是否在 manifest 中（106 行）。
9. **性能与大小预算**：120 个元素加 6000 字符摘要可能超过 65536 字符传输上限；需要定义优先级和截断策略。**已解决**：双重序列化检查（429-440 行），确定性裁剪（529-542 行）。
10. **同文档导航**：hash 变化、`history.pushState`、动态 title/URL 可能不触发原生导航；B 应使用输入 URL 还是 `location.href` 检测冲突，尚未定义。**已解决**：快照开始和结束都比较 `new URL().href`（442-451 行）。
11. **API 12 兼容性**：B 使用的 DOM/ARIA/CSSOM API 必须在 ArkWeb API 12 上可用，当前未实测。**待验证**：需要 ArkWeb 模拟器或真机验收。
12. **测试策略**：Node 伪 DOM 测试不能证明真实遮挡和命中结果；最终需要 ArkWeb 模拟器或真机验收。**部分验证**：`tests/observer.test.mjs` 24 项通过；2026-12-09 另用 Playwright 驱动桌面 Chrome 158 跑真实布局与命中测试（39 项检查全部通过，脚本在仓库外临时目录）。Chrome 只是 ArkWeb 的近似环境，ArkWeb 设备验收仍未执行。
13. **文档过时**：`docs/PROTOCOL.md`、`docs/设计说明书.md`、`docs/交接给下一位Codex.md` 仍存在 `callModule('observer','snapshot','{}')` 旧示例，与当前 `{session,url,title}` 输入不符。**已解决**：`docs/PROTOCOL.md` 等已更新为新参数。
14. **role 识别不全**：v1.0.0 遇到不在白名单的 role 直接丢弃元素。**已改进（Phase 5）**：增加 `menuitem/option/treeitem`（click）、`searchbox/spinbutton`（fill）、`menuitemcheckbox/menuitemradio`（check），未知 role 回退到原生标签判断；上述角色从元素文字取名称。
15. **自定义 checkbox/radio 识别**：input 设为 `opacity:0` 后会被当作透明元素排除，而 label 不是候选元素。**已改进（Phase 5）**：`hitTarget()` 在 input 隐藏但关联 label 可见时改用 label 做可见性和遮挡判定。
16. **contenteditable 判断不完整**：v1.0.0 只认属性值 `"true"`。**已改进（Phase 5）**：`isContentEditableHost()` 接受空值、`true`、`plaintext-only`。
17. **滚动容器识别过严**：v1.0.0 要求 `tabindex>=0` 且有名称。**已改进（Phase 5）**：增加 `overflow: auto/scroll` 且内容超出、可视区不小于 40×40 的容器，以及页面级滚动目标；`limits` 行输出视口位置和 `scan_ms`。
