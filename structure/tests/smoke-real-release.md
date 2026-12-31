# tests/smoke/real-release.mjs（里程碑 6 · 发布前组合真实链路冒烟，不进 npm test）

## 职责
v0.1.0 发布前最后一次「组合真实链路」验证（`npm run smoke:release` / `node tests/smoke/real-release.mjs`）：用 `.env.local` 的真实配置（官方 DeepSeek `deepseek-flash`、硅基流动 `BAAI/bge-m3` embedding、1 张 `Tongyi-MAI/Z-Image-Turbo`），在临时数据目录 + 临时服务（127.0.0.1 随机端口）走通从导入到导出的核心全链路，并记录上游 fetch 次数。**会花钱，非必要不跑**；不进 `npm test`。

## 链路（12 步，全部真实 API；无 mock）
1. 健康检查（v0.1.0）。
2. 导入 `tests/smoke/sample-book.txt`（TXT 原始字节；3 章 / 1104 字）。
3. 单书口味分析：`POST /books/:id/analyze` → 轮询 `/tasks/:id`（map 1 块 → reduce → embedding 例句向量 → 自动 03 全局）→ 读取 `/books/:id/profile`，断言非示例、有引文（本次 45 条）。
4. 我的口味：`GET /taste/global`，断言非示例、来源书含本次 bookId（若未自动更新则触发 `POST /taste/rebuild` 并轮询，本次无需）。
5. 新建作品（原创参照 / 人机协作 / 2 章 × 700 字 / 口味档案 `['global', bookId]` + 权重）。
6. 生成大纲（`POST /outline/generate` 轮询任务，04；本次 2 章 / 5 人物 / 5 伏笔）→ `POST /outline/confirm` 断言 `confirmedAt`。
7. 写第 1 章：`POST /chapters/:cid/generate`（05；本次《七点一刻》1194 字、草稿、版本 `generate`）。
8. 画图工坊场景描述：`POST /projects/:id/scene-description {characterId, hint}`（真实 DeepSeek；本次人物「林晚」、205 字）。
9. 真实生图 1 张：`POST /projects/:id/images/generate {characterId, asPortrait:true, sceneDescription, stylePreset:'anime-guofeng', stylePrompt:'青蓝色调，薄雾，电影感柔光', aspect:'portrait', caption:'雾港回望·发布冒烟'}`（Z-Image-Turbo，1024×1536 PNG；本次 1,637,694 字节 / 1599.3KB、约 9.8s、无备用/无尺寸重试；复制到 `tests/smoke/last-release-image.png`）；断言 source=character、styleName=国风二次元、宽高/字节与受控媒体一致。
10. 插入第 1 章：`POST /images/:id/insert {chapterId}` → 断言文末 `![雾港回望·发布冒烟](img:<id>){width=medium}`、字数不变（1194）、新版本 `save`（`imageCount:1`）。
11. 导出：单章 TXT（`第001章-七点一刻.txt`，3678B，含 `[插图：雾港回望·发布冒烟]`）、全书 TXT（3723B，1 章含书名与插图占位）、EPUB（1,646,118B / 8 条目；首条 `mimetype` stored 内容正确、`container.xml`/`content.opf`/`nav.xhtml`/`toc.ncx`/`css/style.css`、1 章 XHTML 含 `<figure>`+`<figcaption>`+`../images/`、1 张图字节与图库一致；复制到 `tests/.tmp/release-export.epub` 以便 EPUBCheck）；断言导出零模型调用。
12. 核对最终结果：作品统计 1/2 章、1194 字；图片库 1 张 `source:character` 且保存 sceneDescription/画风；人物当前形象图=`libraryId`=本次生成图；章节版本 2 个（generate + save）。

## 结果文件 / 产物（均 gitignore）
- `tests/smoke/last-release-result.json`：`{ranAt,durationMs,ok,counts,steps[{name,ok,ms,summary,error}],exports,image,verify,fatal}`（脱敏；本次 `ok:true`、`durationMs:82896`、`counts:{llm:6,embedding:2,image:2}`）。
- `tests/smoke/last-release-image.png`（真实生成图，1,637,694 字节）；`tests/.tmp/release-export.epub`（1,646,118 字节，sha256 `89a7d12a589a6bfd3856e51b0f5f43f3e0cc012f687e90b737b592abc4739e06`）。
- `.gitignore` 新增 `tests/smoke/last-release-result.json`、`tests/smoke/last-release-image.*`、`tests/smoke/last-release-export.*`。

## 2026-12-27 运行记录（真实消耗）
- **最终一次运行即通过：12/12 步，82.9s，exit 0**。上游 fetch 计数：**LLM=6**（分析 map 1 + reduce 1 + 自动全局 03 1 + 大纲 04 1 + 第 1 章 05 1 + 画面情节描述 1）；**Embedding=2**（例句批量向量 1 次 + 检索/上下文查询向量 1 次；bge-m3 免费）；**Image fetch=2**（1 次 Z-Image-Turbo 生成 + 1 次返回 URL 的图片下载，**实际仅生成 1 张图**，无重试/无备用）。
- 费用估算：1 张 Z-Image-Turbo ≈ ¥0.1 + 6 次 deepseek-flash 短/中文本调用（合计约 2–3 万 token 量级，按官方低价计约 ¥0.1–0.3）+ 免费 embedding → **约 ¥0.2–0.4**。与同轮 `smoke:art`（1 次短文本 + 1 张图）合计预计 ≤ ¥1（最终以服务商账单为准）。
- 运行后已删除临时数据目录 `tests/.tmp/smoke-release-*`；导出 EPUB 保留在 `tests/.tmp/release-export.epub` 供可选 EPUBCheck 使用。

## 运行 / 依赖
```powershell
node tests/smoke/real-release.mjs     # 或 npm.cmd run smoke:release
```
- 依赖：`.env.local` 的 `LLM_*`、`IMAGE_*`、`EMBEDDING_*`（脚本只打印 host 与模型名，不打印 key）；`src/config/env.js`、`src/app.js`、`src/core/logger.js`、`src/core/zip.js`（`readZipEntries` 校验 EPUB）。
- 若失败：`steps` 中记录失败步骤与错误（错误信息可能含上游 code/message，但不含密钥）；脚本在 finally 关闭 app、清理临时数据目录；`fatal` 记录中止原因。
- 维护提示：导出断言依赖 `chapterBefore.title` 与固定 caption「雾港回望·发布冒烟」；改导出文件名/EPUB 结构时同步更新本脚本与 `tests/studio.test.mjs`。

---

## v0.2.0 阶段 2 增补
- release 冒烟脚本中 analyze 请求体显式加 'mode:'whole''（本阶段未重新打包；最终阶段再更新版本断言与运行）。
