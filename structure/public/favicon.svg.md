# public/favicon.svg

## 职责
站点图标（favicon）：40×40 圆角方块 + 青蓝底（`#0b7f95`）+ 白色线条鱼形标志（与占位页 `brand-mark` 同一图形的简化版），与品牌「知鱼 DeepFin」一致。

## 导出与签名
静态 SVG 文件（`xmlns="http://www.w3.org/2000/svg"`、`viewBox="0 0 40 40"`）：`<rect rx="10" fill="#0b7f95">` + 鱼身路径（`stroke="#ffffff" stroke-width="2"`）+ 眼睛圆点。无脚本、无外链。

## 调用方式 / 参数 / 返回
`public/index.html` 用 `<link rel="icon" href="/favicon.svg" type="image/svg+xml">` 引用；静态服务按 `.svg` 返回 `image/svg+xml`；浏览器直接请求 `/favicon.svg`。

## 依赖
无。与 `design/README.md` 中品牌描述（极简细线条小鱼）保持同一语言；不引用任何设计稿二进制图片。

## 数据流
不适用（静态资源）。

## 示例
```html
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
```

## 限制 / 备注
使用固定亮色青蓝底，不随亮/暗主题切换（占位图标）；如需暗色变体可后续加 `prefers-color-scheme` 媒体查询或替换 SVG。
