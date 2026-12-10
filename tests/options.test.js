import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOptions, captureEnd, siteKey } from '../lib/options.js';

test('legacy defaults and flexible nonzero capture ranges', () => {
  const defaults = normalizeOptions();
  assert.equal(captureEnd(defaults), 30000);
  assert.equal(defaults.customHideEnabled, false);
  assert.equal(captureEnd(normalizeOptions({ startOffset: 2000, maxHeight: 5000 })), 7000);
  assert.equal(captureEnd(normalizeOptions({ startOffset: '2345', rangeMode: 'end', endOffset: '6789' })), 6789);
  assert.equal(normalizeOptions({ maxHeight: 1 }).maxHeight, 1);
});
test('invalid ranges are rejected rather than reordered or silently clamped', () => {
  for (const value of [-1, 0.5, Infinity, 'abc', 10000001]) assert.throws(() => normalizeOptions({ startOffset: value }), /起始/);
  for (const value of [0, -1, 0.1, NaN, 1000001]) assert.throws(() => normalizeOptions({ maxHeight: value }), /最大长度/);
  for (const endOffset of [300, 299]) assert.throws(() => normalizeOptions({ startOffset: 300, rangeMode: 'end', endOffset }), /大于/);
  assert.throws(() => normalizeOptions({ rangeMode: 'end', endOffset: '' }), /终止/);
  assert.throws(() => normalizeOptions({ rangeMode: 'end', endOffset: 1000001 }), /单次截取/);
});
test('custom selectors are opt-in, bounded and scoped by website or local file', () => {
  assert.equal(normalizeOptions({ customHideSelectors: '.example' }).customHideEnabled, false);
  assert.throws(() => normalizeOptions({ customHideEnabled: true, customHideSelectors: ' ' }), /选择器/);
  assert.throws(() => normalizeOptions({ customHideEnabled: true, customHideSelectors: '.x\n'.repeat(101) }), /100 行/);
  assert.equal(normalizeOptions({ customHideEnabled: true, customHideSelectors: ' :is(.a, .b)\n#c ' }).customHideSelectors, ':is(.a, .b)\n#c');
  assert.equal(siteKey('https://example.com/a?b#c'), 'https://example.com');
  assert.notEqual(siteKey('https://example.com/a'), siteKey('https://elsewhere.com/a'));
  assert.equal(siteKey('file:///C:/one.html?x#y'), 'file:///C:/one.html');
  assert.notEqual(siteKey('file:///C:/one.html'), siteKey('file:///C:/two.html'));
});
