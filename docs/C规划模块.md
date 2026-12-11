# C 意图映射与规划模块

版本：C v1.0.0；接口：原生团队契约 v1（向后兼容增加可选 `replan`）。

## 1. 交付范围

C 将 B 的 `PageSnapshot` 与用户自然语言转换为 D 可消费的 `AssistantStep[]`。实现位于：

- `IntentPlanner.ets`：本地意图解析、目标匹配、动作 DSL、歧义处理和失败目标替换。
- `PlannerReasoner.ets`：`ReasonerPort` 实现、本地/模型通道切换、模型 JSON 校验和来源标注。
- `TeamBindings.ets`：普通模式绑定真实 C 实例。
- `AssistantSession.ets`：D 返回失败后重新观察，调用 C 的可选 `replan`；替代计划仍需用户再次确认。

C 不执行 DOM，不判断 D 的实际动作是否成功，也不授予支付等敏感操作权限。D 仍需独立核验 revision、目标、风险、结果和撤销。

## 2. 动作 DSL

C 内部使用 `ActionSpec`：

```text
{ id, type, sid, args,
  precondition:{kind,value},
  expect:{kind,value},
  maxRetries }
```

对外转换为现有 v1 `AssistantStep`：`type → operation`、`sid → targetId`、`args → value`、`expect.value → expected`。这样不破坏 A/D 已冻结的基本字段，同时保留规划时的前置条件、后置条件与重试语义。

| 操作 | 典型表达 | 前置条件 | 结果断言 | 重试上限 |
|---|---|---|---|---|
| fill | 填写、输入、搜索 | 目标声明 fill | 值相等 | 1 |
| select | 选择、切换到 | 目标声明 select | 选项值相等 | 1 |
| check | 勾选、取消勾选 | 目标声明 check | 勾选状态 | 1 |
| scroll | 向下/向上滚动 | 目标声明 scroll | 滚动位置变化 | 1 |
| click | 点击、提交、加入购物车 | 目标声明 click | 页面或目标状态变化 | **0** |

点击不自动重试，避免重复提交、重复加购或触发不可逆动作。`maxRetries` 是 C 的建议；最终重试策略由 D 在核验实际状态后决定。

## 3. 规划流程

1. 按“然后、接着、再、最后”和中文/英文标点拆分任务。
2. 将每个子句映射为 `fill/select/check/click/scroll`。
3. 只在 B 给出的 `elements[].operations` 范围内选择目标。
4. 以完整名称、语义词和 role 加权匹配；同分目标不猜测，返回澄清问题和候选名称。
5. 缺少 fill/select 值时追问；不存在目标时失败关闭。
6. 若用户明确“不要付款/下单/结算”，规划阶段排除相关按钮；D 仍必须执行自己的高风险策略。
7. 生成 1～12 步并交给 A 预览，用户确认后才进入 D。

示例：

```text
搜索“无线耳机”，点击搜索，然后加入购物车，不要付款
```

在相应快照中生成 `fill 搜索框 → click 搜索 → click 加入购物车`，不会生成付款步骤。

## 4. 消歧与通道切换

- 常见、可确定任务由本地规则生成，`source=local`，不需要网络服务。
- 本地发现多个等价目标或缺少输入值时直接追问，不把歧义交给模型猜。
- 本地无法识别且配置了 `/ask` 服务时，才向 `ModelGateway` 发送受预算限制的页面标题、B 过滤后的摘要与目标表。
- 模型必须返回单个 JSON 对象。C 再检查步骤数、ID 唯一性、动作白名单、目标存在性、目标 operations 和“不付款”约束。
- `mock` 只允许作为带标识的回答，不产生可确认计划；非法 JSON、虚构目标或越权动作都降级为不可执行的提示。
- 未配置模型端点时，网页问答返回本地结构摘要；配置端点后才使用模型问答。

模型密钥仍只存在本机中转服务环境。启用模型端点意味着上述 B 过滤后资料会发送到所配置服务；密码、OTP、银行卡字段和普通输入值应已由 B 排除，但操作者仍应只配置可信服务。

## 5. 失败重规划

D 返回 `ok=false` 且 `canUndo=false` 后，A 不重复执行原步骤，而是：

1. 重新调用 B，获得同一页面会话的最新 snapshot/revision；
2. 把原问题、失败步骤、D 的结果和已完成步骤传给 C；
3. C 排除失败 `targetId`，过滤已完成动作，寻找替代目标；
4. 找到替代步骤时显示新计划，并要求用户再次确认；
5. 找不到时停止并提示用户检查页面，不盲目重放。

失败结果若带撤销回执，说明可能已有副作用，A 不自动重规划，优先让用户调用 D 撤销。导航会使页面会话失效，因此跨页面跳转仍安全中断，而不是沿用旧 snapshot。

## 6. 验证与边界

自动测试覆盖：购物三步计划、付款排除、fill/select/check 条件、歧义追问、失败目标替换、本地绑定、受约束模型 JSON、虚构目标拦截、mock 计划拦截、取消传播，以及 A 的重新观察/再次确认流程。

2026-12-11 在当前工作区运行 `node --test tests/*.test.mjs`，结果 74/74 通过，摘要见 `evidence/c-planner-v1.0.0-tests.log`。

构建验证：使用本机 DevEco Studio 内置 SDK/API 24 运行 `tools/build.ps1`，ArkTS、C++ 和 HAP 打包成功（`BUILD SUCCESSFUL in 33 s`），生成 3,137,609 字节的 `entry-default-unsigned.hap`；日志见 `evidence/build.log`。构建保留仓库原有的 ModelGateway 异常处理提示、部分设备 API 能力提示和未签名提示。

当前未验证事项：

- `hdc list targets` 返回空，本次 C 改动尚未在 ArkWeb 模拟器/真机安装运行；旧 A/B 设备结果不能替代本次验证。
- 未配置真实模型凭证；live 通道只通过桩响应做契约测试。
- 规则解析覆盖课程演示常见表达，不声称能理解任意自然语言。
- D 尚未接入，正常网页可生成和预览计划，但不能据此宣称真实点击、成功校验或撤销已经完成。
