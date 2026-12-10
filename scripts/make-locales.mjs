// Generates _locales/<locale>/messages.json from a single source of truth.
// Partner Center detects store languages from these files: the manifest uses
// __MSG_extensionName__ / __MSG_extensionDescription__, and every
// messages.json must define those two keys.
//
// Run: node scripts/make-locales.mjs
import { mkdir, writeFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Chrome/Edge locale folder names use underscores, not hyphens.
const NAME = 'YT ScrollShot'; // brand name, identical in every locale (limit 45)
const NAME_MAX = 45;
const DESC_MAX = 132;

const locales = {
  // default_locale — also the fallback for unmatched browsers
  en: 'One-click scrolling screenshots: auto-detect page & inner areas, stitch locally to lossless PNG.',
  zh_CN: '一键滚动长截图：自动识别整页与聊天区/侧边栏，本地拼接无损PNG，无需上传。',
  zh_TW: '一鍵滾動長截圖：自動辨識整頁與聊天區/側欄，本機拼接無損PNG，免上傳。',
  ja: 'ワンクリックで全ページのスクロール撮影。ページ全体や内部領域を自動検出し、ローカルでPNGに結合。',
  hi: 'एक क्लिक में स्क्रॉलिंग स्क्रीनशॉट। पूरा पेज और भीतरी क्षेत्र स्वतः पहचानकर लोकल में PNG बनाता है।',
  es: 'Capturas con desplazamiento en un clic: detecta la página y las áreas internas y las une en un PNG local.',
  pt_BR: 'Capturas com rolagem em um clique: detecta a página e as áreas internas e une tudo em um PNG local.',
  fr: 'Captures avec défilement en un clic : détecte la page et les zones internes, puis assemble un PNG local.',
  ru: 'Снимки с прокруткой в один клик: определяет страницу и внутренние области, локально склеивает PNG.'
};

const problems = [];
if ([...NAME].length > NAME_MAX) problems.push(`name too long: ${[...NAME].length} > ${NAME_MAX}`);
for (const [locale, desc] of Object.entries(locales)) {
  const len = [...desc].length;
  if (len > DESC_MAX) problems.push(`${locale} description too long: ${len} > ${DESC_MAX}`);
  if (!desc.trim()) problems.push(`${locale} description empty`);
}
if (problems.length) {
  console.error('FAILED:\n' + problems.join('\n'));
  process.exit(1);
}

const built = new Set();
for (const [locale, desc] of Object.entries(locales)) {
  const dir = join(root, '_locales', locale);
  await mkdir(dir, { recursive: true });
  const messages = {
    extensionName: { message: NAME, description: 'Extension name shown in the browser and store' },
    extensionDescription: { message: desc, description: 'Short description, max 132 characters' }
  };
  await writeFile(join(dir, 'messages.json'), JSON.stringify(messages, null, 2) + '\n', 'utf8');
  built.add(locale);
  console.log(`  ${locale.padEnd(6)} name=${[...NAME].length} desc=${[...desc].length}`);
}

// Guard against leftover locales that would also be detected by Partner Center.
const existing = (await readdir(join(root, '_locales'), { withFileTypes: true }))
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .filter(name => !built.has(name));
if (existing.length) console.warn(`WARNING stale locale folders: ${existing.join(', ')}`);

console.log(`\nWrote ${built.size} locales -> _locales/ (default_locale = en)`);
