// Runs in the extension's isolated content world before content.js. Keep this
// separate from scroll geometry: cleanup changes visibility, never layout size.
(() => {
  const MESSAGE = 'article,[role="article"],[data-message-author-role],[data-message-id],[data-testid^="conversation-turn-"],.qk-markdown-react,.markdown-body,.msg-user,.msg-assistant';
  const COMPOSER = '[data-chatgpt-composer],[data-composer-body],[data-testid="composer"],#composer-background,form[data-type="unified-composer"]';
  const EDITOR = 'textarea,[contenteditable="true"],[role="textbox"],#prompt-textarea';
  const NAVIGATION = /^(?:(?:scroll|jump|go|back)\s+(?:(?:to\s+)?(?:the\s+)?)?(?:bottom|top|latest(?:\s+(?:message|response))?)|滚动到(?:最)?(?:底部|顶部)|跳(?:转)?到(?:最)?(?:底部|顶部|新消息)|回到底部|返回顶部|转到最新消息)$/i;
  const ASK = /询问\s*chatgpt|向.{0,20}提问|给.{0,20}发送消息|输入(?:消息|提示)|ask\s+(?:chatgpt|qwen)|message\s+(?:chatgpt|deepseek|gemini|qwen)|send\s+(?:a\s+)?message/i;
  const COMPOSER_HINT = /(?:^|[\s_-])(?:composer|chat-input|message-input|prompt-input|input-out-wrap|text-area-slot)(?:$|[\s_-])/i;
  const NAVIGATION_HINT = /(?:^|[\s_-])(?:scroll|jump|float|back|go)(?:-to)?-(?:bottom|latest|top)(?:$|[\s_-])/i;
  const OUTLINE_HINT = /(?:^|[\s_-])(?:qnav|(?:chat|question|message|scroll)-(?:navigation|navigator|nav|outline))(?:$|[\s_-])/i;
  const hint = el => [el.id, el.getAttribute('class'), el.getAttribute('data-testid')].filter(Boolean).join(' ').replace(/([a-z0-9])([A-Z])/g, '$1-$2');
  const rect = el => el.getBoundingClientRect();
  const overlaps = (a, b) => a.right > b.x && a.left < b.x + b.width && a.bottom > b.y && a.top < b.y + b.height;

  globalThis.__scrollshotValidateCustom = ({ text, target, collect, ancestorOf }) => {
    const rules = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (!rules.length) throw new Error('请填写至少一个 CSS 选择器。');
    const { roots } = collect();
    const matched = new Set();
    for (const rule of rules) {
      try { document.createDocumentFragment().querySelector(rule); }
      catch { throw new Error(`CSS 选择器语法无效：${rule}`); }
      for (const root of roots) for (const el of root.querySelectorAll(rule)) {
        if (el.matches('html,body') || ancestorOf(el, target)) throw new Error(`选择器会屏蔽页面根节点、截图区域自身或其祖先，请缩小匹配范围：${rule}`);
        matched.add(el);
      }
    }
    return { rules, matched: matched.size };
  };

  globalThis.__scrollshotCreateCleanup = ({ target, collect, parent, ancestorOf, viewport, hideFloating = true, customRules = [] }) => {
    const saved = new Map();
    const ownedStyle = new WeakMap();
    const observers = new Map();
    const customNodes = new Set();
    let disposed = false;
    let pending = false;
    let refreshing = false;

    function inMessage(el) {
      for (let p = el; p; p = parent(p)) if (p.matches(MESSAGE)) return true;
      return false;
    }

    function hide(el, custom = false) {
      if (!el?.isConnected || el.matches('html,body') || ancestorOf(el, target)) return;
      if (!custom && (el.matches('html,body,main,[role="main"]') || el.matches(MESSAGE) || el.querySelector(MESSAGE))) return;
      if (custom) customNodes.add(el);
      let original = saved.get(el);
      if (!original) { original = new Map(); saved.set(el, original); }
      for (const [property, value] of [['visibility', 'hidden'], ['opacity', '0'], ['pointer-events', 'none']]) {
        if (!original.has(property)) original.set(property, [el.style.getPropertyValue(property), el.style.getPropertyPriority(property)]);
        if (el.style.getPropertyValue(property) !== value || el.style.getPropertyPriority(property) !== 'important') el.style.setProperty(property, value, 'important');
      }
      // Parent opacity also hides descendants with visibility:visible!important.
      ownedStyle.set(el, el.getAttribute('style'));
    }
    function composerRoot(seed) {
      if (inMessage(seed)) return null;
      let chosen = seed;
      for (let node = seed; node && !ancestorOf(node, target); node = parent(node)) {
        if (node.matches('html,body,main,[role="main"]') || node.matches(MESSAGE) || node.querySelector(MESSAGE)) break;
        const r = rect(node);
        if (!r.width || !r.height) continue; // display:contents wrappers
        if (r.height > Math.max(220, innerHeight * 0.72) || r.width > innerWidth + 2) break;
        // A relative/flow wrapper can own a border, gradient or a negatively
        // offset card too. Once a composer is identified, hide its whole bounded
        // branch, stopping before the scroll target or any message content.
        chosen = node;
      }
      return chosen;
    }
    function editorIsComposer(el, view) {
      if (inMessage(el)) return false;
      if (el.matches('#prompt-textarea') || el.hasAttribute('data-composer-markdown')) return true;
      for (let p = el, depth = 0; p && depth < 6; p = parent(p), depth++) {
        if (p.matches(COMPOSER) || COMPOSER_HINT.test(hint(p))) return true;
        if (p.matches('main,[role="main"],body,html')) break;
      }
      const name = ['aria-label', 'placeholder', 'data-placeholder', 'data-testid'].map(key => el.getAttribute(key) || '').join(' ');
      if (!ASK.test(name)) return false;
      const r = rect(el);
      return r.width > 80 && r.height > 0 && r.bottom >= view.y + view.height * 0.45;
    }
    function observe(root) {
      if (observers.has(root)) return;
      const observer = new MutationObserver(records => {
        if (disposed || pending || !records.some(record => record.type !== 'attributes' || record.attributeName !== 'style' || ownedStyle.get(record.target) !== record.target.getAttribute('style'))) return;
        pending = true;
        queueMicrotask(() => { pending = false; if (!disposed) refresh(); });
      });
      observer.observe(root, { subtree: true, childList: true, attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-label', 'title', 'placeholder', 'data-placeholder', 'contenteditable', 'data-testid', 'data-state'] });
      observers.set(root, observer);
    }
    function refresh() {
      if (disposed || refreshing) return;
      refreshing = true;
      try {
        const { all, roots } = collect();
        const view = viewport();
        for (const root of roots) observe(root);
        for (const root of roots) for (const rule of customRules) for (const node of root.querySelectorAll(rule)) hide(node, true);
        for (const node of all) {
          if (!hideFloating) break;
          if (ancestorOf(node, target)) continue;
          if (((node.matches(COMPOSER) || COMPOSER_HINT.test(hint(node))) && node.querySelector(EDITOR)) ||
              (node.matches(EDITOR) && editorIsComposer(node, view))) {
            hide(composerRoot(node));
            continue;
          }
          if (node.matches('button,[role="button"],a')) {
            const label = (node.getAttribute('aria-label') || node.getAttribute('title') || '').trim().replace(/\s+/g, ' ');
            if (NAVIGATION.test(label)) { hide(node); continue; }
          }
          if (NAVIGATION_HINT.test(hint(node))) {
            const r = rect(node);
            if (r.width > 0 && r.height > 0 && r.width <= Math.max(120, view.width * 0.5) && r.height <= 96) { hide(node); continue; }
          }
          const position = getComputedStyle(node).position;
          if (OUTLINE_HINT.test(hint(node)) && ['absolute', 'fixed', 'sticky'].includes(position)) {
            const r = rect(node);
            if (r.width > 0 && r.width <= 96 && r.height > 0) { hide(node); continue; }
          }
          if (position !== 'fixed' && position !== 'sticky') continue;
          const r = rect(node);
          if (r.width > 0 && r.height > 0 && overlaps(r, view) &&
              (r.height < view.height * 0.65 || r.width < view.width * 0.4)) hide(node);
        }
        // Framework rerenders can replace the style attribute on a hidden node.
        for (const el of saved.keys()) hide(el, customNodes.has(el));
      } finally { refreshing = false; }
    }
    function restore() {
      if (disposed) return;
      disposed = true;
      for (const observer of observers.values()) observer.disconnect();
      observers.clear();
      for (const [el, original] of [...saved].reverse()) {
        for (const [property, [value, priority]] of original) {
          if (value) el.style.setProperty(property, value, priority); else el.style.removeProperty(property);
        }
      }
      saved.clear();
      customNodes.clear();
    }
    return { refresh, restore, get count() { return saved.size; }, get customCount() { return customNodes.size; } };
  };
})();
