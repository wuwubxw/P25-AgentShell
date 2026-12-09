// Real-Chromium harness: real bootstrap.js + observer.js, fake P25Native that records messages.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const REPO = path.resolve(__dirname, '..', '..');
const BOOTSTRAP = fs.readFileSync(path.join(REPO, 'entry/src/main/resources/rawfile/platform/bootstrap.js'), 'utf8');
const OBSERVER = fs.readFileSync(path.join(REPO, 'entry/src/main/resources/rawfile/modules/observer.js'), 'utf8');
const BROWSER = process.env.P25_CHROMIUM || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SESSION = 'chromium-session-1';

async function install(page) {
  await page.evaluate(() => {
    window.__p25Messages = [];
    window.P25Native = { postMessage(raw) { window.__p25Messages.push(JSON.parse(raw)); return 'OK'; } };
  });
  await page.evaluate(BOOTSTRAP);
  await page.evaluate((session) => window.__P25Install(session), SESSION);
  await page.evaluate(OBSERVER);
}

async function rpc(page, id, type, payload) {
  const accepted = await page.evaluate(({ id, type, payload, session }) => window.P25Platform.receive(JSON.stringify({
    version: 1, session, id, type, payload, ok: true, error: ''
  })), { id, type, payload, session: SESSION });
  if (accepted !== 'ACCEPTED') { throw new Error(`receive returned ${accepted}`); }
  const handle = await page.waitForFunction((id) => window.__p25Messages.find((m) => m.type === 'bridge.result' && m.id === id), id, { timeout: 5000 });
  return handle.jsonValue();
}

let rpcSeq = 0;
async function snapshot(page) {
  const args = await page.evaluate((session) => JSON.stringify({ session, url: location.href, title: document.title }), SESSION);
  const startedAt = Date.now();
  const message = await rpc(page, `snap-${++rpcSeq}`, 'module.call', JSON.stringify({ module: 'observer', method: 'snapshot', args }));
  const elapsed = Date.now() - startedAt;
  if (!message.ok) { throw new Error(`snapshot failed: ${message.error}`); }
  return { value: JSON.parse(message.payload), elapsed, wire: JSON.stringify(message).length };
}

async function open(browser, file, viewport = { width: 1024, height: 768 }) {
  const page = await browser.newPage({ viewport });
  await page.goto('file:///' + file.replace(/\\/g, '/'));
  await install(page);
  const described = await rpc(page, 'describe', 'platform.describe', '{}');
  return { page, manifest: JSON.parse(described.payload) };
}

module.exports = { chromium, BROWSER, open, snapshot, rpc };
