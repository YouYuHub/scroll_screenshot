import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
// Range UX: current-viewport start, position preview, scroll range picker,
// and in-capture pause/resume + end-and-save shortcuts.
const root = resolve(import.meta.dirname, '..'), out = join(root, 'test-results', `rangeux-${Date.now()}`), extension = join(out, 'extension');
await mkdir(extension, { recursive: true });
for (const name of ['manifest.json', 'background.js', 'content.js', 'popup.html', 'popup.js', 'result.html', 'result.js', 'styles.css', 'lib', 'icons', '_locales', 'support', 'support.html']) await cp(join(root, name), join(extension, name), { recursive: true });
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8')); manifest.host_permissions = ['<all_urls>']; await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));
const fixture = await readFile(join(root, 'tests', 'ranges.html'));
const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fixture); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
let context;
try {
  context = await chromium.launchPersistentContext(join(out, 'profile'), { channel: 'msedge', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'], viewport: { width: 1100, height: 820 }, deviceScaleFactor: 1.25, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker'), id = new URL(worker.url()).host;
  const controller = await context.newPage(); await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));
  const source = await context.newPage();
  const request = async (command, args = {}) => { const r = await controller.evaluate(p => chrome.runtime.sendMessage({ destination: 'background', ...p }), { command, ...args }); if (!r?.ok) throw new Error(r?.error || 'No reply'); return r.data; };
  const jobState = () => controller.evaluate(async () => (await chrome.storage.session.get('captureJob')).captureJob);
  async function waitJob(predicate, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const job = await jobState();
      if (job && predicate(job)) return job;
      if (Date.now() > deadline) throw new Error('Timed out waiting for capture job state');
      await source.waitForTimeout(200);
    }
  }
  async function prepare() {
    await source.goto(`http://127.0.0.1:${server.address().port}/?nested`); await source.bringToFront();
    const tabId = await controller.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url).id, source.url());
    const scan = await request('scan', { tabId });
    return { tabId, pageId: scan.pageId, targetId: scan.targets.find(t => t.label.includes('范围正文')).id };
  }
  async function startCapture(args, options = {}) {
    const event = context.waitForEvent('page');
    const job = await request('start', { ...args, options: { delay: 200, scale: 1, maxHeight: 30000, hideFloating: false, ...options } });
    return context.pages().find(p => p.url().includes(job.id)) || await event;
  }
  async function waitDone(result) {
    await result.waitForFunction(() => !document.getElementById('download')?.hidden || document.getElementById('status')?.classList.contains('error-text'), null, { polling: 100, timeout: 90000 });
    assert.equal(await result.locator('#download').isVisible(), true, await result.locator('#status').innerText());
    await result.waitForFunction(async () => (await chrome.storage.session.get('captureJob')).captureJob.status === 'done', null, { polling: 100, timeout: 30000 });
  }
  const pixelsOf = result => result.locator('#canvas').evaluate(c => {
    const ctx = c.getContext('2d'); const samples = [];
    for (let y = 10; y < c.height; y += 31) samples.push({ y, rgb: [...ctx.getImageData(5, y, 1, 1).data].slice(0, 3) });
    return { height: c.height, samples };
  });
  function continuity(image, origin) {
    for (const s of image.samples) {
      const y = s.y + origin; if (y % 100 < 3 || y % 100 > 96) continue;
      assert.deepEqual(s.rgb, Math.floor(y / 100) % 2 ? [213, 243, 215] : [213, 232, 255], `CSS row ${y}`);
    }
  }
  {
    const args = await prepare();
    await source.locator('#pane').evaluate(el => el.scrollTop = 137);
    const cur = await request('currentPosition', { tabId: args.tabId, pageId: args.pageId, targetId: args.targetId });
    assert.equal(Math.round(cur.currentScrollTop), 137);
    const result = await startCapture(args, { startOffset: 137, maxHeight: 600 });
    await waitDone(result);
    const pixels = await pixelsOf(result);
    assert.equal(pixels.height, 600); continuity(pixels, 137);
    await result.close();
    console.log('PASS current-viewport start fills 137 and captures continuous content from there');
  }
  {
    const args = await prepare();
    await source.locator('#pane').evaluate(el => el.scrollTop = 137);
    const prev = await request('previewPosition', { tabId: args.tabId, targetId: args.targetId, top: 1000 });
    assert.ok(Math.abs(prev.top - 1000) <= 2, `preview top ${prev.top}`);
    assert.equal(Math.round(await source.locator('#pane').evaluate(el => el.scrollTop)), 1000);
    await source.waitForTimeout(3300);
    assert.equal(Math.round(await source.locator('#pane').evaluate(el => el.scrollTop)), 137);
    console.log('PASS position preview jumps to 1000 then restores the original scroll position');
  }
  {
    const args = await prepare();
    await source.locator('#pane').evaluate(el => el.scrollTop = 137);
    await request('rangePick', { tabId: args.tabId, targetId: args.targetId });
    await source.waitForFunction(() => !!document.querySelector('[data-scrollshot-ui="range-picker"]'), null, { polling: 100 });
    const box = await source.locator('#pane').boundingBox();
    await source.mouse.click(box.x + 60, box.y + 103);
    await source.waitForTimeout(300);
    // Closed shadow DOM cannot be reached by Playwright locators; click the
    // start button by coordinates (bar is 560px wide, centered, at top:12px
    // in the 1100px test viewport — this also reproduces the real user path).
    await source.mouse.click(330, 132);
    await controller.waitForFunction(async () => (await chrome.storage.session.get('rangeSelection')).rangeSelection?.startValue != null, null, { polling: 100, timeout: 15000 });
    const sel = await controller.evaluate(async () => (await chrome.storage.session.get('rangeSelection')).rangeSelection);
    assert.ok(sel.startValue >= 225 && sel.startValue <= 250, `startValue ${sel.startValue}`);
    await source.keyboard.press('Enter');
    await source.waitForFunction(() => !document.querySelector('[data-scrollshot-ui="range-picker"]'), null, { polling: 100 });
    // Keyboard path still works: reopen, press E to store the viewport top as end.
    await request('rangePick', { tabId: args.tabId, targetId: args.targetId });
    await source.waitForFunction(() => !!document.querySelector('[data-scrollshot-ui="range-picker"]'), null, { polling: 100 });
    await source.keyboard.press('e');
    await controller.waitForFunction(async () => (await chrome.storage.session.get('rangeSelection')).rangeSelection?.endValue != null, null, { polling: 100, timeout: 15000 });
    const sel2 = await controller.evaluate(async () => (await chrome.storage.session.get('rangeSelection')).rangeSelection);
    assert.equal(Math.round(sel2.endValue), 137);
    await source.keyboard.press('Escape');
    await source.waitForFunction(() => !document.querySelector('[data-scrollshot-ui="range-picker"]'), null, { polling: 100 });
    console.log(`PASS range picker marker + button click stores start ${sel.startValue}, Enter finishes, E stores end ${sel2.endValue}, Esc closes`);
  }
  {
    const args = await prepare();
    const result = await startCapture(args, { startOffset: 0, maxHeight: 2500 });
    await waitJob(j => j.frames >= 1);
    await source.bringToFront();
    await source.keyboard.press('Control+Shift+Y');
    await waitJob(j => j.paused === true, 15000);
    await source.waitForTimeout(800);
    const frozen = (await jobState()).frames;
    await source.waitForTimeout(2500);
    assert.equal((await jobState()).frames, frozen, 'frames must freeze while paused');
    await source.bringToFront();
    await source.keyboard.press('Control+Shift+Y');
    await waitDone(result);
    const pixels = await pixelsOf(result);
    assert.equal(pixels.height, 2500); continuity(pixels, 0);
    await result.close();
    console.log('PASS Ctrl+Shift+Y pauses (frames frozen) and resumes to a complete continuous capture');
  }
  {
    const args = await prepare();
    const result = await startCapture(args, { startOffset: 0, maxHeight: 2500 });
    await waitJob(j => j.frames >= 2);
    await source.bringToFront();
    await source.keyboard.press('Control+Shift+E');
    await waitDone(result);
    const pixels = await pixelsOf(result);
    assert.ok(pixels.height < 2500 && pixels.height >= 300, `partial height ${pixels.height}`);
    continuity(pixels, 0);
    assert.match(await result.locator('#note').innerText(), /在此结束/);
    await result.close();
    console.log(`PASS Ctrl+Shift+E ends and saves a partial capture (${pixels.height}px of 2500px)`);
  }
  console.log(`Artifacts: ${out}`);
} finally { if (context) await context.close(); await new Promise(r => server.close(r)); }
