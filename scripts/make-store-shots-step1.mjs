import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'store', 'shots');
await mkdir(out, { recursive: true });

// 复制扩展到临时目录并加测试权限
const tmp = join(root, 'test-results', `store-shots-${Date.now()}`);
const extension = join(tmp, 'extension');
await mkdir(extension, { recursive: true });
for (const name of ['manifest.json','background.js','content.js','popup.html','popup.js','result.html','result.js','styles.css','lib','icons'])
  await cp(join(root, name), join(extension, name), { recursive: true });
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['<all_urls>'];
await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));

// 演示页: 用 regions 聊天布局, 更像真实使用场景
const fixture = await readFile(join(root, 'tests', 'regions.html'));
const server = createServer((req, res) => { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(fixture); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let context;
try {
  context = await chromium.launchPersistentContext(join(tmp, 'profile'), {
    channel: 'msedge', headless: true,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-first-run']
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  console.log('extension id:', id);

  // 源页面
  const source = await context.newPage();
  await source.goto(`http://127.0.0.1:${port}/`);
  await source.waitForTimeout(800);

  // 弹窗页(中文简体)
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));
  await source.bringToFront();
  await popup.reload();
  await popup.waitForFunction(() => !document.getElementById('start').disabled, null, { polling: 200, timeout: 20000 });
  // 展开设置, 让截图更丰富
  await popup.evaluate(() => { document.querySelector('details.advanced').open = true; });
  await popup.waitForTimeout(400);
  // 只截弹窗主体(400px), 用于合成
  const popupEl = popup.locator('body');
  await popup.locator('html').evaluate(el => { document.body.style.margin = '0'; });
  await popup.screenshot({ path: join(out, 'raw-popup-zhCN.png'), fullPage: true });
  console.log('raw-popup-zhCN done');

  // 切繁体
  await popup.evaluate(() => { const el = document.getElementById('language'); el.value = 'zh-TW'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await popup.waitForTimeout(600);
  await popup.screenshot({ path: join(out, 'raw-popup-zhTW.png'), fullPage: true });
  console.log('raw-popup-zhTW done');

  // 切回简体, 做一次真实截图拿到结果页
  await popup.evaluate(() => { const el = document.getElementById('language'); el.value = 'zh-CN'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await popup.waitForTimeout(400);
  // 选主内容区, 小范围快速截
  const tabId = await popup.evaluate(async (url) => (await chrome.tabs.query({})).find(t => t.url === url).id, source.url());
  const scan = await popup.evaluate(async ({ tabId }) => {
    const r = await chrome.runtime.sendMessage({ destination: 'background', command: 'scan', tabId });
    if (!r?.ok) throw new Error(r?.error);
    return r.data;
  }, { tabId });
  const targetId = scan.targets.find(t => t.kind === 'main')?.id || scan.recommended;
  console.log('targets:', scan.targets.length, 'pick:', targetId);
  // 通过后台直接启动小范围任务
  const options = { delay: 200, scale: 1, startOffset: 0, maxHeight: 900, hideFloating: true, customHideEnabled: false, customHideSelectors: '' };
  const jobP = popup.evaluate(async ({ tabId, targetId, options }) => {
    const r = await chrome.runtime.sendMessage({ destination: 'background', command: 'start', tabId, targetId, options });
    if (!r?.ok) throw new Error(r?.error);
    return r.data;
  }, { tabId, targetId, options });
  const ev = context.waitForEvent('page', { timeout: 15000 }).catch(() => null);
  const job = await jobP;
  let result = context.pages().find(p => p.url().includes(job.id)) || await ev;
  if (!result) throw new Error('result page not opened');
  await result.waitForFunction(() => !document.getElementById('download')?.hidden || document.getElementById('status')?.classList.contains('error-text'), null, { polling: 300, timeout: 90000 });
  await result.waitForTimeout(800);
  // 结果页设 1280x800 视口截图
  await result.setViewportSize({ width: 1280, height: 800 });
  await result.screenshot({ path: join(out, 'raw-result-1280x800.png') });
  console.log('raw-result done:', result.url());
  // 源页面也留一张
  await source.setViewportSize({ width: 1280, height: 800 });
  await source.screenshot({ path: join(out, 'raw-demo-page.png') });

  console.log('RAW OK ->', out);
} finally {
  if (context) await context.close();
  server.closeAllConnections();
  await new Promise(r => server.close(r));
}
