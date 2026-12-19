(() => {
  const AGENT_VERSION = '1.6.0';
  if (window.__scrollShotAgent?.version === AGENT_VERSION) return;
  window.__scrollShotAgent?.dispose?.();
  const i18n = globalThis.__scrollshotI18n;
  const browserLanguages = [chrome.i18n?.getUILanguage?.(), ...(navigator.languages || []), navigator.language].filter(Boolean);
  let language = i18n.resolveLanguage('auto', browserLanguages);
  const languageReady = chrome.storage.local.get('displayLanguage').then(saved => { language = i18n.resolveLanguage(saved.displayLanguage || 'auto', browserLanguages); });
  const languageChanged = (changes, area) => {
    if (area === 'local' && changes.displayLanguage) {
      language = i18n.resolveLanguage(changes.displayLanguage.newValue || 'auto', browserLanguages);
      paintPicker();
      paintRangeBar();
    }
  };
  chrome.storage.onChanged.addListener(languageChanged);
  let targets = new Map();
  const targetIds = new WeakMap();
  const manualTargets = new Set();
  const pageId = crypto.randomUUID();
  let nextTargetId = 1;
  let session = null;
  let picker = null;
  let rangePicker = null;
  let previewState = null;
  let highlightTimer;
  let clearHighlight = () => {};
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  function elements() {
    const all = [];
    const roots = [document];
    for (let index = 0; index < roots.length; index++) {
      for (const el of roots[index].querySelectorAll('*')) {
        all.push(el);
        if (el.shadowRoot) roots.push(el.shadowRoot);
      }
    }
    return { all, roots };
  }
  function parent(el) { return el.parentElement || el.getRootNode()?.host || null; }
  function visibleRect(el) {
    const r = el.getBoundingClientRect();
    let left = Math.max(0, r.left + el.clientLeft);
    let top = Math.max(0, r.top + el.clientTop);
    let right = Math.min(innerWidth, r.left + el.clientLeft + el.clientWidth);
    let bottom = Math.min(innerHeight, r.top + el.clientTop + el.clientHeight);
    for (let p = parent(el); p && p !== document.documentElement; p = parent(p)) {
      const style = getComputedStyle(p);
      // display:contents has no clipping box. When html's overflow is visible,
      // the browser propagates body's overflow to the viewport instead of using
      // body's own (possibly zero-height) box as a clip for an absolute app shell.
      if (style.display === 'contents') continue;
      if (p === document.body && style.contain === 'none') {
        const html = getComputedStyle(document.documentElement);
        if (html.overflowX === 'visible' && html.overflowY === 'visible') continue;
      }
      const pr = p.getBoundingClientRect();
      if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
        top = Math.max(top, pr.top + p.clientTop);
        bottom = Math.min(bottom, pr.top + p.clientTop + p.clientHeight);
      }
      if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) {
        left = Math.max(left, pr.left + p.clientLeft);
        right = Math.min(right, pr.left + p.clientLeft + p.clientWidth);
      }
    }
    return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  }
  function description(el) {
    return [el.tagName.toLowerCase(), el.id ? `#${el.id}` : '',
      el.getAttribute('aria-label') || el.getAttribute('role') || ''].filter(Boolean).join(' ').slice(0, 90);
  }
  function ancestorOf(ancestor, el) {
    for (let p = el; p; p = parent(p)) if (p === ancestor) return true;
    return false;
  }
  function idFor(el) {
    if (el === (document.scrollingElement || document.documentElement)) return 'document';
    if (!targetIds.has(el)) targetIds.set(el, `region-${nextTargetId++}`);
    return targetIds.get(el);
  }
  function regionInfo(el, manual = false) {
    const root = document.scrollingElement || document.documentElement;
    if (el === root) {
      const height = document.documentElement.clientHeight;
      const scrollable = root.scrollHeight > height + 3;
      return { id: 'document', label: scrollable ? '整个网页' : '整个网页（当前视口）',
        kind: 'document', width: document.documentElement.clientWidth, height: root.scrollHeight,
        viewportHeight: height, currentScrollTop: root.scrollTop, scrollable, score: innerWidth * innerHeight * (scrollable ? 0.9 : 0.04) };
    }
    if (!el?.isConnected || el.scrollHeight <= el.clientHeight + 3 ||
        el.clientHeight < (manual ? 24 : 60) || el.clientWidth < (manual ? 40 : 80)) return null;
    const style = getComputedStyle(el);
    // Custom scrollbar components often use overflow:hidden and drive scrollTop
    // themselves. They are still valid programmatically scrollable containers.
    if (!/^(auto|scroll|overlay|hidden)$/.test(style.overflowY) ||
        style.visibility !== 'visible' || style.display === 'none') return null;
    // A clipped label/message bubble can overflow by a few pixels without being
    // a useful custom scroll pane. Do not prefer it over its chat ancestor.
    if (style.overflowY === 'hidden' && el.scrollHeight - el.clientHeight < Math.max(80, el.clientHeight * 0.2)) return null;
    const rect = visibleRect(el);
    if (rect.width < (manual ? 30 : 80) || rect.height < (manual ? 20 : 60)) return null;
    let navigation = false;
    for (let p = el; p; p = parent(p)) {
      if (p.matches('main,[role="main"],[role="log"]')) break;
      if (p.matches('aside,nav,[role="navigation"],[role="complementary"]')) { navigation = true; break; }
    }
    const main = !navigation && (el.matches('main,[role="main"],[role="log"]') || rect.width >= innerWidth * 0.46);
    const side = navigation || (!main && rect.x < innerWidth * 0.27 && rect.width < innerWidth * 0.36);
    const kind = main ? 'main' : side ? 'sidebar' : 'region';
    const name = main ? '主内容区' : side ? '侧边栏' : '内部滚动区';
    const score = rect.width * rect.height * (main ? 1.35 : 1.05) *
      (1 + Math.min(0.2, Math.log2(el.scrollHeight / el.clientHeight) * 0.025));
    return { id: idFor(el), label: `${name} · ${description(el)}`, detail: description(el), kind, width: el.clientWidth,
      height: el.scrollHeight, viewportHeight: el.clientHeight, currentScrollTop: el.scrollTop, scrollable: true,
      clipped: rect.height < el.clientHeight - 1 || rect.width < el.clientWidth - 1,
      custom: style.overflowY === 'hidden', score };
  }
  function scan() {
    if (session) throw new Error('页面正在截图。');
    clearHighlight();
    targets = new Map([['document', document.scrollingElement || document.documentElement]]);
    const root = targets.get('document');
    const list = [regionInfo(root)];
    const { all } = elements();
    for (const el of manualTargets) if (!el.isConnected) manualTargets.delete(el);
    for (const el of all) {
      if (el === root) continue;
      const info = regionInfo(el, manualTargets.has(el));
      if (!info) continue;
      targets.set(info.id, el);
      list.push(info);
    }
    list.sort((a, b) => b.score - a.score);
    return { title: document.title, url: location.href, pageId, recommended: list[0].id,
      regionCount: list.length - 1, targets: list, iframeCount: document.querySelectorAll('iframe').length };
  }
  function endPicker() {
    if (!picker) return;
    const old = picker;
    picker = null;
    old.host.remove();
    clearTimeout(old.timer);
    removeEventListener('pointermove', pickerMove, true);
    removeEventListener('click', pickerClick, true);
    removeEventListener('keydown', pickerKey, true);
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup']) removeEventListener(type, pickerBlock, true);
  }
  function pickerBlock(event) { event.preventDefault(); event.stopImmediatePropagation(); }
  function paintPicker() {
    if (!picker) return;
    const el = picker.candidates[picker.index];
    const info = regionInfo(el, true);
    if (!info) return;
    const rect = info.id === 'document' ? { x: 0, y: 0, width: innerWidth, height: innerHeight } : visibleRect(el);
    Object.assign(picker.box.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    picker.label.textContent = i18n.translate(language, 'picker', { label: i18n.regionMessage(info), width: info.width, height: info.height });
  }
  function pickerMove(event) {
    if (!picker) return;
    const candidates = [];
    for (const el of event.composedPath()) {
      if (el instanceof Element && regionInfo(el, true) && !candidates.includes(el)) candidates.push(el);
    }
    const root = document.scrollingElement || document.documentElement;
    if (!candidates.includes(root)) candidates.push(root);
    if (candidates.length === picker.candidates.length && candidates.every((el, index) => el === picker.candidates[index])) return;
    picker.candidates = candidates;
    picker.index = 0;
    paintPicker();
  }
  function pickerKey(event) {
    if (event.key === 'Escape') { pickerBlock(event); endPicker(); }
    else if (event.key === 'Tab' && picker) {
      pickerBlock(event);
      picker.index = (picker.index + (event.shiftKey ? picker.candidates.length - 1 : 1)) % picker.candidates.length;
      paintPicker();
    }
  }
  function showToast(text) {
    const toast = document.createElement('div');
    toast.textContent = text;
    toast.setAttribute('data-scrollshot-ui', 'toast');
    toast.style.cssText = 'all:initial;position:fixed;z-index:2147483647;top:16px;left:50%;transform:translateX(-50%);padding:14px 20px;border-radius:10px;background:#167e70;color:white;font:14px system-ui;pointer-events:none';
    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), 2400);
  }
  async function pickerClick(event) {
    if (!picker || event.button !== 0) return;
    pickerBlock(event);
    const el = picker.candidates[picker.index];
    const info = regionInfo(el, true);
    if (!info) return;
    targets.set(info.id, el);
    manualTargets.add(el);
    endPicker();
    try {
      const reply = await chrome.runtime.sendMessage({ destination: 'background', command: 'picked', pageId, targetId: info.id });
      if (!reply?.ok) throw new Error(reply?.error || '选择失败，请重新打开扩展。');
      showToast(i18n.translate(language, 'picked', { label: i18n.regionMessage(info) }));
    } catch { /* Extension reloaded or popup blocked; picking does not change the webpage. */ }
  }
  function beginPicker() {
    if (session) throw new Error('请先完成或取消正在进行的截图。');
    endPicker();
    endRangePicker();
    const info = scan();
    const host = document.createElement('div');
    host.setAttribute('data-scrollshot-ui', 'picker');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    const shadow = host.attachShadow({ mode: 'closed' });
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;box-sizing:border-box;border:3px solid #17a98e;background:#17a98e14;box-shadow:0 0 0 99999px #0002;pointer-events:none';
    const label = document.createElement('div');
    label.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);max-width:90vw;box-sizing:border-box;padding:12px 18px;border-radius:10px;background:#123e35;color:white;font:13px/1.6 system-ui;pointer-events:none';
    shadow.append(box, label);
    document.documentElement.appendChild(host);
    picker = { host, box, label, candidates: [resolveTarget(info.recommended)], index: 0, timer: setTimeout(endPicker, 120000) };
    addEventListener('pointermove', pickerMove, true);
    addEventListener('click', pickerClick, true);
    addEventListener('keydown', pickerKey, true);
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup']) addEventListener(type, pickerBlock, true);
    paintPicker();
    return { pageId };
  }
  function clearPreview(restorePositions = true) {
    if (!previewState) return;
    const saved = previewState;
    previewState = null;
    clearTimeout(saved.timer);
    saved.marker.remove();
    if (restorePositions && !session) {
      for (const item of saved.positions) { item.el.scrollTop = item.top; item.el.scrollLeft = item.left; }
    }
  }
  // Lightweight position preview from the popup: jump to a range offset, draw a
  // line at the top of the visible area for a few seconds, then restore.
  function previewPosition(targetId, top) {
    if (session) throw new Error('页面正在截图。');
    clearPreview(true);
    const el = resolveTarget(targetId);
    const positions = [];
    const seen = new Set();
    for (let p = el; p; p = parent(p)) if (!seen.has(p)) { positions.push({ el: p, top: p.scrollTop, left: p.scrollLeft }); seen.add(p); }
    const root = document.scrollingElement;
    if (root && !seen.has(root)) positions.push({ el: root, top: root.scrollTop, left: root.scrollLeft });
    el.scrollTop = Math.max(0, Number(top) || 0);
    const rect = targetId === 'document' ? { x: 0, y: 0, width: innerWidth, height: innerHeight } : visibleRect(el);
    const marker = document.createElement('div');
    marker.setAttribute('data-scrollshot-ui', 'preview');
    marker.style.cssText = `all:initial;position:fixed;z-index:2147483647;left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;height:4px;background:#ff5252;box-shadow:0 0 0 1px #fff8;pointer-events:none`;
    document.documentElement.appendChild(marker);
    previewState = { marker, positions, timer: setTimeout(() => clearPreview(true), 3000) };
    return { top: el.scrollTop };
  }
  function endRangePicker() {
    if (!rangePicker) return;
    const old = rangePicker;
    rangePicker = null;
    old.host.remove();
    clearTimeout(old.timer);
    if (old.frame) cancelAnimationFrame(old.frame);
    removeEventListener('scroll', rangeBarScroll, true);
    removeEventListener('click', rangeBarClick, true);
    removeEventListener('keydown', rangeBarKey, true);
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup']) removeEventListener(type, rangeBarBlock, true);
  }
  function rangeBarBlock(event) {
    // The bar lives in a closed shadow root: composedPath() seen from outside
    // exposes only the host element, never the bar/buttons inside it. Match
    // the host instead of looking for the bar's own dataset marker.
    if (rangePicker && event.composedPath().includes(rangePicker.host)) return;
    pickerBlock(event);
  }
  function paintRangeBar() {
    if (!rangePicker) return;
    const { el, targetId } = rangePicker;
    if (!el.isConnected) { endRangePicker(); return; }
    const total = Math.max(1, el.scrollHeight);
    const current = el.scrollTop;
    const markerValue = rangePicker.marker ?? current;
    rangePicker.readout.textContent = i18n.translate(language, 'rangeCurrent',
      { current: Math.round(current).toLocaleString(), total: Math.round(total).toLocaleString(), percent: Math.round(current / total * 100) });
    rangePicker.markerLabel.textContent = i18n.translate(language, 'rangeMarker', { value: Math.round(markerValue).toLocaleString() });
    rangePicker.fill.style.width = `${Math.min(100, current / total * 100)}%`;
    rangePicker.markerDot.style.left = `${Math.min(100, markerValue / total * 100)}%`;
    const rect = targetId === 'document' ? { x: 0, y: 0, width: innerWidth, height: innerHeight } : visibleRect(el);
    const line = rangePicker.line;
    if (rangePicker.marker === null) {
      line.style.display = 'none';
    } else {
      const y = rect.y + (rangePicker.marker - current);
      line.style.display = 'block';
      line.style.left = `${rect.x}px`;
      line.style.top = `${y}px`;
      line.style.width = `${rect.width}px`;
      line.style.opacity = y >= rect.y && y < rect.y + rect.height ? '1' : '0.25';
    }
  }
  function rangeBarScroll() {
    if (!rangePicker || rangePicker.frame) return;
    rangePicker.frame = requestAnimationFrame(() => {
      if (!rangePicker) return;
      rangePicker.frame = null;
      paintRangeBar();
    });
  }
  function rangeBarClick(event) {
    if (!rangePicker || event.button !== 0) return;
    if (event.composedPath().includes(rangePicker.host)) return;
    pickerBlock(event);
    const { el, targetId } = rangePicker;
    const rect = targetId === 'document' ? { x: 0, y: 0, width: innerWidth, height: innerHeight } : visibleRect(el);
    rangePicker.marker = Math.min(el.scrollHeight, Math.max(0, el.scrollTop + event.clientY - rect.y));
    paintRangeBar();
  }
  function finishRange() {
    if (!rangePicker) return;
    endRangePicker();
    chrome.runtime.sendMessage({ destination: 'background', command: 'rangeFinished' }).catch(() => {});
  }
  function rangeBarKey(event) {
    if (!rangePicker) return;
    if (event.key === 'Escape') { pickerBlock(event); endRangePicker(); return; }
    if (event.target?.closest?.('input,textarea,select,[contenteditable]')) return;
    if (event.key === 'Enter') finishRange();
    else if (event.key === 's' || event.key === 'S') assignRange('start');
    else if (event.key === 'e' || event.key === 'E') assignRange('end');
  }
  async function assignRange(kind) {
    if (!rangePicker) return;
    const value = Math.round(rangePicker.marker ?? rangePicker.el.scrollTop);
    try {
      await chrome.runtime.sendMessage({ destination: 'background', command: 'rangePicked', pageId, targetId: rangePicker.targetId, kind, value });
    } catch { /* popup can be reopened manually; values persist in session storage */ }
    paintRangeBar();
  }
  // Floating range bar: scroll freely, optionally click a line to mark it, then
  // assign the marker (or the viewport top) as the capture start/end.
  function beginRangePicker(targetId) {
    if (session) throw new Error('页面正在截图。');
    endPicker();
    endRangePicker();
    clearPreview(true);
    const el = resolveTarget(targetId);
    const host = document.createElement('div');
    host.setAttribute('data-scrollshot-ui', 'range-picker');
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none';
    const shadow = host.attachShadow({ mode: 'closed' });
    const bar = document.createElement('div');
    bar.dataset.scrollshotRangeBar = '1';
    bar.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);width:min(560px,92vw);box-sizing:border-box;padding:12px 16px;border-radius:12px;background:#123e35;color:white;font:13px/1.6 system-ui;pointer-events:auto;box-shadow:0 8px 30px #0005';
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:600;margin-bottom:4px';
    const readout = document.createElement('div');
    const markerLabel = document.createElement('div');
    markerLabel.style.cssText = 'opacity:.85;font-size:12px';
    const track = document.createElement('div');
    track.style.cssText = 'position:relative;height:6px;border-radius:3px;background:#ffffff33;margin:10px 0 4px';
    const fill = document.createElement('div');
    fill.style.cssText = 'position:absolute;left:0;top:0;bottom:0;width:0;background:#17a98e;border-radius:3px';
    const markerDot = document.createElement('div');
    markerDot.style.cssText = 'position:absolute;top:50%;width:12px;height:12px;border-radius:50%;background:#ff5252;transform:translate(-50%,-50%);border:2px solid white';
    track.append(fill, markerDot);
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;margin-top:10px;flex-wrap:wrap';
    const makeButton = () => {
      const button = document.createElement('button');
      button.type = 'button';
      button.style.cssText = 'border:1px solid #ffffff55;background:#ffffff14;color:white;border-radius:7px;padding:6px 12px;font:12px system-ui;cursor:pointer';
      return button;
    };
    const startBtn = makeButton();
    startBtn.dataset.scrollshotRangeAction = 'start';
    const endBtn = makeButton();
    endBtn.dataset.scrollshotRangeAction = 'end';
    const doneBtn = makeButton();
    doneBtn.dataset.scrollshotRangeAction = 'done';
    row.append(startBtn, endBtn, doneBtn);
    bar.append(title, readout, markerLabel, track, row);
    const line = document.createElement('div');
    line.style.cssText = 'position:fixed;height:3px;background:#ff5252;pointer-events:none;display:none';
    shadow.append(bar, line);
    document.documentElement.appendChild(host);
    rangePicker = { host, el, targetId, readout, markerLabel, fill, markerDot, line, marker: null, frame: null,
      timer: setTimeout(endRangePicker, 120000) };
    const paintLabels = () => {
      title.textContent = i18n.translate(language, 'rangeBarTitle');
      startBtn.textContent = `${i18n.translate(language, 'setAsStart')} (S)`;
      endBtn.textContent = `${i18n.translate(language, 'setAsEnd')} (E)`;
      doneBtn.textContent = `${i18n.translate(language, 'rangeFinish')} (Enter)`;
    };
    rangePicker.paintLabels = paintLabels;
    paintLabels();
    startBtn.addEventListener('click', () => assignRange('start'));
    endBtn.addEventListener('click', () => assignRange('end'));
    doneBtn.addEventListener('click', finishRange);
    addEventListener('scroll', rangeBarScroll, true);
    addEventListener('click', rangeBarClick, true);
    addEventListener('keydown', rangeBarKey, true);
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup']) addEventListener(type, rangeBarBlock, true);
    paintRangeBar();
    return { pageId };
  }
  function resolveTarget(id) {
    const el = targets.get(id);
    if (!el?.isConnected) throw new Error('滚动区域已失效，请重新识别页面。');
    return el;
  }
  function changeStyle(el, property, value, undo) {
    const original = el.style.getPropertyValue(property);
    const priority = el.style.getPropertyPriority(property);
    el.style.setProperty(property, value, 'important');
    undo.push(() => { if (original) el.style.setProperty(property, original, priority); else el.style.removeProperty(property); });
  }
  function lockGeometry(el) {
    const r = el.getBoundingClientRect();
    if (Math.abs(r.width - el.offsetWidth) > 2 || Math.abs(r.height - el.offsetHeight) > 2) {
      throw new Error('此滚动区域使用了缩放或旋转变换，暂不支持，请选择整个网页。');
    }
    const computed = getComputedStyle(el);
    // Save resolved values before writing any style: getComputedStyle is live.
    const overflow = computed.overflowY;
    const scrollbar = computed.scrollbarWidth;
    const gutter = computed.scrollbarGutter;
    const properties = {
      'box-sizing': 'border-box', width: `${r.width}px`, 'min-width': `${r.width}px`, 'max-width': `${r.width}px`,
      height: `${r.height}px`, 'min-height': `${r.height}px`, 'max-height': `${r.height}px`,
      'flex-grow': '0', 'flex-shrink': '0', 'flex-basis': 'auto', resize: 'none',
      'scrollbar-width': scrollbar, 'scrollbar-gutter': gutter
    };
    // Keep hidden-overflow custom scrollers as they are. Native auto scrollers
    // reserve the same gutter through hover, lazy loading and scroll events.
    if (overflow === 'auto' || overflow === 'scroll') properties['overflow-y'] = 'scroll';
    for (const [property, value] of Object.entries(properties)) changeStyle(el, property, value, session.undo);
  }
  function lockAncestorScrollbars(el) {
    for (let p = parent(el); p && p !== document.body && p !== document.documentElement; p = parent(p)) {
      const s = getComputedStyle(p);
      if (!/(auto|scroll|hidden|clip)/.test(`${s.overflowX} ${s.overflowY}`)) continue;
      const values = { 'overflow-x': s.overflowX, 'overflow-y': s.overflowY,
        'scrollbar-width': s.scrollbarWidth, 'scrollbar-gutter': s.scrollbarGutter };
      for (const [key, value] of Object.entries(values)) changeStyle(p, key, value, session.undo);
    }
  }
  async function fitGeometry(el) {
    for (let attempt = 0; attempt < 5; attempt++) {
      await wait(60);
      if (!session) throw new Error('截图已取消。');
      const crop = visibleRect(el);
      const missingWidth = Math.max(0, el.clientWidth - crop.width);
      const missingHeight = Math.max(0, el.clientHeight - crop.height);
      if (missingWidth <= 1 && missingHeight <= 1) return;
      if (crop.width < 40 || crop.height < 40) throw new Error('滚动区域的可见空间不足，请先展开侧栏或关闭遮挡面板。');
      session.geometryRevision++;
      const r = el.getBoundingClientRect();
      for (const [axis, size, missing] of [['width', r.width, missingWidth], ['height', r.height, missingHeight]]) {
        if (missing <= 1) continue;
        const value = `${Math.max(1, size - missing)}px`;
        for (const property of [axis, `min-${axis}`, `max-${axis}`]) changeStyle(el, property, value, session.undo);
      }
      // nearest avoids moving a sticky side pane through a long document merely
      // to centre it. After fitting, reveal any clipped leading edge as well.
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
  }
  function touch() {
    if (!session) return;
    clearTimeout(session.lease);
    session.lease = setTimeout(() => restore(), 20000);
  }
  function restore(jobId) {
    if (!session || (jobId && session.id !== jobId)) return;
    const saved = session;
    session = null;
    clearTimeout(saved.lease);
    saved.cleanup?.restore();
    // Fitting can temporarily shrink an ancestor's scroll range. Restore box
    // styles before positions so original offsets are not clamped to that range.
    for (const undo of saved.undo.reverse()) { try { undo(); } catch { /* detached node */ } }
    const positionUndo = [];
    for (const item of saved.positions) {
      changeStyle(item.el, 'scroll-behavior', 'auto', positionUndo);
      changeStyle(item.el, 'scroll-snap-type', 'none', positionUndo);
      changeStyle(item.el, 'overflow-anchor', 'none', positionUndo);
    }
    for (const item of saved.positions) { item.el.scrollLeft = item.left; item.el.scrollTop = item.top; }
    for (const undo of positionUndo.reverse()) undo();
    for (const style of saved.styles) style.remove();
    removeEventListener('wheel', blockInput, true);
    removeEventListener('touchmove', blockInput, true);
    removeEventListener('keydown', blockKeys, true);
  }
  function blockInput(event) { if (event.cancelable) event.preventDefault(); }
  function blockKeys(event) {
    // Capture shortcuts (session only): Ctrl+Shift+Y pause/resume, Ctrl+Shift+E end & save.
    if (session && event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey) {
      const code = event.code || '';
      const key = (event.key || '').toLowerCase();
      if (code === 'KeyY' || key === 'y') {
        pickerBlock(event);
        chrome.runtime.sendMessage({ destination: 'background', command: 'togglePause', jobId: session.id })
          .then(reply => { if (reply?.ok) showToast(i18n.translate(language, reply.data?.paused ? 'paused' : 'resumed')); })
          .catch(() => {});
        return;
      }
      if (code === 'KeyE' || key === 'e') {
        pickerBlock(event);
        chrome.runtime.sendMessage({ destination: 'background', command: 'finishPartial', jobId: session.id }).catch(() => {});
        return;
      }
    }
    if (event.key === 'Escape') {
      const id = session?.id;
      restore();
      chrome.runtime.sendMessage({ destination: 'background', command: 'escape', jobId: id }).catch(() => {});
    } else if ([' ', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) blockInput(event);
  }
  function measure() {
    if (!session) throw new Error('截图已停止或页面已刷新，请重新开始。');
    touch();
    session.cleanup?.refresh();
    const el = session.el;
    if (!el.isConnected) throw new Error('滚动区域已从网页中移除。');
    if (innerWidth !== session.viewport.width || innerHeight !== session.viewport.height || devicePixelRatio !== session.viewport.dpr) {
      throw new Error('浏览器视口尺寸或缩放发生变化，请保持窗口尺寸和网页缩放不变后重试。');
    }
    if (Math.abs((visualViewport?.scale || 1) - 1) > 0.01) throw new Error('请退出触摸缩放后重试。');
    const isDoc = session.targetId === 'document';
    const crop = isDoc ? { x: 0, y: 0, width: document.documentElement.clientWidth,
      height: document.documentElement.clientHeight } : visibleRect(el);
    if (!isDoc) {
      const r = el.getBoundingClientRect();
      if (Math.abs(r.width - el.offsetWidth) > 2 || Math.abs(r.height - el.offsetHeight) > 2) {
        throw new Error('此滚动区域使用了缩放或旋转变换，暂不支持，请选择整个网页。');
      }
      if (crop.height < el.clientHeight - 1 || crop.width < el.clientWidth - 1) {
        throw new Error(`滚动区域仍未完整显示（可见 ${Math.round(crop.width)} × ${Math.round(crop.height)}，容器 ${el.clientWidth} × ${el.clientHeight} px）。已尝试自动适配，请展开侧栏或关闭遮挡面板后重试。`);
      }
    }
    if (crop.width < 1 || crop.height < 1) throw new Error('滚动区域不可见。');
    return { top: el.scrollTop, totalHeight: Math.max(el.scrollHeight, crop.height), crop,
      scrollViewportHeight: el.clientHeight, maxScrollTop: Math.max(0, el.scrollHeight - el.clientHeight),
      cleanedControls: session.cleanup?.count || 0,
      customHiddenControls: session.cleanup?.customCount || 0, geometryRevision: session.geometryRevision,
      viewportWidth: innerWidth, viewportHeight: innerHeight, dpr: devicePixelRatio,
      horizontalOverflow: el.scrollWidth > el.clientWidth + 2 };
  }
  async function settle() {
    await wait(session.options.delay);
    if (!session) throw new Error('截图已取消。');
    // Parent scrollbars and sticky layouts can change only after scrolling.
    // Fit again before each exposure, while no screenshot is being taken.
    if (session.targetId !== 'document') await fitGeometry(session.el);
    // Images that entered the viewport get a bounded opportunity to decode.
    const bounds = measure().crop;
    const images = elements().all.filter(el => el.tagName === 'IMG' && !el.complete && (() => {
      const r = el.getBoundingClientRect();
      return r.bottom > bounds.y && r.top < bounds.y + bounds.height;
    })()).slice(0, 40);
    if (images.length) await Promise.race([Promise.all(images.map(img => img.decode().catch(() => {}))), wait(1500)]);
    await wait(60);
    if (!session) throw new Error('截图已取消。');
  }
  async function prepare(message) {
    restore();
    endPicker();
    endRangePicker();
    clearPreview(false);
    clearHighlight();
    const el = resolveTarget(message.targetId);
    const positions = [];
    const seen = new Set();
    for (let p = el; p; p = parent(p)) {
      if (!seen.has(p)) { positions.push({ el: p, top: p.scrollTop, left: p.scrollLeft }); seen.add(p); }
    }
    const root = document.scrollingElement;
    if (root && !seen.has(root)) positions.push({ el: root, top: root.scrollTop, left: root.scrollLeft });
    session = { id: message.jobId, targetId: message.targetId, el, options: message.options,
      positions, undo: [], styles: [], lease: null, cleanup: null,
      geometryRevision: 0, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio } };
    touch();
    try {
      for (const item of positions) {
        changeStyle(item.el, 'scroll-behavior', 'auto', session.undo);
        changeStyle(item.el, 'scroll-snap-type', 'none', session.undo);
        changeStyle(item.el, 'overflow-anchor', 'none', session.undo);
      }
      const { roots } = elements();
      for (const root of roots) {
        const style = document.createElement('style');
        style.textContent = '* { scroll-behavior: auto !important; scroll-snap-type: none !important; overflow-anchor: none !important; animation-play-state: paused !important; transition: none !important; caret-color: transparent !important; }';
        (root.head || root).appendChild(style);
        session.styles.push(style);
      }
      if (message.targetId !== 'document') {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        lockAncestorScrollbars(el);
        lockGeometry(el);
        await fitGeometry(el);
      }
      el.scrollTop = 0;
      el.scrollLeft = 0;
      if (message.options.hideFloating || message.options.customHideEnabled) {
        if (!globalThis.__scrollshotCreateCleanup) throw new Error('截图清理脚本未加载，请重新加载扩展并刷新网页。');
        const customRules = message.options.customHideEnabled ? globalThis.__scrollshotValidateCustom({
          text: message.options.customHideSelectors, target: el, collect: elements, ancestorOf }).rules : [];
        session.cleanup = globalThis.__scrollshotCreateCleanup({ target: el, collect: elements, parent, ancestorOf,
          hideFloating: message.options.hideFloating, customRules,
          viewport: () => message.targetId === 'document' ? { x: 0, y: 0, width: document.documentElement.clientWidth, height: document.documentElement.clientHeight } : visibleRect(el) });
        session.cleanup.refresh();
      }
      addEventListener('wheel', blockInput, { passive: false, capture: true });
      addEventListener('touchmove', blockInput, { passive: false, capture: true });
      addEventListener('keydown', blockKeys, true);
      await settle();
      return measure();
    } catch (error) { restore(); throw error; }
  }
  async function handle(message) {
    await languageReady;
    if (message.command === 'scan') return scan();
    if (message.command === 'validateCustom') return globalThis.__scrollshotValidateCustom({
      text: message.options.customHideSelectors, target: resolveTarget(message.targetId), collect: elements, ancestorOf });
    if (message.command === 'pick') return beginPicker();
    if (message.command === 'selection') {
      const el = resolveTarget(message.targetId);
      return { pageId, target: regionInfo(el, true) };
    }
    if (message.command === 'previewPosition') return previewPosition(message.targetId, message.top);
    if (message.command === 'rangePick') return beginRangePicker(message.targetId);
    if (message.command === 'highlight') {
      clearHighlight();
      const el = resolveTarget(message.targetId);
      const undo = [];
      changeStyle(el, 'outline', '3px solid #17a98e', undo);
      changeStyle(el, 'outline-offset', '-3px', undo);
      clearHighlight = () => { clearTimeout(highlightTimer); undo.splice(0).reverse().forEach(fn => fn()); };
      highlightTimer = setTimeout(clearHighlight, 1600);
      return {};
    }
    if (message.command === 'prepare') return await prepare(message);
    if (message.command === 'restore') { restore(message.jobId); return {}; }
    if (!session || session.id !== message.jobId) throw new Error('截图会话已结束，请重新开始。');
    if (message.command === 'keepAlive') { touch(); return {}; }
    if (message.command === 'measure') return measure();
    if (message.command === 'stabilize') {
      if (session.targetId !== 'document') await fitGeometry(session.el);
      return measure();
    }
    if (message.command === 'move') {
      touch();
      session.el.scrollTop = Math.max(0, Number(message.top) || 0);
      await settle();
      return measure();
    }
    throw new Error('未知页面操作。');
  }
  const onMessage = (message, sender, reply) => {
    if (message?.destination !== 'scrollshot-agent' || sender.id !== chrome.runtime.id) return;
    handle(message).then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error.message }));
    return true;
  };
  chrome.runtime.onMessage.addListener(onMessage);
  window.__scrollShotAgent = { version: AGENT_VERSION, dispose() {
    restore(); endPicker(); endRangePicker(); clearPreview(false); clearHighlight(); chrome.runtime.onMessage.removeListener(onMessage);
    chrome.storage.onChanged.removeListener(languageChanged);
  } };
})();
