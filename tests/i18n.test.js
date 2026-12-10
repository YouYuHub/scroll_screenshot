import test from 'node:test';
import assert from 'node:assert/strict';
import { languages, rows, resolveLanguage, message, errorMessage, regionMessage } from '../lib/i18n.js';
const { translate } = globalThis.__scrollshotI18n;

test('all nine locales have complete messages with matching placeholders', () => {
  assert.equal(languages.length, 9);
  for (const [id, values] of Object.entries(rows)) {
    assert.equal(values.length, languages.length, id);
    const placeholders = text => [...new Set(text.match(/\{\w+\}/g) || [])].sort();
    const enIndex = languages.findIndex(([code]) => code === 'en');
    for (const [index, [lang]] of languages.entries()) {
      assert.ok(values[index]?.trim(), `${lang}:${id}`);
      assert.deepEqual(placeholders(values[index]), placeholders(values[enIndex]), `${lang}:${id}`);
    }
  }
});
test('automatic locale matching supports regions, browser preference order and English fallback', () => {
  for (const [input, expected] of [['zh-CN','zh-CN'],['zh-TW','zh-TW'],['zh_HK','zh-TW'],['zh-MO','zh-TW'],['zh-SG','zh-CN'],['zh','zh-CN'],['en-GB','en'],['ja-JP','ja'],['hi-IN','hi'],['es-MX','es'],['pt-PT','pt-BR'],['fr-CA','fr'],['ru-RU','ru']]) {
    assert.equal(resolveLanguage('auto', [input]), expected);
  }
  assert.equal(resolveLanguage('auto', ['bn-BD','ja-JP','en-US']), 'ja');
  assert.equal(resolveLanguage('auto', ['bn-BD']), 'en');
  assert.equal(resolveLanguage('auto', []), 'en');
  assert.equal(resolveLanguage('fr', ['ja-JP']), 'fr');
});
test('nested messages translate while website titles and selector text remain literal', () => {
  for (const [lang] of languages) assert.equal(translate(lang, message('')), '', 'cleared status must remain empty');
  assert.equal(translate('en', regionMessage({ id:'region-1',kind:'sidebar',detail:'nav #history 历史记录' })), 'Sidebar · nav #history 历史记录');
  assert.equal(translate('ja', message('recommended', {label:regionMessage({id:'document',scrollable:true})})), 'おすすめ · ページ全体');
  assert.equal(translate('en', message('{title}', {title:'自定义网页 · title'})), '自定义网页 · title');
  assert.ok(translate('fr', [message('endDone'),message('hiddenCount',{count:3})]).includes('3'));
  assert.equal(translate('en', errorMessage('CSS 选择器语法无效：.我的输入框[')), 'Invalid CSS selector syntax: .我的输入框[');
});
test('runtime errors are localized independently from stored Chinese error messages', () => {
  const values = [
    ['起始位置须为 0～10,000,000 之间的整数。','error.integer'],
    ['终止位置必须大于起始位置。','error.rangeOrder'],
    ['起始位置 4,000 px 已超出所选区域高度 3,000 px，请减小起始位置。','error.startBeyond'],
    ['滚动区域仍未完整显示（可见 241 × 279，容器 241 × 295 px）。已尝试自动适配，请展开侧栏或关闭遮挡面板后重试。','error.clipped'],
    ['截图区域尺寸发生变化（241 × 295 → 241 × 279 px），请保持区域完整可见后重试。','error.dimensions'],
    ['滚动位置出现间隙（已覆盖到 5,000 px，实际位置 5,003 px），已停止以避免拼图丢失内容。','error.gap'],
    ['滚动位置出现间隙，已停止以避免拼图丢失内容。','error.gap'],
    ['截图已取消。','error.cancelled'],['截图清理脚本未加载，请重新加载扩展并刷新网页。','error.reload'],
    ['无法读取此页面。若为本地文件，请在扩展详情中允许访问文件 URL。Cannot access page','error.read']
  ];
  for (const [text, id] of values) {
    const localized = errorMessage(text);assert.equal(localized.id,id);
    for (const lang of ['en','hi','es','pt-BR','fr','ru']) assert.ok(!/[\p{Script=Han}]/u.test(translate(lang,localized)), `${lang}: ${text}`);
  }
  assert.equal(translate('en',errorMessage('native browser error')), 'An error occurred: native browser error');
});
