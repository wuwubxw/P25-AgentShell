"""B real DOM observer device acceptance. Requires the installed HAP and one emulator."""
import importlib.util
import json
from pathlib import Path
import re
import time

spec = importlib.util.spec_from_file_location('device', Path(__file__).with_name('device-smoke.py'))
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)
d.OUT = d.ROOT / 'evidence' / 'observer-v1.1.0'
d.OUT.mkdir(parents=True, exist_ok=True)


def click(label):
    for _ in range(8):
        data = d.layout()
        found = [n for n in d.nodes(data) if n.get('type') in ('Button', 'button')
                 and n.get('text') == label and n.get('visible') == 'true']
        if len(found) == 1:
            assert found[0].get('enabled') == 'true', 'Disabled: ' + label
            d.run('shell', 'uitest', 'uiInput', 'click', *d.centre(found[0]))
            time.sleep(0.25)
            return
        scrolls = [n for n in d.nodes(data) if n.get('type') == 'Scroll' and n.get('visible') == 'true']
        assert scrolls, ('Missing button', label)
        x1, y1, x2, y2 = map(int, re.findall(r'\d+', scrolls[0]['bounds']))
        d.run('shell', 'uitest', 'uiInput', 'swipe', str((x1 + x2) // 2), str(y2 - 100),
              str((x1 + x2) // 2), str(y1 + 70), '1800')
    raise AssertionError('Button not reached: ' + label)


def subtree_nodes(node):
    yield node
    for child in node.get('children', []):
        yield from subtree_nodes(child)


def subtree_texts(node):
    return [item.get('attributes', {}).get('text', '') for item in subtree_nodes(node)]


def result_card(data):
    candidates = []
    def visit(node):
        texts = subtree_texts(node)
        if 'B 快照验收' in texts and any(text.startswith('已识别 ') for text in texts):
            candidates.append(node)
        for child in node.get('children', []):
            visit(child)
    visit(data)
    assert candidates, 'B result card not found'
    return min(candidates, key=lambda node: sum(1 for _ in subtree_nodes(node)))


def wait_contains(fragment, seconds=15):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        data = d.layout()
        if any(fragment in text for text in d.texts(data)):
            return data
        time.sleep(0.35)
    raise AssertionError('Expected UI fragment: ' + fragment + '; actual: ' + str(d.texts(data)))


def result_text():
    data = d.layout('observer-result')
    matches = [text for text in subtree_texts(result_card(data)) if text.startswith('已识别 ')]
    assert len(matches) == 1, ('B result text not found', matches)
    return matches[0]


def main():
    d.app_pid = d.run('shell', 'pidof', 'com.p25.agentshell').strip()
    assert d.app_pid.isdigit()
    try:
        d.wait_text('网页已连接')
        click('平台')
        click('B 快照验收')
        wait_contains('已识别 ')
        click('重新检查 B 快照')
        time.sleep(0.5)
        wait_contains('已识别 ')
        text = result_text()
        targets_lines = [line for line in text.splitlines() if line.startswith('targets: ')]
        assert len(targets_lines) == 1, ('Missing targets line in B output', text)
        targets_line = targets_lines[0]
        for expected in ['加入购物车', '姓名', '城市', '同意条款', '去付款']:
            assert expected in targets_line, ('Missing expected B target', expected, targets_line)
        for expected in ['counts:', 'limits:']:
            assert expected in text, ('Missing expected B summary section', expected, text)
        for banned in ['禁用按钮', '透明按钮', '屏外按钮', '遮挡按钮', '隐藏按钮',
                       '密码', '验证码', '银行卡', 'test-secret-password', '123456',
                       'data-p25-id', '"elements"', '"operations"']:
            assert banned not in text, ('Leaked or misclassified B output', banned, text)
        d.checks.append({'case': 'real-observer-snapshot', 'result': 'pass',
                         'observed': '可见元素保留；禁用/遮挡/屏外/敏感字段排除；付款按钮保留'})
        d.record('observer-result-card', 'B 快照验收')
        remote = '/data/local/tmp/p25-observer-screen.jpeg'
        d.run('shell', 'snapshot_display', '-f', remote)
        d.run('file', 'recv', remote, str(d.OUT / 'observer-fixture.jpeg'))

        click('首页')
        d.wait_text('网页已连接')
        click('平台')
        click('通信验收页')
        d.wait_text('网页已连接')
        d.checks.append({'case': 'demo-page-regression', 'result': 'pass', 'observed': 'demo.html 仍正常连接'})
        click('首页')
        d.wait_text('网页已连接')
        d.checks.append({'case': 'workspace-regression', 'result': 'pass', 'observed': 'workspace.html 仍正常连接'})
    finally:
        (d.OUT / 'device-results.json').write_text(json.dumps(d.checks, ensure_ascii=False, indent=2), encoding='utf-8')
    print('Observer device checks passed: ' + str(len(d.checks)), flush=True)


if __name__ == '__main__':
    main()
