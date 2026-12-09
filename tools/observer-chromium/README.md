# B observer 真实 Chromium 验收

用 Playwright 驱动本机已安装的 Chrome 或 Edge，在真实浏览器里注入仓库中的 `bootstrap.js` 和 `observer.js`，检查可见性、遮挡、命中、角色识别、滚动目标和大页面耗时。

Chromium 只是 ArkWeb 的近似环境。这里通过不等于 ArkWeb 设备验收，设备验收仍用 `python -X utf8 tools/observer-smoke.py`。

## 文件

| 文件 | 作用 |
| --- | --- |
| `run.js` | 验收入口，逐项打印 `PASS`/`FAIL`，有失败时退出码为 1 |
| `harness.js` | 注入真实 `bootstrap.js` 与 `observer.js`，用记录消息的假 `P25Native` 走真实 `module.call` 链路 |
| `phase5.html` | v1.1.0 新增场景夹具：ARIA 角色、`input[type=image]`、空 `contenteditable`、自定义勾选框、滚动容器、长页面 |

另外会复用 `entry/src/main/resources/rawfile/observer_fixture.html`，并在系统临时目录生成约 9000 节点的压力页。

## 运行

仓库不带 `package.json`。和 TypeScript 的处理方式一样，把 `playwright-core` 装在仓库外的临时目录，再用 `NODE_PATH` 指过去。`playwright-core` 不下载浏览器，直接使用本机浏览器。

```powershell
$deps = "$env:TEMP\p25-chromium"
New-Item -ItemType Directory -Force $deps | Out-Null
npm.cmd install --prefix $deps playwright-core@1 --no-audit --no-fund
$env:NODE_PATH = "$deps\node_modules"
# 可选：默认使用 C:\Program Files\Google\Chrome\Application\chrome.exe
# $env:P25_CHROMIUM = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
node tools/observer-chromium/run.js
```
