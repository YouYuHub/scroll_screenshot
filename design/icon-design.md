# YT ScrollShot · 鱿鱼摄影师图标

## 设计

参考用户提供的 Ytools 鱿鱼：
- `C:/Users/Administrator/Desktop/python学习录/main_study/large_model/agent_tool_sse/H5/favicon-squid.svg`
- 相同目录的 `favicon-squid.png` 用作图像生成参考。

保留粉色三角头、奶油色眼睛、深色瞳孔、弯曲触手。蓝色工具改为相机，大镜头代表网页截图，奶油色星光代表快门。主色：粉色 `#ee80b1`、相机蓝 `#3e77c2`、深蓝 `#123654`、奶油色 `#fff0c5`。

采用 **内置 imagegen** 生成概念图，随后将造型整理为可编辑、纯色、透明背景的 SVG 定稿；运行图标由 SVG 直接导出，边缘整洁且可重复构建。参考项目的原始文件保持原样。

## 文件

- 最终源文件：`../icons/scrollshot-squid.svg`
- PNG：`../icons/icon-16.png`、`icon-32.png`、`icon-48.png`、`icon-128.png`、`icon-256.png`、`icon-512.png`
- 初始概念：`squid-camera-concept.png`
- 浅/深背景与原生尺寸预览：`icon-preview.html`、`icon-preview.png`
- 重新导出：项目根目录执行 `npm run icons`，或运行 `scripts/make-icons.ps1`。开发环境需要已安装本项目的 Playwright 依赖和 Edge；已生成图标的插件运行不依赖它们。

16 px 导出省略 SVG 的 `.fine` 装饰，减少缩小时的视觉噪声。全部 PNG 保留真实 alpha 通道，四角透明。工具栏/扩展管理页使用 manifest 中的 PNG；弹窗与结果页使用 128 px 图源；标签页使用 32 px 图标。

## 图像生成提示词

模式：内置 image_gen，透明背景；未使用 CLI/API 密钥流程。

### 概念生成（最终矢量造型的参考）

```text
Use case: logo-brand.
Asset type: a finished square browser-extension icon for ScrollShot, a scrolling screenshot app.
Input image 1 is a character identity and palette REFERENCE ONLY, not an image to overwrite.
Primary request: redesign this same cute pink squid as a cheerful little photographer, holding a blue camera with two curling tentacles and pointing the large lens toward the viewer, ready to take a photo.
Preserve the reference's recognisable pointed triangular squid head, soft coral pink (#ee80b1), cream oval eyes with dark navy pupils and tiny friendly smile, rounded curling tentacles with a few cream suction dots, and medium blue (#3e77c2) equipment. Remove the original wrench, screwdriver and green plus. The camera is the single prop, chunky blue body with one big dark navy circular lens and a light aqua lens glint. Keep both eyes and the triangular forehead clearly visible above it. Keep 4 lower tentacles spread in a balanced compact silhouette, plus the two gripping the camera.
Style: very clean flat vector-like mascot logo, smooth precise edges, strong simple shapes, charming and consistent with the reference, no texture, no pixel stair steps, no 3D, no gradients, no drop shadows. A small cream four-point shutter sparkle next to the camera may be used but do not add scenery.
Composition: one centered mascot icon only, front view, compact near-square silhouette filling about 88 percent of the canvas, generous clean separation of pink body from blue camera, robust shapes that remain recognisable at 16 and 32 px, transparent background with real alpha, no colored tile, no words, no letter S, no typography, no watermark, no mockup, no variant sheet.
```

### 透明边缘清理尝试

生成过程尝试了以下清理提示；最终采用 SVG 整理并导出的制作方式。

```text
Edit the attached generated squid photographer logo.
Keep the exact same mascot identity, pointed head silhouette, large cream eyes, smile, blue camera, lens, curled tentacles, composition and palette. This is a production cleanup pass for a browser extension icon, not a new concept.
Remove ALL the stray red, pink, orange and purple speckles/flecks outside the mascot. Every pixel outside the main squid/camera silhouette and the one cream shutter sparkle must be truly transparent. Clean, smooth tightly antialiased contour with no noisy translucent fringe, no glow or color contamination. The transparent gaps between the lower tentacles must be perfectly clean.
Convert the interior rendering to solid flat vector-style color areas, no gradients or texture. Make the upper pink head one flat coral-pink #ee80b1 region with its existing small light-pink forehead highlight. Keep the camera medium blue #3e77c2, navy lens, and aqua lens highlights. Do not change its pose or add any objects, symbols, outlines, borders, letters or background.
Output a single centered finished icon with real transparent alpha.
```

