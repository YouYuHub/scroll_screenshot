import { normalizeOptions } from './lib/options.js';
const KEY = 'captureJob';
let starting = false;
let stepping = false;
let lastCapture = 0;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function currentJob() { return (await chrome.storage.session.get(KEY))[KEY]; }
async function saveJob(job) { await chrome.storage.session.set({ [KEY]: job }); }
async function content(tabId, command, args = {}) {
  const reply = await chrome.tabs.sendMessage(tabId, { destination: 'scrollshot-agent', command, ...args }, { frameId: 0 });
  if (!reply?.ok) throw new Error(reply?.error || '无法读取页面，请刷新网页后重试。');
  return reply.data;
}
async function activeSource(job) {
  const [tab, win] = await Promise.all([chrome.tabs.get(job.tabId), chrome.windows.get(job.windowId)]);
  // An Edge action popup can own OS focus while its parent reports focused=false.
  // captureVisibleTab targets an explicit window; only that window's selected tab
  // determines which page is captured. OS foreground focus is not a prerequisite.
  if (!tab.active || tab.windowId !== job.windowId) throw new Error('截图已中止：目标网页已切换或移到其他窗口，请返回原网页重试。');
  if (win.state === 'minimized') throw new Error('截图已中止：目标 Edge 窗口已最小化，请还原窗口后重试。');
  return tab;
}
async function stableExposure(job, meta) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await pause(Math.max(0, 650 - (Date.now() - lastCapture)));
    await activeSource(job);
    const before = await content(job.tabId, 'stabilize', { jobId: job.id });
    if (Math.abs(before.top - meta.top) > 0.5 && before.geometryRevision === meta.geometryRevision) throw new Error('页面滚动位置被改变，请保持页面静止后重试。');
    lastCapture = Date.now();
    const dataUrl = await chrome.tabs.captureVisibleTab(job.windowId, { format: 'png' });
    await activeSource(job);
    let after;
    try { after = await content(job.tabId, 'measure', { jobId: job.id }); }
    catch (error) {
      if (attempt < 2 && /滚动区域仍未完整显示/.test(error.message)) continue;
      throw error;
    }
    const changed = Math.abs(after.crop.y - before.crop.y) > 0.5 || Math.abs(after.crop.x - before.crop.x) > 0.5 ||
      Math.abs(after.crop.width - before.crop.width) > 0.5 || Math.abs(after.crop.height - before.crop.height) > 0.5;
    if (after.viewportWidth !== before.viewportWidth || after.viewportHeight !== before.viewportHeight || after.dpr !== before.dpr) throw new Error('浏览器视口尺寸或缩放发生变化，请重试。');
    if (Math.abs(after.top - before.top) > 0.5) throw new Error('截图时页面滚动位置被改变，请重试。');
    if (!changed) return { before, dataUrl };
    // Discard this exposure: its crop changed while the pixels were captured.
    // Fit the next exposure afresh; never append an image with stale coordinates.
    if (attempt === 2) throw new Error('截图区域持续变化，请等待布局稳定后重试。');
  }
}
async function finish(job, status, error = '') {
  // Restore even when the renderer tab is closed, the source changes, or a frame fails.
  try { await content(job.tabId, 'restore', { jobId: job.id }); } catch { /* navigated / closed */ }
  const latest = await currentJob();
  if (latest?.id !== job.id) return;
  if (['cancelled', 'error'].includes(latest.status)) return;
  await saveJob({ ...latest, status, error, updatedAt: Date.now() });
  await chrome.action.setBadgeText({ text: '' });
}
async function requireJob(message, sender, viewerOnly = false) {
  const job = await currentJob();
  if (!job || message.jobId !== job.id) throw new Error('截图任务不存在或已过期。');
  if (viewerOnly && (sender.tab?.id !== job.resultTabId || sender.url !== chrome.runtime.getURL(`result.html?job=${job.id}`))) {
    throw new Error('无效的截图控制页面。');
  }
  return job;
}

async function handle(message, sender) {
  const extensionPage = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''));
  if (!extensionPage) {
    if (message.command === 'picked' && sender.id === chrome.runtime.id && sender.tab) {
      if ((await currentJob())?.status === 'running') throw new Error('截图已开始，请完成后再选择区域。');
      const selection = await content(sender.tab.id, 'selection', { targetId: message.targetId });
      if (selection.pageId !== message.pageId || !selection.target) throw new Error('此区域已失效，请重新选择。');
      await chrome.storage.session.set({ regionSelection: { tabId: sender.tab.id, pageId: selection.pageId, targetId: message.targetId } });
      // Recent Edge versions can reopen the existing action popup. If the browser
      // blocks it, the page also tells the user to click the extension again.
      try { await chrome.action.openPopup?.({ windowId: sender.tab.windowId }); } catch { /* optional UI convenience */ }
      return selection;
    }
    if (message.command === 'togglePause' || message.command === 'finishPartial') {
      const job = await currentJob();
      if (!job || message.jobId !== job.id || job.status !== 'running' || sender.tab?.id !== job.tabId) throw new Error('截图任务不存在或已过期。');
      const updated = { ...job, paused: message.command === 'togglePause' ? !job.paused : job.paused === true,
        finishRequested: message.command === 'finishPartial' ? true : job.finishRequested === true, updatedAt: Date.now() };
      await saveJob(updated);
      return { paused: !!updated.paused, finishRequested: !!updated.finishRequested };
    }
    if (message.command === 'rangePicked') {
      if ((await currentJob())?.status === 'running') throw new Error('截图已开始，请完成后再选择区域。');
      const selection = await content(sender.tab.id, 'selection', { targetId: message.targetId });
      if (selection.pageId !== message.pageId || !selection.target) throw new Error('此区域已失效，请重新选择。');
      const previous = (await chrome.storage.session.get('rangeSelection')).rangeSelection;
      const base = previous?.tabId === sender.tab.id && previous?.pageId === selection.pageId && previous?.targetId === message.targetId ? previous : {};
      await chrome.storage.session.set({ rangeSelection: { tabId: sender.tab.id, pageId: selection.pageId, targetId: message.targetId,
        startValue: message.kind === 'start' ? message.value : base.startValue ?? null,
        endValue: message.kind === 'end' ? message.value : base.endValue ?? null, updatedAt: Date.now() } });
      return selection;
    }
    if (message.command === 'rangeFinished') {
      try { await chrome.action.openPopup?.({ windowId: sender.tab.windowId }); } catch { /* optional UI convenience */ }
      return {};
    }
    if (message.command === 'escape') {
      const job = await currentJob();
      if (job?.status === 'running' && sender.tab?.id === job.tabId) await finish(job, 'cancelled', '已按 Esc 取消截图。');
      return {};
    }
    throw new Error('仅扩展页面可以发起截图。');
  }
  if (message.command === 'status') return await currentJob() || null;
  if (message.command === 'scan') {
    const job = await currentJob();
    if (job?.status === 'running' || starting) throw new Error('已有截图任务正在运行，请先完成或取消。');
    const tab = await chrome.tabs.get(message.tabId);
    if (!/^(https?:|file:)/i.test(tab.url || '')) throw new Error('此页面不支持截图，请打开普通网页。Edge 内置页面、扩展商店和 PDF 阅读器不支持。');
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/i18n-data.js', 'lib/capture-cleanup.js', 'content.js'] });
      const result = await content(tab.id, 'scan');
      const saved = (await chrome.storage.session.get('regionSelection')).regionSelection;
      if (saved?.tabId === tab.id && saved.pageId === result.pageId && result.targets.some(item => item.id === saved.targetId)) {
        result.selectedTargetId = saved.targetId;
      }
      return result;
    } catch (error) {
      throw new Error(`无法读取此页面。若为本地文件，请在扩展详情中允许访问文件 URL。${error.message}`);
    }
  }
  if (message.command === 'pick' || message.command === 'selectTarget') {
    const job = await currentJob();
    if (job?.status === 'running' || starting) throw new Error('请先完成或取消正在进行的截图。');
    if (message.command === 'pick') return await content(message.tabId, 'pick');
    const selection = await content(message.tabId, 'selection', { targetId: message.targetId });
    if (selection.pageId !== message.pageId || !selection.target) throw new Error('此区域已失效，请重新识别。');
    await chrome.storage.session.set({ regionSelection: { tabId: message.tabId, pageId: selection.pageId, targetId: message.targetId } });
    return selection;
  }
  if (message.command === 'currentPosition') {
    const selection = await content(message.tabId, 'selection', { targetId: message.targetId });
    if (selection.pageId !== message.pageId || !selection.target) throw new Error('此区域已失效，请重新识别。');
    return selection.target;
  }
  if (message.command === 'previewPosition') return await content(message.tabId, 'previewPosition', { targetId: message.targetId, top: message.top });
  if (message.command === 'rangePick') {
    const job = await currentJob();
    if (job?.status === 'running' || starting) throw new Error('请先完成或取消正在进行的截图。');
    return await content(message.tabId, 'rangePick', { targetId: message.targetId });
  }
  if (message.command === 'highlight') return await content(message.tabId, 'highlight', { targetId: message.targetId });
  if (message.command === 'checkSelectors') return await content(message.tabId, 'validateCustom', { targetId: message.targetId, options: message.options });
  if (message.command === 'start') {
    if (starting) throw new Error('截图任务正在启动。');
    starting = true;
    try {
      const old = await currentJob();
      if (old?.status === 'running') throw new Error('已有截图任务正在运行。');
      const tab = await chrome.tabs.get(message.tabId);
      const options = normalizeOptions(message.options);
      if (options.customHideEnabled) await content(tab.id, 'validateCustom', { targetId: message.targetId, options });
      const job = { id: crypto.randomUUID(), status: 'running', tabId: tab.id, windowId: tab.windowId,
        title: tab.title || '网页长截图', url: tab.url, targetId: message.targetId, options,
        createdAt: Date.now(), updatedAt: Date.now(), frames: 0, covered: 0, resultTabId: null };
      await activeSource(job);
      await saveJob(job);
      try {
        const result = await chrome.tabs.create({ windowId: tab.windowId, active: false,
          url: chrome.runtime.getURL(`result.html?job=${job.id}`) });
        job.resultTabId = result.id;
        await saveJob(job);
        await chrome.action.setBadgeBackgroundColor({ color: '#147d70' });
        await chrome.action.setBadgeText({ text: '…' });
      } catch (error) { await finish(job, 'error', error.message); throw error; }
      return job;
    } finally { starting = false; }
  }
  if (message.command === 'cancel') {
    const job = await requireJob(message, sender);
    if (job.status === 'running') await finish(job, 'cancelled', '截图已取消。');
    return {};
  }
  const job = await requireJob(message, sender, true);
  if (message.command === 'getJob') return job;
  if (message.command === 'showResult') {
    await chrome.tabs.update(job.resultTabId, { active: true });
    return {};
  }
  if (message.command === 'finish') {
    await finish(job, message.error ? 'error' : 'done', String(message.error || ''));
    return {};
  }
  if (job.status !== 'running') throw new Error(job.error || '截图已停止。');
  if (message.command === 'togglePause' || message.command === 'finishPartial') {
    const updated = { ...job, paused: message.command === 'togglePause' ? !job.paused : job.paused === true,
      finishRequested: message.command === 'finishPartial' ? true : job.finishRequested === true, updatedAt: Date.now() };
    await saveJob(updated);
    return { paused: !!updated.paused, finishRequested: !!updated.finishRequested };
  }
  if (message.command === 'heartbeat') {
    if (job.phase !== 'processing') await content(job.tabId, 'keepAlive', { jobId: job.id });
    return {};
  }
  if (message.command === 'release') {
    await content(job.tabId, 'restore', { jobId: job.id });
    await saveJob({ ...job, phase: 'processing', updatedAt: Date.now() });
    return {};
  }
  if (message.command === 'prepare') {
    await activeSource(job);
    return await content(job.tabId, 'prepare', { jobId: job.id, targetId: job.targetId, options: job.options });
  }
  if (message.command === 'warmup') {
    await activeSource(job);
    return await content(job.tabId, 'move', { jobId: job.id, top: message.top });
  }
  if (message.command === 'step') {
    if (stepping) throw new Error('上一帧尚未完成。');
    stepping = true;
    try {
      await activeSource(job);
      const meta = await content(job.tabId, 'move', { jobId: job.id, top: message.top });
      const { before, dataUrl } = await stableExposure(job, meta);
      const latest = await currentJob();
      if (latest?.id !== job.id || latest.status !== 'running') throw new Error('截图已取消。');
      await saveJob({ ...latest, frames: latest.frames + 1, covered: before.top + before.crop.height, updatedAt: Date.now() });
      await chrome.action.setBadgeText({ text: String(latest.frames + 1) });
      return { meta: before, dataUrl };
    } finally { stepping = false; }
  }
  throw new Error('未知命令。');
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.destination !== 'background') return;
  handle(message, sender).then(data => sendResponse({ ok: true, data }),
    error => sendResponse({ ok: false, error: error.message }));
  return true;
});

chrome.tabs.onRemoved.addListener(async tabId => {
  const job = await currentJob();
  if (job?.status === 'running' && [job.tabId, job.resultTabId].includes(tabId)) {
    await finish(job, 'cancelled', '截图页面已关闭。');
  }
});
chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  const job = await currentJob();
  if (job?.status === 'running' && job.phase !== 'processing' && windowId === job.windowId && tabId !== job.tabId) {
    await finish(job, 'cancelled', '截图期间切换了标签页，已停止并恢复页面。');
  }
});
