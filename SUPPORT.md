# 配置「投喂作者」

插件弹窗最底部、截图结果页底部都有默认折叠的「投喂作者」。展开后显示图片和链接；点击「在新标签页查看大图与链接」打开独立展示页，点击图片可打开原图。界面文案跟随插件的 9 种语言切换。

## 1. 放置图片

把自己的收款码或其他支持图片复制到项目内的 **`support/images/`**，例如：

```text
support/
  config.json
  images/
    wechat.png
    alipay.png
    other.jpg
```

推荐 PNG、JPG、WebP；为方便扫码，请保留二维码四周的白边。图片等比例完整展示，不裁剪。最多 5 张，通常放 2～5 张；也允许只保留 1 张或只展示链接。默认提供 2 个空图片位置，等待你填写，未配置时不会出现真实收款码。

## 2. 编辑配置

用编辑器打开 **`support/config.json`**，按实际文件名填写 `images`，按实际网址填写 `links`。例如（下方网址是示例，务必换成自己的地址）：

```json
{
  "enabled": true,
  "intro": "如果这个工具对你有帮助，欢迎投喂作者，谢谢支持！",
  "images": [
    { "src": "images/wechat.png", "label": "微信支付" },
    { "src": "images/alipay.png", "label": "支付宝" }
  ],
  "links": [
    { "label": "支持作者", "url": "https://example.com/support" },
    { "label": "作者主页", "url": "https://example.com/" }
  ]
}
```

| 字段 | 如何填写 |
| --- | --- |
| `enabled` | `true` 显示该栏目；`false` 隐藏弹窗和结果页中的栏目。 |
| `intro` | 展开后说明；空字符串 `""` 使用随界面语言切换的默认感谢文案。可用 `\n` 换行。 |
| `images` | 图片列表，按配置顺序显示，最多 5 项；增加/删除整条对象即可调整数量。`[]` 不显示图片。 |
| `images[].src` | **相对于 `support/` 的路径**，必须以 `images/` 开头，例如 `images/wechat.png`。使用 `/`，不要填写 `C:\…`、`file://` 或远程图片网址。空字符串显示待配置占位。 |
| `images[].label` | 图片下的名称；留空自动显示「支持方式 1」等。图片点击后在新标签页打开原图。 |
| `links` | 多个跳转链接，数量没有固定上限，按配置顺序显示；`[]` 隐藏链接列表。 |
| `links[].label` | 可点击的链接名称；留空使用目标网站域名。 |
| `links[].url` | 完整的 `https://…` 或 `http://…` 地址；点击后在新标签页打开。空地址忽略。 |

JSON 不支持注释，最后一项后面不要加逗号。超过 5 张图片、JSON 语法或链接协议错误时，该栏目会显示配置提示，截图功能仍可使用。图片路径对应的文件不存在时，会在该图片位置显示加载失败提示。

## 3. 应用修改

1. 保存配置与图片。
2. 打开 Edge 的 `edge://extensions`，找到 **YT ScrollShot**，点击「重新加载」。
3. 重新打开插件弹窗，滚动到底部展开「投喂作者」检查。已打开的结果页或支持页需刷新。
4. 如果要分发，执行 `powershell -ExecutionPolicy Bypass -File scripts/package.ps1`；生成的 `dist/yt-scrollshot-edge.zip` 会自动包含配置、支持页和 `support/images/` 中的图片。仅更改源码文件不会更新已经生成的 ZIP。

## 可选：作者内容也提供多语言

`intro` 和各项 `label` 既可以写普通字符串，也可以写按语言区分的对象，例如：

```json
{
  "zh-CN": "微信支付",
  "zh-TW": "微信支付",
  "en": "WeChat Pay",
  "ja": "WeChat Pay"
}
```

支持的语言键：`zh-CN`、`zh-TW`、`en`、`ja`、`hi`、`es`、`pt-BR`、`fr`、`ru`。优先当前界面语言，其次英文、简体中文，再使用其他已填文案；未填任何文案则使用默认提示。你写成普通字符串的内容会原样展示，不会自动翻译。

例如，把一项改为：

```json
{ "src": "images/wechat.png", "label": { "zh-CN": "微信支付", "en": "WeChat Pay" } }
```

图片随扩展一起打包，本栏目不会自动向外部网站请求图片，也不需要新增权限；只有用户点击配置的链接时才会打开目标网址。
