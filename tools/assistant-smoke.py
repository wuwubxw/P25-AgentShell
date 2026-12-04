"""A assistant front-end acceptance; fixture cases are visibly simulated."""
import importlib.util
import json
from pathlib import Path
import re
import time
spec=importlib.util.spec_from_file_location('device',Path(__file__).with_name('device-smoke.py'))
d=importlib.util.module_from_spec(spec);spec.loader.exec_module(d)
d.OUT=d.ROOT/'evidence'/'assistant-v0.4.0';d.OUT.mkdir(parents=True,exist_ok=True)

def click(label):
 for attempt in range(6):
  data=d.layout()
  found=[n for n in d.nodes(data) if n.get('type') in ('Button','button') and n.get('text')==label and n.get('visible')=='true']
  if len(found)==1:
   assert found[0].get('enabled')=='true','Disabled: '+label
   d.run('shell','uitest','uiInput','click',*d.centre(found[0]));time.sleep(0.2);return
  scrolls=[n for n in d.nodes(data) if n.get('type')=='Scroll' and n.get('visible')=='true']
  assert scrolls,('Missing button',label)
  x1,y1,x2,y2=map(int,re.findall(r'\d+',scrolls[0]['bounds']))
  d.run('shell','uitest','uiInput','swipe',str((x1+x2)//2),str(y2-100),str((x1+x2)//2),str(y1+70),'1800')
 raise AssertionError('Button not reached: '+label)

def ask(question,task=False):
 click('操作任务' if task else '网页问答')
 d.setting('描述希望完成的网页任务' if task else '问当前网页一个问题',question)
 click('发送')

try:
 d.app_pid=d.run('shell','pidof','com.p25.agentshell').strip();assert d.app_pid.isdigit()
 d.record('normal-panel','助手面板');d.wait_text('网页已连接');d.screenshot('17-assistant-home.jpeg')
 ask('这个网页主要说什么？')
 d.record('missing-modules','等待模块接入');d.wait_text('尚未接入：网页理解（B）、问答与规划（C）。前端已接收你的输入，等待对应模块接入。')
 d.screenshot('18-assistant-missing.jpeg')
 click('清空对话');assert '这个网页主要说什么？' not in d.texts(d.layout('cleared'))
 d.checks.append({'case':'clear-history','result':'pass','observed':'用户对话已清空'})
 click('平台');click('接口演练')
 d.record('fixture-labelled','接口演练 · 模拟数据，不调用 AI，不操作实际网页')
 ask('请检查问答接口')
 d.record('fixture-answer','已返回结果');assert any('【接口演练】已收到“请检查问答接口”' in t for t in d.texts(d.layout('fixture-answer-content')))
 d.screenshot('19-assistant-answer-fixture.jpeg')
 ask('演练填写一个字段',True)
 d.record('plan-preview','等待你确认');d.wait_text('内容：演练内容');d.wait_text('预期：模拟填写成功')
 d.screenshot('20-assistant-plan-fixture.jpeg')
 click('拒绝计划');d.record('plan-rejected','已停止')
 assert not any(n.get('text')=='确认执行' for n in d.nodes(d.layout('rejected-no-confirm')))
 ask('演练填写一个字段',True);d.wait_text('等待你确认');click('确认执行')
 d.record('fixture-result','已完成：模拟结果：演练步骤已返回，实际网页未被修改。')
 click('撤销最近一步')
 d.record('fixture-undo','撤销结果：模拟撤销已返回，实际网页未被修改。')
 d.screenshot('21-assistant-result-fixture.jpeg')
 click('清空对话')
 ask('等待回复以检查停止按钮')
 click('停止请求');d.record('cancel','已停止');time.sleep(12.5)
 assert not any('【接口演练】已收到' in t for t in d.texts(d.layout('late-answer-ignored')))
 click('首页');d.wait_text('网页已连接')
 assert '接口演练 · 模拟数据，不调用 AI，不操作实际网页' not in d.texts(d.layout('normal-restored'))
 d.checks.append({'case':'exit-fixture','result':'pass','observed':'正常绑定已恢复，模拟标识消失'})
 d.input_address('https://example.com/')
 d.record('https-assistant-panel','网页已连接');d.wait_text('助手面板')
 ask('这个网站有什么内容？');d.record('https-missing-modules','等待模块接入')
 d.screenshot('22-assistant-real-web.jpeg')
 click('清空对话');click('收起助手')
finally:
 (d.OUT/'device-results.json').write_text(json.dumps(d.checks,ensure_ascii=False,indent=2),encoding='utf-8')
print('Assistant device checks passed: '+str(len(d.checks)),flush=True)
