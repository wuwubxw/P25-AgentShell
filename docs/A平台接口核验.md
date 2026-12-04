# A 平台接口核验

日期：2026-12-04。范围限定为 A 的 Web 容器、加载状态、桥接、脚本与模块生命周期，不扩展到 B/C/D 的任务执行策略。

本记录在 v0.1.1 基线源码上发现问题并提出修正；后续实现是否已修正、是否实测，以当前代码及验证记录为准。**这是静态接口核验，不是新增设备测试结果。**

## 一、核验依据与版本边界

实际读取本机 `D:/DevEco Studio/sdk/default/sdk-pkg.json`，其中为 HarmonyOS 6.1.1.125、API 24。以下 SDK 文件位于该 SDK 内的 `openharmony/ets/` 子目录，该目录名称不能证明使用的是独立 OpenHarmony SDK 或已在 OpenHarmony 设备运行。

| 本机头文件 | 字节 / 行数 | SHA-256 |
|---|---|---|
| `component/web.d.ts` | 361840 / 11787 | `d9143bc680200cc1be4c9e1e3ef5c0d0be1c7141eae3b87688c870e0c4cd7ba1` |
| `api/@ohos.web.webview.d.ts` | 446528 / 10649 | `2395380e435248f08931f8a03e8c53d41c7555ed74204f0a28541eb466cae8fa` |

OpenHarmony 官方文档已实际读取，以下链接指向 `openharmony/docs` 的 master，未来内容可能更新；本机行号只针对上表摘要对应的文件：

- [Web 生命周期](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/web/web-event-sequence.md)
- [Web 事件 API](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-basic-components-web-events.md)
- [Web 属性 API](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-basic-components-web-attributes.md)
- [WebviewController API](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-apis-webview-WebviewController.md)

官方 master 文档与本地 API24 头文件交叉检查，不能代替目标系统版本的编译和实测；不直接采用 master 中新增但本地 SDK 不支持的 API。

## 二、页面生命周期与主框架判定

| 接口 | 本机文件:行号 | 核验结论与 A 的处理原则 |
|---|---|---|
| `onPageBegin` | `component/web.d.ts:8615` | 注释明确只针对主框架，事件提供 `url`；不可期待 iframe、同文档/取消/某些失败导航都触发它。开始加载时使旧会话及请求失效。[官方生命周期](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/web/web-event-sequence.md#web组件网页正常加载过程所涉及的状态说明) |
| `onPageEnd` | 同文件 `:8576` | 只针对主框架；收到事件不保证下一显示帧已反映 DOM。可作为注入脚本的时机，但不是 HTTP 成功或 Agent 任务成功的凭据。[官方生命周期](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/web/web-event-sequence.md#web组件网页正常加载过程所涉及的状态说明) |
| `onErrorReceive` | 同文件 `:8980`；事件 `:6260` | 主资源、子资源错误都可能出现，使用 `event.request.isMainFrame()` 区分。只有主资源错误才应使整体加载失败；图片等子资源失败不应误杀整个会话。[官方事件说明](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-basic-components-web-events.md#onerrorreceive) |
| `onHttpErrorReceive` | 同文件 `:9009`；事件 `:6291` | HTTP 响应码 >=400 的资源错误，不能用普通加载错误回调替代。检查 `event.request.isMainFrame()`，并读取 `event.response` 状态；主文档 404/500 应进入加载失败状态。[官方事件说明](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-basic-components-web-events.md#onhttperrorreceive) |
| `onLoadIntercept` | 同文件 `:10386`；事件 `:7219` | 包括 iframe 导航，`event.data` 为 WebResourceRequest；true 阻止、false 放行。可对所有 frame 执行 URL 策略，但只有主框架导航才应改变全局页面会话。[官方事件说明](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-basic-components-web-events.md#onloadintercept10) |
| `isMainFrame` | 同文件 `:4020` | 是请求是否针对主框架的系统判定；用于错误和拦截请求。onPageBegin/End 本身已是主框架事件，不能凭空给它们添加不存在的 `request` 字段。[官方事件示例](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-basic-components-web-events.md#onerrorreceive) |

注意：官方生命周期文档描述失败导航不一定触发 begin/end。这里不假定所有失败都会先后触发 error 和 end；失败锁存是应用的防御措施。HTTP 404 页面即使含有可执行脚本、能回应 ping，也不应被本项目视为成功打开业务网页。

### v0.1.1 基线存在的具体风险

1. `Index.onPageEnd` 无条件调用 `installBridge`，没有主文档 HTTP 错误处理和加载失败锁存。因而“脚本可执行且 ping 成功”可能覆盖网页失败状态。
2. `openPage` 先清除 UI 的 ready，等 `onPageBegin` 才调用 `platform.reset()`。如果导航在 begin 前失败/被取消，旧请求没有立即失效；App 的显示状态与底层会话可能不一致。
3. 错误回调只 `platform.reset()`，未同步推进 `generation`。虽然平台内部 session 检查能拦一部分旧安装，但资源读取、重复 end、后续模块注入也应使用一致的导航代次。

### 可行修正（设计建议，非官方规定实现）

- 使用明确状态：`detached → loading → installing → ready`，任何当前主文档失败进入 `failed`；销毁进入 `disposed`。
- 原生 `loadUrl` 入口在尝试导航前就推进代次、撤销旧 ready、取消 pending、重置模块状态；等待主文档开始事件确认新加载。不要完全依赖 begin 回调来取消旧请求。
- 主框架的普通/HTTP 错误锁存 `failed=true`，推进代次并使平台失效；旧异步资源读取/脚本结果通过代次检查丢弃。不要在同一失败代次的 end 回调中清除错误。
- end 触发时，先确认控制器已绑定、组件未销毁、当前代次未失败；使用事件 URL、当前顶层 URL 与许可策略作一致性检查，再注入。重定向需在主框架导航中更新接受的 URL，避免用“必须等于最初输入 URL”误杀合法跳转。
- 同文档导航可能不触发 begin/end；B 的 DOM 变化由模块自己的观察版本处理，不能把本层会话号解释为 DOM 从未变化。对于反复加载相同 URL，单纯比较 URL 不能区分历史回调，仍需导航代次、串行注入和设备实测。

## 三、控制器绑定、loadUrl 与 getUrl

`onControllerAttached` 的本机声明是 `component/web.d.ts:10409`；注释禁止在绑定前调用 Web 相关控制器接口。`loadUrl` 声明为 `@ohos.web.webview.d.ts:4201`，支持字符串或 Resource；`getUrl` 为同文件 `:5112`。未绑定时控制器非静态方法可能抛 17100001。官方示例在 onControllerAttached 中调用 loadUrl。[官方控制器说明及示例](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-apis-webview-WebviewController.md#loadurl)、[官方生命周期](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/web/web-event-sequence.md#web组件网页正常加载过程所涉及的状态说明)

建议增加 `controllerAttached` 标志：用户打开/本地页按钮仅在绑定后可用，所有 loadUrl/getUrl 调用捕获异常，销毁后不再调用。getUrl 可以帮助确认当前顶层页面，**不能当成 JavaScriptProxy 调用者来源认证**；iframe 调用代理时，顶层 URL 仍可能是可信页面。

## 四、JavaScriptProxy 的权限与全 frame 边界

本机 `component/web.d.ts:8235#javaScriptProxy` 的注释明确对象对所有 frame、包括 iframe 可见；官方属性文档也作同样说明，并要求配合 `deleteJavaScriptRegister` 清理。属性形式的 javaScriptProxy 对象参数不支持更新，不应通过改变 ArkTS 字段假定已动态改变桥接权限。[官方属性说明](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-basic-components-web-attributes.md#javascriptproxy)

- 本机 `JavaScriptProxy.permission` 在 `component/web.d.ts:7424`，标注 since12；支持 JSON 权限配置。`registerJavaScriptProxy` 声明为 `@ohos.web.webview.d.ts:4723`，同样支持 permission。对象/方法级 URL 白名单是可用收缩手段，具体 schema 应按对应版本文档填写，不猜通配符语义。[官方 registerJavaScriptProxy](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-apis-webview-WebviewController.md#registerjavascriptproxy)
- 本机属性形式的 `asyncMethodList` 字段注释标注 since20（`:7414`）；若要兼容声明的 API12，不应未经核验直接改用该字段。当前同步 `postMessage` 的返回 ACK 与异步业务结果应继续区分。
- bootstrap 里的 `window === window.top` 只限制脚本初始化，不会取消系统已经对其他 frame 暴露的 `P25Native`。session 在网页可见，只排除旧结果，不是秘密凭证。
- 系统提供准确拼写的 `getLastJavascriptProxyCallingFrameUrl()`，本机 `@ohos.web.webview.d.ts:5982`，官方为 API12+。若需要校验调用者，应在同步代理入口立刻读取系统返回的调用 frame URL，再执行明确白名单策略；不能使用网页消息自报 URL。[官方调用 frame URL 接口](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-apis-webview-WebviewController.md#getlastjavascriptproxycallingframeurl12)
- 即使 caller-frame URL 相同，也不能据此区分同 URL 的嵌套 frame 或同页面恶意脚本，不能声称实现了完整的主 frame 身份认证。A 的原生桥继续只接收有限消息，不暴露任意 eval、HTTP、凭证或文件能力；D 的敏感授权须在可信原生层重新判断。

如需动态权限配置，须注意 registerJavaScriptProxy 的注册对象通常在下一次（重）加载后对页面生效，不能在页面加载完后注册再假定当前页面已可用。本机 `:4663–4672` 有此说明。[官方 registerJavaScriptProxy](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-apis-webview-WebviewController.md#registerjavascriptproxy)

## 五、runJavaScript 的异步边界

本机 `@ohos.web.webview.d.ts:4908` 为 Promise 形式，`:4943` 为 callback 形式；注释要求 UI 线程，并说明导航后 JS 全局状态不保留。官方文档明确执行网页异步方法不能直接取得其最终异步值。[官方 runJavaScript](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-apis-webview-WebviewController.md#runjavascript)

因此当前采用的“runJavaScript 投递消息 → JS 异步模块处理 → postMessage 回传同编号结果”方式合理。不能把 `await controller.runJavaScript('asyncModule()')` 的外层 Promise 等同于模块业务 Promise 已完成，也不能把成功投递或 ACK 当作动作成功。结果需匹配代次、session、id，超时/销毁/跳页均清理 pending；网页模块自行返回的结果仍是不可信业务数据。

## 六、团队模块注入与销毁约定

官方保证导航后脚本状态不保留、自定义组件销毁时 Web 与控制器解绑且 JS 环境销毁；因此打包模块需每次有效新页面重新注入。[官方生命周期](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/web/web-event-sequence.md#概述)、[官方 runJavaScript](https://github.com/openharmony/docs/blob/master/zh-cn/application-dev/reference/apis-arkweb/arkts-apis-webview-WebviewController.md#runjavascript)

建议给 A 建立以下明确顺序（为本项目工程设计，不是系统自动提供）：

1. 在有效代次内读取团队可信的 rawfile 脚本；来源为打包清单，不接受模型或网页发来的可执行文本。
2. 安装 bootstrap，再按清单依次注入依赖它的模块；每次 await 后重新核对代次、failed/disposed 状态。
3. 传输 ping 成功只宣布 `transportReady`；必需模块注册成功并报告版本后，才宣布对应能力可用。可选 B/D 模块缺失时应明确显示未安装，不能以通信就绪代替整体 Agent 完成。
4. 同页面重复 end 或重复初始化应串行/去重，避免二次注册和重复监听；失败安装应回滚本轮注册状态。成功后清单版本与加载耗时可供 E 收集，但不显示原始日志给普通用户。
5. 跳页/销毁取消原生 pending 与注入操作。模块应约定 `dispose` 钩子，移除 MutationObserver、事件监听、定时器等；不能只把一个 `active=false` 标志当成全部资源已释放。
6. `aboutToDisappear` 中先标记 disposed、使代次失效，再尝试删除原生代理。由于 Web 解绑可能已发生，清理调用需捕获异常；不要为了清理额外加载网页。若使用 BFCache 回来，检查模块恢复/重新安装策略，不能假定 pagehide 后永远没有 pageshow。

v0.1.1 bootstrap 只有 pagehide 失活标志、没有通用模块销毁/卸载契约，且唯一演示模块来自本地页面内脚本。这是 A 后续可完善的模块接入工作，不代表 B/D 已经实现。

## 七、实现后应补的 A 验收

以下是待执行检查，本文不把它们标为已通过：

- 受控主文档 404/500：不进入 ready；子资源 404：不把正常主页面误报失败。
- 模块读取期间立即跳页：旧代次不得注册到新页；相同 URL 快速重载也要覆盖。
- iframe 发起导航/加载错误：不重置主页面会话；iframe 直接调用代理须服从明确权限策略。
- 必需模块缺失/语法错误/重复注册/超时：给出明确能力不可用状态，并清理已安装资源。
- 组件销毁时仍有 pending/模块任务：及时取消，迟到结果丢弃，无重复监听。
- Web 尚未绑定、加载被拦截、HTTP 重定向、错误后重新打开本地页：状态可恢复，中文提示不误报成功。

上述条目属于 A 的平台可靠性与交接，不替代 B 的页面理解、C 的规划、D 的安全执行/撤销，也不替代正式 OpenHarmony 目标设备验收。
