"""A platform device checks. Requires one selected running HarmonyOS emulator.
No credentials, shopping actions, submissions or model charges are involved.
"""
import json
import os
from pathlib import Path
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
HDC = os.environ.get('P25_HDC', 'D:/DevEco Studio/sdk/default/openharmony/toolchains/hdc.exe')
TARGET = os.environ.get('P25_DEVICE', '127.0.0.1:5555')
OUT = ROOT / 'evidence' / 'a-platform'
OUT.mkdir(parents=True, exist_ok=True)
IMAGES = ROOT / 'docs' / 'images'
checks = []
runtime_lines = []
app_pid = ''

def run(*args):
    result = subprocess.run([HDC, '-t', TARGET, *args], cwd=ROOT, capture_output=True,
                            text=True, encoding='utf-8', errors='replace', timeout=30)
    if result.returncode or '[Fail]' in result.stdout:
        raise RuntimeError(result.stdout[-1000:] + result.stderr[-1000:])
    return result.stdout

def nodes(node):
    yield node.get('attributes', {})
    for child in node.get('children', []):
        yield from nodes(child)

def layout(name=None):
    run('shell', 'uitest', 'dumpLayout', '-p', '/data/local/tmp/p25-a-layout.json')
    path = OUT / ((name or 'current') + '.json')
    run('file', 'recv', '/data/local/tmp/p25-a-layout.json', str(path))
    return json.loads(path.read_text(encoding='utf-8'))

def texts(data):
    return [node.get('text', '') for node in nodes(data)]

def wait_text(expected, seconds=15):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        data = layout()
        if expected in texts(data):
            return data
        time.sleep(0.35)
    raise AssertionError('Expected UI text: ' + expected + '; actual: ' + str(texts(data)))

def centre(node):
    import re
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', node['bounds']))
    return str((x1+x2)//2), str((y1+y2)//2)

def click(label):
    data = layout()
    found = [n for n in nodes(data) if n.get('type') == 'Button' and n.get('text') == label
             and n.get('visible') == 'true']
    assert len(found) == 1, (label, found)
    assert found[0].get('enabled') == 'true', 'Disabled: ' + label
    run('shell', 'uitest', 'uiInput', 'click', *centre(found[0]))
    time.sleep(0.2)

def input_address(value):
    data = layout()
    found = [n for n in nodes(data) if n.get('type') == 'TextInput' and n.get('hint') == '输入网站地址']
    assert len(found) == 1
    run('shell', 'uitest', 'uiInput', 'click', *centre(found[0]))
    run('shell', 'uitest', 'uiInput', 'keyEvent', '2072', '2017')  # CTRL_LEFT + A from SDK keyCode
    run('shell', 'uitest', 'uiInput', 'keyEvent', '2055')  # DEL
    run('shell', 'uitest', 'uiInput', 'text', value)
    actual = [n for n in nodes(layout()) if n.get('type') == 'TextInput' and n.get('hint') == '输入网站地址']
    assert len(actual) == 1 and actual[0].get('text') == value, 'Address entry mismatch: ' + str(actual)
    click('前往')

def screenshot(name):
    remote = '/data/local/tmp/p25-a-screen.jpeg'
    run('shell', 'snapshot_display', '-f', remote)
    run('file', 'recv', remote, str(IMAGES / name))

def local_tests(enabled):
    data = layout()
    found = [n for n in nodes(data) if n.get('type') in ('Toggle','Switch') and n.get('visible') == 'true']
    assert len(found) == 1, found
    if (found[0].get('checked') == 'true') != enabled:
        run('shell','uitest','uiInput','click',*centre(found[0]))
    time.sleep(0.3)

def setting(hint, value):
    found = [n for n in nodes(layout()) if n.get('hint') == hint and n.get('type') in ('TextArea','TextInput')]
    assert len(found) == 1, hint
    run('shell','uitest','uiInput','click',*centre(found[0]))
    run('shell','uitest','uiInput','keyEvent','2072','2017')
    run('shell','uitest','uiInput','keyEvent','2055')
    run('shell','uitest','uiInput','text',value)
    time.sleep(0.3)
    data = layout()
    actual = [n for n in nodes(data) if n.get('hint') == hint]
    assert len(actual) == 1 and actual[0].get('text') == value, 'Setting entry mismatch: ' + hint
    # Back dismisses a visible IME; without that condition it can exit the app.
    if any(n.get('visible') == 'true' and 'inputmethod' in n.get('bundleName', '') for n in nodes(data)):
        run('shell','uitest','uiInput','keyEvent','2')
        time.sleep(0.4)

def record(name, expected):
    data = wait_text(expected)
    banned = ['PING_OK', 'BRIDGE_READY', 'MODULE_OK', 'PAGE_EVENT', '"pong"', '"echo"']
    assert not any(term in text for text in texts(data) for term in banned), name
    layout(name)
    checks.append({'case': name, 'result': 'pass', 'observed': expected})
    capture_logs()
    print('PASS: ' + name + ' - ' + expected, flush=True)

def capture_logs():
    log = run('shell','hilog','-x','-T','P25Platform','-P',app_pid)
    for line in log.splitlines():
        if line not in runtime_lines:
            runtime_lines.append(line)
    (OUT / 'native-runtime.log').write_text('\n'.join(runtime_lines) + '\n', encoding='utf-8')

def main():
    global app_pid
    try:
        app_pid = run('shell','pidof','com.p25.agentshell').strip()
        assert app_pid.isdigit(), 'Expected one app PID: ' + app_pid
        record('local-connected', '网页已连接')
        screenshot('08-platform-browser.jpeg')
        click('平台')
        click('运行检查')
        record('native-and-module', '网页连接、页面组件、原生扩展均正常。')
        click('检查取消')
        record('cooperative-cancel', '取消正常，等待中的平台请求已结束。')
        click('检查隔离')
        record('frame-isolation', '子页面隔离检查通过。')
        screenshot('09-platform-checks.jpeg')
        click('设置')
        local_tests(True)
        click('网页')
        input_address('https://example.com')
        record('https-connected', '网页已连接')
        click('平台')
        click('运行检查')
        record('https-module', '网页连接、页面组件、原生扩展均正常。')
        click('网页')
        input_address('http://127.0.0.1:8788/ok')
        record('local-http-fixture', '网页已连接')
        input_address('http://127.0.0.1:8788/missing-image')
        record('subresource-error-keeps-ready', '网页已连接')
        input_address('http://127.0.0.1:8788/http-error')
        record('http-error-ui', '暂时无法打开网页')
        time.sleep(1)
        assert '未连接' in texts(layout('http-error-latched'))
        screenshot('10-platform-error.jpeg')
        click('返回首页')
        record('recovered-home', '网页已连接')
        click('平台')
        click('运行检查')
        record('recovered-check', '网页连接、页面组件、原生扩展均正常。')
        click('设置')
        local_tests(False)
        setting('HTTPS 服务地址', 'http://127.0.0.1:8788/ask')
        setting('输入一个测试问题', '你好')
        click('测试连接')
        record('native-model-http', '模拟服务回应（非真实 AI）\n本机验收服务已收到问题。')
        screenshot('11-platform-model.jpeg')
        click('测试连接')
        click('停止请求')
        record('native-model-cancel', '请求已停止。')
        time.sleep(3.2)
        assert '请求已停止。' in texts(layout('model-late-response-ignored'))
        capture_logs()
        log = '\n'.join(runtime_lines)
        assert 'NATIVE_TEXT_CHECK utf8Bytes=10' in log, 'Native conversion marker not observed'
        assert 'MAIN_DOCUMENT_FAILED code=503' in log, 'HTTP 503 callback not proven'
        assert 'HTTP_CALLBACK code=404 main=false' in log, 'Subresource separation not proven'
        assert 'FRAME_PROBE result=REJECTED_CALLER' in log or 'FRAME_PROBE result=NO_BRIDGE' in log
        checks.append({'case':'native-log-markers','result':'pass','observed':'UTF-8=10; main HTTP 503; resource 404; frame isolation'})
        click('网页')
    finally:
        (OUT / 'device-results.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2), encoding='utf-8')

    print('Device checks passed: ' + str(len(checks)), flush=True)

if __name__ == "__main__":
    main()
