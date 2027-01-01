# tests/art.test.mjs

## 职责
里程碑 5 画图工坊的后端自动化测试（`node:test`，随 `npm test` 运行，4 个用例）：画风预设与默认画风、画面情节描述（人物/参考章节/补充想法、自由创作具体化、未配置与参数错误）、真实 mock 驱动出图（用户画风词优先、预设、默认画风、宽高解析、`asPortrait` 人物形象图联动、错误路径）、图片库编辑/删除/插入章节（默认图注回退、跨作品校验、宽高解析纯函数）。全部使用临时数据目录 + 本机 mock 上游（LLM/Embedding/Image），不访问真实外网。

## 用例（通常 4~7s 整套）
1. **画风预设与默认画风**：`GET /api/v1/art/style-presets` 结构（anime/common 两组；6 个二次元预设名与 9 个常见预设名；每个含 id/name/prompt/groupLabel；aspects 三个）；新作品 `artStyle=null`；`PUT /art-style` 设置预设+提示词/仅提示词/按中文名解析，`project.artStyle` 持久化（GET 详情复读）；未知预设/超长/未知字段/空 patch/类型错误 → 400 `VALIDATION_ERROR`；`{stylePreset:null,stylePrompt:''}` 清除为 null；不存在作品 404。
2. **画面情节描述**：先手动 PUT 一章正文；`POST /scene-description {characterId, chapterId, hint}` → 200，描述长度 40~300 且包含人物名，`freeform=false`，model 存在；断言 mock 调用次数 `sceneCalls` 与 `lastScenePrompts[0].user` 包含人物设定/外貌（橡皮筋）/大纲（分章大纲或核心卖点）/参考章节正文/补充想法，system 含 80~200 字要求；无章节与补充想法的调用；自由创作 `{freeform:true, hint}` → 保留用户描述核心且更具体，提示词含自由创作且不含【人物设定】；校验：自由创作缺/空描述、自由创作带人物（400）、hint>900（400）、未知人物 404、未知章节 404、未知字段/类型 400；不存在的作品 404 且不调用模型；另起无模型配置 app（`setup({})`）→ 400 `MODEL_NOT_CONFIGURED`。
3. **生成图片**：
   - 人物图 `{characterId, sceneDescription, stylePreset:'anime-jp', stylePrompt:'柔和的青蓝色调，胶片颗粒', caption, aspect:'portrait'}` → 201：`type/generated、source/gallery、characterId、caption、sceneDescription、stylePresetId、styleName 日系二次元、stylePrompt、style、width/height=256、aspect、freeform=false、model、url`；`meta.size=1024x1536`；`imageCalls=1`、`imageSizes[0]='1024x1536'`；最终 prompt 含 scene、自定义词、预设提示词且自定义词下标在预设之前（用户优先），带人物外貌与禁文字约束，negative 含水印；媒体 URL 200 字节一致。
   - 自由创作 `{sceneDescription, stylePreset:'cyber', freeform:true, aspect:'landscape'}` → characterId null、freeform true、caption「自由创作·插画」、size `1536x1024`；prompt 不含「人物设定：」。
   - 默认画风：`PUT /art-style {ink, '宣纸暖黄'}` 后生成不带画风字段 → 自动套水墨+宣纸暖黄；显式 `{stylePreset:null,stylePrompt:''}` → 本次不带默认画风。
   - 人物图鉴联动 `{characterId, asPortrait:true, sceneDescription, stylePreset:'anime-stand'}` → `source:'character'`、caption 含「形象图」、prompt 含二次元角色立绘；图库 +1 且排最前；人物详情 `image.fileName=新图 file`、`image.libraryId`、`imageHistory` 追加；人物卡 `hasImage=true`。
   - 错误：缺/空白/超长 sceneDescription、未知预设、未知画幅、stylePrompt 超长、人物不存在、自由创作带人物、asPortrait 缺人物、asPortrait 类型错误、未知字段 → 对应 400/404；上游 400 尺寸不支持自动重试下一个尺寸并成功；`state.imageFail=true` 上游失败 → 5xx 且不新增图片、错误消息中文含画图/图片/模型/上游；另起仅文本配置无画图 key 的 app → 400 `IMAGE_MODEL_NOT_CONFIGURED`。
4. **图库编辑/插入/删除/宽高**：生成 A（有图注）与 B（自由创作）；`PATCH` 同时改 caption+sceneDescription、只改一项不影响另一项；空 patch/超长/类型/不支持字段/未知字段 → 400；不存在图 → 404；插入 A 到已有正文的章节 → 标记 `![只改图注](img:A){width=medium}` 追加文末、`position:'end'`、字数不变、生成新版本（`action:'save'`），GET 章节含标记；插入 B 到空章节 → 仅标记、status draft；B 无图注（把 caption 置空 + 超长 sceneDescription）→ 回退情节描述并截断 120 字；显式 caption 覆盖并清洗方括号/换行；跨作品图片/章节 → 404 `IMAGE_NOT_FOUND`/`CHAPTER_NOT_FOUND`；缺/非法 chapterId、caption 类型、未知字段 → 400；删除 A → 图库移除、章节读取清理失效标记、媒体 404；上传 `build/icon.png` multipart → type uploaded、width/height=256、sceneDescription 默认空、可 PATCH；`readImageDimensions` 对 PNG（256×256 与 1×1）、JPEG SOF（手工构造 800×600）、非图片（null）断言。

## 运行
```powershell
node --test tests/art.test.mjs     # 4 用例
npm.cmd test                       # 全量（91 用例）
```
2026-12-27 验证：本文件 4/4 通过；全量 `npm test` 91/91（见 README/structures.md）。

## 依赖 / 辅助
`node:test`、`node:assert/strict`、`node:fs/promises`；`tests/helpers.mjs`（`startTestApp`、`startMockUpstream`、`createCreativeMockHandler`、`modelEnv`、`waitForTask`）；`src/creation/projectImages.js`（`readImageDimensions`）。`setup(envOverride)` 可传 `{}` 创建未配置模型的应用；`newProject(api, overrides, {withOutline})` 先 demo seed 再建作品，`withOutline` 时用 mock 04 生成 3 章大纲并确认，返回 `{pid,cids,outline,characters}`。图片 mock 返回 `build/icon.png`（256×256 可见 PNG），故生成图 `width/height=256`、`bytes=3421`。

---

## 里程碑 6 增补
- 第 4 用例末尾新增旧记录宽高回填断言：直接用 `app.services.projectStore.mutateImageIndex` 写入两条 width/height=null 的旧记录（`img_legacy_old` 有真实 `build/icon.png` 文件；`img_legacy_missing` 文件不存在），`GET /projects/:id/images` 后：前者 width/height 回填为 256 并写回 `images.json`，再次读取保持 256；后者仍为 null 且请求不报错。

## v0.5.0 增补
- 画面情节描述用例适配 `chapterId` 兼容（返回新增 chapterIds）；新增「参考章节多选（≤5、去重、按章号顺序、每章 ≤1500 字、旧 chapterId 兼容、合并去重、超 5/非数组/非法元素 400、不存在 404 且不调用模型）与每次只生成一张（生成调用一次、上游 batch_size=1、只新增 1 张图片）」用例。

