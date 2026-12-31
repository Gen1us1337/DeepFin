# tests/smoke/real-keywords-suggest.mjs（`npm run smoke:keywords`）

## 职责
v0.2.0 阶段 3 的真实 API 小成本冒烟（手动运行，不属于 `npm test`）：用项目根 `.env.local` 的真实 DeepSeek 配置，在临时数据目录启动真实 `createApp` 服务，验证 **本地关键词检索 0 模型调用** + **AI 关键词建议（`keywords.suggest`）1 次真实调用** + 用候选词再做本地检索。**不分析书籍、不生成 embedding、不写 `data/`、不打印密钥**。

## 流程与断言
1. 读取 `.env.local`（`parseEnvText`，不打印值）；要求 `LLM_API_KEY/LLM_BASE_URL/LLM_MODEL`；在 `tests/.tmp/smoke-keywords-*` 建临时数据目录。
2. 统计 `chat/completions` fetch 次数并累加 usage；硬上限 `MAX_TEXT_CALLS=2`（正常 1 次，留 1 次给 LLMAdapter 内部重试）。
3. 导入 `tests/smoke/sample-book.txt`（3 章 1104 字，文件名「雾港来信-关键词冒烟.txt」）；验证 0 次模型调用。
4. `POST /keywords/search`：`keywords=[林晚(3),信(2),旧钟(1)]`、`excludeTerms=['回信']`、`minDistinct:1`、`limit:20`；断言排除词过滤 1 章（第 3 章）、命中 2 章、降序、高亮片段、`keywordStats`、打分参数 `k1=1.2,b=0.3,alpha=0.3`、`textCalls===0`。
5. `POST /keywords/suggest`：intent 描述「邮局当众重逢、克制但气氛僵住的修罗场」；断言 200、`taskId='keywords.suggest'`、候选 1–20 个、每个 2–16 字且权重 1–3 整数、去重、usage、`textCalls` 1–2。
6. 用前 4 个候选取 `{term,weight}` 再 `POST /keywords/search`：断言 200、降序、高亮区间有效、`textCalls` 不增加。
7. 结果写 `tests/smoke/last-keywords-result.json`（已 gitignore）：`ok/durationMs/steps/config（host+model，脱敏）/budget/localSearch/aiSuggest/aiCandidateLocalSearch`；退出码 0/1。

## 调用方式 / 依赖
- `npm.cmd run smoke:keywords`；`package.json` scripts `smoke:keywords`；依赖 `parseEnvText`、`createApp`、`createLogger`、临时目录 `tests/.tmp/` 与网络（DeepSeek 官方 API）。
- 结果文件已加入 `.gitignore`（`tests/smoke/last-keywords-result.json`），不入库。

## 真实运行结果（2027-01-01）
- **4/4 步通过**，约 6.0s；文本调用 **1/2 次**（`deepseek-flash`）；输入 640 / 输出 425 tokens；无 embedding/图片调用。
- 本地检索（权重 + 排除「回信」）：排除过滤 1 章，命中 2 章，最高相对分 93（可见最高分非 100，因为被排除章的 raw 仍计入全书 max），本地扫描 28.6ms，模型调用 0 次。
- AI 建议：`deepseek-flash` 返回 **12 个候选**（邮局、重逢、克制、当众、僵住、对峙、沉默、低头、客套、生疏、修罗场、冷场；权重 1–3，带理由），延迟约 2.4s。
- 候选词本地检索（邮局/重逢/克制/当众）：命中 3/3 章，103.7ms，模型调用仍 1 次；提示 `LOW_DISCRIMINATION`（这些词在 3 章均出现）。

## 限制 / 备注
- 真实模型的候选词取决于描述与模型输出，不保证与示例书高度相关；脚本只断言格式/数量/去重/权重等结构，不要求候选命中特定章节。
- 冒烟只验证 `keywords.suggest` 的文本调用；本地检索不花钱。若真实调用失败，脚本会如实输出错误码与已执行步骤（脱敏结果文件保留）。
