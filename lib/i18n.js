import './i18n-data.js';
export const { languages, rows, message, resolveLanguage, regionMessage, errorMessage } = globalThis.__scrollshotI18n;
const core = globalThis.__scrollshotI18n;
const bindings = new Map();
const listeners = new Set();
let preference = 'auto';
let language = 'en';
let browserLanguages = [];
export const t = (value, params) => core.translate(language, value, params);
export const currentLanguage = () => language;
export function bindText(element, value, params = {}) {
  if (!element) return;
  const entry = typeof value === 'object' ? value : message(value, params);
  bindings.set(element, entry);
  element.textContent = t(entry);
}
export function onLanguageChange(listener) { listeners.add(listener); return () => listeners.delete(listener); }
function render() {
  document.documentElement.lang = language;
  document.documentElement.dir = 'ltr';
  for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll('[data-i18n-aria-label]')) node.setAttribute('aria-label', t(node.dataset.i18nAriaLabel));
  const select = document.getElementById('language');
  if (select) {
    const options = [ ['auto', t('auto', { language: languages.find(([code]) => code === resolveLanguage('auto', browserLanguages))[1] })], ...languages ];
    select.replaceChildren(...options.map(([value,label]) => { const option = document.createElement('option'); option.value = value; option.textContent = label; return option; }));
    select.value = preference;
    select.title = t('language');
    select.dataset.effectiveLanguage = language;
  }
  for (const [node, entry] of bindings) {
    if (node.isConnected) node.textContent = t(entry); else bindings.delete(node);
  }
  for (const listener of listeners) listener(language);
}
function applyPreference(value) {
  preference = value === 'auto' || languages.some(([code]) => code === value) ? value : 'auto';
  language = resolveLanguage(preference, browserLanguages);
  render();
}
export async function initI18n() {
  browserLanguages = [chrome.i18n?.getUILanguage?.(), ...(navigator.languages || []), navigator.language].filter(Boolean);
  const stored = await chrome.storage.local.get('displayLanguage');
  applyPreference(stored.displayLanguage || 'auto');
  document.getElementById('language')?.addEventListener('change', async event => {
    const value = event.target.value;
    applyPreference(value);
    await chrome.storage.local.set({ displayLanguage: value });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.displayLanguage) applyPreference(changes.displayLanguage.newValue || 'auto');
  });
}
