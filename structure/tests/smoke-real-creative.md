# tests/smoke/real-creative.mjs

## 职责
里程碑 2 真实 API 冒烟脚本（**不进 `npm test`**，手动运行 `npm run smoke:creative` 或 `node tests/smoke/real-creative.mjs`）：使用项目根 `.env.local` 的真实配置（只解析不打印；文本=官方 DeepSeek deepseek-flash，画图=硅基流动 Z-Image-Turbo 约 ¥0.1/张，embedding 若配置则例句检索使用 bge-m3 若干次免费调用），在临时数据目录启动完整 app，按真实模型跑通创作引擎并写入脱敏摘要。

## 固定流程（控制在约 7 次 DeepSeek + 1 张画图）
1. 健康检查；`POST /api/v1/demo/seed`（示例书 + 示例「我的口味」，0 次调用）；
2. `POST /api/v1/projects`（同人续写，来源书=示例书，pacing collab，3 章 × ≈1000 字，profileIds `['global']`）；
3. `POST .../outline/generate` → 轮询任务 → `GET .../outline`（DeepSeek #1）→ `POST .../outline/confirm`；
4. `POST .../chapters/<ch1>/generate`（#2）→ 校验字数/版本；
5. `POST .../chat`「续写一段：让旧钟的指针忽然动了一下…」（#3，auto→continue）；`POST .../chat`「润色一下，删掉解释人物情绪的句子…」（#4，auto→polish）；
6. `POST .../chapters/<ch1>/check`（#5）→ 记录 ok/counts/quoteVerified；
7. `POST .../story-bible/update`（#6）→ 记录 changes/摘要/时间线/人物当前状态；
8. `POST .../characters/extract`（#7，**可选项**：失败不中止；角色卡已由大纲初始化）；
9. 选「林晚」（或首个有角色卡者）`POST .../characters/:cid/image/generate`（真实画图 1 张；默认 1024x1536，被上游 400 拒绝时自动尝试其它尺寸）→ 下载受控媒体校验 → 保存为 `tests/smoke/last-creative-image.<png|jpg|webp>`；
10. `GET .../export?format=md` 校验书名/章节标题。

## 输出
- 控制台：每步耗时/结果/摘要；结尾统计 DeepSeek / 画图 / embedding 调用次数与通过情况。
- `tests/smoke/last-creative-result.json`（gitignore）：`{ranAt,durationMs,ok,fatal,passed,failed,optionalFailed,upstreamCalls:{llm,embedding,image,total},costEstimate:{…},steps:[{name,ok,ms,info|error,optional?}],imageFile,note}`，只含脱敏摘要与短预览，不含密钥/请求头/完整原文。
- 脚本通过 `app.services.{llm,embedding,image}.fetchImpl` 包装统计上游调用次数；`env.DEEPFIN_DISABLE_UPDATE_CHECK='1'` 关闭启动更新检查；`finally` 关闭 app 并删除临时目录。

## 调用方式
```powershell
npm.cmd run smoke:creative
# 或
node tests/smoke/real-creative.mjs
```
退出码 0=全部必选步骤通过；1=有失败/致命错误（仍写出结果文件）。失败时依据 `steps[].error {code,message}` 与任务/自检输出排查（真实模型 JSON 不合 schema 时多为提示词/清洗问题）。

## 依赖
`../../src/config/env.js`（`parseEnvText`）、`../../src/app.js`（`createApp`）、`../../src/core/logger.js`；已 ignore 的产物 `last-creative-result.json` 与 `last-creative-image.*`；`.gitignore` 已加入对应规则。

## 示例 / 备注
真实冒烟成本：DeepSeek 约 7 次短/中请求（外加 1 张 Z-Image-Turbo 约 ¥0.1，embedding 免费）；不会写入 `data/`。若 07 提取失败，仍会用大纲人物卡完成画图步骤并在结果里把该步标为 `optional:true`。测试脚本本身不进入 `npm test`。

## 备注（运行记录 / 修正）
- 导出字数响应头在 Node 实际线上是小写 `x-export-wordcount`（代码写入 `X-Export-WordCount`，Node 归一化）；脚本已按 `x-export-wordcount` 读取。
- 成本字段更新为 `imageHttpAttempts`（图片上游 HTTP 次数）与 `imageRmbUpperBound`（按每次尝试 ¥0.1 的上限估算），并附 `imageNote`；因为失败重试是否计费以账单为准。
- 2026-12-27 真实运行：13/13 步通过，DeepSeek 7 次 / 画图 HTTP 2 次（首次失败自动重试成功，最终 1 张 Tongyi-MAI/Z-Image-Turbo 1024x1536 PNG 1.78MB，fallbackUsed=false）/ embedding 3 次，116.4s；结果文件见 `tests/smoke/last-creative-result.json`（gitignored，保存于修复前版本：导出步骤 summary 的「字数 null」是上述读头名 bug 的表现，不影响导出成功；成本字段旧版为 `imageRmbApprox:0.1`，脚本已更新为上限口径）。
