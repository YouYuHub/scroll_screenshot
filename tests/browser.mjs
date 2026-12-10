// Uses an isolated test profile and a temporary copy of the extension. The copy
// grants host access so automation can invoke it without clicking browser chrome.
// Production manifest.json keeps only activeTab, scripting and storage.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, cp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'test-results', `${process.argv.includes('--edge') ? 'edge' : 'chromium'}-${Date.now()}`);
const extension = join(out, 'extension');
await mkdir(extension, { recursive: true });
for (const file of ['manifest.json', 'background.js', 'content.js', 'popup.html', 'popup.js', 'result.html', 'result.js', 'styles.css', 'lib', 'icons', '_locales', 'support', 'support.html']) {
  await cp(join(root, file), join(extension, file), { recursive: true });
}
const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['<all_urls>'];
await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));
const trace = [];
if (process.argv.includes('--trace')) {
  const path = join(extension, 'background.js');
  const code = await readFile(path, 'utf8');
  await writeFile(path, code.replace('await chrome.storage.session.set({ [KEY]: job });', 'console.info("JOB_TRACE", JSON.stringify({id:job.id,status:job.status,phase:job.phase,frames:job.frames,at:Date.now()})); await chrome.storage.session.set({ [KEY]: job });'));
}
const fixture = await readFile(join(root, 'tests', 'fixtures.html'));
const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fixture); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let context;
const logs = [];
try {
  context = await chromium.launchPersistentContext(join(out, 'profile'), {
    ...(process.argv.includes('--edge') ? { channel: 'msedge' } : { channel: 'chromium' }),
    headless: true, viewport: { width: 1100, height: 820 }, deviceScaleFactor: 1.25,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
  });
  context.on('page', page => { page.on('pageerror', error => logs.push(error.message)); });
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
  worker.on('console', message => { if (message.text().startsWith('JOB_TRACE')) trace.push(message.text()); });
  const id = new URL(worker.url()).host;
  const source = await context.newPage();
  const controller = await context.newPage();
  await controller.goto(`chrome-extension://${id}/popup.html`);
  await controller.evaluate(() => chrome.storage.local.set({ displayLanguage: 'zh-CN' }));
  async function command(command, args = {}) {
    const reply = await controller.evaluate(async payload => await chrome.runtime.sendMessage({ destination: 'background', ...payload }), { command, ...args });
    if (!reply?.ok) { console.error('Command failed:', { command, current: await controller.evaluate(()=>chrome.storage.session.get('captureJob')), trace }); throw new Error(reply?.error || 'No extension reply'); }
    return reply.data;
  }
  async function sourceId() {
    return await controller.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url)?.id, source.url());
  }
  async function prepare(query = '') {
    await source.goto(`${origin}/${query}`);
    await source.bringToFront();
    const tabId = await sourceId();
    return { tabId, scan: await command('scan', { tabId }) };
  }
  async function capture(tabId, targetId, options = {}) {
    const job = await command('start', { tabId, targetId, options: { delay: 200, maxHeight: 30000, scale: 1.5, hideFloating: true, ...options } });
    const result = context.pages().find(p => p.url().includes(job.id)) || await context.waitForEvent('page');
    result.on('pageerror', error => logs.push(error.message));
    try {
      await result.waitForFunction(() => {
        const link = document.getElementById('download');
        return link && (!link.hidden || document.getElementById('status')?.classList.contains('error-text'));
      }, null, { timeout: 90000, polling: 200 });
    } catch (error) {
      console.error('Capture diagnostic:', { pages: context.pages().map(p => p.url()), job: await command('status'), body: await result.locator('body').innerText(), logs, trace });
      await result.screenshot({ path: join(out, 'failure.png') });
      throw error;
    }
    const status = await result.locator('#status').innerText();
    if (!(await result.locator('#download').isVisible())) {
      console.error('Capture failure:', { job: await command('status'), source: await source.evaluate(() => ({ top: scrollY, visibility: document.visibilityState, now: Date.now(), fixed: document.querySelector('.fixed')?.style.visibility })) });
      await result.screenshot({ path: join(out, 'failure.png') });
    }
    assert.equal(await result.locator('#download').isVisible(), true, status);
    // The PNG link appears just before the worker persists completion. Wait for
    // that acknowledgement before closing the renderer or starting another job.
    await result.waitForFunction(async jobId => {
      const job = (await chrome.storage.session.get('captureJob')).captureJob;
      return job?.id === jobId && job.status === 'done';
    }, job.id, { polling: 100 });
    return { job, result };
  }
  async function pixel(result, x, y) {
    return await result.evaluate(({ x, y }) => [...document.getElementById('canvas').getContext('2d').getImageData(x, y, 1, 1).data], { x, y });
  }
  // Document: actual screenshots at fractional DPR, overlap seams and the last
  // bottom-clamped frame must agree with the fixture's known background colors.
  {
    const { tabId, scan } = await prepare();
    assert.equal(scan.recommended, 'document');
    await source.evaluate(() => scrollTo(0, 237));
    const originalTop = await source.evaluate(() => scrollY);
    const { result } = await capture(tabId, 'document');
    const size = await result.locator('#canvas').evaluate(c => ({ width: c.width, height: c.height }));
    assert.equal(size.height, (110 + 100 + 48 + 27 * 120) * 1.5);
    assert.equal(await source.evaluate(() => scrollY), originalTop, 'original scroll position restored');
    assert.equal(await source.locator('.fixed').evaluate(el => el.style.visibility), '', 'fixed element style restored');
    const colors = [[213,232,255], [249,218,193], [213,243,215], [245,210,231], [220,214,251], [245,237,189]];
    for (let row = 0; row < 27; row++) {
      assert.deepEqual((await pixel(result, 15, Math.round((258 + row * 120 + 65) * 1.5))).slice(0, 3), colors[row % 6], `row ${row} preserved`);
    }
    // Sample every row around each boundary to detect repeated/dropped stripes.
    for (let y = 260; y < 3497; y += 7) {
      const row = Math.floor((y - 258) / 120);
      if ((y - 258) % 120 > 116 || (y - 258) % 120 < 3) continue; // fixture's boundary antialiasing
      const actual = (await pixel(result, 15, Math.round(y * 1.5))).slice(0, 3);
      assert.ok(actual.every((v, i) => Math.abs(v - colors[row % 6][i]) <= 2), `seam at CSS y=${y}: ${actual}`);
    }
    await result.screenshot({ path: join(out, 'document-result.png') });
    const download = await result.evaluate(async () => Array.from(new Uint8Array(await (await fetch(document.getElementById('download').href)).arrayBuffer())));
    await writeFile(join(out, 'document-long.png'), Buffer.from(download));
    await result.close();
    console.log('PASS document pixel continuity, fractional DPR, bottom crop, restoration and PNG');
  }
  {
    const { tabId, scan } = await prepare('?container');
    assert.notEqual(scan.recommended, 'document');
    const region = scan.targets.find(item => item.label.includes('nested'));
    assert.ok(region, 'nested scroll region detected');
    await source.locator('#nested').evaluate(el => { el.style.scrollBehavior = 'auto'; el.style.scrollSnapType = 'none'; el.scrollTop = 183; });
    const { result } = await capture(tabId, region.id, { preload: true });
    assert.equal(await result.locator('#canvas').evaluate(c => c.height), 3240 * 1.5);
    assert.equal(await source.locator('#nested').evaluate(el => el.scrollTop), 183);
    assert.deepEqual((await pixel(result, 15, 90)).slice(0,3), [213,232,255]);
    assert.deepEqual((await pixel(result, 15, Math.round((26 * 120 + 65) * 1.5))).slice(0,3), [213,243,215]);
    await result.screenshot({ path: join(out, 'container-result.png') });
    await result.close();
    console.log('PASS nested region detection, cropping, preloading and restoration');
  }
  {
    const { tabId } = await prepare('?lazy');
    const { result } = await capture(tabId, 'document');
    assert.equal(await result.locator('#canvas').evaluate(c => c.height), (3498 + 120) * 1.5);
    await result.close();
    console.log('PASS dynamic document growth');
  }
  {
    const { tabId } = await prepare();
    const { result } = await capture(tabId, 'document', { maxHeight: 1000 });
    assert.equal(await result.locator('#canvas').evaluate(c => c.height), 1500);
    assert.match(await result.locator('#note').innerText(), /上限|最大/);
    await result.close();
    console.log('PASS explicit partial image length limit');
  }
  {
    const { tabId } = await prepare();
    await source.evaluate(() => scrollTo(0, 321));
    const job = await command('start', { tabId, targetId: 'document', options: { delay: 450 } });
    const result = context.pages().find(p => p.url().includes(job.id)) || await context.waitForEvent('page');
    await source.waitForFunction(() => document.querySelector('.fixed').style.visibility === 'hidden', null, { polling: 100 });
    await source.keyboard.press('Escape');
    await source.waitForFunction(() => scrollY === 321 && document.querySelector('.fixed').style.visibility === '', null, { polling: 100 });
    await result.waitForFunction(() => document.getElementById('status').classList.contains('error-text'), null, { polling: 100 });
    const state = await command('status');
    assert.equal(state.status, 'cancelled');
    await result.close();
    console.log('PASS Escape cancellation and restoration');
  }
  {
    const { tabId } = await prepare();
    await source.evaluate(() => scrollTo(0, 211));
    const job = await command('start', { tabId, targetId: 'document', options: { delay: 450 } });
    const result = context.pages().find(p => p.url().includes(job.id)) || await context.waitForEvent('page');
    await source.waitForFunction(() => document.querySelector('.fixed').style.visibility === 'hidden', null, { polling: 100 });
    await controller.bringToFront();
    await source.waitForFunction(() => scrollY === 211 && document.querySelector('.fixed').style.visibility === '', null, { polling: 100 });
    assert.equal((await command('status')).status, 'cancelled');
    await result.close();
    console.log('PASS tab-switch cancellation and restoration');
  }
  {
    const { tabId } = await prepare();
    await source.evaluate(() => scrollTo(0, 267));
    const job = await command('start', { tabId, targetId: 'document', options: { delay: 450 } });
    const result = context.pages().find(p => p.url().includes(job.id)) || await context.waitForEvent('page');
    await source.waitForFunction(() => document.querySelector('.fixed').style.visibility === 'hidden', null, { polling: 100 });
    await result.close();
    await source.waitForFunction(() => scrollY === 267 && document.querySelector('.fixed').style.visibility === '', null, { polling: 100 });
    assert.equal((await command('status')).status, 'cancelled');
    console.log('PASS renderer-close cancellation and restoration');
  }
  await source.bringToFront();
  await controller.evaluate(() => document.getElementById('rescan').click());
  await controller.waitForFunction(() => !document.getElementById('start').disabled, null, { polling: 100 });
  await controller.bringToFront();
  await controller.locator('body').screenshot({ path: join(out, 'popup.png') });
  assert.deepEqual(logs, []);
  console.log(`Artifacts: ${out}`);
} finally {
  if (context) await context.close();
  await new Promise(resolve => server.close(resolve));
}
