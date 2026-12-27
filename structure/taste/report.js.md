# src/taste/report.js

## 职责
把单书口味档案（`profile.json`）渲染为可读的 Markdown 报告（`data/books/<id>/report.md`，也用于 `GET /books/:id/report`）。纯函数、无 I/O；不包含密钥或本机绝对路径。

## 导出与签名
- `export function buildReportMarkdown(profile, meta = {}) -> string`
  - 标题：`# 《${bookTitle}》口味报告`（书名取 `profile.bookTitle || profile.book || meta.title || '未命名'`）。
  - 信息行：作者、约字数、章数、分析时间、模型（有则显示）；`profile.sample===true` 时加醒目示例提示。
  - `## 总体画像`：`> overall`。
  - `## 文风` / `## 结构` / `## 内容`：每条 `- **标签**：结论（出现 N 次）`，下附 `  > “引文” —— 出处` 行；空则写“（暂无通过校验的条目）”。
  - `## 雷点 / 回避`：`- **类型**【强/弱】：结论` + 引文 + `  - 依据：evidence`（若有）。
  - `## 偏好情节类型`：每个 `### 类型`，`how_it_is_written` 段落 + 引用块。
  - `## 我的补充说明（最高优先级）`：`profile.userSupplement` 非空时输出。
  - `## 分析说明`：分块统计（blocks/blocksOk/blocksFailed）、引文/条目保留与丢弃数、降级提示、逐条 `warnings`、默认偏好声明。
- 内部：`quoteLines(quotes)`、`freqBadge(entry)`。

## 调用方式 / 参数 / 返回
```js
import { buildReportMarkdown } from './report.js';
const md = buildReportMarkdown(profile, { title: meta.title, author: meta.author, charCount, chapterCount });
await bookStore.saveReport(bookId, md);
```
`meta` 仅用于书名/作者/字数的回退值；`BookAnalyzer` 传入 `{...meta, chapterCount: chapters.length, charCount: sum}`。`report.md` 在分析各阶段（保存档案后、收尾）重新生成以包含最新 warnings。

## 依赖
无内部/外部依赖。被 `taste/analyzer.js`、`taste/demo.js` 使用；`tests/pipeline.test.mjs` 断言标题/四层/情节类型/补充说明/降级说明/示例提示。

## 数据流
`profile` 对象 → Markdown 字符串 → `BookStore.saveReport` 写 `report.md` → API 读取（JSON 或 `?raw=1` 的 `text/markdown`）。示例书报告 `sample:true` 带示例提示。

## 示例
```markdown
# 《雾港来信》口味报告

作者：林晚 · 约 1104 字 · 3 章 · 分析时间：… · 模型：deepseek-flash

## 总体画像

> 你偏爱克制留白的叙事，把情绪藏在物件与停顿里。

## 文风

- **句法**：长短句交错，收束干净。（出现 1 次）
  > “雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。” —— 第 1 章
```

## 限制 / 备注
纯文本渲染，不转义 Markdown 特殊字符（引文/结论按原文输出；显示端自行按 Markdown 渲染，本机数据来源可信但仍建议前端转义 HTML）；不生成 HTML/PDF；表格布局未使用；章节标题等由 `meta` 回退。若 `profile.overall` 为空（不应发生）显示“（暂无）”。
