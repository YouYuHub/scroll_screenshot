import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { normalizeOptions } from '../lib/options.js';

const source = await readFile(new URL('../background.js', import.meta.url), 'utf8');
function background({ active = true, focused = false, state = 'normal', tabWindowId = 77, lateClip = false } = {}) {
  let receive;
  const storage = {};
  const captures = [];
  let clipped = lateClip;
  const url = path => `chrome-extension://test-extension/${path}`;
  const meta = { top: 0, totalHeight: 1200, crop: { x: 0, y: 0, width: 800, height: 600 }, viewportWidth: 800, viewportHeight: 600, dpr: 1 };
  const chrome = {
    runtime: { id: 'test-extension', getURL: url, onMessage: { addListener(fn) { receive = fn; } } },
    storage: { session: {
      async get(key) { return { [key]: structuredClone(storage[key]) }; },
      async set(values) { Object.assign(storage, structuredClone(values)); }
    } },
    tabs: {
      async get() { return { id: 11, active, windowId: tabWindowId, title: 'test', url: 'https://example.test/' }; },
      async create() { return { id: 22 }; },
      async sendMessage(tab, message) {
        if (message.command === 'measure' && clipped) { clipped = false; return { ok: false, error: '滚动区域仍未完整显示' }; }
        return { ok: true, data: meta };
      },
      async captureVisibleTab(windowId) { captures.push(windowId); return 'data:image/png;base64,test'; },
      onRemoved: { addListener() {} }, onActivated: { addListener() {} }
    },
    windows: { async get() { return { id: 77, focused, state }; } },
    action: { async setBadgeBackgroundColor() {}, async setBadgeText() {} }
  };
  vm.runInNewContext(source.replace("import { normalizeOptions } from './lib/options.js';", ''), { normalizeOptions, chrome, crypto: webcrypto, Date, setTimeout, clearTimeout });
  async function send(command, args = {}, viewer = false) {
    const job = storage.captureJob;
    return await new Promise(resolve => receive({ destination: 'background', command, ...args }, {
      id: chrome.runtime.id, url: viewer ? url(`result.html?job=${job?.id}`) : url('popup.html'),
      ...(viewer ? { tab: { id: 22 } } : {})
    }, resolve));
  }
  return { send, captures, storage };
}

test('an action popup may unfocus its owner window without blocking start or capture', async () => {
  const harness = background({ focused: false });
  const start = await harness.send('start', { tabId: 11, targetId: 'document' });
  assert.equal(start.ok, true, start.error);
  const jobId = start.data.id;
  assert.equal((await harness.send('prepare', { jobId }, true)).ok, true);
  const step = await harness.send('step', { jobId, top: 0 }, true);
  assert.equal(step.ok, true, step.error);
  assert.deepEqual(harness.captures, [77], 'capture is bound to the source window, not the focused window');
});

test('an inactive source tab is still rejected', async () => {
  const harness = background({ active: false, focused: true });
  const response = await harness.send('start', { tabId: 11, targetId: 'document' });
  assert.equal(response.ok, false);
  assert.equal(harness.storage.captureJob, undefined);
  assert.deepEqual(harness.captures, []);
});

test('a minimized source window cannot start a capture', async () => {
  const harness = background({ state: 'minimized' });
  const response = await harness.send('start', { tabId: 11, targetId: 'document' });
  assert.equal(response.ok, false);
  assert.match(response.error, /最小化/);
});
test('an exposure with changing ancestor clipping is discarded and retried once', async () => {
  const harness = background({ lateClip: true });
  const start = await harness.send('start', { tabId: 11, targetId: 'document' });
  const step = await harness.send('step', { jobId: start.data.id, top: 0 }, true);
  assert.equal(step.ok, true, step.error);
  assert.equal(harness.captures.length, 2);
  assert.equal(harness.storage.captureJob.frames, 1, 'uncertain exposure must not enter the stitched sequence');
});
