// Exercise the real browser-action popup in a separate headed Edge profile.
// Calling action.openPopup() from automation does not grant activeTab as a real
// toolbar click does, so only this temporary copy receives test host permissions.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'test-results', `action-popup-${Date.now()}`);
const extension = join(out, 'extension');
await mkdir(extension, { recursive: true });
for (const file of ['manifest.json', 'background.js', 'content.js', 'popup.html', 'popup.js', 'result.html', 'result.js', 'styles.css', 'lib', 'icons', '_locales', 'support', 'support.html']) {
  await cp(join(root, file), join(extension, file), { recursive: true });
}
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
assert.equal(manifest.host_permissions, undefined);
manifest.host_permissions = ['<all_urls>'];
await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));
const fixture = await readFile(join(root, 'tests', 'fixtures.html'));
const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fixture); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let context;
try {
  context = await chromium.launchPersistentContext(join(out, 'profile'), {
    // Browser-action popups require a headed browser; headless Edge does not
    // expose a popup view even when action.openPopup() resolves successfully.
    channel: 'msedge', headless: false, viewport: { width: 1100, height: 820 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  const controller = await context.newPage();
  await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));
  const source = await context.newPage();
  await source.goto(`http://127.0.0.1:${server.address().port}/?container`);
  await source.bringToFront();
  const sourceWindowId = await controller.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url).windowId, source.url());
  await worker.evaluate(async windowId => {
    await chrome.windows.update(windowId, { focused: true });
    await chrome.action.openPopup({ windowId });
  }, sourceWindowId);
  await controller.waitForFunction(() => {
    const popup = chrome.extension.getViews().find(view => view !== window && view.location.pathname === '/popup.html');
    return popup?.document.getElementById('start')?.disabled === false;
  }, null, { polling: 100, timeout: 15000 }).catch(async error => {
    console.error(await controller.evaluate(() => ({ views: chrome.extension.getViews().map(view => view.document.body.innerText) })));
    throw error;
  });
  const observed = await controller.evaluate(async () => {
    const popup = chrome.extension.getViews().find(view => view !== window && view.location.pathname === '/popup.html');
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const win = await chrome.windows.get(tab.windowId);
    return { target: popup.document.getElementById('target').value, focused: win.focused, text: popup.document.body.innerText };
  });
  assert.notEqual(observed.target, 'document', 'real popup detects and selects the internal region');
  console.log('Real action popup recognized page:', { target: observed.target, ownerFocused: observed.focused });
  const newPage = context.waitForEvent('page');
  await controller.evaluate(() => chrome.extension.getViews().find(view => view !== window && view.location.pathname === '/popup.html').document.getElementById('start').click());
  const result = await newPage;
  await result.waitForFunction(() => {
    const link = document.getElementById('download');
    return link && (!link.hidden || document.getElementById('status')?.classList.contains('error-text'));
  }, null, { polling: 200, timeout: 90000 });
  assert.equal(await result.locator('#download').isVisible(), true, await result.locator('#status').innerText());
  const imageHeight = await result.locator('#canvas').evaluate(canvas => canvas.height);
  // Headed Edge can report a fractional final scroll offset at OS display scales.
  assert.ok(Math.abs(imageHeight - 3240) <= 1, `unexpected image height: ${imageHeight}`);
  const tail = await result.locator('#canvas').evaluate(canvas => [...canvas.getContext('2d').getImageData(10, canvas.height - 20, 1, 1).data]);
  assert.deepEqual(tail.slice(0, 3), [213, 243, 215], 'the last content row is included');
  assert.equal(await source.locator('.fixed').evaluate(el => el.style.visibility), '');
  const bytes = await result.evaluate(async () => Array.from(new Uint8Array(await (await fetch(document.getElementById('download').href)).arrayBuffer())));
  await writeFile(join(out, 'action-popup-long.png'), Buffer.from(bytes));
  await result.screenshot({ path: join(out, 'action-popup-result.png') });
  console.log(`PASS real action popup -> start -> nested scroll capture -> PNG. Artifacts: ${out}`);
} finally {
  if (context) await context.close();
  await new Promise(resolve => server.close(resolve));
}
