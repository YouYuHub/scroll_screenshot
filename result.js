import { outputSize, tileSlice, alignStart, nextPosition, reachedBottom, safeFilename, LIMITS } from './lib/stitch.js';
import { captureEnd } from './lib/options.js';
import { initSupport } from './lib/support.js';
import { initI18n, bindText, message as m, errorMessage } from './lib/i18n.js';
const $ = id => document.getElementById(id);
await initI18n();
initSupport();
const jobId = new URLSearchParams(location.search).get('job');
const tiles = [];
let job;
let cancelled = false;
let captureActive = false;
function syncPauseButton(paused) { bindText($('pause'), paused ? 'resumeAction' : 'pauseAction'); }
let downloadUrl;
let heartbeat;
function stopHeartbeat() { clearInterval(heartbeat); heartbeat = null; }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function request(command, args = {}) {
  const response = await chrome.runtime.sendMessage({ destination: 'background', command, jobId, ...args });
  if (!response?.ok) throw new Error(response?.error || '截图服务没有响应。');
  return response.data;
}
function status(text, percent, note) {
  bindText($('status'), text);
  $('progress').style.width = `${percent}%`;
  $('progressText').textContent = `${Math.round(percent)}%`;
  if (note) bindText($('note'), note);
}
function assertRunning() { if (cancelled) throw new Error('截图已取消。'); }
async function appendTile(dataUrl, meta, slice) {
  const source = await createImageBitmap(await (await fetch(dataUrl)).blob());
  try {
    const sx = source.width / meta.viewportWidth;
    const sy = source.height / meta.viewportHeight;
    const x = Math.round(meta.crop.x * sx);
    const y = Math.round(slice.sourceTop * sy);
    const width = Math.round((meta.crop.x + meta.crop.width) * sx) - x;
    const height = Math.round((slice.sourceTop + slice.height) * sy) - y;
    if (height < 1) return false; // No new native image row in a subpixel tail.
    if (x < 0 || y < 0 || x + width > source.width || y + height > source.height) {
      throw new Error('截图像素与页面坐标不匹配，请退出浏览器缩放后重试。');
    }
    const crop = new OffscreenCanvas(width, height);
    const context = crop.getContext('2d');
    context.drawImage(source, x, y, width, height, 0, 0, width, height);
    tiles.push({ blob: await crop.convertToBlob({ type: 'image/png' }), start: slice.start, end: slice.end });
    crop.width = 1;
    crop.height = 1;
    return true;
  } finally { source.close(); }
}
async function render(width, height, scale, origin = 0) {
  const size = outputSize(width, height, scale);
  const canvas = $('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('浏览器没有足够的图像内存，请降低最大长度后重试。');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (let index = 0; index < tiles.length; index++) {
    const tile = tiles[index];
    const bitmap = await createImageBitmap(tile.blob);
    try {
      const y = Math.round((tile.start - origin) / height * size.height);
      const bottom = Math.round((tile.end - origin) / height * size.height);
      context.drawImage(bitmap, 0, y, size.width, bottom - y);
    } finally { bitmap.close(); }
    status(m('stitching', { index: index + 1, count: tiles.length }), 90 + (index + 1) / tiles.length * 9);
  }
  const png = await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片导出失败，请降低最大长度。')), 'image/png'));
  downloadUrl = URL.createObjectURL(png);
  $('download').href = downloadUrl;
  $('download').download = safeFilename(job.title);
  $('download').hidden = false;
  $('placeholder').hidden = true;
  canvas.hidden = false;
  return { ...size, bytes: png.size };
}
async function run() {
  let covered = 0;
  const warnings = new Set();
  try {
    // tabs.create can finish loading this document before the worker saves its tab ID.
    for (let retry = 0; retry < 12; retry++) {
      try { job = await request('getJob'); break; } catch (error) { if (retry === 11) throw error; await sleep(100); }
    }
    if (job.status !== 'running') throw new Error(job.error || '此任务已结束。刷新结果页会释放图片，请重新截图。');
    bindText($('pageTitle'), '{title}', { title: job.title });
    captureActive = true;
    let meta = await request('prepare');
    // PNG decoding/encoding in a background result tab can take longer than a
    // scroll step. Keep the recovery lease alive while those promises are pending.
    heartbeat = setInterval(() => { request('heartbeat').catch(() => {}); }, 2500);
    assertRunning();
    const initial = meta;
    const width = meta.crop.width;
    let start = job.options.startOffset;
    const end = captureEnd(job.options);
    covered = start;
    async function waitWhilePaused() {
      for (;;) {
        assertRunning();
        const latest = await request('getJob');
        if (latest?.status !== 'running') throw new Error(latest?.error || '截图已停止。');
        if (latest.finishRequested) return 'finish';
        if (!latest.paused) { syncPauseButton(false); return 'go'; }
        syncPauseButton(true);
        const target = Math.min(meta?.totalHeight || end, end);
        const percent = Math.min(89, Math.max(0, (covered - start) / Math.max(1, target - start) * 89));
        status(m('paused'), percent);
        await sleep(200);
      }
    }
    if (meta.horizontalOverflow) warnings.add(m('horizontal'));
    if (job.options.preload) {
      status(m('preloading'), 0);
      let top = start;
      let previousTop = -1;
      for (let index = 0; index < 24 && top < Math.min(meta.totalHeight, end); index++) {
        assertRunning();
        if (await waitWhilePaused() === 'finish') throw new Error('尚未截取任何画面，无法在此结束保存。');
        meta = await request('warmup', { top });
        if (reachedBottom(meta, meta.top + meta.crop.height) || meta.top + meta.crop.height >= end - 0.5 ||
            Math.abs(meta.top - previousTop) < 0.01) break;
        previousTop = meta.top;
        top = meta.top + meta.crop.height * 0.85;
      }
    }
    if (start >= meta.totalHeight) throw new Error(`起始位置 ${start.toLocaleString()} px 已超出所选区域高度 ${Math.ceil(meta.totalHeight).toLocaleString()} px，请减小起始位置。`);
    let top = start;
    let stoppedByLimit = false;
    let stoppedByRange = false;
    let stoppedByScroll = false;
    let stoppedByUser = false;
    let complete = false;
    let bottomProbe = false;
    let stalledFrames = 0;
    function assertStable(frameMeta) {
      if (frameMeta.viewportWidth !== initial.viewportWidth || frameMeta.viewportHeight !== initial.viewportHeight || frameMeta.dpr !== initial.dpr) {
        throw new Error('浏览器视口尺寸或缩放发生变化，请保持窗口尺寸和网页缩放不变后重试。');
      }
      if (Math.abs(frameMeta.crop.width - width) > 0.5) {
        throw new Error(`截图区域尺寸发生变化（${Math.round(width)} × ${Math.round(initial.crop.height)} → ${Math.round(frameMeta.crop.width)} × ${Math.round(frameMeta.crop.height)} px），请保持区域完整可见后重试。`);
      }
    }
    async function captureFrame(top) {
      const frame = await request('step', { top });
      assertRunning();
      assertStable(frame.meta);
      return frame;
    }
    for (let index = 0; index < LIMITS.maxFrames; index++) {
      assertRunning();
      if (await waitWhilePaused() === 'finish') {
        if (!tiles.length) throw new Error('尚未截取任何画面，无法在此结束保存。');
        stoppedByUser = true;
        break;
      }
      let frame = await captureFrame(top);
      meta = frame.meta;
      assertRunning();
      let targetHeight = Math.min(meta.totalHeight, end);
      let slice = null;
      let gapError = null;
      try {
        slice = tileSlice(meta, covered, targetHeight);
      } catch (error) {
        gapError = error;
      }
      if (gapError) {
        // The page may nudge the scroll position once (lazy content, scripts).
        // Retry the same position before giving up or realigning the start.
        status(m('retrying', { count: 1 }), Math.min(89, (covered - start) / (targetHeight - start) * 89));
        frame = await captureFrame(top);
        meta = frame.meta;
        targetHeight = Math.min(meta.totalHeight, end);
        try {
          slice = tileSlice(meta, covered, targetHeight);
          gapError = null;
        } catch (error) {
          gapError = error;
        }
      }
      if (gapError && index === 0 && !tiles.length && covered === start) {
        const aligned = alignStart(meta, covered, targetHeight);
        if (aligned !== null) {
          const requested = start;
          start = covered = aligned;
          warnings.add(m('startAdjusted', { requested: Math.round(requested).toLocaleString(), actual: Math.round(aligned).toLocaleString() }));
          slice = tileSlice(meta, covered, targetHeight);
          gapError = null;
        }
      }
      if (gapError) throw gapError;
      const appended = slice ? await appendTile(frame.dataUrl, meta, slice) : false;
      if (appended) {
        covered = slice.end;
        stalledFrames = 0;
        status(m('collected', { count: tiles.length, height: Math.round(covered - start).toLocaleString() }), Math.min(89, (covered - start) / (targetHeight - start) * 89));
      } else stalledFrames++;
      if (covered >= end - 0.5) {
        stoppedByRange = covered < meta.totalHeight - 0.5;
        complete = true;
        break;
      }
      if (reachedBottom(meta, covered)) {
        if (bottomProbe) { complete = true; break; }
        // Request beyond the estimated end so the browser clamps to its actual
        // maximum. A second settled frame also gives bottom lazy loading time.
        bottomProbe = true;
        top = meta.totalHeight;
        status(m('confirming'), 89);
        continue;
      }
      bottomProbe = false;
      if (!appended) {
        if (stalledFrames >= 3) {
          if (!tiles.length) throw new Error('页面未提供可用截图，请重新识别滚动区域。');
          stoppedByScroll = true;
          warnings.add(m('stalled', { start: Math.round(start).toLocaleString(), end: Math.round(covered).toLocaleString() }));
          break;
        }
        status(m('retrying', { count: stalledFrames }), Math.min(89, (covered - start) / (targetHeight - start) * 89));
      }
      top = nextPosition(meta, covered, 80) ?? meta.totalHeight;
    }
    if (!complete && !stoppedByScroll && !stoppedByUser) stoppedByLimit = true;
    if (stoppedByLimit) warnings.add(m('safetyLimit'));
    if (stoppedByUser) warnings.add(m('stoppedByUser', { start: Math.round(start).toLocaleString(), covered: Math.round(covered).toLocaleString() }));
    if (stoppedByRange) warnings.add(m(job.options.rangeMode === 'end' ? 'endDone' : 'lengthDone'));
    if (job.options.rangeMode === 'end' && covered < end - 2 && complete) warnings.add(m('shorter'));
    if (job.options.customHideEnabled) warnings.add(meta.customHiddenControls ? m('hiddenCount', { count: meta.customHiddenControls }) : m('noMatches'));
    if (!tiles.length) throw new Error('没有获取到可用的截图。');
    // Release page styles/scroll locks before encoding; canvas work is local to this tab.
    stopHeartbeat();
    captureActive = false;
    await request('release');
    $('cancel').hidden = true;
    $('pause').hidden = true;
    $('finish').hidden = true;
    const size = await render(width, covered - start, job.options.scale, start);
    const frameCount = tiles.length;
    tiles.length = 0;
    if (size.scale < job.options.scale - 0.01) warnings.add(m('scaled'));
    bindText($('heading'), stoppedByLimit || stoppedByScroll || stoppedByUser ? 'partial' : start > 0 || stoppedByRange ? 'rangeDone' : 'wholeDone');
    status(m('ready'), 100, warnings.size ? m('{messages}', { messages: [...warnings] }) : m('restored'));
    bindText($('metadata'), 'metadata', { width: size.width.toLocaleString(), height: size.height.toLocaleString(), start: Math.round(start).toLocaleString(), end: Math.round(covered).toLocaleString(), mb: (size.bytes / 1024 / 1024).toFixed(2), count: frameCount, scale: size.scale.toFixed(2) });
    await request('finish');
    await request('showResult');
  } catch (error) {
    stopHeartbeat();
    captureActive = false;
    tiles.length = 0;
    bindText($('heading'), 'failed');
    bindText($('status'), errorMessage(error));
    $('status').classList.add('error-text');
    bindText($('note'), 'failureNote');
    $('cancel').hidden = true;
    $('pause').hidden = true;
    $('finish').hidden = true;
    try { await request('finish', { error: error.message }); } catch { /* source or session disappeared */ }
    // Do not steal focus after cancellation or a user-initiated tab switch.
  }
}
$('cancel').addEventListener('click', async () => {
  cancelled = true;
  try { await request('cancel'); } catch { /* task has ended */ }
});
$('pause').addEventListener('click', async () => {
  try { const state = await request('togglePause'); syncPauseButton(!!state?.paused); } catch { /* task has ended */ }
});
$('finish').addEventListener('click', async () => {
  try { await request('finishPartial'); } catch { /* task has ended */ }
});
window.addEventListener('keydown', async event => {
  if (!captureActive || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return;
  const code = event.code || '';
  const key = (event.key || '').toLowerCase();
  if (code === 'KeyY' || key === 'y') {
    event.preventDefault();
    try { const state = await request('togglePause'); syncPauseButton(!!state?.paused); } catch { /* task has ended */ }
  } else if (code === 'KeyE' || key === 'e') {
    event.preventDefault();
    try { await request('finishPartial'); } catch { /* task has ended */ }
  }
});
window.addEventListener('beforeunload', () => { if (downloadUrl) URL.revokeObjectURL(downloadUrl); });
run();
