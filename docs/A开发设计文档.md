# 面向 Web 网页应用的浏览器端侧 Agent 框架 A 平台开发设计

版本 0.4.0。本文对应课程官方开发设计文档模板的章节结构，供 A 分工评审和团队汇总。团队名称、队长和其他成员信息由团队填写，不编造人员与任务成果。

## 1 简介

### 1.1 背景

P25 要求在浏览器内核之上构建端侧 Agent 框架。网页结构理解、步骤规划和动作校验需要一个稳定的设备端宿主；网页跳转、异常页面、异步回调和原生资源若管理不当，会把过期观察、失败操作或伪造消息当成成功。

### 1.2 目的

A 提供可运行的鸿蒙 App、Web 组件宿主、团队模块注入与调用机制、原生网络接口及其生命周期。本轮按用户确认的范围只完善 A，老师允许以 HarmonyOS 模拟器验收。本文不把宿主自检称为完整 Agent 任务，也不替 B/C/D 编写实现结论。

## 2 设计描述

### 2.1 总体设计

平台分为界面宿主、页面生命周期、异步传输、原生边界、模型通道五部分。网页负责接收团队脚本；原生负责保存待处理请求、判断页面会话、控制网络资源和对调用者施加边界。密钥只保留在模型中转进程环境，不传给网页。

### 2.2 实现思路

以真实连接状态驱动界面。注入脚本后必须完成 ping 和必需插件版本握手；只执行一段 JS 不代表连接完成。导航、错误和停止会让旧会话失效；取消信号传入模块，旧结果不再完成新请求。业务动作是否撤销仍由 D 判断。

### 2.3 系统结构

#### 2.3.1 模块划分

| 标识 | 实体 | 类型 | 目的 |
|---|---|---|---|
| AUI | Index | ArkUI 页面 | 浏览、平台接入检查、模型连接设置 |
| ARPC | BrowserPlatform | 原生服务类 | 会话、异步请求、握手、取消、计数 |
| AJS | P25Platform | 网页脚本对象 | 模块注册、导出方法、异步回包 |
| AGATE | NativeBridge 与 NavigationPolicy | 原生边界类和策略函数 | 调用者、消息大小、频率和导航范围 |
| ANATIVE | p25_bridge InspectText | C++ NAPI 模块 | 字符串跨语言转换和 UTF-8 载荷字节测量 |
| AMODEL | ModelGateway | 原生 HTTP 服务类 | 发送模型请求、校验响应和取消资源 |

#### 2.3.2 系统架构说明

```mermaid
flowchart LR
  I[Index] --> P[BrowserPlatform]
  P -->|WebviewController.runJavaScript| J[P25Platform]
  J -->|JSProxy| G[NativeBridge]
  G --> P
  J --> H[platform_health]
  J -.后续.-> B[observer]
  J -.后续.-> D[executor]
  I --> N[p25_bridge.so]
  I --> M[ModelGateway]
  M --> R[模型中转服务]
```

本应用的 C++ NAPI 模块与网页 JSProxy 是两条不同接口。前者由原生 ArkTS 代码导入，用于明确的跨语言测量；后者只接收受限网页消息。网页不能因此取得文件、网络、模型密钥或任意 C++ 调用能力。

#### 2.3.3 文件结构

主要实体位于 `entry/src/main/ets/platform/`；宿主页为 `entry/src/main/ets/pages/Index.ets`；打包网页脚本位于 `entry/src/main/resources/rawfile/platform/`；C++ 源码和类型定义位于 `entry/src/main/cpp/`；本机中转、构建和源码证据工具位于 `tools/`。逐文件定位见 [源码锚点](源码锚点.md)。

### 2.4 模块功能描述

#### 2.4.1 网页宿主模块

Index 承载 WebviewController，按 controllerAttached 门控原生调用。导航入口先失效旧会话，再打开页面；onPageBegin 再处理引擎发起的导航。主文档加载错误或 HTTP 错误会锁存失败状态，onPageEnd 不再把错误页提升为可用连接。进度、后退、刷新、停止和本地首页在浏览页提供；自检与模型配置不占用正常网页区域。

#### 2.4.2 请求与插件模块

BrowserPlatform 用 session 和递增 id 关联请求。最多 16 个挂起请求，默认 5 秒超时。bootstrap 只安装在主框架；原生按 PluginAssets 清单读取应用资源并注入，platform.describe 必须返回所需模块名称与版本。具名模块可导出方法列表，未导出的调用明确失败。模块接收 AbortSignal；原生取消后停止等待，脚本取消协作任务并丢弃迟到结果。

同页恶意代码仍可能伪造页面结果；session 不是秘密。系统提供的 caller-frame URL 可用于限制调用者 URL，但不是同页代码可信证明，D 必须在原生层重新做敏感授权。

#### 2.4.3 原生桥与模型模块

NativeBridge 在解析消息前核验调用者、长度和每秒调用数。p25_bridge 仅由 ArkTS 导入，InspectText 检查字符串类型、UTF-8 字节上限，并通过 NAPI 读入和创建字符串；原生对象返回字节数和往返文本。它不负责计划、点击或页面成功判断。

ModelGateway 只接受规定的 HTTPS 模型服务地址或开发回环地址。每次 HTTP 请求在结束时释放，用户可停止等待中的请求。mock 和 live 的界面标识保留；C 未配置端点时本地规划，启用端点后会为问答/规划发送 B 已过滤的页面摘要和目标表，密钥仍只在中转环境。

### 2.5 业务和实现流程说明

#### 2.5.1 页面连接流程

```mermaid
sequenceDiagram
  participant I as Index
  participant P as BrowserPlatform
  participant W as WebviewController
  participant J as P25Platform
  I->>P: reset 旧会话
  I->>W: loadUrl
  W-->>I: 主文档加载结束
  I->>P: install bootstrap 与可信插件
  P->>W: runJavaScript
  W->>J: 安装与投递 ping
  J-->>P: 经 NativeBridge 回传
  P->>J: 查询插件清单
  J-->>P: 返回版本与方法
  P-->>I: 连接就绪
```

主文档出错时走失败分支；页面变化时使本次流程失效。事件 URL 和当前 URL 用来排除明显过期事件，代次用于隔离资源读取和异步握手；不声称 SDK 未提供的事件唯一标识已经存在。

#### 2.5.2 自检和取消流程

原生自检先调用 C++ InspectText，用含中文和 emoji 的文本检查跨语言往返，再完成页面 ping 和 platform_health.check。取消检查发起一个可协作取消的等待，随后由原生发送取消请求；模块 AbortSignal 应触发，原生待处理数应归零。这检查的是平台请求生命周期，不是 D 的动作回滚。

### 2.6 接口描述

#### 2.6.1 调用接口

| 接口 | 输入 | 返回或作用 |
|---|---|---|
| WebviewController.loadUrl | 允许的网页地址 | 发起导航 |
| WebviewController.runJavaScript | 团队打包代码或安全序列化消息 | 同步投递返回值，不直接充当异步模块结果 |
| getLastJavascriptProxyCallingFrameUrl | 同步 JSProxy 调用上下文 | 系统记录的调用者 frame URL |
| http.createHttp 与 request | /ask 地址、测试问题 | HTTP 回答或错误 |
| napi_get_value_string_utf8 与 napi_create_string_utf8 | 原生字符串值和 UTF-8 缓冲区 | 跨语言读取、创建字符串 |

#### 2.6.2 提供接口

| 接口 | 输入 | 返回或异常 |
|---|---|---|
| BrowserPlatform.install | bootstrap 与 TrustedPlugin 数组 | 握手成功；失败时不可调用 |
| BrowserPlatform.callModule | module、method、args JSON | Promise JSON 结果或明确错误 |
| BrowserPlatform.describe | 无 | 已注册模块名称、版本与导出方法 |
| BrowserPlatform.cancelAll | 取消原因 | 清理原生等待并向页面发取消信号 |
| P25Platform.registerModule | 名称、handler、版本和方法清单 | 注册具名模块，重复名称拒绝 |
| p25_bridge.inspectText | 字符串 | 原文和 UTF-8 字节数 |
| ModelGateway.ask 与 cancel | 问题或取消操作 | 有标识的 mock/live 回答，或取消资源 |

详细信封和约定见 [PROTOCOL](PROTOCOL.md)。B/D 提交真实脚本后，由 A 将其加入 PluginAssets，并核验版本；示例占位代码不默认注入。

### 2.7 UI 设计

v0.4.0 正常首页为网页工作区，下方始终提供原生助手面板，含问答/任务模式、输入、发送/停止、对话记录、进度、模块接入状态、清空、计划确认/拒绝、结果及撤销入口。旧通信演示迁至开发验收。独立 AssistantSession 管理流程和校验，类型契约与适配器分别置于 AssistantContracts、AssistantAdapters，C 从 TeamBindings 接入。完整字段、边界及模拟演练规则见 [A助手接入指南](A助手接入指南.md)。

以下 v0.3.0 的通信体验保留为开发验收页，不再充当正式助手首页。


v0.3.0 将首页改为可输入的本地通信体验：网页发送最多 160 个字符的普通文本，App 在原生收件箱显示收到内容，用户再从原生输入框回复。回复通过 `demo.reply` 的异步模块结果确认送达，网页只以 textContent 渲染文字；不把文本当成 HTML 或代码。收件箱只在本地体验页启用，导航清理其状态，防止普通站点伪造体验页收件箱。未回复前重新开始会重新加载体验页。

平台页采用连接卡片、统计网格和组件列表；设置页将服务配置、测试问题与回应分组。统一颜色、间距、圆角与按钮层级，保留明确的未连接、进行中、错误和待接入状态。


网页页显示地址、导航、加载状态和页面内容；平台页显示连接、模块自检和有明确计数单位的通信记录；设置页供团队配置模型通道、输入测试问题和停止请求。正常界面不展示 JSON、内部事件码或调试日志。主文档错误由原生可恢复界面承接，避免把错误页当成可用任务环境。

## 3 其他

### 3.1 成员分工

A 负责上述平台。B 提供页面理解，C 提供规划，D 提供执行校验与安全撤销，E 提供受控网页集、评测和团队材料汇总。具体人员名单由团队确认。

### 3.2 困难与思考

最主要的边界是：网页可变且不可信，原生异步返回可能跨越页面生命周期；加载成功、消息投递成功、业务操作成功是不同结论。取消请求不保证外部动作已恢复。同一套公开 API 也不能证明实际设备二进制与某个 GitCode 提交完全对应。

本轮按用户确认采用 HarmonyOS 模拟器。真实模型和端侧推理不因 mock 联通而视作完成；四个参考仓库的完整系统运行链仍需与团队后续源码分析一起补齐。

### 3.3 参考

- [P25 项目分析](http://121.36.63.22:8321/project_detail.html?p=P25&course=oh_system)
- [项目实践正式要求和模板](http://121.36.63.22:8321/assessment_detail.html?course=oh_system&item=project)
- [参考框架与固定源码记录](参考框架分析.md)
- [本机 SDK 与官方接口核验](A平台接口核验.md)
- [运行结果与限制](验证记录.md)
