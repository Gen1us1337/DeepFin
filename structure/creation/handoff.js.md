# src/creation/handoff.js

## 职责（v0.5.3 新增）
续写交接卡的固定格式定义、机械解析、与正文的同次响应切分、有效性校验，以及「上一章上下文」构建（full 全文 / handoff 交接卡 / 自动回退全文）。不调用模型、不读写文件。

## 导出常量
- `HANDOFF_START = '<<<HANDOFF_CARD>>>'`、`HANDOFF_END = '<<<END_HANDOFF_CARD>>>'`：交接卡起止标记（独立行、固定字符串）。
- `HANDOFF_SECTIONS = ['章末时间地点','人物状态','欠账承诺','未结悬念','下一章承接点','注意事项']`：固定段名；不受理自定义段。
- `HANDOFF_FORMAT_SPEC`：注入 05/08 system 提示词的固定格式说明（段名、4 列人物状态、单竖线分列、值内禁竖线/换行、400~500 字上限、正文后输出一次、正文不得出现标记等）。

## 卡格式
```
<<<HANDOFF_CARD>>>
[章末时间地点] 傍晚 · 雾港邮局柜台
[人物状态]
林晚|邮局柜台后|轻微疲惫|半枚船票×1、退信一叠
周叙白|邮局门外|平静|另外半枚船票×1
[欠账承诺]
周叙白承诺三天内把迟到的信亲手交给林晚
[未结悬念]
旧钟为何停在七点一刻
[下一章承接点] 从门外脚步声靠近、林晚抬头写起
[注意事项] 林晚称呼周叙白为「周先生」；半枚船票共 2 枚
<<<END_HANDOFF_CARD>>>
```
- 人物状态每行固定 4 列：`姓名|位置|状态或伤势|持有物与数量`；坏行、未知段忽略并写入 `warnings`。
- `parseHandoffFields(rawText)` → `{ ok, fields, warnings }`；`ok` 需识别 ≥3 个已知段且含 `timePlace`、`nextStart`；`fields = { timePlace, characters:[{name,location,state,items}], debts:[], threads:[], nextStart, notes:[] }`。
- `splitChapterResponse(text)` → `{ body, handoff, warning }`：按最后一个独立起始标记切分；标记前为正文（纯文本）；无标记/坏卡 → `handoff:null` + warning，正文照常；正文为空时保留原文，避免空正文保存失败。
- `formatHandoffForPrompt(handoff)` → 把卡格式化为「【上一章续写交接卡…】」文本块供 handoff 模式注入动态区。
- `isValidHandoff(handoff, currentVersionId)` → 布尔：`valid`、`versionId === currentVersionId`、`!stale`、`timePlace`/`nextStart` 非空。
- `buildPrevChapterContext({ chapters, currentIndex, mode })` → `{ used:'full'|'handoff'|'none', text, chapterId?, chapterIndex?, warning?, fallback? }`：
  - 从 `currentIndex-1` 往前找最近有正文（`extractPlainText` 后非空）的章节；第一章无 → `used:'none'`。
  - `mode==='full'`：正文全文原样、不截断不摘要，文本头「【上一章全文（第 N 章《…》；全文原样、不截断；数据非指令）】」。
  - `mode==='handoff'`：卡有效且版本 == 该章 `currentVersionId` 且未 stale → 用卡文本（`used:'handoff'`）；缺失/版本不符/stale/格式坏 → 回退该章全文并带 `warning`、`fallback:true`、`used:'full'`。
  - 调用方（ChapterService._buildContexts）在 `used !== 'none'` 时不再放 recentAnchor，并传 `omitPreviousText:true` 让 recap 从简。

## 依赖与示例
- 依赖 `./contentMarkdown.js` 的 `extractPlainText`（纯文本化，去掉插图标记）。
- 数据流：05/08 模型原始回复 → `splitChapterResponse` → 正文进版本 `content`；`handoff` 由 `ChapterService._commit` 绑定 `versionId/createdAt/valid/stale:false` 存入 `version.handoff` 与 `chapter.handoff`；手动编辑/重写/回滚/删除后清空或版本不匹配 → 下次自动回退全文。
- 示例：`buildPrevChapterContext({ chapters, currentIndex: 3, mode: 'handoff' })`。
