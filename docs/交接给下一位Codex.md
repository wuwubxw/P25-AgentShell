# P25 A 平台交接

当前 App 基线 v0.4.0，B 页面理解模块 v1.2.0、C 意图规划模块 v1.0.0 已接入。先读 [C规划模块](C规划模块.md)、[课程要求对照](课程要求对照.md) 和 [A开发设计文档](A开发设计文档.md)。用户确认老师允许以 HarmonyOS 模拟器验收。

v0.4.0 首先读 [A助手接入指南](A助手接入指南.md)，按类型接 B/C/D。正常首页提供完整助手面板；`tools/assistant-smoke.py` 验收前端接线，模拟流程明确标识。

旧版通信体验已移至「平台 → 开发验收 → 通信验收页」。可按 README 体验「网页发消息 → App 收件箱 → 网页显示回复」。该脚本 `tools/ui-smoke.py` 和证据 `evidence/ui-v0.3.0/` 属于 v0.3.0 历史验收；本版使用 `tools/assistant-smoke.py`。这是普通文本通信演示，队友模块接入方式不变。

## 给人看的简短说明

A 的作用是搭好“房子”：鸿蒙 App 能装、里面能打开网页，原生侧与网页能说话，还能把模型请求发到中转服务。B/C/D 可以在这个基础上接入自己的模块。

当前 A/B/C 已有实际实现，D 仍未接入，因此没有声称整个 Agent 已完成。v0.2.0 的平台检查实际调用 C++ NAPI 扩展、页面 ping 和 `platform_health`；`demo.echo` 仍只是本地体验页演示，不包含真实网页执行或支付拦截。

## 已有内容

接手前先看 [需求说明书](需求说明书.md) 与 [设计说明书](设计说明书.md)，课程四个仓库的用途和当前证据边界见 [参考框架分析](参考框架分析.md)。这些文档完整描述 A 的范围，不表示全项目 Agent 或底层运行调用链已经完成。

| 内容 | 入口 |
|---|---|
| App 页面、地址栏、Web 组件 | `entry/src/main/ets/pages/Index.ets` |
| 网页生命周期、异步通信、超时、会话取消 | `entry/src/main/ets/platform/BrowserPlatform.ets` |
| JSProxy 最小接口 | `entry/src/main/ets/platform/NativeBridge.ets` |
| 系统调用者与导航范围 | `entry/src/main/ets/platform/NavigationPolicy.ets` |
| 团队脚本资源和版本清单 | `entry/src/main/ets/platform/PluginAssets.ets` |
| 本应用 C++ NAPI 扩展 | `entry/src/main/cpp/napi_init.cpp` |
| 打包注入脚本、模块注册与结果回传 | `entry/src/main/resources/rawfile/platform/bootstrap.js` |
| 原生模型网络客户端 | `entry/src/main/ets/platform/ModelGateway.ets` |
| 本机 mock/live 中转 | `tools/model-relay.mjs` |
| 中文路径编译适配 | `tools/build.ps1` |
| 接口约定 | `docs/PROTOCOL.md` |
| 源码行号证据 | `docs/源码锚点.md` |
| 实际运行结果和局限 | `docs/验证记录.md`、`evidence/`、`docs/images/` |

## 队友怎么接

**B（页面理解）：** 已实现 `entry/src/main/resources/rawfile/modules/observer.js` 并加入 `PluginAssets`，版本 `1.2.0`。它负责可见性、遮挡（含关联 `<label>` 非遮挡）、屏外、透明、禁用、重名、敏感字段、稳定 `data-p25-id`、结构化 summary、SPA URL 校验，以及 ARIA 角色扩充、自定义勾选框、空 contenteditable、滚动目标识别、无重复自定义可点控件与图标/滚动区命名（细节见 `docs/A助手接入指南.md`）。`examples/observer.stub.js` 仍只是历史骨架，不再作为实现入口。

**C（规划）：** 已实现并在 `TeamBindings` 绑定 `PlannerReasoner`。常见任务本地规划；复杂任务可使用 `ModelGateway.ask`，只接受受约束 JSON，并重新校验目标 ID、operation 和付款排除。启用模型端点时会发送 B 已过滤的页面摘要与目标表，不发送密钥。D 失败时支持同页重新观察和替代计划预览；不会直接执行模型代码或自动重放失败动作。

**D（执行、校验、安全、撤销）：** 实现 `executor` 模块及原生安全策略。当前例子不执行动作。页面消息不可信，不能用 JS 自报 `ok` 作为支付授权或其他敏感操作的唯一判断。超时后动作可能仍在进行，勿无条件重试。

**E（质量与证据）：** A/B 的 60 项自动检查不等于 20 个测试网页。请独立定义任务成功率、耗时统计和回退成功率，并区分 mock、真实模型、模拟器和真机。报告引用本项目行号时用锚点生成器更新后的版本。

## 建议最先一起跑的链路

1. 按 README 构建并运行 App，在“平台”页运行检查，再检查取消和子页面隔离。v0.1.1 起不把内部事件名、日志和 JSON 回包展示给用户；通信信封仍为 v1，v0.2.0 增加描述清单和取消类型。
2. 在「平台 → 开发验收 → B 快照验收」检查真实 DOM 快照；模块文件已在 `entry/src/main/resources/rawfile/modules/observer.js`。
3. B 已加入 `PluginAssets.ets` 并声明 `1.2.0` / `snapshot`。宿主统一处理资源读取、按序注入、描述清单与必需版本握手；不要自行绕开注入流程，不注入远程返回的代码。
4. C 已直接消费 `AssistantSession` 校验后的 snapshot，按 `data-p25-id` 引用目标并生成需确认的步骤；D 接入后仍须按该 ID 重新定位、核验风险与结果。
5. 先完成“输入一个字段 → 检查字段值 → 清空还原”的可撤销闭环，再做购物车流程。是否可点击和成功判断分别由 B/D 提供。

## 环境和未完成验证

- 当前使用 DevEco Studio 6.1.1.280、HarmonyOS SDK 6.1.1.125/API 24 与 API 24 x86_64 Phone 模拟器；不是 OpenHarmony 开发板或 ARM64 真机的实测结果。
- 未提供真实模型 API 凭证，live 模式只验证了适配器契约（测试中使用假上游），不能写成真实模型推理已通过。
- App 在本机模拟器允许安装 unsigned HAP；其他设备的签名要求可能不同。不要通过降低系统校验解决签名问题，应按 DevEco 正常开发者签名流程操作。
- 运行细节和最终状态以 `验证记录.md` 为准。

## 可以直接发给下一位 Codex 的任务

```text
你接手 P25 浏览器端侧 Agent 项目。先读 README.md、docs/需求说明书.md、docs/设计说明书.md、
docs/参考框架分析.md、docs/交接给下一位Codex.md、docs/PROTOCOL.md、docs/验证记录.md、
docs/源码锚点.md，然后检查当前源码。

A 平台已经提供网页宿主、版本化可信插件、JSON双向通信、取消和生命周期、调用者边界、
真实C++ NAPI测量扩展、原生ModelGateway及本机mock/live中转。
platform_health只用于平台验收，不冒充B/D模块；先复现tools/device-smoke.py的前置环境。

本轮只处理我另外指定的成员分工，不擅自宣称完整 Agent 已完成。
不要把 stub 当实现，不把 mock 当真实模型，不把 HarmonyOS 模拟器当 OpenHarmony 真机。
网页和模型输出都视为不可信输入；敏感授权留在原生侧，不执行模型返回的任意 JS。
保持 v1 协议兼容；如需改变，由 B/C/D 共同更新协议。不要记录或提交 API 密钥、签名私钥。

代码完成后运行 node --test tests/*.test.mjs，并按本机 DevEco 环境构建。
有设备就实际验收；没有设备则明确标注未验证，不编造截图或成功率。
最后更新验证记录，并运行 node tools/update-anchors.mjs 生成真实行号证据。
```
