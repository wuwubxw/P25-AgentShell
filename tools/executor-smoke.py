"""Run on an already started P25 emulator with no live endpoint. Uses only the packaged D page."""
import json
import os
import re
import subprocess
import sys
import time

def run(*args):
    return subprocess.check_output([os.environ['P25_HDC'], '-t', '127.0.0.1:5555',
                                    'shell', *args], timeout=15, encoding='utf-8')

def layout():
    # Reuse the simulator's dump path; never copy layouts onto the host.
    path = '/data/local/tmp/p25-a-layout.json'
    result = run('uitest','dumpLayout','-p',path)
    if 'fail' in result.lower() or 'error' in result.lower():
        raise RuntimeError(result)
    tree = json.loads(run('cat',path))
    items = list(nodes(tree))
    assert any(n.get('bundleName') == 'com.p25.agentshell' for n in items), 'App not active'
    return items

def nodes(item):
    yield item.get('attributes', {})
    for child in item.get('children', []):
        yield from nodes(child)

def centre(node):
    x,y,r,b = map(int,re.findall(r'\d+',node['bounds']))
    return str((x+r)//2),str((y+b)//2)

def texts(items):
    return [n['text'] for n in items if n.get('text')]

def click(label):
    for _ in range(7):
        data = layout()
        matches = [n for n in data if n.get('type') == 'Button' and n.get('text') == label and n.get('visible') == 'true']
        if len(matches) == 1 and matches[0].get('enabled') == 'true':
            run('uitest','uiInput','click',*centre(matches[0]))
            time.sleep(.45)
            return
        scroll = next((n for n in data if n.get('type') == 'Scroll' and n.get('visible') == 'true'), None)
        if not scroll:
            break
        x,y,r,b = map(int,re.findall(r'\d+',scroll['bounds']))
        mid = str((x+r)//2)
        run('uitest','uiInput','swipe',mid,str(b-65),mid,str(y+60),'1600')
    raise AssertionError((label, texts(data)[-24:]))

def ask(task):
    data = layout()
    assert 'D 执行验收' in texts(data) and any(label in texts(data) for label in
        ['执行验收 · 本地练习','无响应按钮','提交反馈'])
    entry, = [n for n in data if n.get('hint') == '描述希望完成的网页任务']
    assert not entry.get('text')
    run('uitest','uiInput','click',*centre(entry))
    run('uitest','uiInput','text',task)
    time.sleep(.35)
    data = layout()
    assert task in texts(data)
    if any(n.get('visible')=='true' and 'inputmethod' in n.get('bundleName','') for n in data):
        run('uitest','uiInput','keyEvent','2')
        time.sleep(.4)
    click('发送')
    expect('等待你确认')
    click('确认执行')

def expect(text):
    deadline = time.monotonic()+7
    while text not in (seen := texts(layout())):
        if time.monotonic()>deadline:
            raise AssertionError((text,seen[-25:]))
        time.sleep(.25)
    print('PASS',text,flush=True)

def basic():
    ask('填写姓名李四')
    expect('已完成：已核对输入框内容')
    expect('李四')
    click('撤销最近一步')
    expect('撤销结果：已恢复并核对操作前状态')
    expect('张三')
    click('清空对话')
    ask('点击加入购物车')
    expect('已完成：关联购物车数量已增加 1')
    expect('1')
    click('清空对话')
    ask('点击立即付款')
    expect('安全拦截：未执行敏感操作，请手动核对网页。')
    expect('立即付款')
def check_notice(expected):
    notice, = [n for n in layout() if n.get('type') == 'checkBox' and n.get('text') == '订阅通知']
    assert notice['checked'] == expected, notice['checked']
    print('PASS 订阅通知 checked='+expected,flush=True)

def multi():
    ask('填写姓名李四，选择城市上海，勾选订阅通知')
    expect('已完成：已核对输入框内容')
    expect('已完成：已核对所选选项')
    expect('已完成：已核对勾选状态')
    check_notice('true')
    click('撤销最近一步')
    expect('已返回结果')
    check_notice('false')
    expect('李四')

def other():
    ask('点击提交反馈')
    expect('需要单独授权')
    click('拒绝计划')
    expect('已停止')
    expect('仅修改本页，无真实付款或提交。')
    click('清空对话')
    ask('点击提交反馈')
    expect('需要单独授权')
    click('允许本次提交')
    expect('已完成：关联控件已显示成功')
    expect('提交成功')
    click('清空对话')
    ask('点击无响应按钮')
    expect('未完成：已发出点击，未检测到目标成功证据，请手动检查，勿重复点击')
    click('清空对话')
    ask('向下滚动页面')
    expect('已完成：已核对滚动位置')
    click('撤销最近一步')
    expect('撤销结果：已恢复并核对操作前状态')
    expect('执行验收 · 本地练习')

if __name__ == '__main__':
    cases = {'basic':basic, 'multi':multi, 'other':other}
    for name in sys.argv[1:] or cases:
        click('平台')
        click('D 执行验收')
        expect('网页已连接')
        if '清空对话' in texts(layout()):
            click('清空对话')
        cases[name]()
