// All geometry arrives in CSS pixels. Round shared boundaries, never tile heights,
// so fractional device scales cannot accumulate a seam after many screenshots.
export const LIMITS = Object.freeze({ maxSide: 30000, maxPixels: 48000000, maxFrames: 160 });

export function outputSize(width, height, requestedScale = 1) {
  if (![width, height, requestedScale].every(n => Number.isFinite(n) && n > 0)) {
    throw new Error('页面尺寸无效。');
  }
  const scale = Math.min(requestedScale, LIMITS.maxSide / width, LIMITS.maxSide / height,
    Math.sqrt(LIMITS.maxPixels / (width * height)));
  return { width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)), scale };
}

export function tileSlice(meta, covered, targetHeight) {
  const start = Math.max(covered, meta.top);
  const end = Math.min(meta.top + meta.crop.height, meta.totalHeight, targetHeight);
  if (meta.top > covered + 1) throw new Error(`滚动位置出现间隙（已覆盖到 ${Math.round(covered).toLocaleString()} px，实际位置 ${Math.round(meta.top).toLocaleString()} px），已停止以避免拼图丢失内容。`);
  if (end <= start) return null;
  return { start, end, sourceTop: meta.crop.y + start - meta.top, height: end - start };
}

// First frame only: the browser may settle a few pixels past a nonzero start
// (page scripts, content-visibility, fractional zoom rounding). When the drift
// is smaller than one viewport, align the start to the actual scroll position
// instead of failing. Returns the aligned start, or null to keep the gap error.
export function alignStart(meta, covered, targetHeight) {
  if (meta.top > covered + 1 && meta.top < targetHeight && meta.top - covered < meta.crop.height) return meta.top;
  return null;
}

export function nextPosition(meta, covered, overlap) {
  const bottom = Math.max(0, meta.totalHeight - meta.crop.height);
  if (covered >= meta.totalHeight - 0.5) return null;
  return Math.min(bottom, Math.max(meta.top + 1, covered - Math.min(overlap, meta.crop.height / 3)));
}

export function reachedBottom(meta, covered) {
  // scrollHeight/clientHeight are integers; scrollTop and clipping edges can be
  // fractional at browser zoom. Only accept this error band at the scroll end.
  const viewport = meta.scrollViewportHeight ?? meta.crop.height;
  const maximum = meta.maxScrollTop ?? Math.max(0, meta.totalHeight - viewport);
  const tolerance = 1 + Math.min(1, Math.max(0, viewport - meta.crop.height));
  return covered > 0 && Math.abs(meta.top - maximum) <= 1 &&
    Math.abs(meta.totalHeight - covered) <= tolerance;
}

export function safeFilename(title, date = new Date()) {
  const name = (title || '网页长截图').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 90) || '网页长截图';
  return `${name}_${date.toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`;
}
