// B observer 真实 Chromium 验收：真实 bootstrap.js + observer.js，在桌面 Chrome/Edge 中跑布局、命中与性能检查。
// Chromium 只是 ArkWeb 的近似环境，通过不等于设备验收；设备验收用 tools/observer-smoke.py。
// 运行：见 tools/observer-chromium/README.md
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium, BROWSER, open, snapshot } = require('./harness.js');

const REPO = path.resolve(__dirname, '..', '..');
const FIXTURE = path.join(REPO, 'entry/src/main/resources/rawfile/observer_fixture.html');
const PHASE5 = path.join(__dirname, 'phase5.html');
const STRESS = path.join(os.tmpdir(), 'p25-observer-stress.html');
let failures = 0;

function check(label, ok, detail = '') {
  if (!ok) { failures++; }
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`);
}

function expectElements(elements, expected) {
  for (const [name, role, op] of expected) {
    const found = elements.find((e) => e.name === name);
    const got = found ? `${found.role}/${found.operations[0]}` : '缺失';
    check(`包含 ${name}`, !!found && (!role || found.role === role) && found.operations[0] === op,
      `期望 ${role || '*'}/${op}，实际 ${got}`);
  }
}

function expectAbsent(elements, names) {
  for (const name of names) {
    check(`排除 ${name}`, !elements.some((e) => e.name.includes(name)));
  }
}

function writeStress() {
  const cards = [];
  for (let i = 0; i < 1500; i++) {
    cards.push(`<div class="c"><label for="q${i}">数量${i}</label><input id="q${i}">` +
      `<span><img alt="图${i}"></span><button>加入购物车${i}</button><i>价格 ${i}</i></div>`);
  }
  fs.writeFileSync(STRESS, `<!doctype html><meta charset="utf-8"><title>压力页</title>` +
    `<style>.c{display:inline-block;width:180px;margin:2px}</style><body>${cards.join('')}</body>`);
}

async function main() {
  const browser = await chromium.launch({ executablePath: BROWSER });
  console.log(`浏览器: ${BROWSER}  版本: ${browser.version()}\n`);

  console.log('--- observer_fixture.html（仓库验收页）---');
  const a = await open(browser, FIXTURE);
  check('platform.describe 含 observer/snapshot',
    a.manifest.modules.some((m) => m.name === 'observer' && m.methods.includes('snapshot')));
  const s1 = await snapshot(a.page);
  console.log(`元素 ${s1.value.elements.length}，耗时 ${s1.elapsed}ms，信封 ${s1.wire} 字符`);
  check('两个同名"加入购物车"各自保留', s1.value.elements.filter((e) => e.name === '加入购物车').length === 2);
  expectElements(s1.value.elements, [['去付款', 'button', 'click'], ['姓名', 'textbox', 'fill'],
    ['城市', 'combobox', 'select'], ['同意条款', 'checkbox', 'check']]);
  expectAbsent(s1.value.elements, ['禁用按钮', '透明按钮', '屏外按钮', '遮挡按钮', '隐藏按钮', '密码', '验证码', 'test-secret-password', '123456', '测试用户']);
  const ids = await a.page.evaluate(() => [...document.querySelectorAll('[data-p25-id]')].length);
  check('DOM 中 data-p25-id 数量与快照一致', ids === s1.value.elements.length, `DOM ${ids}`);
  const s1b = await snapshot(a.page);
  check('重复快照 revision 稳定', s1b.value.revision === s1.value.revision);
  await a.page.check('#observer-agree');
  const s1c = await snapshot(a.page);
  check('勾选后 revision 变化', s1c.value.revision !== s1.value.revision);

  console.log('\n--- phase5.html（Phase 5 新增场景）---');
  const b = await open(browser, PHASE5);
  const s2 = await snapshot(b.page);
  console.log(`元素 ${s2.value.elements.length}，耗时 ${s2.elapsed}ms`);
  expectElements(s2.value.elements, [
    ['加入购物车-div', 'button', 'click'], ['菜单项-甲', 'menuitem', 'click'],
    ['原生按钮带未知role父级', 'button', 'click'], ['按钮被设为presentation', 'button', 'click'],
    ['规格-红色', 'option', 'click'], ['规格-蓝色', 'option', 'click'],
    ['站内搜索', 'searchbox', 'fill'], ['购买数量', 'spinbutton', 'fill'],
    ['图片提交', 'button', 'click'], ['空属性编辑区', 'textbox', 'fill'],
    ['自定义复选-同意协议', 'checkbox', 'check'], ['自定义单选-快递', 'radio', 'check'],
    ['商品列表滚动区', null, 'scroll']]);
  check('页面级滚动目标存在', s2.value.elements.some((e) => e.operations[0] === 'scroll' && e.name === '页面'));
  check('limits 含视口信息', /more_below=true/.test(s2.value.summary), s2.value.summary.split('\n')[4]);
  expectAbsent(s2.value.elements, ['禁用-不应出现', '透明-不应出现', '页面底部按钮-屏外']);

  console.log('\n--- stress.html（1500 张商品卡，约 9000 节点）---');
  writeStress();
  const c = await open(browser, STRESS);
  const s3 = await snapshot(c.page);
  console.log(`元素 ${s3.value.elements.length}，耗时 ${s3.elapsed}ms，信封 ${s3.wire} 字符`);
  check('大页面在 5000ms RPC 超时内返回', s3.elapsed < 5000, `${s3.elapsed}ms`);
  check('信封不超过 65536', s3.wire <= 65536);

  await browser.close();
  console.log(`\n失败 ${failures} 项`);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => { console.error(error); process.exit(2); });
