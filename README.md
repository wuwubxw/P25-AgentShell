# P25 · A 平台交付

这是“浏览器端侧 Agent 框架”的 **A 分工**：鸿蒙 App 外壳、Web 页面、打包脚本注入、双向通信、原生模型网络请求接口。B 的页面理解、C 的规划、D 的执行/安全/撤销、E 的 20 页测试集不在本次实现范围内。

**当前结果：** 已构建 HAP 并安装运行于 HarmonyOS API 24 模拟器；本地与 HTTPS 页面通信、页面切换重新注入、mock 模型网络链路已验收，10 项自动检查通过。真实大模型和 OpenHarmony 设备尚未验证。

公开仓库：[wuwubxw/P25-AgentShell](https://github.com/wuwubxw/P25-AgentShell)。[下载 v0.1.1 安装包](https://github.com/wuwubxw/P25-AgentShell/releases/tag/v0.1.1)；它是 unsigned 开发验收包，不是正式签名发布版。

v0.1.1 已移除界面底部的调试日志与 JSON 回包，连接和测试结果使用普通中文提示。

<img src="docs/images/06-clean-interface.jpeg" alt="不显示调试日志和 JSON 的新版界面" width="330" />

## 先看哪里

- `docs/需求说明书.md`：全项目目标、A 的交付范围与可检查的验收标准。
- `docs/设计说明书.md`：A 的架构、模块、流程、异常、安全和队友接入设计。
- `docs/参考框架分析.md`：课程四个官方仓库与本实现的关系、来源和证据边界。
- `docs/交接给下一位Codex.md`：给队友、ChatGPT 或下一位 Codex 的交接入口。
- `docs/PROTOCOL.md`：B/C/D 的接口及安全边界。
- `docs/验证记录.md`：当前真正验证过什么、还有什么没验证。
- `docs/源码锚点.md`：文件、行号和符号对应表。

## 启动方式

本机已发现 DevEco Studio 6.1.1.300、内置 HarmonyOS 6.1.1 / API 24 SDK、已有 Pura 90 模拟器（4GB 配置）。工程以 HarmonyOS API 24 编译，声明最低 API 12；**最低版本声明不代表已在 API 12 设备验证**。

Hvigor 不接受中文工程路径，所以源码保留本目录，构建脚本自动复制到英文临时目录。无需改名或移动原资料。

在本项目目录的 PowerShell 执行：

```powershell
.\tools\build.ps1
```

脚本输出 `Build directory: ...`；成功后 HAP 复制到 `evidence`。默认无签名，文件名会带 `unsigned`。需要在 DevEco 中打开该英文临时目录，按设备要求配置开发者签名后运行。**不打包用户签名证书、账号或私钥。**

其他电脑先改 `-DevEcoHome`，并保证安装 API 24 SDK；或者用已安装 SDK 版本同步修改 build-profile。不要只改 API 数字就宣称兼容。

## App 里的验收按钮

1. 启动后显示“欢迎使用网页助手”的本地页，等待“网页已连接”。
2. 点 App 的“通信测试”，应显示“连接正常”。
3. 点网页的“发送测试消息”，网页显示“助手已收到你的消息”，App 显示“消息已收到”。
4. 点 App 的“模块测试”，显示“测试完成，网页已回应”。这是 A 的演示模块，不是 B/D 实现；JSON 结果不展示在界面上。
5. 输入 `https://example.com` 点“打开”，再次等待连接，再点“通信测试”。
6. 返回“本地页”，检查脚本重新注入。无网络时本地页仍可测试通信。

本版地址框只接受 HTTPS；用于课程登录的 HTTP 页面不是本版默认允许的 Agent 测试页面。若后续确需 HTTP 测试站点，由 A/D 增加精确开发白名单，勿直接放开所有 scheme。

## 模型网络连通性（默认不消耗模型额度）

先启动本地模拟中转服务，并把模拟器回环端口转到电脑回环端口：

```powershell
node .\tools\model-relay.mjs
& 'D:\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe' list targets
# 仅有一台连接设备时；多台设备用 hdc -t <目标ID> 指定
& 'D:\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe' rport tcp:8787 tcp:8787
```

App 点“模型接口”，默认地址 `http://127.0.0.1:8787/ask`，点“发送测试问题”。应明确标注“模拟响应，非真实模型”。用完 Ctrl+C 关闭中转；用 `hdc fport ls` 查看任务，再用 `hdc fport rm tcp:8787 tcp:8787` 移除这条转发（hdc 用 fport 管理正向和反向任务；端口参数不加整体引号）。参见 [官方 hdc 用法](https://developer.huawei.com/consumer/en/doc/HarmonyOS-Guides/hdc/)。

真实模型模式需操作者在当前 PowerShell **自行设置** `MODEL_BASE_URL`（如供应商的 `https://…/v1`）、`MODEL_API_KEY`、`MODEL_NAME`，再运行 `node .\tools\model-relay.mjs --live`。别把真实密钥写入源码、截图、交接文档或 Git。App 地址仍为同一个回环地址。没有有效凭证时不能验证真实模型，不要把 mock 当 live。

## 自动检查

```powershell
node --test .\tests\platform.test.mjs
```

测试直接读取实际 bootstrap 和原生通信/模型客户端源码，在 Node VM 中替代 WebView，并对回环中转服务发真实 HTTP 请求。默认从本机 DevEco 的 ohpm 目录加载 TypeScript；其他机器可设置 `P25_TYPESCRIPT` 为本机 `typescript.js` 绝对路径。

**这些是传输与服务测试，不替代 ArkWeb 真机/模拟器测试，不是 E 的 Agent 任务成功率。**

## OpenHarmony 适配

当前产物针对 HarmonyOS。若课程指定 OpenHarmony：安装目标发行版的独立 OpenHarmony SDK，在 build-profile 中改 `runtimeOS` 为 `OpenHarmony`，补数值型 `compileSdkVersion` / `compatibleSdkVersion`，并用有 Web 组件系统能力的标准系统设备重新编译、签名和实测。内置 HarmonyOS SDK 里的 `openharmony` 子目录不能当成独立 OpenHarmony 设备验证的证明。

Web/网络使用 `@ohos.*` 公共接口以降低迁移工作量；仍需核验目标 API、Web 内核、权限与签名差异。

官方资料：[DevEco 安装与 SDK](https://developer.huawei.com/consumer/en/doc/HarmonyOS-Guides/ide-software-install/)、[工程配置 runtimeOS](https://developer.huawei.com/consumer/en/doc/harmonyos-guides/ide-hvigor-build-profile-app)。本项目的实际结果见验证记录。
