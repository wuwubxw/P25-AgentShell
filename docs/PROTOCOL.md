# A 与 B/C/D 的接线约定（v1）

## v0.4.0 助手前端接口

网页传输信封仍兼容 v1；新增原生 B/C/D 契约 v1，见 [A助手接入指南](A助手接入指南.md) 和 `AssistantContracts.ets`。旧 Step 讨论草案由该契约的 AssistantStep、PageSnapshot、ActionRequest/Result、UndoRequest/Result 取代。

正常前端调用路径为：用户输入 → B snapshot → C respond → 回答，或计划预览 → 原生用户确认 → D execute → 结果 → D undo（有回执时）。若 D 返回失败且 C 实现可选 `replan`，A 会重新 snapshot 并显示替代计划，仍需再次确认。C 为原生端口，不直接暴露给网页；D 仍独立检查 DOM、风险与授权。

## 一句话说明

App 发出带编号的消息，网页处理后把相同编号的结果发回来；5 秒没回复就报超时，跳页就取消旧请求。

v0.2.0 保持信封版本 1，增加模块清单、导出方法和协作取消。以下旧版双参数注册仍兼容，但加入原生必需插件清单时应声明明确的版本。

## v0.2.0 插件与生命周期扩展

团队可信文件在 `PluginAssets.ets` 中列出名称、版本与 rawfile 路径。原生依次注入后查询 `platform.describe`，必需模块缺失或版本不一致时不得进入 ready。`platform_health` 是 A 的真实自检组件，不是 B/D 实现。

```js
window.P25Platform.registerModule('observer', async (method, args, context) => {
  // B 的实际实现。长任务应协作响应 context.signal。
  return { /* 可序列化结果 */ };
}, { version: '1.2.0', methods: ['snapshot'] });
```

`platform.describe` 返回 `{protocol:1, modules:[{name,version,methods}]}`。`platform.cancel` 的 payload 是待取消的原请求编号；这是一条不等待最终结果的控制消息。原生先结束等待，页面侧用 AbortController 通知模块并丢弃迟到结果；没有响应信号的外部动作不保证终止，取消不等于业务撤销。

网页到原生还需通过系统 caller-frame URL 检查，以及每条 65536 个 JS 字符、每秒 64 条的桥接上限。当前页面内容仍不可信；同 URL 子框架的身份不能仅靠 URL 区分，任何授权不能仅依靠 session 或网页回包。页面导航、主页面错误、停止和组件退出使原生旧请求失效。

原生另有 `libp25_bridge.so` 的 `inspectText` 接口，返回文本与 UTF-8 字节数，测量上限为 65536 字节。它只由 ArkTS 导入，不通过 JSProxy 暴露给网页；不要混淆此字节上限和网页信封的字符上限。

## v0.3.0 本地交互演示

`emitDemoMessage(text)` 发出 `page.demo`，payload 是 1～160 个字符的普通文本，不是可执行代码；空白及超限文本拒绝，旧会话拒绝，销毁后不发送。原生 `BrowserPlatform` 的第三个可选回调交付该文本，Index 仅在本地体验页显示收件箱。

App 回复使用 `callModule('demo', 'reply', JSON.stringify({text}))`，仅在网页等待回复时接受同样长度范围的非空文本。网页通过 textContent 显示，返回 `{delivered:true}` 后原生才显示送达；ACK 不等于网页已显示。导航使旧请求失效，演示未回复时重新开始会重新加载本地页。原有 `emitDemoEvent` 和 `demo.echo` 保持兼容。

## 传输信封

原生 ArkTS 类型：`entry/src/main/ets/platform/Protocol.ets`。跨 JSProxy 边界一律使用 JSON 字符串，内层 payload 也为字符串。

```json
{"version":1,"session":"当前页面会话","id":"a-2","type":"platform.ping","payload":"{}","ok":true,"error":""}
```

| 字段 | 约定 |
|---|---|
| version | 固定数字 1 |
| session | 由 App 每次主页面导航重新生成；仅用于排除旧消息，不是秘密或认证凭据 |
| id | App 生成的递增请求编号；结果必须原样返回 |
| type | `platform.ping`、`platform.describe`、`platform.cancel`、`module.call`、`bridge.result`、`page.event`、`page.demo` |
| payload | JSON 字符串；`page.event` 唯一允许的测试值为 `DEMO_PAGE_HELLO` |
| ok / error | 结果成功标记与简短错误码；接收 ACK 不代表动作成功 |

每条信封最多 65536 个 JS 字符（不是字节）；最多同时 16 个原生请求。模型中转 HTTP 请求体上限另外按字节计算。传输超时不代表页面动作已停止，D 不能因为超时就盲目重复点击、支付或提交。

## App → 网页 → App

```ts
// 原生侧 B 的接入点，返回值是 JSON 字符串
const result = await platform.callModule('observer', 'snapshot', JSON.stringify({ session, url, title }));

// 原生侧 D 的接入点；当前未安装，默认返回 MODULE_NOT_INSTALLED
const result = await platform.callModule('executor', 'execute', JSON.stringify(step));
```

网页模块须由团队打包到 rawfile，并在 bootstrap 安装后通过 `runJavaScript` 注入。**不加载来自网页或模型返回的可执行脚本。** 参考 `examples/*.stub.js`，它们仅说明接口形状，默认不打包、不自动执行，也不代表 B/D 已完成。

```js
window.P25Platform.registerModule('observer', async (method, args, context) => {
  if (method !== 'snapshot') throw new Error('UNSUPPORTED_OBSERVER_METHOD');
  if (context.signal.aborted) throw new Error('CANCELLED');
  return { /* B 提供的可序列化观察结果 */ };
}, { version: '1.2.0', methods: ['snapshot'] });
```

handler 可以同步或异步；返回值须能 JSON 序列化。当前支持主框架，不遍历跨域 iframe、Shadow DOM、Canvas；这些是 B 的覆盖边界。原生 `runJavaScript` 仅用于投递，**异步 handler 的最终结果通过 `P25Native.postMessage` 返回**。

## 网页 → App

验收页点击按钮调用 `window.P25Platform.emitDemoEvent()`，App 显示收到测试事件。原生只暴露 `P25Native.postMessage(raw)`，不暴露 HTTP、文件、模型凭证或通用 eval。

必须把网页内容及回传消息视为不可信输入。JSProxy 可能对所有 frame 可见；会话号在网页内可见，同页恶意代码能伪造结果。**安全授权、敏感操作确认和最终可信结果判断不能只依靠网页消息，必须由 D 在原生可信层实现。** 目前没有给网页赋予任何原生敏感权限。

## 旧版 Step 讨论草案（v0.4.0 已由 AssistantContracts 取代）

```json
{
  "stepId":"s1",
  "pageSession":"从当前观察获得",
  "operation":"click",
  "targetId":"由 B 生成且与当前快照绑定",
  "value":"",
  "expected":{"kind":"text_visible","value":"已加入购物车"},
  "risk":"requires_native_review"
}
```

风险不能直接信任模型的 `risk` 字段；D 必须重新判断。A 不定义最终元素可点击规则、步骤规划、成功判据、撤销策略。变更字段前 B/C/D 一起升级本文件与各模块版本，避免各写一套。

## 模型接口（C 调用）

原生 `new ModelGateway().ask(endpoint, prompt)`，返回 `{ text, mode }`。endpoint 为 HTTPS 的 `/ask`，或开发用 `http://127.0.0.1:8787/ask`；不接受任意明文远端地址。

原生请求：`POST /ask`，`Content-Type: application/json`，正文 `{"prompt":"用户问题"}`。

中转返回：`{"text":"回答","mode":"mock"}` 或 `{"text":"回答","mode":"live"}`。

mock 是固定网络测试响应。live 适配 OpenAI-compatible `/chat/completions` 协议（并不绑定 OpenAI 服务）；模型名和密钥只放中转进程环境。C 的常见任务使用本地规划；启用模型端点后，网页问答或本地无法映射的任务会发送 B 已过滤的页面标题、摘要和目标表，模型结果仍按动作白名单和 snapshot 逐项校验。此网络模型接口不等于端侧模型推理。

## 常见错误

| 错误 | 下一步 |
|---|---|
| BRIDGE_NOT_READY | 等待 BRIDGE_READY，或打开本地页重连 |
| PAGE_CHANGED | 丢弃旧观察和旧步骤，在新页面重新观察 |
| BRIDGE_TIMEOUT | 检查动作实际状态；D 决定回退，不盲目重放 |
| MODULE_NOT_INSTALLED | B/D 尚未注册对应模块；检查注入顺序 |
| PAGE_URL_CHANGED | SPA 路径、查询或 hash 已变化；使用新 PageContext 重新观察 |
| BAD_OBSERVER_INPUT | observer 输入或 URL 非法；检查调用方 |
| OBSERVER_RESULT_TOO_LARGE | B 已裁剪仍超过外层信封上限；检查序列化预算 |
| MESSAGE_TOO_LARGE | B 压缩摘要，勿将整页 DOM 原样传输 |
| MODEL_HTTP_xxx | 检查中转服务及网络；不把失败写成成功 |

接口依据：[ArkWeb WebviewController](https://developer.huawei.com/consumer/en/doc/doccenter-references/api/arkts-apis-webview-webviewcontroller/)、[ArkWeb 安全建议](https://developer.huawei.com/consumer/en/doc/best-practices/bpta-arkweb-component-security/)。运行目标和 API 范围以本项目 build-profile 和验证记录为准。
