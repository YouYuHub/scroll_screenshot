import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'test-results', `regions-${Date.now()}`);
const extension = join(out, 'extension');
await mkdir(extension, { recursive: true });
for (const file of ['manifest.json', 'background.js', 'content.js', 'popup.html', 'popup.js', 'result.html', 'result.js', 'styles.css', 'lib', 'icons', '_locales', 'support', 'support.html']) await cp(join(root, file), join(extension, file), { recursive: true });
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['<all_urls>']; // only the isolated automation copy
await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));
const fixture = await readFile(join(root, 'tests', 'regions.html'));
const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fixture); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let context;
try {
  context = await chromium.launchPersistentContext(join(out, 'profile'), { channel: 'msedge', headless: true,
    viewport: { width: 1120, height: 820 }, deviceScaleFactor: 1.25,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-first-run'] });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  const controller = await context.newPage();
  await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));
  const source = await context.newPage();
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(command, args = {}) {
    const response = await controller.evaluate(payload => chrome.runtime.sendMessage({ destination: 'background', ...payload }), { command, ...args });
    if (!response?.ok) throw new Error(response?.error || 'No response');
    return response.data;
  }
  async function prepare(query = '') {
    await source.goto(`${origin}/${query}`);
    await source.bringToFront();
    const tabId = await controller.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url).id, source.url());
    return { tabId, scan: await request('scan', { tabId }) };
  }
  async function capture(tabId, targetId, name) {
    const pageEvent = context.waitForEvent('page');
    const job = await request('start', { tabId, targetId, options: { delay: 200, scale: 1, maxHeight: 30000, hideFloating: true } });
    const result = context.pages().find(page => page.url().includes(job.id)) || await pageEvent;
    await result.waitForFunction(() => {
      const link = document.getElementById('download');
      return link && (!link.hidden || document.getElementById('status')?.classList.contains('error-text'));
    }, null, { polling: 200, timeout: 90000 });
    assert.equal(await result.locator('#download').isVisible(), true, await result.locator('#status').innerText());
    const size = await result.locator('#canvas').evaluate(canvas => ({ width: canvas.width, height: canvas.height }));
    const bytes = await result.evaluate(async () => Array.from(new Uint8Array(await (await fetch(document.getElementById('download').href)).arrayBuffer())));
    await writeFile(join(out, `${name}.png`), Buffer.from(bytes));
    await result.screenshot({ path: join(out, `${name}-preview.png`) });
    await result.waitForFunction(async jobId => (await chrome.storage.session.get('captureJob')).captureJob?.id === jobId && (await chrome.storage.session.get('captureJob')).captureJob?.status === 'done', job.id, { polling: 100 });
    return { result, size };
  }
  {
    const { tabId, scan } = await prepare('?virtual');
    const chat = scan.targets.find(item => item.label.includes('聊天记录'));
    const history = scan.targets.find(item => item.label.includes('历史会话'));
    const shadow = scan.targets.find(item => item.label.includes('Shadow'));
    assert.ok(chat && history && shadow);
    assert.ok(scan.regionCount >= 4);
    assert.equal(chat.custom, true, 'overflow:hidden custom scrollbar is supported');
    assert.equal(scan.recommended, chat.id, 'main chat wins over the non-scrolling document and sidebar');
    const again = await request('scan', { tabId });
    assert.equal(again.targets.find(item => item.label.includes('聊天记录')).id, chat.id, 'IDs remain stable across scans');
    await request('selectTarget', { tabId, pageId: scan.pageId, targetId: history.id });
    assert.equal((await request('scan', { tabId })).selectedTargetId, history.id);
    console.log('PASS multiple regions, body-independent recommendation, hidden overflow, Shadow DOM and stable selection');

    await request('pick', { tabId });
    await source.locator('#chat .message').first().click({ position: { x: 15, y: 20 } });
    await controller.waitForFunction(async id => (await chrome.storage.session.get('regionSelection')).regionSelection?.targetId === id, chat.id, { polling: 100 });
    assert.equal(await source.evaluate(() => window.pageClicks), 0, 'picker consumes the click before webpage actions');
    assert.equal((await request('scan', { tabId })).selectedTargetId, chat.id);
    assert.equal(await source.locator('[data-scrollshot-ui="picker"]').count(), 0);

    await request('pick', { tabId });
    await source.locator('#code').hover({ position: { x: 40, y: 25 } });
    await source.keyboard.press('Tab');
    await source.mouse.click((await source.locator('#code').boundingBox()).x + 40, (await source.locator('#code').boundingBox()).y + 25);
    await controller.waitForFunction(async id => (await chrome.storage.session.get('regionSelection')).regionSelection?.targetId === id, chat.id, { polling: 100 });
    assert.equal((await request('scan', { tabId })).selectedTargetId, chat.id, 'Tab chooses the outer chat instead of nested code');
    await request('pick', { tabId });
    await source.keyboard.press('Escape');
    assert.equal(await source.locator('[data-scrollshot-ui="picker"]').count(), 0);
    console.log('PASS visual picker, nested-area Tab selection, click suppression and Escape cleanup');

    await source.locator('#chat').evaluate(el => { el.scrollTop = 1234; });
    await source.locator('#history').evaluate(el => { el.scrollTop = 350; });
    const chatImage = await capture(tabId, chat.id, 'chat-long');
    assert.equal(chatImage.size.height, 3000);
    assert.equal(chatImage.size.width, chat.width);
    const tail = await chatImage.result.locator('#canvas').evaluate(canvas => [...canvas.getContext('2d').getImageData(10, canvas.height - 20, 1, 1).data]);
    assert.deepEqual(tail.slice(0,3), [245,237,189], 'virtualized last message is captured');
    assert.equal(await source.locator('#chat').evaluate(el => el.scrollTop), 1234);
    assert.equal(await source.locator('#history').evaluate(el => el.scrollTop), 350);
    await chatImage.result.close();
    await source.bringToFront();
    const historyImage = await capture(tabId, history.id, 'history-long');
    assert.equal(historyImage.size.height, 1920);
    assert.equal(historyImage.size.width, history.width);
    assert.equal(await source.locator('#chat').evaluate(el => el.scrollTop), 1234);
    assert.equal(await source.locator('#history').evaluate(el => el.scrollTop), 350);
    await historyImage.result.close();
    console.log('PASS independent chat and sidebar PNGs, virtual row recycling and original-position restoration');
    await source.bringToFront();
    const shadowImage = await capture(tabId, shadow.id, 'shadow-long');
    assert.equal(shadowImage.size.height, 900);
    const shadowTail = await shadowImage.result.locator('#canvas').evaluate(canvas => [...canvas.getContext('2d').getImageData(5, canvas.height - 12, 1, 1).data]);
    assert.deepEqual(shadowTail.slice(0,3), [239,211,237], 'a fixed Shadow DOM host remains visible while its inner pane is captured');
    assert.equal(await source.locator('#shadow-host').evaluate(el => el.style.visibility), '');
    await shadowImage.result.close();
    console.log('PASS Shadow DOM capture within a fixed ancestor');
  }
  {
    const { tabId, scan } = await prepare('?body');
    const body = scan.targets.find(item => item.label.includes('body'));
    assert.ok(body, 'scrollable body is not excluded');
    assert.equal(scan.recommended, body.id);
    assert.equal(scan.selectedTargetId, undefined, 'a new page does not inherit stale selection IDs');
    const image = await capture(tabId, body.id, 'body-long');
    assert.equal(image.size.height, 2200);
    await image.result.close();
    console.log('PASS independently scrolling body and stale-selection protection');
  }
  {
    const { tabId } = await prepare();
    await controller.evaluate(() => document.getElementById('rescan').click());
    await controller.waitForFunction(() => document.getElementById('regionSummary').textContent.includes('独立滚动区') && !document.getElementById('pick').disabled, null, { polling: 100 });
    await controller.bringToFront();
    await controller.locator('body').screenshot({ path: join(out, 'popup-regions.png') });
    await source.bringToFront();
    const previousCount = (await request('scan', { tabId })).regionCount;
    await source.evaluate(() => {
      const el = document.createElement('div');
      el.id = 'late-region';
      el.style.cssText = 'position:fixed;left:230px;top:80px;width:130px;height:100px;overflow:auto;background:white';
      el.innerHTML = '<div style="height:600px">后加载区域</div>';
      document.body.append(el);
    });
    await controller.waitForFunction(count => document.getElementById('target').options.length >= count + 2, previousCount, { polling: 100, timeout: 15000 });
    console.log('PASS popup region list and automatic updates after asynchronous rendering');
  }
  console.log(`Artifacts: ${out}`);
} finally { if (context) await context.close(); await new Promise(resolve => server.close(resolve)); }
