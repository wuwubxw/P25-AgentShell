# Proposal: B 页面理解模块

> 基于 `research.md`。以下方案均不替 C/D 实现规划或执行，只解决“把网页变成可信、可定位、可消费的交互元素清单”。

## 方案对比

| 方案 | 做法 | 改动范围 | 优点 | 缺点 | 风险 |
| --- | --- | --- | --- | --- | --- |
| A：一次性 DOM 扫描插件 | 新增自包含 `observer.js`，每次 `snapshot` 同步扫描当前主文档；通过可见性、遮挡、透明、禁用、屏外和敏感字段规则生成 `PageSnapshot`；为入选元素写入会话内稳定的 `data-p25-id`，D 按该属性定位 | 新增 `rawfile/modules/observer.js`、`tests/observer.test.mjs`；修改 `PluginAssets.ets`；补充 B 契约文档和验收夹具 | 与现有 A 契约完全一致；无持久监听器；5 秒 RPC 内易完成；测试可纯 JS 运行；最适合先跑通 B 闭环 | 每次全量扫描，超大页面需要预算和截断；不支持 Shadow DOM/Canvas/iframe；会轻量修改 DOM 属性 | 中：ID 属性可能被页面脚本干扰；动态页面重排后需要重新快照 |
| B：状态化 DOM 观察器 | 在 A 基础上维护 `MutationObserver`、元素注册表和增量 revision；跨快照保持 ID；需要扩展 bootstrap 的 dispose 钩子，并可能增加 `observer.resolve` 或 D 共享解析约定 | 新增 `observer.js`；修改 `bootstrap.js`、`PluginAssets.ets`；新增状态/生命周期测试；可能修改 `AssistantContracts.ets`/`AssistantAdapters.ets` | 动态页面 ID 更稳定；可做增量更新和更精确 revision；适合长期运行 | 生命周期和内存管理复杂；同页脚本可篡改注册表；需要改 A 的插件 dispose 契约；实现和联调成本高 | 高：取消、导航、重复注入、迟到结果和页面脚本干扰都需额外验证 |
| C：DOM + 原生辅助/视觉混合 | DOM 扫描作为主路径，新增原生截图或无障碍树适配器，补足 Canvas、复杂可视化和语义弱页面；由原生侧统一裁剪、脱敏和传给 B | 新增原生能力、网页适配器、权限/隐私处理；修改 A 契约、构建和测试；需要 DevEco/真机验证 | 覆盖面更广；对 Canvas/视觉路线有价值；可形成技术差异化 | 改动面最大；API 12 兼容性未知；截图隐私、性能、内存和存储成本高；当前课程周期难收敛 | 很高：需要设备能力、权限、模型/视觉链路和完整安全设计 |

## 推荐

- **推荐：方案 A（一次性 DOM 扫描插件）**。
- 理由：
  1. 当前 A 的 `observer.snapshot` 契约就是为一次性快照设计的，不需要修改原生端口。
  2. B 的核心难点是过滤和定位 correctness，先做薄而可测的扫描器更容易建立可靠证据。
  3. 无持久监听器，避免导航、取消、重复注入和内存泄漏问题。
  4. 后续如果动态页面或视觉路线成为刚需，可在同一契约上升级为 B 或 C，不必现在一次性扩太大。
- 明确不推荐的部分：
  - 方案 B 当前会迫使 A 改生命周期契约，而 B 任务尚未证明需要增量状态。
  - 方案 C 涉及原生权限、隐私和设备兼容性，不适合作为 B 的第一版交付。

## 推荐方案的关键约定

### 1. `data-p25-id` 格式与“会话内稳定”

- 格式固定为 `p25-<sessionHash>-<seq>`：
  - `sessionHash`：输入 `session` 的 FNV-1a 32 位哈希，输出 8 位小写十六进制。
  - `seq`：6 位十进制序号，从 `000001` 开始，在同一插件实例/页面会话内单调递增、不复用；超过 `999999` 返回 `OBSERVER_ID_SPACE_EXHAUSTED`。
  - 示例：`p25-1a2b3c4d-000001`。
- D 只接受匹配 `^p25-[0-9a-f]{8}-[0-9]{6}$` 的 ID，并用 `document.querySelector('[data-p25-id="<id>"]')` 定位；ID 字符集安全，不需要额外转义。
- 稳定性规则：
  1. 同一元素在同一页面会话中连续存在且连续入选时，跨快照保持同一个 ID。
  2. 元素被移除、或从快照中排除后再次入选时，分配新 ID；旧 ID 不复用。内部使用可遍历的 `Map<Element, string>` 活跃注册表；每次快照边界遍历上一轮注册表，清理未入选元素的 `data-p25-id` 并删除条目，不使用不可遍历的 `WeakMap` 作为唯一注册表。
  3. 每次快照结束后，清理本次未入选的旧 `data-p25-id` 属性，使旧快照目标失效。
  4. 页面会话变化后，插件实例重新建立注册表，`sessionHash` 与序号空间都重新开始。
  5. 页面已有同格式属性视为不可信数据，B 以自己的注册表为准并覆盖。
- `data-p25-id` 不是安全令牌；同页脚本仍可读取或伪造，D 必须重新核验 DOM、revision 和风险。

### 2. `operations` 规范化映射

- v1 每个入选元素只返回一个主操作，数组固定为单元素，取值只能是 `click`、`fill`、`select`、`check`、`scroll`。
- 映射表：

| DOM/ARIA 类型 | operations |
| --- | --- |
| `button`、`input[type="submit"/"button"/"reset"/"image"]`、`a[href]`、`summary`、`[role="button"]`、`[role="link"]`、`[role="tab"]`、`[role="menuitem"]`、`[role="option"]`、`[role="treeitem"]` | `["click"]` |
| `input`（无 `type` 属性默认按 `text`）及 `input[type=text/search/email/url/tel/number/date/time/datetime-local/month/week]`、`textarea`、`[contenteditable="true"]`、`[contenteditable]`（空属性）、`[role="textbox"]`、`[role="searchbox"]`、`[role="spinbutton"]`、可编辑文本宿主上的 `[role="combobox"]`（非 `readonly` 的文本 `input`/`textarea`/`[contenteditable]`） | `["fill"]` |
| `select`、select-like `[role="combobox"]`（非文本可编辑宿主或 `readonly` 选择触发器）、`[role="listbox"]` | `["select"]` |
| `input[type="checkbox"]`、`input[type="radio"]`、`[role="checkbox"]`、`[role="radio"]`、`[role="switch"]`、`[role="menuitemcheckbox"]`、`[role="menuitemradio"]` | `["check"]` |
| `[role="scrollbar"]`、具有非空可访问名称且 `tabindex>=0` 的可滚动元素、`overflow: auto/scroll` 且内容超出且可视区不小于 40×40 的容器（名称可为空）、页面本身（`document.scrollingElement`，名称固定为 `页面`，内容超出视口时排在第一项） | `["scroll"]` |

- 无法明确归类、普通 `readonly` 文本输入、隐藏/敏感输入不生成元素条目；不返回未知操作或重复操作。
- 角色优先使用明确 ARIA role，否则按原生标签推断；role 统一为小写 ASCII 标识。
- 可访问名称（`name`）提取优先级：`aria-labelledby` → `aria-label` → 关联 `<label>`（`for` 或祖先包裹）→ 按钮正文/`img[alt]`/`placeholder`/`title`（仅 `submit/button/reset` 按钮可使用 `value`，普通输入框绝不读取或回传 `input.value`）。`role="button"`、`role="menuitem"`、`role="tab"`、`role="option"` 等也应读取 `innerText`。
- 重名元素（如列表中的多个"加入购物车"按钮）不按 `name` 去重，每个有效可见实例各自保留并分配独立 `data-p25-id`。
- 未列入上表的 role（如 `presentation`、`none`、`menu`）不再直接丢弃元素，改为按原生标签推断；没有可交互原生语义的元素仍不入选。
- `role="option"` 归 `click`：规格、下拉选项这类元素点一下即选中，不需要像 `select` 那样传入值。
- 自定义复选/单选：原生 `input[type=checkbox/radio]` 本身隐藏（透明、`display:none` 等），但关联 `<label>` 可见时，用 label 做可见性和遮挡判定，条目仍指向 input。D 定位到隐藏的 input 后，需要用 `element.click()` 或点击其 label 来触发，不能对 input 自身做命中检测。
- v1.0.0 的行为差异（2026-12-09 Phase 5 前）：未知 role 一律丢弃、`input[type=image]` 不识别、滚动容器必须有 `tabindex`、`contenteditable` 只认 `"true"`。

### 3. `summary` 结构化模板与传输预算

- `summary` 使用固定五行模板，C 可按行前缀稳定解析：

```text
title: <规范化标题，最多 160 字符>
text: <可见正文去空白摘要，最多 1800 字符>
counts: click=N fill=N select=N check=N scroll=N
targets: <按文档顺序最多 20 项，每项 name|role|operation，名称最多 80 字符>
limits: <支持边界与截断状态，最多 500 字符>
```

- 总长度必须小于 6000 字符；各行独立截断并加 `…`，最后再次校验总长度。
- `targets` 中的 `name` 先折叠空白并把 `|` 转义为 `\|`；C 按相同规则解析，避免名称破坏分隔结构。
- **双重序列化上限控制**：`bootstrap.js` 对外层 `bridge.result` 信封做 `JSON.stringify(message).length <= 65536` JS 字符校验（内层 `payload` 再次序列化会转义引号、换行和反斜杠）。B 在返回前使用 `context.requestId` 与 `context.session`（单测直接调用缺省时回退占位字符串）构造与 `bootstrap.js` 相同的外层 `{ version: 1, session, id, type: 'bridge.result', payload: JSON.stringify(snapshot), ok: true, error: '' }` 精确测量长度（`<= 65536`）；若超限则确定性缩减 `elements` 与/或 `summary` 的 `text` 行，并同步更新 `counts` 和 `limits`（标明 `truncated=true`），确保不触发 `MESSAGE_TOO_LARGE`。
- 正文提取跳过 `script/style/noscript/template`、隐藏节点、`aria-hidden=true`、表单控件值、敏感输入字段及其标签；不返回 input value、坐标、selector 或完整 URL 查询参数。
- 空页面使用非空 fallback，例如 `title: 未命名页面`、`text: 无可读正文`、`targets: 无`。
- `limits` 明确写出 `shadow_dom=skipped`、`canvas=skipped`、`iframe=skipped`、`truncated=true/false`，便于 C 判断置信度。

### 4. 同文档导航与 SPA 路由校验

- 每次 `snapshot` 开始和结束时，都用 `new URL(location.href).href` 与 `new URL(args.url).href` 比较（加 `try/catch`，非法 URL 直接报错拒绝）。
- 只要路径、查询或 hash 发生变化（包括 `history.pushState`、`replaceState`、hash 路由），返回 `PAGE_URL_CHANGED`，不返回旧 URL 的假快照。
- 校验通过时，返回的 `PageSnapshot.url` 必须**原样使用 `args.url`**，以满足 `AssistantSession.validSnapshot` 的严格相等校验（`value.url === page.url`）。
- 同时校验 `context.session === args.session`；不一致返回 `PAGE_CHANGED`。
- B 不监听或改写 SPA 路由；下一次观察必须使用 A 提供的新 `PageContext`。注：当前 A 的 `NavigationPolicy.matchesCaller` 仅剥离 `#` 比较，不感知 `pushState` 路径变更，若 `pushState` 后原生侧未重载刷新 `trustedPage`，`postMessage` 可能被原生拒为 `REJECTED_CALLER`（A 侧已知边界），B 仍坚持不返回旧 URL 假快照。仅标题变化不改变页面身份，可使用当前 `document.title`。

### 5. 其他约束

- **revision**：按入选元素文档顺序构造规范化字符串，每项固定为 `id|role|name|operations|checked|selectedIndex|ariaChecked|ariaSelected|ariaExpanded|valueLength`，字段中的 `\`、`|`、换行分别转义为 `\\`、`\|`、`\n`，项与项之间用真实换行连接；对其做 FNV-1a 32 位哈希，输出 `rev-<8位小写十六进制>`。状态只包含 `checked`、`selectedIndex`、`aria-checked`、`aria-selected`、`aria-expanded`、`value.length`，绝不包含输入文本；不使用完整 DOM 哈希。`value.length` 无法发现同长度内容变化，D 仍须独立检查实际结果。
- **过滤**：
  - 可见性与可交互：排除祖先链存在 `display: none`、`opacity: 0`、`aria-hidden="true"`、`.sr-only` 裁剪（`clip`/`clip-path`）、`getClientRects().length === 0`、`disabled`、`aria-disabled="true"`、`inert`、`fieldset[disabled]`（仅豁免该 `fieldset` 的第一个 `<legend>` 直接子元素内的控件，不放行嵌套 `<legend>`）、`pointer-events: none` 以及不可交互容器；`visibility` 按候选元素自身计算样式判断，`hidden/collapse` 才排除，不能仅因祖先为 `visibility:hidden` 而排除显式恢复为 `visible` 的子元素。
  - 裁剪与遮挡：将元素矩形先与视口及所有 `overflow: hidden/clip/scroll/auto` 裁剪祖先求交集（无有效可见交集则判为屏外/被裁剪排除），再在可见交集矩形内取中心点及 4 个内侧采样点做 `document.elementFromPoint(x, y)` 命中校验（忽略 `pointer-events: none` 遮罩）。
  - 敏感内容策略：排除密码（`input[type="password"]`）、隐藏域（`input[type="hidden"]`）、OTP/验证码、银行卡/CVV/支付密码等**输入控件**（按 `type`、`autocomplete` 与字段语义识别）及关联标签；**不得误伤“去付款 / 立即支付 / 提交订单”等普通操作按钮**，以便 C/D 识别并触发高风险人工确认拦截。
- **输出白名单**：只返回 A 契约定义的字段，不返回 value、selector、路径、坐标或敏感文本。
- **性能预算**：限制扫描节点数、候选元素数（最多 120）和外层信封输出字符数；超预算时确定性截断并保证 `summary` 非空。
- **支持边界**：首版只处理主文档普通 DOM；Shadow DOM、Canvas、`iframe`（含同源与跨域）明确跳过并在摘要中说明。

## 待用户决策

- [x] 选择方案 A、B 或 C？
- [x] 是否认可推荐方案中的 `data-p25-id` 定位与 revision 约定？
- [x] 首版是否明确不支持 Shadow DOM、Canvas 和 `iframe`？
- [x] 是否补充 `role` 扩充计划（`menuitem`/`option`/`searchbox`/`spinbutton`/`treeitem`）和 `input[type=image]` 映射？
