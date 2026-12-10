export const MAX_POSITION = 10000000;
export const MAX_LENGTH = 1000000;

function integer(value, fallback, min, max, label) {
  const n = value === undefined || value === null || value === '' ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`${label}须为 ${min.toLocaleString()}～${max.toLocaleString()} 之间的整数。`);
  return n;
}

export function normalizeOptions(input = {}) {
  const startOffset = integer(input.startOffset, 0, 0, MAX_POSITION, '起始位置');
  const rangeMode = input.rangeMode ?? 'length';
  if (!['length', 'end'].includes(rangeMode)) throw new Error('请选择最大长度或终止位置。');
  const maxHeight = rangeMode === 'length' ? integer(input.maxHeight, 30000, 1, MAX_LENGTH, '最大长度') : 30000;
  const endOffset = rangeMode === 'end' ? integer(input.endOffset, NaN, 1, MAX_POSITION, '终止位置') : null;
  if (rangeMode === 'end' && endOffset <= startOffset) throw new Error('终止位置必须大于起始位置。');
  if (rangeMode === 'end' && endOffset - startOffset > MAX_LENGTH) throw new Error(`单次截取长度不能超过 ${MAX_LENGTH.toLocaleString()} CSS px。`);
  const customHideEnabled = input.customHideEnabled === true;
  const customHideSelectors = String(input.customHideSelectors ?? '').trim();
  if (customHideEnabled && !customHideSelectors) throw new Error('启用自定义屏蔽后，请填写至少一个 CSS 选择器。');
  if (customHideEnabled && (customHideSelectors.length > 8000 || customHideSelectors.split(/\r?\n/).length > 100)) throw new Error('CSS 选择器最多 100 行、8,000 个字符。');
  return {
    delay: Math.min(3000, Math.max(200, Number(input.delay) || 450)),
    scale: [1, 1.5, 2].includes(Number(input.scale)) ? Number(input.scale) : 1,
    startOffset, rangeMode, maxHeight, endOffset,
    hideFloating: input.hideFloating !== false, preload: input.preload === true,
    customHideEnabled, customHideSelectors
  };
}

export function captureEnd(options) {
  return options.rangeMode === 'end' ? options.endOffset : options.startOffset + options.maxHeight;
}

export function siteKey(url) {
  const page = new URL(url);
  return page.protocol === 'file:' ? `file://${page.pathname}` : page.origin;
}
