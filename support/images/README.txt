将收款码等图片复制到本目录，例如 wechat.png、alipay.png。
然后修改 ../config.json 中的 images：
{ "src": "images/wechat.png", "label": "微信支付" }

最多 5 张图片。空 src 显示待配置占位，不会生成或显示收款码。
建议使用 PNG、JPG 或 WebP，保留二维码周围的白边。
完整说明见项目根目录 SUPPORT.md。
