# examples/plugins/example-markdown-format/

## 职责
可运行的官方示例插件「Markdown 书籍格式」：演示插件规范（`manifest.json` + ESM 入口 `activate(context)` + `registerBookFormat`）与市场安装流程；启用后注册 `markdown` 格式，支持 `.md` / `.markdown` 导入。同时作为 `tests/plugins.test.mjs`、`tests/api.test.mjs` 的测试夹具来源。插件完全自包含（不 import 宿主 `src/`）。

## 目录与导出
```
examples/plugins/example-markdown-format/
├─ manifest.json   {id:'example-markdown-format', name:'Markdown 书籍格式（示例插件）', version:'1.0.0', apiVersion:'1', entry:'index.mjs',
│                   permissions:['bookFormat'], contributes.bookFormats:[{id:'markdown', name:'Markdown 文本', extensions:['md','markdown']}], …}
└─ index.mjs       export function parseMarkdown(text, { filename } = {}) -> { title, author, chapters:[{title,content}], warnings }
                   export function activate(context) -> void   （调用 context.registerBookFormat({ id:'markdown', name:'Markdown 文本', extensions:['md','markdown'], parse(buffer, ctx) })）
```
- `parseMarkdown`（自包含导出，便于单测）：
  - 可选 YAML 风格头（`---` 开头、`键: 值` 行，读取 `title`/`author`，去引号），头部被跳过；
  - 第一个 `# 标题` 作为书名（若头部无 `title`）；之后书内再出现 `# 标题` 作为新分章起点；
  - `## 小节` 切分章节；首个章节标题之前的非空内容放入「卷首」并加 warning；
  - 各章 `content` 为标题后的行 join + trim；空章节被过滤；
  - 没有任何章节时整篇（去首尾空白）作为「正文」；空文档 → chapters=[] 且 warning「Markdown 文档为空」；
  - 书名缺省用文件名（`basenameNoExt`）；返回 `{title, author, chapters, warnings}`。
- `activate(context)`：`context.logger.info('示例插件已激活', {plugin, hostApi})` 后注册格式；`parse(buffer, ctx)` 读取 `Buffer.toString('utf8')` 调 `parseMarkdown`。
- 打包产物：`examples/market/packages/example-markdown-format-1.0.0.zip`（由 `scripts/build-market.mjs` 生成；含 `manifest.json`、`index.mjs`，stored ZIP，约 4.7KB）。

## 调用方式 / 参数 / 返回
```js
// 安装（二选一）
await fetch('http://127.0.0.1:8787/api/v1/market/install', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ id:'example-markdown-format' }) });
// 直接经 PluginManager：
await plugins.installZip(await (await import('../scripts/build-market.mjs')).buildPluginZip('examples/plugins/example-markdown-format').then(x=>x.buffer));
// 之后导入 Markdown：
const fd = new FormData(); fd.append('file', new File(['# 海边笔记\n\n## 第一章 潮声\n今晚的潮声很轻。\n'], 'a.md'));
await fetch('http://127.0.0.1:8787/api/v1/books/import', { method:'POST', body: fd });
// → 201，book.format='markdown'，formatName='Markdown 文本'，pluginId='example-markdown-format'，title='海边笔记'，chapterCount=1
```

## 依赖
运行时：宿主 `context.registerBookFormat`（`src/plugins/context.js` → `FormatRegistry.register`）；无 Node 标准库以外的依赖（仅用 Buffer/全局对象）。被 `scripts/build-market.mjs` 打包、`examples/market/registry.json` 引用、`tests/plugins.test.mjs` 与 `tests/api.test.mjs` 使用。

## 数据流
安装：市场注册表条目 → zip 解压到 `data/plugins/example-markdown-format/` → `activate` → 注册 `markdown`（`pluginId=example-markdown-format`）→ `FormatRegistry` 命中 `.md/.markdown`。导入：`ImportService` → `FormatRegistry.getByExtension('md')` → 插件 `parse(buffer)` → `parseMarkdown` → 章节 → `BookStore`。禁用/卸载：宿主注销 `markdown` 格式，`.md` 导入回到 `FORMAT_UNSUPPORTED`（或插件未装时）。

## 示例
```js
parseMarkdown('# 书名\n\n## 第一章 开始\n正文一\n\n## 第二章 继续\n正文二').chapters
// [{title:'第一章 开始',content:'正文一'},{title:'第二章 继续',content:'正文二'}]
```

## 限制 / 备注
- 故意保持简单：不做 Markdown 渲染、不解析链接/图片/表格；`#` 标题识别只匹配独占一行的 ATX 风格（行首 0 个空格）；首个 `#` 后的第一个 `##` 之前若还有普通文字，会成为第一个 `##` 章节的内容（因为 `current` 已开启）；不处理 Setext 标题（`===`/`---` 下划线）。
- 插件 `permissions` 仅声明；同进程运行无沙箱（见 `docs/PLUGINS.md`）。
- 修改示例插件后需重新 `npm run build:market` 更新 zip 与注册表，并运行 `tests/plugins.test.mjs`、`tests/api.test.mjs`。
