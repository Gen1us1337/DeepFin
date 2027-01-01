# 知鱼 DeepFin v0.2.1 发布说明（缺陷修复版）

- 发布日期：2027-01-01
- 版本：v0.2.1（桌面启动器程序集/文件版本 0.2.1.0）
- 定位：修复 v0.2.0 用户实测反馈的两个问题（272 章大书「逐章总评」失败、设置页「测试连接」偶发失败）与总评失败后的状态/UI 不一致；**不新增功能、不改产品需求**。
- 变更记录见 [CHANGELOG.md](../CHANGELOG.md)，接口/架构/前端/模型/开发文档更新见 §6。

## 1. 修复内容

### 1.1 272 章大书「逐章总评」失败（ANALYSIS_FAILED / 模型返回 JSON 无法解析或内容为空）

**根因（在用户数据只读副本上真实复现确认）**

- 用户 272 章书（《不妙，她们都在觊觎我》，111.7 万字）272 章逐章分析全部 `done`；`taste.reduce` 配置 `deepseek-flash` + `thinking=high`，`taste.map` 为 low。
- 旧实现把均匀抽样的 60 章记录（JSON 74,936 字符）一次送入 reduce，`max_tokens=8192`。DeepSeek 官方思考型模型的 reasoning tokens 计入 `max_tokens`：真实复现两次调用均 `finish_reason=length`、`prompt_tokens=39059`、`completion_tokens=8192`、`completion_tokens_details.reasoning_tokens=8192`、`contentLen=0`（reasoning 文本 13,034/17,898 字符），没有任何可解析的 content；同配置重试第二次同样失败。旧 `LLMAdapter` 只能报“返回内容为空或结构异常/JSON 无法解析”，且不含 finishReason/usage 细节。
- 真实复现任务 `t_myccblqx_927794acf164`：failed（约 57.6s），`error.details={causeCode:'MODEL_BAD_RESPONSE',attempts:2,basedOn:272}`。

**修复（`src/taste/analyzer.js`、`src/models/llm.js`）**

- **提高/阶梯输出预算**：`REDUCE_MAX_TOKENS=32768`（整本 reduce 同步）、`REDUCE_RETRY_MAX_TOKENS=65536`。首次 reduce 用 32768 并尊重任务/本次 override 的思考强度；若失败属于预算/截断/空内容/JSON 解析/结构异常类（`finishReason==='length'`、`truncated`、`MODEL_BAD_RESPONSE` 且含 内容为空/JSON/截断/结构异常），重试改用 65536 且临时 `thinking:'off'`（DeepSeek 官方 `reasoning_effort:'none'`；不写回设置），至少保留 1 次兜底尝试（`maxAttempts=max(2,1+maxMapRetries)`）。
- **自适应输入预算**：`buildReduceChapterPayload` 最多 60 章且记录 JSON ≤**80,000 字符**；按体量均匀抽样（保留首尾/顺序/去重）；`profile.stats` 新增 `reduceInputChars`、`reduceBudgetFallbackUsed`；`basedOnChapters` 仍为全部已完成章节数，`reduceSampledChapters` 为实际送入的抽样数（本书 60 章 / 74,940 字符）。
- **失败诊断**：`chatJson` 解析失败 details 带 `preview(前 200 字)/tail(后 200 字)/contentLength/finishReason/truncated/usage`，长度截断时明确文案；`_chatOnce` 空内容 details 带 `finishReason/truncated/emptyContent/preview/usage`；最终 `ANALYSIS_FAILED.details` 透传 `causeCode/attempts/basedOn/reduceMaxTokens/budgetFallbackUsed/finishReason/truncated/contentLength/preview/tail/usage`（preview/tail 已脱敏；最长 201 字符因省略号）。
- **用量如实**：模型已返回 usage 但内容为空/解析失败的调用也计入 `usage.calls/promptTokens/completionTokens`；`usage.retries` 计分析级重试（含预算兜底）。
- **保持质量链路**：四层结论、引文逐字校验、S1/S2（10 维）/S6、S3 例句与 embedding、可选 03 全局更新逻辑不变；仍为 60 章均匀抽样（记录过大才自适应减少）。

### 1.2 总评失败后的状态/UI 混乱

**修复**

- 后端 `_markFailure(bookId, taskId, err, info)` 重写：写 `lastError{code,message,at,mode,causeCode?,finishReason?}` 与 `lastRun{taskId,mode:'summarize',selective:false,status:'failed',startedAt,finishedAt,durationMs,usage,chaptersDone/Failed/Total,basedOnChapters,error{code,message,causeCode?,finishReason?}}`，并更新 `chapterProgress`；`status` 有旧档案 `analyzed` / 无档案 `failed`；不清理章节检查点、不覆盖旧档案，`profileStale` 按之前值保留（总评失败本身不改过期判定）。不再残留旧取消任务的 `lastRun`。
- 书页失败卡：标题「总评失败（章节分析已保留）」，说明“已完成的 N 章逐章分析结果完整保留，**不需要重新分析章节**；失败的只是总评。可点「重试总评 / 立即总评」重试；若仍失败，请检查模型配置（设置 → 模型与思考 → 口味分析·汇总/总评）或稍后再试。”；主按钮「重试总评」与次要「立即总评」均发 `summarize`（不再误触发逐章/整本 analyze）。
- 头部“上次运行”中文状态（完成/部分完成/已取消/失败/已中断）+ 失败原因（截 90 字）；总评取消卡「总评已取消」+「立即总评」；章节分析进度说明在总评失败时显示「上次总评失败：…检查点完整保留，不需要重新分析章节…」，不再与失败卡同时显示“总评已是最新”；toast 区分总评失败/取消。
- 刷新页面后仍能根据 `analysis.lastRun(mode=summarize,status=failed/cancelled)` 与 `lastError` 恢复失败/取消卡；总评失败后头部「立即总评」保持可用。

### 1.3 设置页「测试连接」偶发空内容

**根因**：旧 `testConnection` 以 `thinking:'auto'`、`max_tokens:16` 发“请只回复两个字符：OK”；思考型通道 reasoning 计入 16 tokens 时会把预算吃光，content 为空；未显式关闭思考、预算过小、空内容不重试。

**修复（`src/models/llm.js`，`/channels/test` 与 `/models/test` 共用）**

- 固定 `thinking:'off'`（DeepSeek 官方/OpenAI/custom → `reasoning_effort:'none'`；OpenRouter → `reasoning:{enabled:false}`；SiliconFlow → `enable_thinking:false`）；`max_tokens:64`、`temperature:0`、`timeoutMs:20000`。
- 成功判定改为**返回非空 content**（`reply` 截 80 字），不再依赖固定 “OK”；返回新增 `thinking:'off'`、`finishReason`、usage（含 `reasoningTokens`）。
- 最多 2 次尝试；仅在空内容错误或网络/超时/429/5xx 等瞬时错误时自动重试 1 次（间隔 300ms）；鉴权/参数错误不重试。
- 上游拒绝思考参数（400/422）时以 `lenientThinkingStrip` 无条件剥离思考参数重试一次，非思考型自定义通道不会因此失败。

## 2. 真实验证结果（2027-01-01，实际运行）

### 2.1 真实 272 章总评（官方 DeepSeek，**用户数据副本**）

运行：`node tests/smoke/real-summarize-book.mjs --data tests/.tmp/verify-v021/data --book b_mybtm5dr_3006d504ca --update-global --max-calls 5`（数据来自 `dist\data` 只读复制；脚本拒绝在原 `dist/data`、`data/` 上运行）。

- 任务 `t_mycclcm4_82991c271a2b` **completed**，`durationMs=78157`（脚本 79.1s）；文本调用 5/5、embedding 5。
- reduce 首轮：`max_tokens=32768`、`reasoning_effort=high` → `finish_reason=content_filter`、`contentLen=0`、`reasoningLen=0`、`prompt_tokens=39059`、`completion_tokens=13279`（`reasoning_tokens=7995`、`safety_tokens=118`）。上游未按 32768 截断，而是安全过滤返回空内容；被空内容判定触发兜底。
- 兜底轮：`max_tokens=65536`、`reasoning_effort=none` → `finish_reason=stop`、`prompt_tokens=39034`、`completion_tokens=4563`（reasoning 0）、`contentLen=10438`、`endsWithBrace=true`；JSON/引文逐字校验通过。
- 任务 `result.usage={calls:2,promptTokens:78093,completionTokens:17842,retries:1,embeddingCalls:5,embeddingTokens:2983}`；`lastError=null`、`lastRun.status=completed`、`basedOnChapters=272`。
- 辅助文本（任务 usage 之外）：口吻/说明类 2 次（`max_tokens=4096`，prompt 579/581，completion 122/111，reasoning 89/64）；全局 03 一次（`max_tokens=6000`、high，prompt 2605、completion 1090、reasoning 619、contentLen 1120、endsWithBrace）→ `global.status=updated`、books=1（summary：“样本偏少。目前的观察是：你偏好吐槽密集、口语轻快的奇幻后宫文；修罗场式的调情，以及悲壮牺牲带来的甜虐交替，也是加分项。该结论待更多书确认。”）。
- embedding：硅基流动 `BAAI/bge-m3` 5 批（32/32/32/32/22 条，共 150 条，全部 1024 维；prompt tokens 650+712+619+552+450=2,983）→ `examples:{count:150,embedded:150}`。
- 档案：`mode=chapter`；overall“这是一本轻小说式奇幻后宫文。特征有三：吐槽密集，设定厚重，修罗场与神战交替。甜宠与悲壮并存。”；`style=6/structure=4/content=5/avoids=1/plot_type_profiles=5/styleScores=10/povStyles=4/styleMetrics=true`；`stats.reduceSampledChapters=60/reduceInputChars=74940/reduceBudgetFallbackUsed=true/reduceAttempts=2/basedOnChapters=272/quotesKept=66/76（quotesDropped=10）/entriesKept=35/38（entriesDropped=3）/chaptersDegraded=8`；`degraded={map:true,reduce:true,blocksFailed:0,chaptersFailed:0,chaptersDegraded:8,quotesDropped:19,entriesDropped:3,embeddingFailed:false}`；`lastError=null`。
- 结果文件 `tests/smoke/last-summarize-result.json`（已 gitignore；脱敏摘要，不含密钥/正文全文）。修复前复现与修复后验证的完整记录见 [structure/tests/smoke-real-summarize-book.md](../structure/tests/smoke-real-summarize-book.md)。

### 2.2 真实测试连接（官方 DeepSeek，连续 3 次）

在用户配置副本上调用 `POST /api/v1/channels/test {channelId:'ch_text',kind:'text'}`（不打印 Key）：

| 次数 | HTTP | ok | 耗时 | reply/model/thinking | finishReason | usage |
|---|---|---|---|---|---|---|
| 1 | 200 | true | 820ms | OK / deepseek-flash / off | stop | prompt 11 / completion 1 / total 12 / reasoningTokens 0 |
| 2 | 200 | true | 392ms | OK / deepseek-flash / off | stop | prompt 11 / completion 1 / total 12 / reasoningTokens 0 |
| 3 | 200 | true | 433ms | OK / deepseek-flash / off | stop | prompt 11 / completion 1 / total 12 / reasoningTokens 0 |

上游请求体三次均 `max_tokens=64`、`reasoning_effort:'none'`，reasoning_tokens=0。

### 2.3 自动化与 E2E

- `npm.cmd test`：**127/127 通过**（原 123 + `chapter-analysis-v2.test.mjs` 3 + `models.test.mjs` 1；版本断言更新为 0.2.1 后全量复跑通过）。
- `node tests/ui/real-ui.mjs`（mock 上游、无头 Edge）：**39/39 步通过**，**206.7s**（最终一轮）；**46 张浏览器截图**（截图循环 45 + 步骤内 `book-summary-failed.png` 1）；运行期 JS 异常 0 / console.error 0 / CSP 违规 0；`tests/smoke/last-ui-result.json`（gitignore）。
- 新增 E2E 步骤验证：两次截断总评失败 → 失败卡「总评失败（章节分析已保留）」/「不需要重新分析章节」/「重试总评」/「立即总评」、头部「立即总评 · 失败 · 2 次调用」、章节进度说明「上次总评失败」且无“总评已是最新”、旧档案保留且 `profileStale=false`、`chapterProgress.done=3`、`canSummarize=true`、`lastRun={mode:'summarize',status:'failed',taskId:latestTask.id,usage:{calls:2,retries:1}}`、`lastError={code:'ANALYSIS_FAILED',mode:'summarize'}`、章节抽取调用不增加 → 点失败卡「重试总评」→ 1 次 reduce 成功（total reduce +3：失败 2 + 重试 1）、不重跑章节、`lastError=null`、`lastRun.status='completed'`。
- 设置页截图循环新增点击首个通道卡片「测试连接」成功的 `{light,dark}-settings-channel-test.png`；`book-summary-failed.png` 为清理 toast 后的失败状态（亮色）。
- 桌面 exe 自测（最终 v0.2.1 exe，在 `tests\.tmp\desktop-exe-v021\` 副本目录运行，不写 `dist\data`）：见 §4，结果记录在 [docs/DESKTOP.md §13](DESKTOP.md)。

### 2.4 真实调用次数与费用

本轮全部真实调用（含诊断/探测），合计 **文本 13 次**（prompt 160,042 / completion 35,555 tokens）+ **embedding 5 批**（2,983 prompt tokens），无画图调用：

| 用途 | 次数 | 用量（prompt / completion） |
|---|---|---|
| 修复前复现（272 章书副本，--max-calls 2） | 2 | 39,059/8,192；39,059/8,192（均 finish=length，reasoning 8,192） |
| max_tokens 探测（16384/32768/65536，thinking off 小请求） | 3 | 各 11/1（total 12） |
| 修复后真实总评 reduce（用户书副本） | 2 | 39,059/13,279；39,034/4,563 |
| 修复后口吻/说明类辅助调用 | 2 | 579/122；581/111 |
| 修复后全局 03 更新 | 1 | 2,605/1,090 |
| 设置页通道测试连接（真实） | 3 | 各 11/1 |
| 合计 | 13 | 160,042 / 35,555 |

- embedding（硅基流动 bge-m3，5 批，开发测试，免费额度按服务商为准）：2,983 prompt tokens。
- **费用**：本轮未查询服务商账单，无法给出精确金额；真实调用次数/输入输出 tokens 如上表，按官方 DeepSeek/硅基流动标价自行核对，**以服务商账单为准**。未使用画图模型；embedding 使用硅基流动 `BAAI/bge-m3`（开发测试，额度/计费以服务商为准）。

## 3. 附件（本地构建产物 v0.2.1）

| 文件（`dist\`） | 说明 | 字节数 | SHA256（小写） |
|---|---|---|---|
| `DeepFin-0.2.1-portable.exe` | 免安装便携版（单文件；数据在 exe 同目录 `data\`） | 80,480,096 | `0919b8c1b4c5859f7e4f3f9740846406cc7d1569e5db5867e8f5ef52874ea0ff` |
| `DeepFin-Setup-0.2.1.exe` | NSIS 安装包（非一键、可选目录、当前用户；数据默认 `%APPDATA%\DeepFin\data`） | 87,868,485 | `16c9da49aacf31983b219b49f6c1165e7b1ee9384bad4db999ec5fb19e596216` |
| `知鱼 DeepFin.exe` | 启动器（GitHub Release 附件名规范化为 `DeepFin.exe`；程序集版本 0.2.1.0；旧内核自动关闭子进程 Chromium 沙箱并加 `--no-sandbox`，现代 Windows 保持沙箱） | 14,336 | `94ba49642bff6fb3ff0452d1aa853c1692c470147c9f0999aed122d3e971c96f` |

- 构建日期：2027-01-01（本机 Windows Server 2019 build 17763，Node v26.15.1，Electron 33.4.11）；按 `docs/DESKTOP.md §12.2` 使用本地 `node_modules/electron/dist`（`--config.electronDist=node_modules/electron/dist`）与 `node scripts/build-launcher.mjs` 重新打包，避免 electron-builder 默认下载卡住。
- 旧 `DeepFin-0.2.0-portable.exe`、`DeepFin-Setup-0.2.0.exe` 等旧产物已清理，避免混淆；**`dist\data`（用户真实数据）未删除、未覆盖**。`dist\` 整体已 gitignore，不入库。
- 当前未推送 GitHub、未建 Release；Release 附件名/发布由 Chief 完成。

## 4. 桌面 exe 自测（最终 v0.2.1 exe，不写用户数据）

- 安全做法：新建 `tests\.tmp\desktop-exe-v021\`，复制 `dist\知鱼 DeepFin.exe` 与 `dist\DeepFin-0.2.1-portable.exe` 后运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v021\知鱼 DeepFin.exe"`；**不直接运行 `dist` 中的启动器，不写用户 `dist\data`**。
- 结果：**9/9 步通过，45.3s**（启动 exe 并发现独立桌面窗口 26,114ms）；`tests/smoke/last-desktop-result.json` `ok=true`、`pageErrors` JS 错误 0 / console.error 0 / CSP 违规 0；数据目录为 `tests\.tmp\desktop-exe-v021\data`（`portableMode=true`、`packaged=true`）；启动器版本 0.2.1.0。
- 验证步骤：页面加载（标题、preload 只读、圆角标题栏 12px + 3 窗口按钮）→ 运行信息（仅 127.0.0.1:8787）→ 真实导入 TXT 3 章并落盘 → 单书页三 tab +「关键词找情节」本地检索「林晚」命中 3 章并勾选（无模型 Key）→ 设置页新布局（通道卡片、16 任务、14 思考滑条、分析与文笔）→ 示例数据新建作品进创作台 → 画图工坊渲染与未配置引导 → 关闭后进程 exit 0、端口 8787 释放。
- 截图 `docs/screenshots/desktop-exe-{library,book-keywords,settings,studio,art}.png` 已更新为最终 v0.2.1 exe；测试自建副本 data/runtime 已清理（`Test-Path` 均 False）；原 `dist\data` 核对：无 `profile.json`、`meta.analysis.lastRun=mode:'chapter',status:'cancelled'`、meta.json mtime 仍为 09:48:37（未被写入）。
- 限制：`desktop-dev.mjs` 未重跑；NSIS 安装包未做自动化安装/卸载验证；`smoke:release`/`smoke:art`/`smoke:chapter`/`smoke:keywords` 未重跑；desktop-smoke 不连接真实模型。

## 5. 安装 / 升级说明

- **便携版**：把 `DeepFin-0.2.1-portable.exe` 与 `知鱼 DeepFin.exe`（Release 附件名 `DeepFin.exe`）放在同一目录，双击启动器（旧内核/Server 2019 必须用启动器）；数据在 `<exe 同目录>\data`，升级前请备份该目录，替换 exe 即可；首次启动解压约 30–60 秒。
- **NSIS 安装包**：运行 `DeepFin-Setup-0.2.1.exe`，可选目录、当前用户、创建快捷方式；数据默认 `%APPDATA%\DeepFin\data`（卸载不会自动删除数据）。未做代码签名，SmartScreen 可能提示「未知发布者」→「更多信息 → 仍要运行」；请核对本页 SHA256。
- **从 v0.2.0 升级**：直接替换 exe 即可，数据格式向后兼容（新增字段只写不破坏旧字段；`meta.analysis.lastRun` 追加失败形态字段；`profile.stats` 追加 `reduceInputChars`/`reduceBudgetFallbackUsed`）。旧失败任务的 `lastRun` 不会自动修复；重新点一次「立即总评」即可（若仍需查看旧任务错误，旧任务 JSON 保留在 `data\tasks`）。
- **数据安全**：只监听 `127.0.0.1`、无遥测；本次修复不改变数据目录结构，不新增密钥/环境变量；打包版不读取 `.env.local`；请勿把 `data/`、`settings.json` 或 `.env.local` 提交/发给他人。
- 从源码运行/打包：见 [README](../README.md) 与 [docs/DEVELOPMENT.md](DEVELOPMENT.md) §20；真实总评诊断脚本只允许在用户数据副本上运行（`tests/smoke/real-summarize-book.mjs`，默认最多 6 次文本调用，会花钱）。

## 6. 文档

- 接口：`docs/API.md §19`（`/summarize` 失败状态/lastRun/错误 details/新 stats、连通测试行为）。
- 架构：`docs/ARCHITECTURE.md §24`；前端：`docs/FRONTEND.md §14`；开发/测试：`docs/DEVELOPMENT.md §20`；模型：`docs/MODELS.md §11`；桌面：`docs/DESKTOP.md §13`。
- `structure/`：新增 `tests/smoke-real-summarize-book.md`；增补 `taste/analyzer.js.md`、`models/llm.js.md`、`public/js/pages/book.js.md`、`public/js/pages/settings.js.md`、`tests/helpers.mjs.md`、`tests/chapter-analysis-v2.test.mjs.md`、`tests/models.test.mjs.md`、`tests/model-channels.test.mjs.md`、`tests/api.test.mjs.md`、`tests/projects-api.test.mjs.md`、`tests/ui/real-ui.mjs.md`、`tests/ui/desktop-smoke.mjs.md`、`root/package.json.md`、`root/gitignore.md`、`scripts/build-launcher.mjs.md`；`structures.md` 同步（共 145 份）。
- 历史发布说明 `docs/RELEASE_NOTES_v0.2.0.md`、`docs/RELEASE_NOTES_v0.1.0.md` 保持不动；README/CHANGELOG 已更新到 v0.2.1。

## 7. 已知限制

- **真实总评非确定**：本轮修复后首轮（32768/high）被上游安全过滤以 `content_filter` 返回空内容（未按预算截断），靠第 2 次“65536 + 关闭思考”兜底成功；因此真实总评可能固定多 1 次 reduce 调用/耗时（计入 usage）；若第 2 次也失败，任务失败并保留 `finishReason/truncated/preview/tail/usage` 细节，不写半成品档案。抽样上限仍为 60 章/80,000 字符（更大记录自适应减少抽样），不是对 272 章逐章二次压缩的层级 reduce。
- **通道兼容**：`max_tokens=32768/65536` 在官方 `deepseek-flash` 实测接受；其他 OpenAI 兼容通道上限更低时会报 `MODEL_BAD_REQUEST`，本版未做按错误自动下调预算；`maxMapRetries=0` 时仍保留一次预算/关闭思考兜底（与旧“0 重试”语义略有差异；docs 已注明）。
- **连接测试**：固定关闭思考，只验证连通性（非空 content），不验证通道思考模式输出质量；返回非空但非预期内容也算成功；重试上限 2 次（300ms 间隔）；若上游返回空内容且两次均空，仍会失败（错误保留 finishReason/usage）。
- **旧数据**：之前 v0.2.0 留下的失败任务/混乱 lastRun 不会被迁移改写；重新发起一次总评/分析即更新。旧档案若原本 `profileStale=true`，总评失败后仍保持 true（设计如此）。
- **UI**：失败卡重试在浏览器/Electron 实测通过；总评失败期间旧报告仍可查看（文案已说明“旧版本”），不会自动删除旧报告；`book-summary-failed.png` 为 mock 3 章示例书截图，与 272 章真实书的具体文案数字（3 vs 272）不同属正常。
- **桌面**：NSIS 安装包未做自动化安装/卸载验证（沿用历史限制）；exe 未签名；旧内核（<19041）需启动器；`desktop-smoke` 在副本目录运行，不触碰用户 `dist\data`；`smoke:release`/`smoke:art`/`smoke:chapter`/`smoke:keywords`/`desktop-dev` 本轮未重跑。
- **费用**：本轮真实调用次数/用量见 §2.4；实际扣费以服务商账单为准。
