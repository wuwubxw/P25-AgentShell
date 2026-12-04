# P25 浏览器端侧 Agent 框架 A 平台

本仓库负责 **A 平台**：鸿蒙 App、网页宿主、团队模块注入与版本握手、原生消息边界、请求生命周期、C++ NAPI 扩展和模型网络通道。页面理解、任务规划、执行校验和撤销分别由 B/C/D 接入；本仓库不把平台自检称为完整 Agent。

当前版本 **0.3.0**。按用户确认使用 HarmonyOS API 24 模拟器作为验收环境。课程正式要求已重新核对，范围与责任划分见 [课程要求对照](docs/课程要求对照.md)。

<img src="docs/images/12-workspace-home.jpeg" alt="网页助手浏览页" width="310" />
<img src="docs/images/15-workspace-platform.jpeg" alt="平台连接和组件检查" width="310" />

## 先试一个看得见的例子

首页填写一句话，点「发给 App」；原生「APP 收件箱」会显示这句话。填写回复、点「回复网页」，网页会显示真正收到的文本。这个演示走实际双向通信，不调用模型、不联网，也不冒充自动任务。点「重新开始体验」可重置。

界面使用统一的青绿色、卡片、紧凑导航与分区；平台页显示连接、通信计数及组件状态，设置页集中管理服务配置和测试回应。

## 本版提供什么

- **网页宿主**：地址输入、后退、首页、刷新、停止、加载进度和可恢复错误界面。
- **生命周期**：控制器就绪门控、导航前取消旧会话、主页面错误锁存、迟到结果丢弃。
- **团队接入**：按资源清单加载可信脚本，校验名称和版本，查询导出方法，支持异步结果。
- **平台边界**：系统 caller-frame URL 检查、导航白名单、消息大小和速率限制。网页没有原生网络、文件或通用 eval 入口。
- **原生扩展**：真实 C++ NAPI 字符串往返与 UTF-8 字节测量；独立于 Web JSProxy，不暴露给网页。
- **取消与网络**：模块 AbortSignal、原生等待清理、模型 HTTP 取消与资源销毁。
- **接入界面**：网页、平台、设置分区；主界面不展示 JSON 和内部日志，mock 回答保持明确标识。

同页恶意代码仍不可信；URL 和 session 不能代替敏感授权。请求取消也不是 D 的动作撤销。

## 文档入口

| 文档 | 内容 |
|---|---|
| [课程要求对照](docs/课程要求对照.md) | 正式评分、提交要求和 A 的责任边界 |
| [需求说明书](docs/需求说明书.md) | 全项目目标与 A 的验收条件 |
| [A 开发设计文档](docs/A开发设计文档.md) | 按已下载的官方 Word 模板章节组织的 A 设计稿 |
| [设计说明书](docs/设计说明书.md) | 架构、模块、状态和技术取舍 |
| [接口约定](docs/PROTOCOL.md) | v1 信封、插件、取消、网络接口 |
| [源码锚点](docs/源码锚点.md) | 本应用文件、行号和符号 |
| [参考框架分析](docs/参考框架分析.md) | GitCode 原址、固定快照和静态源码依据 |
| [系统接口核验](docs/A平台接口核验.md) | SDK 声明和原始问题分析 |
| [验证记录](docs/验证记录.md) | 自动检查、模拟器结果、截图和未验证事项 |
| [交接入口](docs/交接给下一位Codex.md) | 队友或下一位 Codex 从这里开始 |

设计稿是 A 的分工材料；团队最终 Word、视频、PPT 和课程平台提交应汇总 B/C/D/E 成果，本仓库没有代团队提交。

## 构建和运行

本机验证工具为 DevEco Studio 6.1.1.300、内置 HarmonyOS SDK 6.1.1.125/API 24。原生目标包含 `arm64-v8a`、`x86_64`；实际运行验证为 Pura 90 模拟器，不等于 ARM64 真机验证。声明最低 API 12，未在该版本设备实测。

```powershell
.\tools\build.ps1
# 其他安装位置：.\tools\build.ps1 -DevEcoHome '你的 DevEco 目录'
```

Hvigor 不支持中文工程路径，脚本自动复制到英文临时目录，再用 DevEco 自带 Node、Java、ohpm、CMake 编译。依赖为工程内的 native 类型包，无需下载额外应用库。源码、私有缓存、签名和本机配置分别管理；构建产物在 `evidence/entry-default-unsigned.hap`。

本机模拟器接受该 unsigned 包；其他设备需要正常开发者签名，勿降低系统校验。可在 DevEco 打开脚本输出的英文目录运行，也可用 hdc 安装：

```powershell
& 'D:\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe' list targets
& 'D:\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe' install -r 'evidence\entry-default-unsigned.hap'
& 'D:\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe' shell aa start -a EntryAbility -b com.p25.agentshell
```

## 队友怎么接入

B/D 实现真实脚本后，放进 `entry/src/main/resources/rawfile/modules/`，在 `PluginAssets.ets` 登记名称、版本与资源路径，按 [PROTOCOL](docs/PROTOCOL.md) 注册方法。版本握手失败时宿主不会标记 ready。示例 stub 不默认注入，也不执行任务。

C 在原生侧使用 `BrowserPlatform.callModule`、`ModelGateway.ask`，为观察和步骤绑定页面会话；不要执行模型返回的任意 JS。D 在原生可信层判断风险、授权和操作结果。当前 visual 路线尚无截图适配器，若选用该路线需另行实现和验收。

## 自动检查

```powershell
node --test tests/platform.test.mjs
```

测试读取实际 ArkTS/JS 源码，在 Node VM 中替代系统对象，并对回环 HTTP 发实际请求；它不替代设备运行。默认 TypeScript 来自本机 DevEco ohpm 目录，其他环境设置 `P25_TYPESCRIPT` 到本机 `typescript.js`。运行结果见 `evidence/tests.log`。

## 新版界面验收

`python -X utf8 tools/ui-smoke.py` 在已安装新版、显示首页的模拟器上操作真实网页和原生输入框，保存消息往返、重置、平台检查与设置页证据到 `evidence/ui-v0.3.0/`。20 项自动检查输出见 `evidence/tests.log`；其中新增两项检查自定义消息长度、旧会话、销毁及回复文本安全渲染。

## 受控设备验收

```powershell
node tools/platform-fixtures.mjs
# 另一个终端
& 'D:\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe' rport tcp:8788 tcp:8788
python -X utf8 tools/device-smoke.py
```

脚本要求指定的一台模拟器正在显示本应用首页。默认目标 `127.0.0.1:5555`，可设置 `P25_DEVICE` 和 `P25_HDC`。它按实际 UI 文本定位按钮，检查 NAPI、异步模块、取消、子页面隔离、真实 HTTPS、主文档与子资源错误、恢复及原生模型 HTTP。失败会停止并保留部分结果，不把部分通过写成全部通过。

受控服务仅监听 `127.0.0.1:8788`；App 的本机验收环境默认关闭，开启时仅放行该端口四个固定网页路径。模型 fixture 回答有明确 mock 标识，并故意延迟以检查取消。它是 A 的生命周期验收，不是 E 的 20 页 Agent 测试集。

用完关闭服务，并运行 `hdc fport rm tcp:8788 tcp:8788` 清理本次转发。

## 模型接入

日常无额度测试可用 `node tools/model-relay.mjs`（端口 8787）；设备端需相应 `hdc rport tcp:8787 tcp:8787`，在设置里输入服务地址和测试问题。

真实模式由操作者在当前进程环境自行设置 `MODEL_BASE_URL`、`MODEL_API_KEY`、`MODEL_NAME`，再运行 `node tools/model-relay.mjs --live`。密钥不进入 App、网页、日志、截图或 Git。未提供真实凭证时不能验证真实模型，更不能宣称端侧推理完成。

公开仓库：[wuwubxw/P25-AgentShell](https://github.com/wuwubxw/P25-AgentShell)。开发验收安装包和工程包见 [v0.3.0 Release](https://github.com/wuwubxw/P25-AgentShell/releases/tag/v0.3.0)。
