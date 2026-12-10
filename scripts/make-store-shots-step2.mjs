import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const shots = join(root, 'store', 'shots');

const base = `
*{box-sizing:border-box;margin:0;padding:0}
body{width:1280px;height:800px;overflow:hidden;font-family:"Segoe UI","Microsoft YaHei","PingFang TC",sans-serif;background:radial-gradient(ellipse at 100% 0,#dcece4,transparent 55%),#f3f6f4;color:#183a37}
.wrap{display:flex;width:1280px;height:800px}
.left{width:520px;padding:64px 0 64px 72px;display:flex;flex-direction:column;justify-content:center}
.badge{display:inline-flex;align-items:center;gap:10px;background:#fff;border:1px solid #dce6e2;border-radius:999px;padding:8px 16px 8px 8px;font-size:14px;font-weight:700;width:fit-content}
.badge img{width:32px;height:32px}
.badge span{color:#167e70;font-weight:400;font-size:12px;letter-spacing:1px}
h1{font-size:46px;line-height:1.25;letter-spacing:-1px;margin:24px 0 16px;font-weight:750}
.sub{font-size:16px;color:#71837e;line-height:1.8;margin-bottom:28px}
ul{list-style:none;display:flex;flex-direction:column;gap:14px;margin-bottom:32px}
li{display:flex;gap:12px;align-items:flex-start;font-size:15px;line-height:1.6}
.tick{flex:none;width:24px;height:24px;border-radius:50%;background:#167e70;color:#fff;display:flex;align-items:center;justify-content:center;font-size:14px;margin-top:1px}
.footer{font-size:12px;color:#91a49c;letter-spacing:1px}
.right{flex:1;display:flex;align-items:center;justify-content:center;padding:40px 56px 40px 24px}
.card{background:#fff;border:1px solid #dce6e2;border-radius:20px;box-shadow:0 24px 64px #1a3f3022;overflow:hidden;width:100%;height:720px;display:flex;flex-direction:column}
.card-bar{display:flex;align-items:center;gap:8px;padding:12px 16px;border-bottom:1px solid #eef3f1;background:#f8faf9}
.dot{width:10px;height:10px;border-radius:50%}
.card-bar span{font-size:12px;color:#71837e;margin-left:8px}
.card img{width:100%;height:100%;object-fit:contain;object-position:top center;display:block;background:#fff}.card.tall img{object-fit:cover;object-position:top center}
`;

const shot1 = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${base}</style></head><body>
<div class="wrap">
<div class="left">
<div class="badge"><img src="../../icons/icon-48.png">YT ScrollShot <span>EDGE · 长截图</span></div>
<h1>把整个页面，<br>收进一张图。</h1>
<p class="sub">自动识别整页与聊天区 / 侧边栏，逐段滚动拼接，本地生成无损 PNG。</p>
<ul>
<li><span class="tick">✓</span><span><b>自动识别滚动区</b><br><span style="color:#71837e">整页、主内容、侧边栏，下拉选或页面点选</span></span></li>
<li><span class="tick">✓</span><span><b>重叠裁剪拼接</b><br><span style="color:#71837e">80px 重叠 + 底部二次确认，不断缝</span></span></li>
<li><span class="tick">✓</span><span><b>干净无水印</b><br><span style="color:#71837e">隐藏输入框与悬浮栏，可按 CSS 自定义屏蔽</span></span></li>
</ul>
<div class="footer">本地拼接 · 无损 PNG · 无需上传 · 九语种</div>
</div>
<div class="right"><div class="card tall" style="width:480px;margin:auto"><div class="card-bar"><i class="dot" style="background:#ff5f57"></i><i class="dot" style="background:#febc2e"></i><i class="dot" style="background:#28c840"></i><span>YT ScrollShot · 简体中文</span></div><img src="crop-popup-zhCN.png"></div></div>
</div></body></html>`;

const shot2 = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${base}
.left{width:480px}.right{padding:40px 56px 40px 8px}
.meta{display:flex;gap:10px;margin-top:4px}
.meta div{background:#fff;border:1px solid #dce6e2;border-radius:10px;padding:10px 14px;font-size:12px;color:#254940}
.meta b{display:block;font-size:16px;color:#167e70}
</style></head><body>
<div class="wrap">
<div class="left">
<div class="badge"><img src="../../icons/icon-48.png">YT ScrollShot <span>RESULT · 结果页</span></div>
<h1>拼接完成，<br>一键保存 PNG。</h1>
<p class="sub">Canvas 本地合成一张长图，显示尺寸、范围与段数，点保存即下载。</p>
<ul>
<li><span class="tick">✓</span><span><b>真实像素采集</b><br><span style="color:#71837e">不重绘 DOM，滚动停滞保留已获部分</span></span></li>
<li><span class="tick">✓</span><span><b>精确范围</b><br><span style="color:#71837e">跳过开头 / 最大长度 / 终止位置，CSS px</span></span></li>
</ul>
<div class="meta"><div><b>30,000px</b>单边上限</div><div><b>1×/1.5×/2×</b>清晰度</div><div><b>100%</b>本地</div></div>
</div>
<div class="right"><div class="card" style="height:auto"><div class="card-bar"><i class="dot" style="background:#ff5f57"></i><i class="dot" style="background:#febc2e"></i><i class="dot" style="background:#28c840"></i><span>拼接预览 · 点击保存 PNG 下载</span></div><div style="background:#eef3f1"><img src="raw-result-1280x800.png" style="width:100%;height:auto;display:block"></div><div style="padding:14px 18px;border-top:1px solid #eef3f1;font-size:12px;color:#71837e;line-height:1.7">864 × 900 像素 · 范围 0～900 CSS px · 2 段截图 · 输出比例 1×<br>已按设置的最大长度完成截取。</div></div></div>
</div></body></html>`;

const shot3 = `<!doctype html><html lang="zh-TW"><head><meta charset="utf-8"><style>${base}</style></head><body>
<div class="wrap">
<div class="left">
<div class="badge"><img src="../../icons/icon-48.png">YT ScrollShot <span>繁體中文 · 9 LANGUAGES</span></div>
<h1>把整個頁面，<br>收進一張圖。</h1>
<p class="sub">九語系介面，跟隨瀏覽器自動切換，彈窗 / 結果頁 / 點選同步。</p>
<ul>
<li><span class="tick">✓</span><span><b>繁體中文完整支援</b><br><span style="color:#71837e">zh-TW / zh-HK / zh-MO 自動辨識</span></span></li>
<li><span class="tick">✓</span><span><b>九語系即時切換</b><br><span style="color:#71837e">簡體 · 繁體 · EN · 日本語 · हिन्दी · ES · PT · FR · RU</span></span></li>
<li><span class="tick">✓</span><span><b>設定不遺失</b><br><span style="color:#71837e">切換語言保留選區、範圍與遮蔽規則</span></span></li>
</ul>
<div class="footer">本機翻譯 · 免連網 · 無新增權限</div>
</div>
<div class="right"><div class="card tall" style="width:480px;margin:auto"><div class="card-bar"><i class="dot" style="background:#ff5f57"></i><i class="dot" style="background:#febc2e"></i><i class="dot" style="background:#28c840"></i><span>YT ScrollShot · 繁體中文</span></div><img src="crop-popup-zhTW.png"></div></div>
</div></body></html>`;

await writeFile(join(shots, 'final-1.html'), shot1);
await writeFile(join(shots, 'final-2.html'), shot2);
await writeFile(join(shots, 'final-3.html'), shot3);

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
for (const [html, png] of [
  ['final-1.html', 'shot-1-popup-zhCN-1280x800.png'],
  ['final-2.html', 'shot-2-result-1280x800.png'],
  ['final-3.html', 'shot-3-zhTW-1280x800.png'],
]) {
  await page.goto('file:///' + join(shots, html).replace(/\\/g, '/'));
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(shots, png) });
  console.log('done', png);
}
await browser.close();
console.log('FINAL OK ->', shots);
