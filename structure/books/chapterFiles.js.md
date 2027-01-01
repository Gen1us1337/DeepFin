# src/books/chapterFiles.js

## 职责
v0.3.0 机械拆章（纯本地、不调用 AI）的文件命名与安全 basename 工具：把章节标题规范成 Windows 安全文件名片段，生成 `第001章-标题.txt` 名称与 index→文件清单；防止路径穿越/非法字符/过长/重名。由 `BookStore` 写/读 `data/books/<id>/chapters/` 使用。

## 导出与签名
- `CHAPTERS_DIR='chapters'`、`CHAPTER_INDEX_FILE='index.json'`、`CHAPTER_FILE_MAX_TITLE=60`。
- `chapterFileTitle(title, index = 0) -> string`：去换行；剥离 `第一章/第 001 章/Chapter 1` 等序号前缀；Windows 非法字符 `\/:*?"<>|` 与控制字符替换 `_`；压空白、去尾部点/空格；超过 60 截断；空则 `第${index+1}章`（或“未命名”）。
- `chapterFileName(index, title) -> '第NNN章-标题.txt'`（序号 0 基 → 显示 index+1，至少 3 位补零，更多位按实际）。
- `safeChapterBasename(name) -> string|null`：只接受单层 basename、无 `/`、`\`、`..`、控制字符、`.txt` 结尾、长度 ≤180；否则 null。
- `buildChapterFileManifest(chapters = []) -> [{index,title,file}]`：按 index 升序，每章一个稳定文件名；若重名（理论上 index 前缀已避免）追加 `-2/-3`。

## 调用方式 / 示例
```js
chapterFileName(0, '第一章 雾港的旧钟'); // '第001章-雾港的旧钟.txt'
safeChapterBasename('../evil.txt'); // null
```

## 依赖 / 数据流
无内部依赖；`src/storage/bookStore.js` 导入后写入 `chapters/<file>`（正文 `extractPlainText(chapter.content)`，不含插图标记）与 `chapters/index.json` `{schemaVersion:1, updatedAt, files:[{index,file,title,chars}]}`；重命名/正文更新时用 `chapterFileName` 生成新名并清理旧文件。`tests/token-saving.test.mjs` 覆盖命名/安全/重名/导入/重命名/更新/补拆分。

## 限制 / 备注
仅 ASCII/中文安全的文件名清理；不保留标题里的 `第 N 章` 前缀（由文件名序号承担）；重名比较不区分大小写；不适用于非 Windows 非法字符差异（其它平台也保持同等限制）。
