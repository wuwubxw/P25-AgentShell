# Plan: B 页面理解模块

- 选定方案：方案 A（一次性 DOM 扫描插件）
- 分支：`feature/b-page-observer`
- 状态：Phase 1-5 已完成；B 专项 24/24、完整 58/58、桌面 Chrome 39/39、HAP 构建成功、API 24 模拟器设备验收 4/4 通过

## Phase 1：核心 observer 插件与纯 JS 测试

- [x] 1.1 新增 `entry/src/main/resources/rawfile/modules/observer.js`
  - 以自包含 IIFE 注册 `observer`，版本 `1.1.0`，方法 `['snapshot']`
  - 校验输入 `{session,url,title}`、`context.session` 和 `context.signal` 取消状态
  - 在快照开始与结束时用 `new URL(...)` 归一化比较 `location.href` 和输入 `args.url`（加 `try/catch`）；路径、查询或 hash 变化返回 `PAGE_URL_CHANGED`，覆盖 SPA `pushState/replaceState` 与 hash 路由；返回快照的 `url` 字段必须原样保留 `args.url` 以满足 `AssistantSession.validSnapshot` 严格相等校验（注：`pushState` 路径变更且原生侧未刷新 `trustedPage` 时，`NativeBridge` 可能在原生边界先拒收为 `REJECTED_CALLER`）
  - 扫描主文档候选元素，按以下规则过滤：
    - 祖先链 `display:none`、`opacity:0`、`aria-hidden="true"`、`.sr-only` 裁剪（`clip`/`clip-path`）、`getClientRects().length === 0`；`visibility` 按候选元素自身计算样式判断，`hidden/collapse` 才排除，允许子元素覆盖祖先 `visibility:hidden`
    - 禁用与不可交互：`disabled`、`aria-disabled="true"`、`inert`、`fieldset[disabled]`（仅豁免该 `fieldset` 的第一个 `<legend>` 直接子元素内的控件，不放行嵌套 `<legend>`）、`pointer-events:none`、普通 `readonly` 文本输入
    - 裁剪、屏外与遮挡：元素矩形先与视口及 `overflow: hidden/clip/scroll/auto` 祖先求交集（无有效可见交集则排除），再在交集矩形内取中心及 4 个内侧采样点做 `document.elementFromPoint(x,y)` 命中校验（忽略 `pointer-events:none` 遮罩）
    - 敏感内容过滤：排除密码（`input[type="password"]`）、隐藏域（`input[type="hidden"]`）、OTP/验证码、银行卡/CVV/支付密码等输入控件（按 `type`、`autocomplete` 及字段语义）与关联标签；不读取普通输入框 `value`；**不排除“去付款 / 立即支付 / 提交订单”等触发按钮**（保留给 C/D 拦截）
  - 实现 `data-p25-id="p25-<8位sessionHash>-<6位seq>"`：使用可遍历 `Map<Element,string>` 活跃注册表；同元素连续入选跨快照保持 ID；每次快照边界遍历上一轮注册表，清理未入选元素的残留属性并删除条目，再次入选分配新 ID、旧 ID 不复用
  - 按 `proposal.md` 映射表（含 `input[type=submit/button/reset]` 归 `click`、无 `type` 的 `<input>` 默认按 `text` 归 `fill`、可编辑文本宿主上的 `[role="combobox"]` 归 `fill`、非文本可编辑或 `readonly` 选择触发器式 `[role="combobox"]` 归 `select`）输出单元素 `operations`；按可访问名称优先级提取 `name`（重名元素不按名称去重，各自保留并分配唯一 ID）
  - 按 `proposal.md` 五行模板生成 `summary`，控制各行预算、总长度（< 6000）、敏感信息排除和空页 fallback
  - 生成确定性 `revision`：按文档顺序将 `id|role|name|operations|checked|selectedIndex|ariaChecked|ariaSelected|ariaExpanded|valueLength` 用 `\n` 连接，做 FNV-1a 32 位哈希并输出 `rev-<8位小写十六进制>`；只使用非敏感状态，不包含输入文本
  - 返回白名单 `PageSnapshot`，限制节点扫描数、候选元素数（<= 120），并使用 `context.requestId` 与 `context.session`（单测缺省时回退占位字符串）精确构造外层 `bridge.result` 信封测量总长度（`<= 65536` JS 字符），超限时确定性缩减 `elements` 与/或 `summary` 正文，同步更新 `counts` 与 `limits`（`truncated=true`）
  - 首版明确跳过 Shadow DOM、Canvas、`iframe`（`limits` 输出 `iframe=skipped`）
- [x] 1.2 新增 `tests/observer.test.mjs`
  - 使用 Node VM + 伪 DOM，不依赖 TypeScript
  - 覆盖可见按钮、`input[type=submit/button/reset]`、默认/各类型文本框、`contenteditable`、可编辑 `combobox`（`fill`）、select-like/`readonly` `combobox`（`select`）、`select`/`listbox`、`checkbox`/`radio`/`switch`、可滚动容器和 `operations` 单值规范化映射
  - 覆盖可访问名称优先级及普通输入框 `value` 不泄露
  - 覆盖 `display:none`、自身与祖先 `opacity:0`、候选元素 `visibility:hidden/collapse`、祖先 `hidden` 但子元素显式 `visible` 的例外、`aria-hidden="true"`、零尺寸、`.sr-only` 裁剪、`overflow` 容器裁剪、部分出屏与完全屏外
  - 覆盖 `disabled`、`aria-disabled`、`inert`、disabled `fieldset`（验证仅第一个 `<legend>` 直接子元素豁免，嵌套/非首个 `<legend>` 仍禁用）、`readonly`、`pointer-events:none`
  - 遮挡验证不使用 `occluded=true` 布尔桩：为目标和遮罩设置矩形坐标，用 `document.elementFromPoint(x,y)` 桩按坐标返回命中节点；验证基于可见交集矩形的中心点及四个内侧采样点全部被遮挡时排除、至少一个有效采样点命中目标/后代时保留，并验证 `pointer-events:none` 遮罩不误判遮挡
  - 覆盖重名元素各自保留、敏感输入/隐藏输入排除且不泄露 `value`、“去付款/提交订单”操作按钮不被误删、唯一 ID、ID 跨快照稳定、排除后重现不复用旧 ID、旧属性清理
  - 覆盖 `revision` 规范化字符串与 FNV-1a 输出、稳定性与状态变化（`checked`/`selectedIndex`）触发变更、`summary` 五行模板/长度预算/`targets` 分隔符转义/fallback、空页面、双重序列化信封超限（65536）确定性裁剪、取消和非法输入
  - 覆盖 SPA `pushState`、`replaceState`、hash 变化返回 `PAGE_URL_CHANGED`，`url` 原样回传 `args.url`，`session` 不一致返回 `PAGE_CHANGED`
  - 增加真实 `bootstrap.js` + `observer.js` 纯 JS 联调测试：验证 `registerModule`、`platform.describe`（`1.1.0` / `['snapshot']`）、`module.call`、`AbortSignal` 取消及信封大小上限
  - 验证输出只包含 A 契约字段
  - 验证：`node --test tests/observer.test.mjs` 全绿

## Phase 2：接入 App 与开发验收

- [x] 2.1 修改 `entry/src/main/ets/platform/PluginAssets.ets`
  - 增加 `{ name: 'observer', version: '1.1.0', resource: 'modules/observer.js' }`
  - 注意：`observer` 将成为全 App 所有允许页面的必需握手插件，需确认 `workspace.html`、`demo.html`、`assistant_fixture.html` 仍正常 `ready`
- [x] 2.2 新增 `entry/src/main/resources/rawfile/observer_fixture.html`
  - 包含可见按钮/表单/勾选/下拉/重名按钮、“去付款”操作按钮，以及禁用、遮挡、透明、屏外、敏感输入框（带测试密钥文本）等受控场景
  - 为可见项与被排除项设置清晰可辨的独立名称，便于设备脚本正反断言
  - 页面显著标注“B 真实 DOM 快照验收”，不使用模拟 B 数据
- [x] 2.3 修改 `entry/src/main/ets/platform/NavigationPolicy.ets` 与 `tests/platform.test.mjs`
  - 将 `resource://rawfile/observer_fixture.html` 加入本地允许列表
  - 在 `tests/platform.test.mjs` 补充验证：`isAllowedPage('resource://rawfile/observer_fixture.html') === true`，且地址栏 `normalizePage('resource://rawfile/observer_fixture.html')` 仍拒绝
- [x] 2.4 修改 `entry/src/main/ets/pages/Index.ets`
  - 增加 B 快照验收状态（含 `observerPage`、`observerChecking`、`observerSummary` 等），并在 `invalidate()` 中重置
  - 新增 `checkObserver()`：使用 `this.generation` 防导航并发串扰，通过 `WebObserverAdapter` / `observer.snapshot` 调用真实 B 插件，显示脱敏后的摘要、revision、元素数量和元素名称
  - 在“平台 → 开发验收”增加“B 快照验收”入口打开 `observer_fixture.html`（切至网页页），并在仅 `trustedPage === 'resource://rawfile/observer_fixture.html'` 时展示带有明确标题锚点（如 `B 快照验收结果`）的专用原生 B 验收操作条/结果卡片（按钮文本不与 `tools/assistant-smoke.py` 现有按钮冲突）
  - 保持正常界面不输出原始 JSON、selector、坐标或敏感值
- [x] 2.5 新增 `tools/observer-smoke.py`
  - 通过 hdc 打开 B 验收页，点击检查，**仅定位并检查原生 `B 快照验收结果` 卡片子树**（避免检查整棵含 WebView 可访问性节点的 UI 树而因页面输入框自身内容产生误报）：断言可见元素与“去付款”按钮出现，禁用/遮挡/透明/屏外/敏感输入框名称及敏感测试值均不出现；同时核对非 WebView 原生界面不泄露原始 JSON/selector/坐标，并回归验证 `workspace.html`/`demo.html` 仍显示“网页已连接”
  - 证据写入 `evidence/observer-v1.1.0/`
  - 验证：有模拟器时执行 `python -X utf8 tools/observer-smoke.py`；无设备时明确记录未执行

## Phase 3：契约文档与证据

- [x] 3.1 更新 `docs/A助手接入指南.md` 与 `README.md`
  - 补充 B 的 `data-p25-id` 定位、revision、过滤、敏感字段策略（区分敏感输入与操作按钮）、错误和支持边界
  - 更新 B 已接入状态、开发验收入口和自动检查数量
- [x] 3.2 更新 `docs/PROTOCOL.md`
  - 修正 observer 版本示例为 `1.1.0`、参数示例为 `{session,url,title}`、三参数 handler 示例（含 `context`），并核对错误说明
- [x] 3.3 更新 `docs/交接给下一位Codex.md` 与 `docs/设计说明书.md`
  - 修正旧的 `callModule('observer','snapshot','{}')` 描述
  - 明确 B 已实现、C/D 仍待接入
- [x] 3.4 修改 `tools/update-anchors.mjs` 并更新生成物
  - 增加 `entry/src/main/resources/rawfile/modules/observer.js` 与 `Index.checkObserver` 等关键函数锚点，确认全部 `needle` 唯一匹配
  - 验证：`node tools/update-anchors.mjs` 成功，`docs/源码锚点.md` 和 `evidence/source-sha256.txt` 更新
- [x] 3.5 更新 `docs/验证记录.md`
  - 记录实际执行的命令、输出摘要、设备结果和未验证项
  - 不把 Node 伪 DOM 测试写成 ArkWeb 真机验收

## Phase 4：回归与交付

- [x] 4.1 运行 B 专项测试
  - 验证：`node --test tests/observer.test.mjs` 全绿
- [x] 4.2 运行完整自动测试
  - 验证：`node --test tests/*.test.mjs`（含 `tests/platform.test.mjs`、`tests/assistant.test.mjs`、`tests/observer.test.mjs`）
  - 若当前环境缺少 TypeScript，在临时目录准备并设置 `P25_TYPESCRIPT` 后重跑（不污染仓库目录）；仍失败则记录真实阻塞
- [x] 4.3 构建 HAP
  - 验证：`.\tools\build.ps1 -DevEcoHome 'E:\DevEcoStudio'`，`BUILD SUCCESSFUL in 29 s`
  - 产物：`evidence/entry-default-unsigned.hap`，3,057,816 字节；`evidence/build.log`
  - 同时修复 `build.ps1` 将 Hvigor stderr 警告误判为致命异常的问题
- [x] 4.4 设备验收
  - 验证：`python -X utf8 tools/observer-smoke.py`，输出 `Observer device checks passed: 4`
  - 环境：DevEco Studio 6.1.1.280、SDK 6.1.1.125/API 24、hdc 3.2.0d、API 24 x86_64 Phone 模拟器
  - 证据：`evidence/observer-v1.1.0/device-results.json`、界面树、截图和原生日志
- [x] 4.5 提交前检查
  - 验证：`git diff --check`、`git status --short`
  - 按 `COMMIT_CONVENTION.md` 提交（PowerShell 下用 `git commit -F <file>`，末尾附真实模型 `Co-Authored-By`），并推送 `feature/b-page-observer`

## Phase 5：实现后改进（按优先级）

- [x] 5.1 改进 role 识别（`classify`）
  - 删除 `KNOWN_ROLES` 白名单，未知 role 回退到原生标签判断；`combobox`、`listbox` 等原有处理不变
  - 新增 `CLICK_ROLES`（`menuitem/option/treeitem`）、`FILL_ROLES`（`searchbox/spinbutton`）、`CHECK_ROLES`（`menuitemcheckbox/menuitemradio`）
  - 新增 `NAME_FROM_CONTENT_ROLES`，`role="button"` 等角色从元素文字取名称；`input[type=image]` 归 `click`，名称取 `alt`
  - 验证：`node --test tests/observer.test.mjs` 24/24 通过

- [x] 5.2 改进自定义 checkbox/radio 支持（`hitTarget`，新增）
  - input 透明但关联 label 可见时，保留 input，用 label 的矩形做遮挡检测
  - 新增 `hitTarget()` 辅助函数，对 checkbox/radio 类型返回 label 而非 input
  - 验证：自定义样式的复选框/单选框出现在清单中，如"同意协议"、"快递"

- [x] 5.3 修复 `contenteditable` 判断（`isEditableHost`，209-214 行）
  - 新增 `EDITABLE_VALUES` 常量和 `isContentEditableHost()` 函数
  - 空属性 `<div contenteditable>` 也表示可编辑
  - 验证：空属性 contenteditable 元素可识别为 `fill`

- [x] 5.4 改进可滚动容器识别（245-248 行）
  - 去掉对 `tabindex>=0` 的要求，改用 `overflow: auto/scroll` + `scrollHeight > clientHeight`
  - 新增 `pageScroller()` 和 `isScrollContainer()` 函数
  - 给 `document.scrollingElement` 分配一个 `scroll` 目标
  - 在 summary 的 `limits` 行输出 `scroll_y=... viewport_h=... page_h=... more_above=... more_below=...`
  - 验证：无 tabindex 的滚动容器可触发 `scroll` 操作

- [x] 5.5 性能优化（`associatedLabels`、`extractVisibleText`）
  - `allLabels()` 缓存 `querySelectorAll('label')` 结果
  - `descendantImages(element)` 替代全页搜索
  - `memo()` 缓存 `getComputedStyle` 结果
  - 在 summary 的 `limits` 行输出 `scan_ms=<耗时ms>`
  - 验证：大页面（9000 节点）在 5000ms 内返回

- [x] 5.6 测试补充（`tests/observer.test.mjs`）
  - `div[role="menuitem"]`/`option`/`searchbox` 不被排除
  - `input[type=image]` 不被排除
  - 自定义 checkbox/radio（透明 input + visible label）
  - 空属性 `contenteditable`
  - 无 tabindex 的滚动容器
  - 视口信息和扫描耗时输出

- [x] 5.7 真实 Chromium 验收（`tools/observer-chromium/`）
  - 使用真实 `bootstrap.js` + `observer.js` 和桌面 Chrome 158
  - 仓库验收页、Phase 5 场景页、约 9000 节点压力页共 39 项检查通过
  - 证据：`evidence/observer-v1.1.0/chromium.log`

## 偏差记录

| 时间 | 阶段 | 计划内容 | 实际做法 | 原因 |
| --- | --- | --- | --- | --- |
| 2026-12-07 | Phase 1 | 伪 DOM 测试 | 增加 VM 跨 realm 结果归一化及 bootstrap 的 `window.top`/事件全局桩 | Node VM 与宿主断言对对象原型不同，需在测试层归一化 |
| 2026-12-07 | Phase 2 | 完整自动测试环境 | 在临时目录安装 TypeScript 5.6.3 并设置 `P25_TYPESCRIPT` | 当前机器没有默认 DevEco TypeScript 路径，不污染仓库 |
| 2026-12-07 | Phase 3 | 文档范围 | 同步更新 README，并将旧 34 项日志保留为 `evidence/v0.4.0-tests.log` | 避免 B 完成后状态过时，并保留历史验收证据 |
| 2026-12-07 | Phase 4 | 代码审查修复 | 补齐敏感标签/autocomplete、ARIA role 优先级、祖先裁剪、嵌套 legend、summary 截断标记、扫描预算与测试 | Standards/Spec 审查发现的实现与规格偏差 |
| 2026-12-07 | Phase 4 | 复核修复 | 增加 targets>20 截断标记、未知 role 拒绝和真实 Text 节点测试 | Spec 复核剩余 3 项 |
| 2026-12-09 | Phase 5 | 实现后改进 | 补充 role 扩充、自定义 checkbox、contenteditable、滚动容器、性能优化和测试 | 开发验收后发现的改进点 |
| 2026-12-09 | Phase 4 | 本机环境验证 | 安装 DevEco Studio 6.1.1.280/SDK 6.1.1.125/API 24、配置 API 24 模拟器；修复 build.ps1 的 stderr 误判；HAP 构建成功、设备 4/4 | 补齐原先缺少的 DevEco/hdc 环境 |

## 交接信息（上下文将满时填写）

- 当前进度：B 模块实现、文档、自动检查、Chromium 验收、HAP 构建和 API 24 模拟器验收全部完成
- 未决问题：未在 ARM64 真机、其他屏幕/字体缩放或独立 OpenHarmony 设备验证
- 下一步：合并 `feature/b-page-observer` 到 main
