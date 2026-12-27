# public/app.js

## 职责
占位页脚本（浏览器原生 ES module，无依赖）：主题选择与持久化（`deepfin.theme`，支持 light/dark/system 并监听系统配色变化）；点击“刷新状态”或加载时读取 `GET /api/v1/health` 与 `GET /api/v1/settings`，以 `textContent` 更新四张状态卡（服务/版本/文本模型/向量检索/访问保护）。不提交 Token，不写任何业务数据。

## 导出与签名
无导出（模块副作用脚本）。模块内函数：
- `resolveTheme(choice) -> 'light'|'dark'` — `light/dark` 原样；其它读 `matchMedia('(prefers-color-scheme: dark)')`。
- `applyTheme(choice)` — 写 `document.documentElement.dataset.theme` 与 `dataset.themeChoice`，设置主题按钮 `aria-pressed`。
- `setText(id, text)` — `document.getElementById(id).textContent = text`（安全写入）。
- `async getJson(path) -> {status, ok, body}` — `fetch(path, {headers:{Accept:'application/json'}, cache:'no-store'})`，容错解析 JSON。
- `async refresh()` — 先显示“检测中…”；调 `/api/v1/health` 填 `status-service`（运行中 / 服务异常 / 无法连接）与 `status-version`，`status-token`（API Token 是否启用）；调 `/api/v1/settings`（需无 Token；401 时把模型卡显示为“受 API Token 保护”）：`status-text`（已配置 / 未配置…）、`status-text-model`（provider · model（备用 proModel））、`status-embedding`（本地关键词 / 已配置 / 未配置，自动回退本地）、`status-embedding-model`（provider · model）。
- `initTheme()` — 读取 `localStorage['deepfin.theme']`（默认 `system`）、绑定三个主题按钮点击、监听系统配色变化（仅当选择为 system 时重应用）。
- 顶层执行：`initTheme(); document.getElementById('refresh')?.addEventListener('click', refresh); refresh();`

## 调用方式 / 参数 / 返回
由 `public/index.html` 以 `<script type="module" src="/app.js">` 加载；CSP 要求脚本外链且只允许同源 `fetch`（`connect-src 'self'`）。后端接口需在本机回环地址（Host 校验）。

## 依赖
浏览器 `fetch`、`localStorage`、`matchMedia`、`document`；后端 `GET /api/v1/health`、`GET /api/v1/settings`；无第三方库/无构建。

## 数据流
页面加载/点击刷新 → `refresh()` → `getJson('/api/v1/health')`/`('/api/v1/settings')` → `setText` 更新状态卡；主题按钮 → `localStorage` + `applyTheme`。响应中的状态仅用于展示（模型是否已配置、掩码不展示）。

## 示例
```js
// 启用 API Token 后：settings 返回 401 → 状态卡显示“受 API Token 保护（在请求头携带 Bearer 后可读取设置）”，不向用户索要或存储 Token。
```

## 限制 / 备注
仅只读状态展示；不处理 SSE/任务/导入等交互；`system` 主题跟随系统变化；若 `localStorage` 不可用则按 `system` 处理（try/catch）；脚本更新状态卡全部使用 `textContent`，不拼接 HTML。
