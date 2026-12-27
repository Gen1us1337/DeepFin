# public/js/ui.js

## 职责
前端 UI 工具层：HTML 转义、格式化、封面生成、剪贴板、toast、模态框与确认框、错误文案归一、任务阶段映射、事件总线 emit/on、空状态模板等。

## 导出与签名
- 图标：`export { icon }`（来自 `icons.js`）。
- 事件：`emit(name, detail)`（在 `document` 上派发冒泡的 `CustomEvent`，detail 为 `detail`）；`on(name, fn)`（返回解绑函数）。
- DOM：`$(sel, root=document)`、`$$(sel, root=document): Element[]`。
- 文本/格式：`esc(value)`（HTML 转义含引号，防注入）；`clipText(value, max=80, suffix='…')`；`fmtWords(n)`（如「1.2 万字」）；`fmtNum(n)`；`fmtDateTime(iso)`（本地时间 YYYY-MM-DD HH:mm）；`timeAgo(iso)`（刚刚/N 分钟前/N 小时前/N 天前/日期）。
- 封面：`coverHtml(title, author, seed, cls='')`：生成 `.cover.cv-1..7`（按 seed 哈希）的书封 HTML（默认纯 CSS 纹理 + 书名/作者，无图片）。
- 口味：`deriveKeywords(profile)`：从单书档案标签/关键词抽取关键词 chips（去重、限数）。
- 进度：`setProgressWidth(el, percent)`：把百分比夹到 0~100 并写 `el.style.width`。
- 剪贴板：`copyText(text)`（优先 `navigator.clipboard.writeText`，失败用隐藏 textarea + `execCommand('copy')`，返回 boolean）；`copyWithToast(text, okMessage='已复制到剪贴板')`。
- toast：`toast(message, kind='info', {timeoutMs}={})`：`kind` ∈ `success|info|warn|error`，插入 `#toastRoot`（`.toast.toast-{kind}`），自动消失（带关闭按钮、不阻断点击）。
- 模态框：`hasModal()`；`openModal({html, className='', ariaLabel='', onMount, onClose, dismissible=true, initialFocus})`：在 `#overlayRoot` 创建 `.overlay > .modal`，锁 body 滚动，ESC/点击遮罩关闭（仅 dismissible），Tab 焦点圈定，`onMount(modalEl)` 在 DOM 插入后调用，返回 modal 元素；`closeModal(result, {silent=false})`：关闭当前模态框并回调 `onClose(result)`。
- `confirmDialog({title, text='', html='', confirmText='确认', cancelText='取消', danger=false}): Promise<boolean>`：基于 `openModal` 的确认框，按钮 `[data-confirm="yes"|"no"]`；ESC/遮罩视为取消；无返回 false。
- 错误/阶段：`isModelConfigError(err)`（`err.code === 'MODEL_NOT_CONFIGURED'`）；`errorText(err)`（提取 `ApiError.message`/`err.message`/网络错误中文兜底）；`stageLabel(stage)`（任务阶段中文名）；`analysisStepIndex(stage, progress=0)`（分析阶段 → 步骤索引 0..n）；`safeExternalUrl(url)`（仅 http/https 返回，否则空串）。
- 常量：`DATA_DIR_LABEL = 'data/（项目根目录下，已 gitignore）'`。
- `emptyState(iconName, title, text, actionHtml=''): string`：统一空状态 HTML。

## 调用方式 / 参数 / 返回
```js
import { toast, openModal, closeModal, confirmDialog, errorText, esc } from '../ui.js';
toast('已保存', 'success');
if (await confirmDialog({ title:'删除？', danger:true, confirmText:'删除' })) { … }
openModal({ html, ariaLabel:'…', onMount(el){ el.addEventListener('click', …); } });
```
页面/弹窗应始终使用 `esc()` 处理来自 API 的文本再拼入模板。

## 依赖
`public/js/icons.js`；浏览器 `navigator.clipboard`、`document`、`setTimeout`。无第三方库。

## 数据流
- 事件：`emit('books:changed')` → `document` 监听者（`app.js`、页面）刷新数据；`app.js` 依赖此机制在导入/分析/删除后刷新侧栏与列表。
- 模态框：`openModal` 创建 `#overlayRoot .overlay`，`closeModal` 移除并调用 `onClose`；`app.js` 路由切换时以 `closeModal(undefined,{silent:true})` 静默关闭。
- toast：`#toastRoot` 追加节点，超时移除；不会阻塞点击。

## 示例
```js
// 原文证据链接
const rows = quotes.map(q => `<li><span class="ev-text">${esc(q.text)}</span><span class="ev-src">—— ${esc(q.source||'')}</span></li>`).join('');
```
```js
await copyWithToast(quote.text, '原文例句已复制');
```

## 限制 / 备注
- `openModal` 同一时间只保留一个模态框（新的调用会先关闭旧的）；不支持嵌套弹窗。
- `confirmDialog` 通过 `openModal` 复用同一单一模态，若已在模态框内调用会替换当前模态框（页面已避免此情形）。
- 剪贴板 API 在非安全上下文/无权限时自动降级到 `execCommand('copy')`；Electron 壳允许 `clipboard-sanitized-write` 权限。
- 所有动态文本必须 `esc()`；`coverHtml` 仅输出由标题/作者转义后的字符串。
