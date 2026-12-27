# tests/smoke/real-art.mjs（真实画图工坊冒烟，不进 npm test）

## 职责
里程碑 5 的最小真实 API 冒烟：用 `.env.local` 的真实配置（官方 DeepSeek `deepseek-flash` + 硅基流动 Z-Image-Turbo）验证画图工坊的真实链路，只做 **1 次画面情节描述文本调用 + 1 张真实生图**（约 ¥0.1，另加一次很短文本调用）。与 `tests/smoke/real-creative.mjs` 不同：本脚本不生成大纲/章节（直接本地写入演示大纲与人物），不调用 embedding，不调用真实大纲/摘要/自检模型。

## 流程（5 步）
1. **准备临时作品（0 次模型调用）**：读取 `.env.local`（`parseEnvText`，绝不打印内容）；`tests/.tmp/smoke-art-*` 临时数据目录 + `createApp({rootDir, dataDir, env:{...env, DEEPFIN_DISABLE_UPDATE_CHECK:'1'}, logger})` + `app.start({port:0})`；包装 `llm/embedding/image.fetchImpl` 仅计数；`demo.seed()`（示例数据，供全局口味档案校验通过）；`POST /api/v1/projects` 创建作品 `画图工坊真实冒烟`（原创/协作/`profileIds:['global']`）；用 `projectStore.mutateBible` 本地写入人物「林晚」（外貌/性格/动机/关系/当前状态/详述）与 `projectStore.saveOutline` 写入本地大纲（核心卖点/主题/钩子/主线六拍/一卷一章/伏笔），不调用任何模型。
2. **真实文本**：`artService.generateSceneDescription(pid, {characterId, hint:'站在雾港码头的旧钟下回望，手里捏着一封泛黄退信，傍晚起雾'})` → 断言 `sceneDescription` 40~500 字、记录模型与耗时（本次实际约 2s、230 字）。
3. **真实画图**：`artService.generateImage(pid, {characterId, asPortrait:true, sceneDescription, stylePreset:'anime-guofeng', stylePrompt:'青蓝色调，薄雾，电影感柔光', aspect:'portrait', caption:'真实冒烟·雾港回望'})` → 断言 `generated/gallery` 记录、characterId、styleName 国风二次元、`width>0&&height>0`、`bytes>1000`；从临时数据目录读回文件校验字节数一致，复制到 `tests/smoke/last-art-image.<ext>`（已 gitignore）；记录耗时、模型、主/备模型、fallbackUsed、size、宽高、字节数、本地文件相对路径、meta。
4. **校验**：`imageLibrary.list(pid)` 只有 1 张新图且 id 一致；`characterService.getDetail(pid, charId)` 当前形象图 fileName 等于新图（`asPortrait` 联动）；对 `image.url`（`/api/v1/projects/<pid>/media/<file>`）真实 GET → 200、字节数与 `Content-Type` 一致；`imageLibrary.get` 的 `sceneDescription === sceneText` 且 `prompt.length > 80`。
5. **汇总**：打印上游 fetch 计数（LLM / Embedding / Image；注意硅基流动返回图片 URL 时 ImageAdapter 会用同一 fetchImpl 下载图片，因此 1 张图通常计 2 次 fetch = 1 次生成 + 1 次下载，b64_json 则只计 1 次；不是重试）；仅当文本请求 >1 时提示重试；写 `tests/smoke/last-art-result.json`（脱敏摘要：步骤名/耗时/摘要/错误、scene `{ms,model,length,text}`、image 信息 `{ms,id,file,mime,bytes,ext,width,height,model,requestedModel,fallbackUsed,size,caption,styleName,localFile,meta,mediaUrl}`、`estimatedCostCny`，**不含密钥、完整 prompt**）；关闭 app、删除临时数据目录；通过退出码 0。

## 运行
```powershell
node tests/smoke/real-art.mjs     # 或 npm.cmd run smoke:art
```
- **2026-12-27 真实运行记录（如实）**：共跑 3 次。
  1. 第 1 次：deepseek-flash 场景描述成功（1964ms、230 字）；Z-Image-Turbo 生图成功（33945ms、1024×1536、PNG 1,646.6KB），但第 4 步脚本错误地期望「未传 asPortrait 也更新人物形象图」→ 断言失败（应用行为正确；临时目录已清理）。
  2. 第 2 次：脚本改为 `asPortrait:true` 后，文本成功（1174ms、188 字），出图成功（约 18s），但第 3 步脚本误把 `source` 断言成 `'gallery'`（asPortrait 正确值为 `'character'`）→ 断言失败（临时目录已清理）。
  3. 第 3 次（最终）：**4/4 步通过，exit 0，30.2s**；LLM=1 次 fetch（deepseek-flash，1501ms、224 字）；Image=2 次 fetch（= 1 次 Z-Image-Turbo 生成 + 1 次返回 URL 的图片下载；`Tongyi-MAI/Z-Image-Turbo`，15979ms，1024×1536，PNG 1,626,231 字节 = 1588.1KB，size=1024x1536）；人物形象图=新图、图库 1 张、受控媒体 GET 200 且字节/类型一致。图片复制到 `tests/smoke/last-art-image.png`（1,626,231 字节；gitignore）。
  - 最终这次运行的 `tests/smoke/last-art-result.json`：`ok:true`、4 步全部 ok、`counts:{llm:1,embedding:0,image:2}`、`scene:{ms:1501,model:'deepseek-flash',length:224,text}`；**`image` 字段为 `null`**——脚本当时漏了在第 3 步返回 `data: imageInfo`（已在本次运行后修复，下次运行会写入完整 image 块）；图片实测数据见上一条与 `tests/.tmp/real-art-smoke.log`。
  - 真实消耗合计：3 次 deepseek-flash 短文本 + 3 张 Z-Image-Turbo 真实生图（约 ¥0.3，超出单次目标 ¥0.1 的原因是两个脚本断言错误导致重跑；应用侧调用均为 1 次成功生图，无备用模型/无尺寸重试）。
- 产物：`tests/smoke/last-art-result.json`（gitignore）、`tests/smoke/last-art-image.png`（gitignore；真实生成图，供人工查看）；临时目录 `tests/.tmp/smoke-art-*` 运行后删除。
- 依赖：`src/config/env.js`（parseEnvText）、`src/app.js`（createApp）、`src/core/logger.js`；真实配置键 `LLM_API_KEY/LLM_BASE_URL/LLM_MODEL`、`IMAGE_API_KEY/IMAGE_BASE_URL/IMAGE_MODEL`（可选 `IMAGE_MODEL_FALLBACK`）。
- 安全：只打印 host 与模型名，不打印 key；结果 JSON 只保留脱敏摘要；不会调用 `git add`/远端。

---

## 里程碑 6 补充（脚本修复后重跑）
- 2026-12-27 里程碑 6 在修复 `data: imageInfo` 与 `source==="character"` 断言后重跑：**4/4 步通过，22.4s，exit 0**；文本 1802ms / 191 字；Z-Image-Turbo 1 张 1024×1536 PNG 1,712,339 字节（1672.2KB，约 19.2s），Image fetch=2（1 生成 + 1 次 url 下载），LLM fetch=1；`tests/smoke/last-art-result.json` 现已包含完整 `image` 块（`ok:true`），图片更新为 `tests/smoke/last-art-image.png`。历史 3 次运行记录保留在上文，用于说明真实消耗（M5 3 文本 + 3 图；M6 重跑 1 文本 + 1 图）。
