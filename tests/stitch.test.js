import test from 'node:test';
import assert from 'node:assert/strict';
import { outputSize, tileSlice, alignStart, nextPosition, reachedBottom, safeFilename, LIMITS } from '../lib/stitch.js';

const frame = (top, height = 900, totalHeight = 2500) => ({ top, totalHeight, crop: { x: 20, y: 60, width: 800, height } });
test('overlap and bottom-clamped frames cover the document exactly once', () => {
  let covered = 0;
  let top = 0;
  const slices = [];
  while (top !== null) {
    const meta = frame(top);
    const slice = tileSlice(meta, covered, 2500);
    slices.push(slice);
    covered = slice.end;
    top = nextPosition(meta, covered, 80);
  }
  assert.deepEqual(slices.map(s => [s.start, s.end]), [[0, 900], [900, 1720], [1720, 2500]]);
  assert.equal(slices[2].sourceTop, 180);
  assert.equal(covered, 2500);
});
test('short documents and maximum length crop do not include blank tails', () => {
  assert.deepEqual(tileSlice(frame(0, 900, 400), 0, 400), { start: 0, end: 400, sourceTop: 60, height: 400 });
  assert.equal(nextPosition(frame(0, 900, 400), 400, 80), null);
  assert.equal(tileSlice(frame(820), 900, 1200).end, 1200);
  assert.equal(tileSlice(frame(0), 900, 2500), null);
});
test('nonzero starts and a bottom-clamped viewport crop to the requested range', () => {
  const middle = tileSlice(frame(350, 900, 3000), 350, 1175);
  assert.deepEqual([middle.start, middle.end, middle.sourceTop], [350, 1175, 60]);
  const tail = tileSlice(frame(2100, 900, 3000), 2750, 2900);
  assert.deepEqual([tail.start, tail.end, tail.sourceTop], [2750, 2900, 710]);
});
test('gaps are rejected and fractional scroll coordinates remain contiguous', () => {
  assert.throws(() => tileSlice(frame(1000), 900, 2500), /间隙/);
  assert.throws(() => tileSlice(frame(500), 400, 2500), /已覆盖到 400 px，实际位置 500 px/);
  const slice = tileSlice(frame(819.5, 900.25), 900.125, 2500);
  assert.equal(slice.start, 900.125);
  assert.equal(slice.sourceTop, 140.625);
});
test('a drifted first-frame start realigns within one viewport only', () => {
  assert.equal(alignStart(frame(503), 500, 2500), 503);
  assert.equal(alignStart(frame(500), 500, 2500), null);
  assert.equal(alignStart(frame(499), 500, 2500), null);
  assert.equal(alignStart(frame(1500, 900), 500, 2500), null, 'a drift beyond one viewport keeps the gap error');
  assert.equal(alignStart(frame(2500, 900), 2400, 2500), null, 'an actual position past the target keeps the gap error');
});
test('large panoramas fit both canvas dimension and pixel memory budgets', () => {
  for (const [w, h, scale] of [[1920, 100000, 2], [60000, 800, 1.5], [1200, 3000, 2], [800, 500000, 1]]) {
    const size = outputSize(w, h, scale);
    assert.ok(size.width <= LIMITS.maxSide && size.height <= LIMITS.maxSide);
    assert.ok(size.width * size.height <= LIMITS.maxPixels);
    assert.ok(size.scale <= scale);
  }
  assert.deepEqual(outputSize(800, 2000, 1.5), { width: 1200, height: 3000, scale: 1.5 });
  assert.throws(() => outputSize(0, 20), /尺寸/);
  assert.throws(() => outputSize(800, Infinity), /尺寸/);
});

test('rounded bottom and clipped subpixel edges complete only at the actual end', () => {
  const rounded = { ...frame(1600.25), totalHeight: 2501, scrollViewportHeight: 900, maxScrollTop: 1601 };
  assert.equal(reachedBottom(rounded, 2500.25), true);
  assert.equal(tileSlice(rounded, 2500.25, 2501), null, 'a duplicate terminal frame is harmless');
  assert.equal(reachedBottom({ ...frame(1600.25, 899), totalHeight: 2501, scrollViewportHeight: 900, maxScrollTop: 1601 }, 2499.25), true);
  assert.equal(reachedBottom({ ...rounded, top: 0 }, 900), false, 'a real early stall must not be called complete');
  assert.equal(reachedBottom({ ...rounded, totalHeight: 2701, maxScrollTop: 1801 }, 2500.25), false, 'new bottom content resumes acquisition');
  assert.equal(reachedBottom(rounded, 2490), false, 'significant missing content is not rounding');
});
test('download names cannot inject paths or Windows forbidden characters', () => {
  const name = safeFilename('../a\\b:<>|?*"', new Date('2026-10-21T03:04:05Z'));
  assert.ok(!/[<>:"/\\|?*\x00-\x1f]/.test(name));
  assert.ok(name.endsWith('_2026-10-21T03-04-05.png'));
});
