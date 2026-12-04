"""UI acceptance for v0.3.0. Uses the real emulator UI, not injected test results."""
import importlib.util
import json
from pathlib import Path
import time

spec = importlib.util.spec_from_file_location('device', Path(__file__).with_name('device-smoke.py'))
device = importlib.util.module_from_spec(spec)
spec.loader.exec_module(device)
device.OUT = device.ROOT / 'evidence' / 'ui-v0.3.0'
device.OUT.mkdir(parents=True, exist_ok=True)

def click(label):
    found = [n for n in device.nodes(device.layout()) if n.get('type') in ('Button', 'button')
             and n.get('text') == label and n.get('visible') == 'true']
    assert len(found) == 1 and found[0].get('enabled') == 'true', (label, found)
    device.run('shell', 'uitest', 'uiInput', 'click', *device.centre(found[0]))
    time.sleep(0.3)

try:
    device.app_pid = device.run('shell', 'pidof', 'com.p25.agentshell').strip()
    assert device.app_pid.isdigit()
    device.record('home', '网页已连接')
    device.screenshot('12-workspace-home.jpeg')
    field = [n for n in device.nodes(device.layout()) if n.get('type') == 'textField' and '比如：你好' in n.get('hint', '')]
    assert len(field) == 1
    device.run('shell', 'uitest', 'uiInput', 'click', *device.centre(field[0]))
    device.run('shell', 'uitest', 'uiInput', 'keyEvent', '2072', '2017')
    device.run('shell', 'uitest', 'uiInput', 'keyEvent', '2055')
    device.run('shell', 'uitest', 'uiInput', 'text', '你好，正在验收新版界面')
    # Dismiss only an observed visible keyboard, so the real page button is tappable.
    if any(n.get('visible') == 'true' and 'inputmethod' in n.get('bundleName', '') for n in device.nodes(device.layout())):
        device.run('shell', 'uitest', 'uiInput', 'keyEvent', '2')
    click('发给 App')
    device.record('typed-page-to-app', '网页说：你好，正在验收新版界面')
    device.screenshot('13-workspace-inbox.jpeg')
    device.setting('输入给网页的回复', '收到，新的界面连接正常。')
    click('回复网页')
    device.record('app-delivery-confirmed', '网页已收到回复，双向通信完成。')
    device.record('reply-visible-in-web', '收到，新的界面连接正常。')
    device.screenshot('14-workspace-reply.jpeg')
    click('继续体验')
    click('首页')
    device.record('reset-demo', '网页已连接')
    click('平台')
    click('运行检查')
    device.record('platform-health', '网页连接、页面组件、原生扩展均正常。')
    device.screenshot('15-workspace-platform.jpeg')
    click('检查取消')
    device.record('platform-cancel', '取消正常，等待中的平台请求已结束。')
    click('检查隔离')
    device.record('frame-isolation', '子页面隔离检查通过。')
    click('设置')
    device.record('settings', '模型请求由 App 发送')
    device.screenshot('16-workspace-settings.jpeg')
    click('网页')
finally:
    (device.OUT / 'device-results.json').write_text(json.dumps(device.checks, ensure_ascii=False, indent=2), encoding='utf-8')
print('UI device checks passed: ' + str(len(device.checks)), flush=True)
