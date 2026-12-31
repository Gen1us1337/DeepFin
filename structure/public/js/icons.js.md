# public/js/icons.js

## 职责
内联 SVG 图标库：从已审批原型 `design/ui-prototype.html` 的 `<symbol>` 定义中提取 42 个图标，以 `icon(name, cls)` 输出带 `currentColor` 描边的 `<svg><use href="#…">` 或内联 path 字符串，保证离线可用（无图标字体/CDN，CSP 兼容）。运行时不再依赖原型 HTML 文件。

## 导出与签名
- `ICON_NAMES: readonly string[]`：可用图标名冻结数组（42 个，如 `fish/book-open/pen/sparkles/sliders/globe/plus/upload/file/x/check/info/zap/list/copy/link/refresh/trash/edit/users/sun/moon/clock/shield/folder/image/arrow-right/…`）。
- `icon(name, cls=''): string`：返回 `<svg class="ic …" viewBox="0 0 24 24" aria-hidden="true" focusable="false" …>…</svg>` HTML 字符串；未知图标名返回空字符串（不抛错），避免界面因缺图标崩溃。

## 调用方式 / 参数 / 返回
```js
import { icon, ICON_NAMES } from './icons.js';
const html = `${icon('plus')} 导入书籍`;   // 拼入模板字符串
el.innerHTML = icon('check', 'sm');
```
`cls` 用于附加类名（如 `rot90`）。返回值为 HTML 字符串（非 DOM 节点），调用方负责拼接到模板（`ui.js` 也 re-export `icon`）。

## 依赖
无（纯字符串常量）。被 `public/js/ui.js`（re-export）及全部页面/弹窗经 `ui.js` 使用；图标路径源自 `design/ui-prototype.html`。

## 数据流
无数据流。

## 示例
```js
icon('fish') // <svg class="ic" viewBox="0 0 24 24" …>…白鱼 path…</svg>
```

## 限制 / 备注
- 图标集合固定为原型抽取的 42 个；新增图标需在 `ICONS` 中加入并同步更新 `ICON_NAMES` 与本文档。
- `<svg>` 使用 `stroke="currentColor"`，颜色随文字/主题变量变化；`aria-hidden="true"`，按钮须自带文字或 `aria-label`（页面已遵循）。
- 与 `public/favicon.svg`、`build/icon.ico` 同为青蓝底白鱼品牌意象。

---

## v0.2.0 阶段 3 增补
- `ICONS` 新增 2 个内联路径图标（现共 **44** 个，仍为 24×24 currentColor 描边）：
  - `search`：`<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>`（关键词找情节 tab/按钮/章节搜索等，替代此前缺图标时的 `info` 回退）。
  - `chevron-up`：`<path d="M6 14.8l6-6 6 6"/>`（关键词结果「收起，只看前 50 章」）。
- 其余导出/调用方式不变；无新增依赖。
