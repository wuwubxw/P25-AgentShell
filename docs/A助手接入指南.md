# A 助手前端与团队接入指南

版本：App v0.4.0；B 模块 v1.2.0；C 模块 v1.0.0；原生团队契约 v1；网页传输信封仍为 v1。范围包含 A 的前端与接线、B 的真实 DOM 观察和 C 的意图规划；D 的算法尚未包含。

## 用户界面已经提供什么

正常首页为「网页区＋原生助手面板」。顶部打开网站；底部支持网页问答/操作任务、输入、发送、停止、展开/收起、对话记录、清空、模块接入状态、等待进度、错误与未接入提示。操作计划会显示目标名称、填写内容和预期结果，用户确认后才调用 D；另有拒绝计划、逐步结果和撤销最近一步。

通信发消息演示移入「平台 → 开发验收 → 通信验收页」。另有「接口演练」，只对专用打包页面启用固定模拟 B/C/D：显著标注模拟数据，不读真实网站、不调用 AI、不执行 DOM 操作。回首页恢复真实 B/C 绑定；C 的接入状态来自 `TEAM_REASONER`，不取决于是否配置模型服务地址。

## 三个接入位置

| 成员 | 实现位置 | A 已有的调用适配器 |
|---|---|---|
| B | rawfile/modules 下实现 observer，加入 PluginAssets 清单并声明版本 | WebObserverAdapter.snapshot |
| C | `IntentPlanner.ets`、`PlannerReasoner.ets`，在 TeamBindings 导出实例 | AssistantSession 调用 respond/replan/cancel |
| D | rawfile/modules 下实现 executor，导出 execute 和 undo，加入 PluginAssets | WebExecutorAdapter.execute/undo |

完整类型以 `entry/src/main/ets/platform/AssistantContracts.ets` 为准，状态与校验在 `AssistantSession.ets`。示例位于 `examples/`；C 的真实实现已绑定，旧 `ReasonerPort.example.ets` 仍只是问答接线示例。

## B：页面快照

原生调用 `observer.snapshot`，参数为 `{session,url,title}`。B 返回：

```json
{
  "version": 1,
  "pageSession": "原样使用参数 session",
  "url": "原样使用参数 url",
  "title": "当前页面标题",
  "revision": "B 为本次观察生成的版本",
  "summary": "精简页面摘要",
  "elements": [
    {"id":"name-1","role":"textbox","name":"姓名","operations":["fill"]}
  ]
}
```

A 要求 session/url 匹配当前原生页面。标题最多 300 字符，revision 非空最多 128，摘要非空最多 6000；最多 120 个元素，ID 唯一且最多 100，role 最多 40，name 最多 100，每项最多 8 个操作名。B 负责可见性、遮挡、动态 DOM、稳定目标及敏感内容过滤，不能把密码、支付资料或隐藏敏感字段送入摘要。A 的结构校验不替代这些语义检查。

### B v1.2.0 已实现

真实模块位于 `entry/src/main/resources/rawfile/modules/observer.js`，已加入 `PluginAssets`。首版为一次性主文档扫描，不监听持久 DOM 事件。

- **定位**：入选元素写入 `data-p25-id="p25-<8位sessionHash>-<6位序号>"`。同元素连续入选跨快照保持 ID；排除或移除后清理旧属性，再次入选分配新 ID。D 可用属性选择器定位，但必须重新核验 DOM、revision 和风险。
- **operations**：每个元素只返回一个主操作。按钮/链接为 `click`，文本输入为 `fill`，选择器为 `select`，复选/单选/开关为 `check`，滚动容器为 `scroll`。可编辑 combobox 为 `fill`，select-like combobox 为 `select`。

**v1.2.0 新增/修改：**
- **关联 `<label>` 非遮挡判定**：`elementFromPoint` 命中表单控件自身关联 `<label>`（如移动网页浮动 placeholder 标签）时视为命中控件本身，真实弹窗遮罩仍判遮挡排除。
- **自定义可点控件与去重**：支持 `onclick`、可聚焦 `tabindex>=0`、无 `href` 交互 `<a>` 及紧凑 `cursor: pointer` 控件，自动跳过含语义子控件的外层容器和已入选父节点的后代，避免嵌套重复。
- **图标与匿名滚动区命名**：补充 `<svg><title>`、后代 `[aria-label]`/`[title]` 及空名点击控件的安全语义词典回退（搜索/购物车/登录/首页/分类等）；无标签滚动容器回退为 `滚动区: <标题或首行>`。

**v1.1.0 新增/修改：**
- **role 扩充**：`menuitem/option/treeitem`（click）、`searchbox/spinbutton`（fill）、`menuitemcheckbox/menuitemradio`（check）从元素文字取名称；`input[type=image]` 归 `click`，名称取 `alt`；未知 role 回退到原生标签判断。
- **自定义勾选框**：原生勾选框隐藏但关联 label 可见时，用 label 做可见性和遮挡判定，条目仍指向 input。D 定位到隐藏的 input 后，需用 `element.click()` 或点击其 label 触发，不能对 input 自身做命中检测。
- **空 contenteditable**：`contenteditable` 空属性（如 `<div contenteditable>`）也表示可编辑。
- **滚动容器**：去掉 `tabindex>=0` 要求，改用 `overflow: auto/scroll` + `scrollHeight > clientHeight`；页面级滚动目标命名为「页面」，排在列表第一项。
- **limits 行**：增加 `scroll_y/viewport_h/page_h/more_above/more_below` 与 `scan_ms`。
- **summary**：固定五行 `title/text/counts/targets/limits`，含字符预算、空页 fallback 和截断状态；`targets` 名称中的 `|` 会转义。
- **revision**：按文档顺序对 ID、角色、名称、操作及非敏感状态做规范化拼接和 FNV-1a 32 位哈希，输出 `rev-<8位十六进制>`；不包含输入文本。
- **SPA**：快照开始和结束都比较 `location.href` 与输入 URL；路径、查询或 hash 变化返回 `PAGE_URL_CHANGED`，session 不一致返回 `PAGE_CHANGED`。
- **过滤**：排除不可见、零尺寸、透明、禁用、`inert`、`readonly` 文本输入、屏外、裁剪、遮挡和敏感输入；保留“去付款”等普通操作按钮给 D 做风险拦截。
- **边界**：跳过 Shadow DOM、Canvas 和全部 iframe；Node 伪 DOM 测试不等于 ArkWeb 设备验收。

开发验收入口为「平台 → 开发验收 → B 快照验收」与「检查当前页 B 快照」，设备脚本为 `python -X utf8 tools/observer-smoke.py`。

## C：回答或计划

原生 `respond(request)` 输入：

- version：1。
- question：用户本次输入，1～1200 字符。
- mode：answer 或 task。
- snapshot：上面的 B 快照。
- modelEndpoint：设置页当前服务地址；只在原生传递，不给网页。一次请求开始后使用捕获值，后续配置影响下一次请求。
- history：同一页面会话最近最多 8 条用户/助手对话，每条最多 500 字符；不包含系统接入提示，也不跨页面会话自动带入历史。

C 返回：

```json
{
  "version": 1,
  "pageSession": "快照 pageSession",
  "snapshotRevision": "快照 revision",
  "kind": "answer",
  "source": "live",
  "text": "给用户的回答或计划说明",
  "steps": []
}
```

kind 为 answer 或 plan；source 为 live（网络真实服务）、local（团队真实端侧实现）、mock（模拟网络回答）或 fixture（专用接口演练）。C 必须准确标注来源，A 不从普通文本推断真实性。mock 回答显示明确标识，mock 计划不得执行；fixture 来源只在打包的接口演练模式接受。

text 非空最多 6000 字符。answer 的 steps 必须为空。plan 只在 task 模式接受，1～12 步，步骤 ID 唯一；目标必须来自当前快照，操作必须由该元素声明支持。

```json
{
  "id":"step-1", "operation":"fill", "targetId":"name-1",
  "value":"测试内容", "expected":"字段显示测试内容"
}
```

A 当前允许的操作名为 click、fill、select、check、scroll；value 最多 2000 字符，expected 非空最多 300。A 不执行任意 JS、不信任模型自报的风险等级。当前模式采用整份计划先确认，再逐步交给 D；D 仍须独立检查敏感动作并实现所需的细粒度授权，不能把 A 的确认当作支付等高风险动作的通用授权。

C v1.0.0 先以本地确定性规则映射 fill/select/check/click/scroll；多个同分目标或缺值时追问。只有本地不能映射且配置了端点时才请求模型，模型 JSON 还要通过目标、operation、长度和“不付款”约束。`mock` 不产生计划。`cancel()` 会结束模型请求。详细设计见 [C规划模块](C规划模块.md)。

`ReasonerPort` 向后兼容增加可选 `replan(request)`：D 返回失败且没有撤销回执时，A 重新调用 B 获取最新快照，再传入原问题、失败步骤、结果和已完成步骤。C 排除失败目标，找到替代方案时返回新计划；A 不自动执行，而是再次要求用户确认。若 D 提供撤销回执，说明可能已有副作用，A 优先暴露撤销而不自动重规划。

## D：执行、校验和撤销

原生调用 `executor.execute`，参数为 `{version:1,snapshot,step}`。D 必须在实际动作前重新核验 session、DOM revision、目标是否仍有效、风险与授权，执行后独立判断结果。

```json
{
  "version":1, "pageSession":"快照 pageSession", "snapshotRevision":"快照 revision",
  "stepId":"step-1", "ok":true, "summary":"给用户看的实际校验结果",
  "canUndo":true, "receipt":"D 保存撤销信息后返回的不透明回执"
}
```

summary 非空最多 1000 字符；receipt 最多 512，canUndo=true 时必须非空。失败也可返回可撤销的已知部分动作回执。错误格式不能被标成成功。A 仅保留最近一次动作的撤销回执，下一步正在执行但结果未知时，不提供旧回执作为“最近一步”的撤销。

撤销调用 `executor.undo({version:1,pageSession,receipt})`，返回 `{version:1,pageSession,ok,summary}`。D 负责真正撤销、单次回执与幂等处理；A 不因停止等待就宣称动作恢复。撤销结果未知时不自动重试。D 可在不可撤销时明确 canUndo=false，不能伪造撤销成功。

## 生命周期和失败行为

- 连接由真实插件名称、版本与方法清单确定，B/D 缺失明确提示。
- 前端一次只处理一个请求或待确认计划；C 无响应 30 秒后结束等待并尝试取消。网页 RPC 原有超时为 5 秒，D 需据任务设计协作返回，不可盲目重复操作。
- 主页面导航、错误、刷新、停止及销毁使旧会话失效，旧结果丢弃。应用切后台停止当前任务；保持页面时不把重新显示误认成一次新导航。
- 同页失败可重新观察并预览替代计划；跨页任务仍安全中断，需在新页面重新提交。
- 对话最多 40 条，仅在当前 App 页面实例内存保存；不写聊天数据库。新问题不自动发送其他页面的历史。
- 相同 URL 重载仍生成新 session；snapshotRevision 是 B 的观察版本，不等于 A 的导航 session。

## 给队友的最短接入步骤

1. 读本文件和 AssistantContracts.ets，对齐字段。
2. B/D 复制骨架并实现真实逻辑，放 rawfile/modules，加入 PluginAssets 的版本清单；不要把骨架直接当完成品。
3. C 提供原生 ReasonerPort 并在 TeamBindings 导出实例；如果用 ModelGateway，可参考问答适配示例。模型密钥留在中转服务环境。
4. 运行 `node --test tests/*.test.mjs`，再构建。
5. 在正常网页中实测 B/C/D；接口演练只验收 A 的前端和接线状态，不能用作真实模型或任务成功率证据。
