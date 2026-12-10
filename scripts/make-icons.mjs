// Export the editable mascot with Edge's SVG renderer; development only.
import { chromium } from 'playwright';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const icons = join(root, 'icons'), design = join(root, 'design');
await mkdir(icons, { recursive: true });await mkdir(design, { recursive: true });
const svg = await readFile(join(icons, 'scrollshot-squid.svg'), 'utf8');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 780 }, deviceScaleFactor: 1 });
  for (const size of [16, 32, 48, 128, 256, 512]) {
    const source = size === 16 ? svg.replace('</desc>', '</desc><style>.fine{display:none}</style>') : svg;
    const png = await page.evaluate(async ({ source, size }) => {
      const image = new Image();
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
      await image.decode();
      const canvas = document.createElement('canvas');canvas.width = canvas.height = size;
      const context = canvas.getContext('2d');context.drawImage(image, 0, 0, size, size);
      const corners = [[0,0],[size-1,0],[0,size-1],[size-1,size-1]];
      if (corners.some(([x,y]) => context.getImageData(x,y,1,1).data[3] !== 0)) throw new Error('Icon corners must remain transparent');
      return canvas.toDataURL('image/png').split(',')[1];
    }, { source, size });
    await writeFile(join(icons, `icon-${size}.png`), Buffer.from(png, 'base64'));
  }
  const sizes = [16,32,48,128];
  const gallery = theme => `<section class="panel ${theme}"><h2>${theme === 'light' ? 'Light toolbar' : 'Dark toolbar'}</h2><div class="samples">${sizes.map(size => `<figure><img src="../icons/icon-${size}.png" width="${size}" height="${size}" alt="Squid photographer"><figcaption>${size} × ${size}</figcaption></figure>`).join('')}</div></section>`;
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>ScrollShot icon preview</title><style>*{box-sizing:border-box}body{margin:0;padding:32px;background:#eef3f1;font:14px Segoe UI,sans-serif;color:#193b37}header{display:flex;align-items:center;gap:24px;margin-bottom:24px}header img{width:164px;height:164px}h1{font-size:28px;margin:0 0 10px}p{line-height:1.7;max-width:580px;color:#627b73}.panel{border:1px solid #d5e2dc;border-radius:16px;padding:22px;margin-top:16px}.light{background:#fff}.dark{background:#20252c;border-color:#303943;color:#edf4f3}h2{font-size:13px;font-weight:500;margin:0 0 18px}.samples{display:flex;gap:32px;align-items:center}figure{margin:0;min-width:120px;min-height:164px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px}figure img{object-fit:contain}figcaption{font-size:12px;opacity:.7}</style><header><img src="../icons/icon-256.png" alt="ScrollShot squid photographer"><div><h1>ScrollShot · Squid Photographer</h1><p>Coral-pink squid, cream eyes, blue camera. An editable flat mascot based on the Ytools squid. The 16 px version omits tiny decorative details.</p></div></header>${gallery('light')}${gallery('dark')}</html>`;
  await writeFile(join(design, 'icon-preview.html'), html);
  let embedded = html;
  for (const size of [16,32,48,128,256]) embedded = embedded.replaceAll(`../icons/icon-${size}.png`, `data:image/png;base64,${(await readFile(join(icons, `icon-${size}.png`))).toString('base64')}`);
  await page.setContent(embedded);
  await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
  await page.screenshot({ path: join(design, 'icon-preview.png'), fullPage: true });
  process.stdout.write('Exported transparent 16, 32, 48, 128, 256 and 512 px icons and design/icon-preview.png\n');
} finally { await browser.close(); }
