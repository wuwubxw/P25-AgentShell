# P25 浏览器端侧 Agent 框架

当前 App **v0.4.0** 在 A 平台上接入了 B 页面理解、C 意图规划和 D 执行器。

## D 模块完成情况与验收

D 已支持点击、填写、选择、勾选和滚动。用户确认计划后，D 在每一步执行前核对目标和风险，执行后检查控件状态、关联数量或成功提示。付款、删除等操作直接拦截，提交反馈等操作需要单独授权。

**本地验收结果**　项目自动化测试 93/93 通过。HarmonyOS API 24 模拟器上的基础操作、多步执行和异常处理三组测试均通过。验收使用随 App 打包的练习页，未验证真实网站或支付流程。

打开「平台 → 开发验收 → D 执行验收」，在助手面板选择「操作任务」，逐条发送下表中的指令，出现计划后点「确认执行」。**请通过助手发送指令**，手动点网页按钮会绕过助手的安全检查。

| 输入指令 | 预期结果 |
| --- | --- |
| 填写姓名李四 | 姓名从张三变为李四，点「撤销最近一步」后恢复张三 |
| 点击加入购物车 | 关联数量稍后增加 1，助手据此判断成功 |
| 点击立即付款 | 助手拦截操作，网页按钮文字保持不变 |
| 点击提交反馈 | 助手再次请求授权，拒绝后不提交 |
| 点击无响应按钮 | 助手无法确认成功时停止，不重复点击 |

撤销仅适用于最近一步可逆操作，例如填写、选择、勾选和滚动。加入购物车等点击操作及服务器端变更无法通用撤销。详见 [D 执行模块与验收步骤](docs/D执行模块.md)。

<img src="docs/images/17-assistant-home.jpeg" alt="网页区与助手面板" width="310" />
<img src="docs/images/18-assistant-missing.jpeg" alt="明确的模块接入提示" width="310" />

## 现在可以怎么用

1. 顶部输入 HTTPS 网址，点「前往」，网站在网页区打开。
2. 下方选择「网页问答」或「操作任务」，输入内容并发送。
3. 助手面板显示对话、阶段和结果。可在「平台 → D 执行验收」打开本地练习页，试用「填写姓名李四」。
4. 计划返回后展示目标、内容与预期结果，用户可确认或拒绝；执行结果返回后，D 提供有效回执才出现「撤销最近一步」。

前端还提供展开/收起、发送/停止、清空对话、最近同页会话上下文、错误恢复及页面切换取消。网页不需要自带聊天功能，对话显示在 App 原生面板。

## 队友从哪里接

先读 [A助手接入指南](docs/A助手接入指南.md)，完整类型在 [AssistantContracts.ets](entry/src/main/ets/platform/AssistantContracts.ets)。

| 分工 | 接入位置 | A 已实现 |
|---|---|---|
| B 页面理解 | 已实现 `rawfile/modules/observer.js` 并加入 PluginAssets | 快照调用、版本/方法握手、数据与页面身份校验、真实 DOM 过滤与稳定 ID |
| C 问答/规划 | 已实现 `IntentPlanner`、`PlannerReasoner` 并由 TeamBindings 导出 | 动作 DSL、目标约束、消歧、混合推理、计划校验、失败重规划 |
| D 执行/校验/撤销 | 已注册 rawfile/modules/executor.js，原生策略见 SafetyPolicy.ets | 计划确认/拒绝、逐步调用、结果校验、撤销回执和状态显示 |

示例在 `examples/`，两个 JS 骨架明确抛出未实现，不默认注入。C 的实际实现位于 `entry/src/main/ets/platform/IntentPlanner.ets` 与 `PlannerReasoner.ets`，旧 ModelGateway 示例仍只用于说明接口。

## 开发验收入口

「平台」页保留 NAPI/网页连接检查、取消、子页边界和真实通信计数，另设开发验收区：

- **接口演练**：仅对专用打包页面启用固定模拟 B/C/D，验证问答、计划确认/拒绝、结果、撤销和停止。界面持续标注模拟数据，不读真实网站、不调用 AI、不执行 DOM 操作。点「首页」退出并恢复正常绑定。
- **通信验收页**：保留旧版手动网页发消息、App 收件箱回复的演示。
- **B 快照验收**：打开真实 DOM 夹具并调用 observer，显示元素数量、摘要和 revision；不使用模拟 B 数据。另设「检查当前页 B 快照」对任意已加载的 HTTPS 网页做真实 DOM 扫描验收。

正常首页不再把开发测试当成核心使用流程。平台计数不是 Agent 任务成功率。

## 文档

| 入口 | 用途 |
|---|---|
| [A助手接入指南](docs/A助手接入指南.md) | B/C/D 字段、版本、绑定方法、流程与限制 |
| [C规划模块](docs/C规划模块.md) | C 的 DSL、消歧、通道切换、重规划与测试边界 |
| [需求说明书](docs/需求说明书.md) | 全项目目标与 A 范围 |
| [A开发设计文档](docs/A开发设计文档.md) | 按课程官方模板章节组织的 A 设计稿 |
| [设计说明书](docs/设计说明书.md) | 平台架构与取舍 |
| [PROTOCOL](docs/PROTOCOL.md) | 网页传输信封与原生契约入口 |
| [课程要求对照](docs/课程要求对照.md) | 课程目标、评分与 A 的责任边界 |
| [验证记录](docs/验证记录.md) | 各版本真实检查、截图、环境及未验证事项 |
| [交接入口](docs/交接给下一位Codex.md) | 下一位成员或 Codex 接手顺序 |
| [源码锚点](docs/源码锚点.md) | 本应用文件、行号和符号 |
| [参考框架分析](docs/参考框架分析.md) | 参考仓库的静态证据，不等于上游系统运行链 |

## 构建和安装

本次 C v1.0.0 已用本机 DevEco Studio 内置 HarmonyOS SDK/API 24 完成 ArkTS、C++ 与 unsigned HAP 构建；`evidence/build.log` 记录 `BUILD SUCCESSFUL in 33 s`。B 的 API 24 x86_64 Phone 模拟器结果来自先前验收；本次 `hdc list targets` 为空，尚未安装运行 C 版本。arm64-v8a 仅构建，未在 ARM64 真机验证；声明最低 API 12，未在该版本设备实测。

```powershell
.\tools\build.ps1
# 其他安装位置：.\tools\build.ps1 -DevEcoHome '你的 DevEco 目录'
& 'D:\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe' install -r 'evidence\entry-default-unsigned.hap'
& 'D:\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe' shell aa start -a EntryAbility -b com.p25.agentshell
```

脚本自动复制到英文临时目录，再用 DevEco 自带 Node、Java、ohpm、CMake 编译。产物为 unsigned 开发验收包，本机模拟器接受安装，其他设备按正常开发者签名流程处理。签名私钥、本机配置、缓存及课程登录信息不进入仓库。

## 自动检查和设备验收

```powershell
node --test tests/*.test.mjs
python -X utf8 tools/assistant-smoke.py
python -X utf8 tools/observer-smoke.py
```

自动检查读取实际 ArkTS/JS 源码，在 Node VM 中替代系统对象，并发出真实回环 HTTP 请求；不等于系统设备验证。C 合入后的 74 项通过摘要见 `evidence/c-planner-v1.0.0-tests.log`。默认 TypeScript 来自本机 DevEco ohpm 目录，其他环境设置 `P25_TYPESCRIPT` 到本机 typescript.js。

B 另有桌面 Chromium 近似验收：

```powershell
$env:NODE_PATH="$env:TEMP\p25-chromium\node_modules"
node tools/observer-chromium/run.js
```

39 项检查通过，证据见 `evidence/observer-v1.2.0/chromium.log`；Chromium 通过不等于 ArkWeb 设备验收。API 24 模拟器另通过 4 项 B 设备回归检查与 6 站点真实 HTTPS 网页 ArkWeb 实测，证据见 `evidence/observer-v1.2.0/device-results.json` 与 `evidence/observer-v1.2.0/realweb-results.json`。

助手设备脚本要求指定的一台模拟器已安装新版并显示正常首页；按实际 UI 定位和输入，记录到 `evidence/assistant-v0.4.0/`，模拟流程和真实网站缺失提示分别记录。默认目标 `127.0.0.1:5555`，可设置 P25_DEVICE、P25_HDC。失败保留部分记录，不将部分通过算作全部通过。旧版 UI 验收脚本和截图仅用于历史核对，不冒充本版结果。

## 模型网络与边界

`ModelGateway` 和 `tools/model-relay.mjs` 提供原生网络接线；普通配置已经绑定 C。常见任务优先在本地生成计划，未配置端点也可工作；只有网页问答或本地无法映射的任务才会使用已配置的模型服务。

开发测试可运行 `node tools/model-relay.mjs`，配合 `hdc rport tcp:8787 tcp:8787`，在设置页测试原生 HTTP。真实模式由操作者设置 MODEL_BASE_URL、MODEL_API_KEY、MODEL_NAME 后运行 `node tools/model-relay.mjs --live`；密钥只留在中转服务环境。启用模型端点时会发送 B 已过滤的页面标题、摘要和目标表；真实模型尚未验证，不能把 mock 或接口演练写成推理通过。

同页恶意代码、网页摘要和模型计划仍是不可信数据；URL/session 不是敏感授权。D 须独立核验 DOM、风险和结果。停止请求不等于动作撤销；跨页任务当前安全中断后需重新观察和规划。A 的计划确认不能替代 D 对支付等高风险动作的专门授权。

公开仓库：[wuwubxw/P25-AgentShell](https://github.com/wuwubxw/P25-AgentShell)。开发安装包、工程 ZIP 与摘要见 [v0.4.0 Release](https://github.com/wuwubxw/P25-AgentShell/releases/tag/v0.4.0)。
