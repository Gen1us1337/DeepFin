# tests/v050-voice.test.mjs

## 职责
v0.5.0 去 AI 味 P0+P1 单元测试（笔记 08 §5）：验证 CHAPTER_SYSTEM/EDIT_SYSTEM 的具体约束、写作/编辑消息构建器注入【人物口吻卡】【最近原文锚点】与避免句式、context 的 buildRecap(1300+开头 300)/buildRecentAnchor(≤2400 预算顺序)/buildCharacterVoiceCards(每人 ≤300 字、speechExamples 取 2 句、traits/detailed 兜底)/口味档案原文锚点(≤80 字、跳金句)/例句短标签(≤3 条、去鉴赏格式)、speechExamples/speechAvoid 的 schema 清洗与故事圣经旧数据兼容、词表增补与 DEFAULT_CLICHE_PATTERNS。

## 用例（7）
1. CHAPTER_SYSTEM 约束清单 + 保留硬要求 + 旧抽象句已替换。
2. EDIT_SYSTEM 续写/润色边界 + 保留语气词/口误/重复/停顿不改顺 + 具体去 AI 味清单。
3. buildChapterMessages/buildEditMessages：注入口吻卡/最近原文锚点/避免句式；固定 system 不含易变 marker；缺省占位与默认句式；顺序（口吻卡在人物卡后、锚点在前情后、用户要求末尾）。
4. buildRecap 默认 1300 + 开头 300（短章全文不重复；显式 previousEndingChars 生效）；buildRecentAnchor 顺序/预算/夹取/第一章为空/短章全文。
5. buildCharacterVoiceCards（speechTics/示范 2 句/忌/≤300 字/旧数据 traits+detailed 兜底/不出场不注入/空人物）；buildOnstageCharactersText 口吻/示范/禁用腔调。
6. buildTasteProfileText 原文锚点（跳金句、条数与 ≤80 字、全局 quotes 可选）；formatExamplesForPrompt 最多 3 条、短标签、无书名/场景鉴赏、maxChars。
7. sanitizeOutline/sanitizeCharacterExtract/normalizeCharacter/buildBibleFromOutline 口吻字段清洗与流转；DEFAULT_CLICHE_WORDS 增补与去重、DEFAULT_CLICHE_PATTERNS、clicheConstraintText/avoidWordsForText。

## 依赖 / 运行
node:test + node:assert/strict；导入 src/creation/{prompts,context,validate,bibleService}.js、src/taste/clicheWords.js。`npm test`（npm test 自动包含 tests/*.test.mjs）。

## 备注
断言只覆盖提示词文本/清洗/上下文，不发起任何模型调用；真实 A/B 见 tests/smoke/real-ab-voice.mjs。

## v0.5.3 增补
- 口吻卡进入稳定前缀（人物口吻卡 < 出场人物卡 < 相关伏笔）；动态区顺序改为 例句 < 前情摘要 < 最近原文锚点；标签更新为「…易变；仅在未使用上一章全文时提供」（编辑为「仅在未使用上一章上下文时提供」）；缺省占位断言改为「（未提供最近原文锚点）」+「（本章为第一章或前文尚无正文，无上一章上下文）」。

