import { normalizeOptions, captureEnd, siteKey } from './lib/options.js';
import { initSupport } from './lib/support.js';
import { initI18n, onLanguageChange, bindText, t, message as m, regionMessage, errorMessage } from './lib/i18n.js';
const $ = id => document.getElementById(id);
await initI18n();
initSupport();
let tab;
let scan;
let running;
let polling;
let scanning = false;
let signature = '';
let manualSelection;
let lastRangeAt = 0;
let loadedSiteKey;
const settingIds = ['delay', 'scale', 'startOffset', 'rangeMode', 'maxHeight', 'endOffset', 'hideFloating', 'preload', 'customHideEnabled', 'customHideSelectors', 'checkSelectors'];
function readOptions(ignoreCustom = false) {
  const raw = Object.fromEntries(settingIds.filter(id => id !== 'checkSelectors').map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value]));
  if (ignoreCustom) raw.customHideEnabled = false;
  return normalizeOptions(raw);
}
function updateSettings() {
  $('lengthRow').hidden = $('rangeMode').value !== 'length';
  $('endRow').hidden = $('rangeMode').value !== 'end';
  $('customHidePanel').hidden = !$('customHideEnabled').checked;
  for (const id of settingIds) $(id).disabled = !!running;
  $('maxHeight').disabled ||= $('lengthRow').hidden;
  $('endOffset').disabled ||= $('endRow').hidden;
  $('customHideSelectors').disabled ||= !$('customHideEnabled').checked;
  $('checkSelectors').disabled ||= !$('customHideEnabled').checked || !scan;
  try {
    const options = readOptions(true);
    bindText($('rangeHint'), 'rangeHint', { start: options.startOffset.toLocaleString(), end: captureEnd(options).toLocaleString() });
    $('rangeHint').classList.remove('error-text');
  } catch (error) {
    bindText($('rangeHint'), errorMessage(error));
    $('rangeHint').classList.add('error-text');
  }
}
for (const id of settingIds.filter(id => id !== 'checkSelectors')) $(id).addEventListener('input', updateSettings);
$('customHideSelectors').addEventListener('input', () => { bindText($('selectorStatus'), ''); });
async function request(command, args = {}) {
  const response = await chrome.runtime.sendMessage({ destination: 'background', command, ...args });
  if (!response?.ok) throw new Error(response?.error || '扩展未响应，请重新打开。');
  return response.data;
}
function notice(text, error = false) { bindText($('notice'), text); $('notice').classList.toggle('error', error); }
function updateDimensions() {
  const target = scan?.targets.find(item => item.id === $('target').value);
  bindText($('dimensions'), target ? m('dimensions', { width: target.width, height: target.height, visible: target.viewportHeight }) : '—');
  bindText($('regionSummary'), scan?.regionCount ? m('regionsFound', { count: scan.regionCount }) : m('noRegions'));
}
function renderTargets(selected = $('target').value) {
  if (!scan) return;
  $('target').replaceChildren(...scan.targets.map(item => {
    const option = document.createElement('option');
    option.value = item.id;
    const label = regionMessage(item);
    option.textContent = `${t(item.id === scan.recommended ? m('recommended', { label }) : label)} (${item.width} × ${item.height})`;
    return option;
  }));
  $('target').value = selected || scan.recommended;
}
function setBusy(job) {
  running = job?.status === 'running' ? job : null;
  for (const id of ['rescan', 'target', 'highlight', 'pick']) $(id).disabled = !!running;
  for (const id of ['fromCurrent', 'previewStart', 'previewEnd', 'rangePick']) $(id).disabled = !!running || !scan;
  updateSettings();
  $('start').disabled = !!running || !scan;
  $('cancel').hidden = !running;
  if (running) notice(m('capturing', { count: job.frames }));
}
async function refresh({ quiet = false } = {}) {
  if (scanning) return;
  scanning = true;
  if (!quiet) { $('start').disabled = true; $('rescan').disabled = true; }
  try {
    const job = await request('status');
    if (job?.status === 'running') { setBusy(job); return; }
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const key = `customHide:${siteKey(tab.url)}`;
    if (loadedSiteKey !== key) {
      const stored = (await chrome.storage.local.get(key))[key];
      $('customHideEnabled').checked = stored?.customHideEnabled === true;
      $('customHideSelectors').value = stored?.customHideSelectors || '';
      bindText($('selectorStatus'), '');
      loadedSiteKey = key;
    }
    const next = await request('scan', { tabId: tab.id });
    const rangeSel = (await chrome.storage.session.get('rangeSelection')).rangeSelection;
    const nextSignature = JSON.stringify([next.pageId, next.title, next.targets, next.selectedTargetId, rangeSel?.updatedAt || 0]);
    if (quiet && nextSignature === signature) return;
    signature = nextSignature;
    scan = next;
    // Page titles and element descriptions belong to the website, not the UI.
    bindText($('pageTitle'), '{title}', { title: scan.title || m('currentPage') });
    const manualId = manualSelection?.pageId === scan.pageId && scan.targets.some(item => item.id === manualSelection.targetId) ? manualSelection.targetId : null;
    renderTargets(manualId || scan.selectedTargetId || scan.recommended);
    if (rangeSel?.tabId === tab.id && rangeSel.pageId === scan.pageId && rangeSel.updatedAt !== lastRangeAt) {
      lastRangeAt = rangeSel.updatedAt;
      if (rangeSel.targetId === $('target').value) {
        if (rangeSel.startValue != null) $('startOffset').value = rangeSel.startValue;
        if (rangeSel.endValue != null) { $('rangeMode').value = 'end'; $('endOffset').value = rangeSel.endValue; }
      }
    }
    setBusy(null);
    updateDimensions();
    if (!quiet) notice(scan.iframeCount ? m('iframeNotice', { count: scan.targets.length }) : m('notice'));
  } catch (error) {
    if (quiet) return;
    scan = null;
    $('target').disabled = true;
    $('highlight').disabled = true;
    $('pick').disabled = true;
    notice(errorMessage(error), true);
  } finally { scanning = false; $('rescan').disabled = !!running; }
}
$('target').addEventListener('change', async () => {
  bindText($('selectorStatus'), '');
  const targetId = $('target').value;
  manualSelection = { pageId: scan.pageId, targetId };
  updateDimensions();
  try {
    await request('selectTarget', { tabId: tab.id, pageId: scan.pageId, targetId });
    await request('highlight', { tabId: tab.id, targetId });
  } catch (error) { notice(errorMessage(error), true); }
});
$('rescan').addEventListener('click', () => refresh());
$('pick').addEventListener('click', async () => {
  try { await request('pick', { tabId: tab.id }); window.close(); }
  catch (error) { notice(errorMessage(error), true); }
});
$('fromCurrent').addEventListener('click', async () => {
  try {
    const target = await request('currentPosition', { tabId: tab.id, pageId: scan.pageId, targetId: $('target').value });
    const value = Math.max(0, Math.round(target.currentScrollTop || 0));
    $('startOffset').value = value;
    updateSettings();
    notice(m('currentFilled', { value: value.toLocaleString() }));
  } catch (error) { notice(errorMessage(error), true); }
});
async function previewAt(id) {
  try {
    const value = Number($(id).value) || 0;
    await request('previewPosition', { tabId: tab.id, targetId: $('target').value, top: value });
    notice(m('previewing', { value: value.toLocaleString() }));
  } catch (error) { notice(errorMessage(error), true); }
}
$('previewStart').addEventListener('click', () => previewAt('startOffset'));
$('previewEnd').addEventListener('click', () => previewAt('endOffset'));
$('rangePick').addEventListener('click', async () => {
  try { await request('rangePick', { tabId: tab.id, targetId: $('target').value }); window.close(); }
  catch (error) { notice(errorMessage(error), true); }
});
$('highlight').addEventListener('click', async () => {
  try { await request('highlight', { tabId: tab.id, targetId: $('target').value }); }
  catch (error) { notice(errorMessage(error), true); }
});
$('checkSelectors').addEventListener('click', async () => {
  try {
    const options = readOptions();
    const result = await request('checkSelectors', { tabId: tab.id, targetId: $('target').value, options });
    bindText($('selectorStatus'), 'matched', { count: result.matched });
    $('selectorStatus').classList.remove('error-text');
  } catch (error) {
    bindText($('selectorStatus'), errorMessage(error));
    $('selectorStatus').classList.add('error-text');
  }
});
$('start').addEventListener('click', async () => {
  $('start').disabled = true;
  try {
    const options = readOptions();
    if (options.customHideEnabled) for (const rule of options.customHideSelectors.split(/\r?\n/).map(line => line.trim()).filter(Boolean)) {
      try { document.createDocumentFragment().querySelector(rule); } catch { throw new Error(`CSS 选择器语法无效：${rule}`); }
    }
    const job = await request('start', { tabId: tab.id, targetId: $('target').value, options });
    const { customHideEnabled, customHideSelectors, ...shared } = options;
    // Preserve the other mode's typed value when switching between length/end.
    await chrome.storage.local.set({ options: { ...shared, maxHeight: Number($('maxHeight').value) || 30000, endOffset: Number($('endOffset').value) || 30000 },
      [loadedSiteKey]: { customHideEnabled, customHideSelectors } });
    setBusy(job);
    window.close();
  } catch (error) { notice(errorMessage(error), true); $('start').disabled = !scan; }
});
$('cancel').addEventListener('click', async () => {
  try { await request('cancel', { jobId: running.id }); setBusy(null); await refresh(); notice(m('cancelledRestored')); }
  catch (error) { notice(errorMessage(error), true); }
});
const saved = (await chrome.storage.local.get('options')).options;
if (saved) for (const [id, value] of Object.entries(saved)) {
  if (!$(id) || ['customHideEnabled', 'customHideSelectors'].includes(id)) continue;
  if ($(id).type === 'checkbox') $(id).checked = value; else $(id).value = value;
}
updateSettings();
onLanguageChange(() => { renderTargets(); updateDimensions(); updateSettings(); });
await refresh();
polling = setInterval(async () => {
  if (!running) { await refresh({ quiet: true }); return; }
  try {
    const job = await request('status');
    if (job?.status === 'running') setBusy(job);
    else { setBusy(null); await refresh(); notice(job?.error ? errorMessage(job.error) : m('finishedNotice'), job?.status === 'error'); }
  } catch { clearInterval(polling); }
}, 1000);
