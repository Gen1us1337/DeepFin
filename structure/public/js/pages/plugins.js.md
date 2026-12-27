# public/js/pages/plugins.js

## 职责
插件市场页（`#/plugins`）：已安装插件列表（名称、id、版本、作者、安装时间、描述、权限声明、注册格式、状态徽标「已启用/已禁用/加载失败」、启用/禁用/卸载按钮）、插件市场注册表列表（`GET /market`：条目名、id、版本、作者、描述、权限、占位条目「占位 · 未上架」、已安装/可安装/暂未上架标签与安装按钮）、PDF/DOCX 占位说明条（「PDF / DOCX 解析插件：接口已就绪，解析插件后续上架」类文案来自注册表/内置占位）、「刷新市场」按钮、本地 zip 安装（隐藏 `#pluginZip` 文件框 + 按钮 `pick-zip` → `POST /plugins/upload`，含 `.import-error` 反馈）、加载/错误/空状态；操作后 `store.invalidate('plugins')` + `emit('plugins:changed')`（外壳刷新侧栏「已安装插件」）并重载本页状态。

## 导出与签名
- `export async function renderPlugins(container, ctx): Promise<void>`：状态 `{loading, error, installed[], market, marketError, busy, uploading}`；`load(showLoading)` 并行 `GET /plugins`（`data.plugins`）与 `GET /market`（注册表 + 安装状态）。动作委托 `[data-plugin-action]`：`install`（`POST /market/install {id}`）、`enable`（`POST /plugins/:id/enable`）、`disable`（`POST /plugins/:id/disable`）、`uninstall`（确认框 → `DELETE /plugins/:id`）、`refresh-market`（重新拉取 `GET /market`，可带 `?refresh=1`）、`pick-zip`（触发 `#pluginZip.click()`）；`#pluginZip` 的 `change` → `api.upload('/plugins/upload', FormData)` → 重载并 toast；`ctx.onCleanup` 移除监听（文件输入监听挂容器委托）。

## 调用方式 / 参数 / 返回
由 `app.js` 路由 `plugins` 调用；`app.js` `scroll-market` 动作（侧栏「查看插件市场」与导入弹窗「前往插件市场」）会 `navigate('/plugins')` 后滚到 `#marketSection`；页面骨架包含 `<section id="marketSection">`。返回体以真实 API 为准：安装/启用/禁用/卸载成功返回插件信息或 `{ok:true}`，失败抛 `ApiError`（toast/内联错误）。

## 依赖
`api.js`、`store.js`（`loadPlugins`、`invalidate('plugins')`）、`ui.js`（`icon/esc/timeAgo/fmtDateTime/confirmDialog/toast/errorText/emptyState/emit`）。

## 数据流
进入页面 → 读已安装插件 + 市场（缓存失效时重新请求）→ 渲染两区（PDF/DOCX 占位条目不可安装，仅提示）；安装 → `POST /market/install` → 成功后 `store.invalidate('plugins')` + `emit('plugins:changed')` + `load(true)`（toast：安装并加载成功/失败原因）；禁用/启用 → POST → 同流程；卸载 → 确认 → DELETE → 同流程；安装/上传后侧栏「已安装插件」由 `plugins:changed` 刷新（已验证）。本地 zip 安装为真实上传（后端校验 manifest 与大小）。

## 示例
```js
await api.post('/market/install', { id: 'example-markdown-format' });
await api.post('/plugins/example-markdown-format/disable');
await api.del('/plugins/example-markdown-format');
```
UI 结构：
```html
<button data-plugin-action="install" data-id="example-markdown-format">安装</button>
<button data-plugin-action="uninstall" data-id="example-markdown-format">卸载</button>
```

## 限制 / 备注
- PDF/DOCX 解析插件尚未上架：市场仅展示占位条目（`占位 · 未上架`）与说明，按钮禁用，不提供虚假安装。
- 插件在宿主进程内加载（同一 Node 进程），提示只安装可信来源；卸载不会恢复已上传文件（原文件保留在参考书中）。
- 本地 zip 安装如果失败（manifest 校验/兼容性/大小）以 `.import-error` 文案反馈，不写入已安装列表。
- 页面与侧栏的列表缓存：操作路径会主动失效并触发事件；若直接用 API 安装（非界面），外壳需收到 `plugins:changed` 或重新导航后才会刷新侧栏（UI 正常路径无此问题；浏览器自测已通过事件通知）。
