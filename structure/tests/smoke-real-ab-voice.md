# tests/smoke/real-ab-voice.mjs

## 职责
v0.5.0 去 AI 味 P0+P1 小样本真实 A/B（笔记 08 §5.9）：同作品/同大纲/同前情/同口味档案/同例句/同温度，旧提示词（git HEAD=v0.4.3）vs 新提示词各写 2 章（第 2、3 章，目标 700 字），收集 before/after 片段、AI 味词/句式命中、句长变异系数、耗时、usage 与费用估算，写入发布说明。

## 运行方式 / 安全边界
`node tests/smoke/real-ab-voice.mjs`（或加入 npm script 由人工执行；不进 npm test）。
- 读取项目根 `.env.local`（`loadEnvFile` 到局部 env，不打印密钥）；`startTestApp({ env: {...env, DEEPFIN_DISABLE_UPDATE_CHECK:'1'} })` 使用临时数据目录 + 端口 0（随机端口，不是 8787），仅调用 app 内的真实 `LLMAdapter`；不碰 `dist/data`、不杀任何用户进程。
- 旧模块：`execFileSync('git', ['show','HEAD:src/creation/prompts.js'])...` 导出到 `tests/.tmp/ab-old/`（prompts/clicheWords 无 import；context 的 `../retrieval/bm25.js` 与 `./contentMarkdown.js` 改写为绝对 file URL），再动态 import。依赖 git 历史中存在 v0.4.3 提交（5027c42）。

## 数据与调用
- 脚本内置样例：project（雾港来信/第三人称限知/原创参照）、profile（含 style/structure/plot_type 引文）、globalTaste（含 quotes）、bible（林晚有 speechTics/speechExamples/speechAvoid；周叙白用 traits/detailed 兜底；world/foreshadowing）、上一章约 1000 字原文、两章大纲；口味档案/全局/例句均由同一假数据喂给旧/新 context。
- 每次：`llm.chat({ messages: buildChapterMessages(...), taskId:'chapter.write', temperature:0.85, maxTokens:1600, timeoutMs:240000, retries:0, thinking:'off' })`；官方 DeepSeek max_tokens 由 v0.4.3 规则自动 393216；旧/新调用参数一致。4 次调用预计 ~¥0.04（峰值价估算）。
- 指标 `statText(text)`：字数/句数/平均句长/句长 CV；`scanClicheWords(plain, DEFAULT_CLICHE_WORDS)` 命中数与每千字；正则计数：notAbutB/withSuffix/voiceNotLoud/asIf/tellEmotion/microExpr/climaxTail/softVoiceTags/exclaim。

## 输出
- 写 `tests/smoke/last-ab-voice.json`（gitignore）：`{ranAt, ok, error, model, params, rows:[{chapter,version,model,ms,inputTokens,outputTokens,promptChars,promptText,content,metrics}], totals, cost, samples}`；stdout 仅脱敏摘要（模型/耗时/指标/费用估算），不输出密钥；样例文本为脚本内置虚构内容，非用户数据。
- 失败（无 Key/通道未配置/网络）在 `error` 如实记录；不影响应用数据。

## 2027-01-01 实测
- deepseek-flash、thinking=off；4/4 成功；old 8.67s / new 11.56s；输入 old 2903 / new 5466 tokens，输出 old 1350 / new 1720；估算费用高峰 old ¥0.0166 / new ¥0.0247 / 合计 ¥0.0413（空闲约减半）；套话/千字、微表情、心理告知、升华预告、万能声线 old/new 均为 0；句长 CV ch2 0.759→0.665、ch3 0.768→0.844；提示词字符 ch2 2402→4261、ch3 1814→3611；新版动作/小物件/生活细节更具体、输出更长。未做人工盲评。
