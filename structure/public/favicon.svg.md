# public/favicon.svg

## 职责
品牌图标（favicon 与桌面/网页共用视觉）：64×64 青蓝圆角方块（`#10A7C4`，`rx=16`）+ 白色鱼身线描（尾鳍、腹鳍折线）+ 白色眼点；与 `public/js/icons.js` 的 `fish` 图标、`build/icon.ico`（`scripts/make-icon.mjs` 生成的应用图标）为同一意象。

## 导出与签名
静态 SVG：`viewBox="0 0 64 64"`、`<rect fill="#10A7C4" rx="16">`、`<g fill="none" stroke="#FFFFFF" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">` 两条路径、`<circle cx="22.4" cy="30.6" r="2.4" fill="#FFFFFF">`。无脚本、无外链、无内联样式。

## 调用方式 / 参数 / 返回
`index.html` 中 `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`；`GET /favicon.svg` 返回 `image/svg+xml`；Electron 打包版窗口/任务栏图标用 `build/icon.ico`（同一鱼形）。

## 依赖
无。

## 数据流
不适用（静态资源）。

## 示例
```html
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
```

## 限制 / 备注
固定青蓝底，不随亮/暗主题切换；小尺寸下视觉清晰（桌面图标 16~256px 由 `make-icon.mjs` 另行生成）。
