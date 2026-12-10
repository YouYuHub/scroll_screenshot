import { currentLanguage, onLanguageChange, t } from './i18n.js';

// Author-owned, packaged content. No remote images, scripts or extra permissions.
function localized(value, fallback = '') {
  if (typeof value === 'string') return value.trim() || fallback;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of [currentLanguage(), 'en', 'zh-CN', ...Object.keys(value)]) {
      if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim();
    }
  }
  return fallback;
}

function imageUrl(src) {
  if (!src) return '';
  if (typeof src !== 'string' || !/^images\//.test(src)) throw new Error('Image paths must start with images/');
  const base = new URL(chrome.runtime.getURL('support/images/'));
  const url = new URL(src, chrome.runtime.getURL('support/'));
  const path = decodeURIComponent(url.pathname);
  if (url.protocol !== base.protocol || url.host !== base.host || !path.startsWith(base.pathname) ||
      path.split('/').some(part => part === '..' || part === '.') || path.includes('\\') || url.search || url.hash) {
    throw new Error('Images must be inside support/images/');
  }
  return url.href;
}

function linkUrl(value) {
  if (!value) return '';
  if (typeof value !== 'string') throw new Error('Link URLs must be strings');
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Links must use HTTP or HTTPS');
  }
  return url.href;
}

function parseConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a config object');
  if (value.enabled === false) return { enabled: false };
  const images = value.images ?? [], links = value.links ?? [];
  if (!Array.isArray(images) || images.length > 5 || !Array.isArray(links)) throw new Error('Expected up to 5 images and a links array');
  return {
    enabled: true, intro: value.intro,
    images: images.map(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid image entry');
      return { src: imageUrl(item.src), label: item.label };
    }),
    links: links.map(item => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid link entry');
      return { url: linkUrl(item.url), label: item.label };
    }).filter(item => item.url)
  };
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function externalLink(url, className, text) {
  const node = element('a', className, text);
  node.href = url;
  node.target = '_blank';
  node.rel = 'noopener noreferrer';
  return node;
}

export function initSupport() {
  const root = document.getElementById('authorSupport');
  if (!root) return;
  const content = root.querySelector('.support-content');
  const fullPage = document.body.classList.contains('support-page');
  let config, failed = false;
  function render() {
    content.replaceChildren();
    if (failed) {
      const note = element('p', 'support-note', t('supportUnavailable'));
      note.setAttribute('role', 'status');
      content.append(note);
      return;
    }
    if (!config) { content.append(element('p', 'support-note', t('supportLoading'))); return; }
    root.hidden = !config.enabled && !fullPage;
    if (!config.enabled) { content.append(element('p', 'support-note', t('supportDisabled'))); return; }
    content.append(element('p', 'support-intro', localized(config.intro, t('supportIntro'))));
    if (config.images.length) {
      const grid = element('div', 'support-images');
      for (const [index, item] of config.images.entries()) {
        const card = element('figure', 'support-image-card');
        const label = localized(item.label, t('supportMethod', { number: index + 1 }));
        if (item.src) {
          const link = externalLink(item.src, 'support-image-link');
          link.setAttribute('aria-label', t('supportEnlarge', { label }));
          link.title = t('supportEnlarge', { label });
          const img = element('img');
          img.alt = label;
          img.loading = 'lazy';
          img.addEventListener('error', () => {
            link.replaceWith(element('div', 'support-image-placeholder', t('supportImageError')));
          }, { once: true });
          img.src = item.src;
          link.append(img);
          card.append(link);
        } else {
          card.append(element('div', 'support-image-placeholder', t('supportImagePending')));
        }
        card.append(element('figcaption', '', label));
        grid.append(card);
      }
      content.append(grid);
    }
    if (config.links.length) {
      const nav = element('nav', 'support-links');
      nav.setAttribute('aria-label', t('supportLinks'));
      for (const item of config.links) {
        const link = externalLink(item.url, 'support-link');
        link.append(element('span', '', localized(item.label, new URL(item.url).hostname)));
        const arrow = element('span', 'support-link-arrow', '↗');
        arrow.setAttribute('aria-hidden', 'true');
        link.append(arrow);
        nav.append(link);
      }
      content.append(nav);
    }
    if (!config.images.some(item => item.src) && !config.links.length) {
      content.append(element('p', 'support-note', t('supportEmpty')));
    }
    if (!fullPage) content.append(externalLink(chrome.runtime.getURL('support.html'), 'support-open-page', t('supportOpenPage')));
  }
  onLanguageChange(render);
  render();
  // Failure here must never interrupt page detection or capture.
  void (async () => {
    try {
      const response = await fetch(chrome.runtime.getURL('support/config.json'), { cache: 'no-store' });
      if (!response.ok) throw new Error(`Support config: ${response.status}`);
      config = parseConfig(await response.json());
    } catch (error) {
      failed = true;
      console.warn('YT ScrollShot support config:', error.message);
    }
    render();
  })();
}
