# src/creation/artService.js

## 职责
画图工坊服务（里程碑 5）：画风预设（服务端唯一事实来源，二次元 6 + 常见风格 9）、作品默认画风（`project.artStyle`）、AI「画面情节描述」（官方 LLM 轻量调用，人物模式参考人物/大纲/章节/补充想法，自由创作只具体化用户描述）、画图生成（ImageAdapter 硅基流动；人物图/自由创作；竖/方/横图；写入项目图片库 `type:'generated'`；`asPortrait` 联动人物形象图），以及把图片插入章节文末（复用 `ChapterService.saveManual` 生成版本）。不负责：图片库 CRUD 存储（`ProjectImageService`）、章节/人物自身读写、前端展示。

## 导出与常量
- `ART_STYLE_PRESETS`（Object.freeze 数组，15 项）：`{ id, name, group:'anime'|'common', prompt }`。二次元：`anime-guofeng 国风二次元`、`anime-jp 日系二次元`、`anime-cel 赛璐璐`、`anime-painterly 厚涂二次元`、`anime-kr 韩系半厚涂`、`anime-stand 二次元立绘`；常见：`ink 水墨`、`guofeng 国风工笔`、`photo 写实摄影`、`watercolor 水彩`、`oil 油画`、`pixel 像素`、`cyber 赛博朋克`、`dark-fantasy 暗黑幻想`、`picturebook 绘本`。
- 内部常量：`ASPECTS`（`portrait → 1024x1536` 竖图 / `square → 1024x1024` 方图 / `landscape → 1536x1024` 横图，各带构图短语）、`FALLBACK_SIZES`（`['1024x1536','1024x1024','768x1024','512x512']`）、`MAX_SCENE=1200`、`MAX_STYLE_PROMPT=500`、`MAX_CAPTION=300`、`MAX_HINT=900`。
- `sanitizeSceneDescription(raw, {max=500}) -> string`：去代码围栏/「画面情节描述：」等前缀/整体包裹引号，压缩空白，截断；供场景描述响应清洗（导出以便测试）。
- `buildArtPrompt({ project, character, sceneDescription, preset, stylePrompt, aspect, size }) -> string`（导出，纯函数）：
  1. `画面情节描述（最高优先，用户已确认）：…`（≤900 字）
  2. 若 `stylePrompt`（用户自定义画风词）非空：`画风要求（用户自定义，优先级最高）：…` —— **排在预设之前**
  3. 若 `preset`：`画风预设（名）：预设 prompt`
  4. 若 `character`：`人物设定：姓名，定位，身份；外貌：…；气质：…`
  5. `构图与画质：<竖/方/横构图>，单人人物立绘/插画，…高质量插画。`
  6. `画面中不要出现任何文字、字幕、水印、签名或 logo。`
  总长 ≤2400 字。
- 内部工具：`splitCustomStyle(preset, stylePrompt)`：若输入框文本包含预设原文，则剔除预设部分、只把剩余追加部分视为用户自定义词（避免最终提示词重复预设文本）；`styleLabel(preset, custom)` 生成 `预设名 + 自定义：…`；`characterTextOf(character)` / `outlineTextOf(outline)` 组装场景提示词上下文；`findPreset(idOrName)` 支持 id 或中文名。

## class ArtService
`constructor({ store, llm, settings, image, logger, imageLibrary, chapterService, characterService, now = () => new Date() })`（`src/app.js` 装配；`store` 为 `ProjectStore`）。

| 方法 | 参数 / 返回 | 说明 |
|---|---|---|
| `getStylePresets()` | → `{ groups:[{id:'anime'|'common',label,presets}], presets:[{…,groupLabel}], aspects:[{id,label,size}] }` | 纯数据；路由 `GET /api/v1/art/style-presets` |
| `setDefaultStyle(projectId, patch)` | `patch {stylePreset?:string|null, stylePrompt?:string}` → `{ project, artStyle }` | 仅允许这两个键；未知预设/类型/超长/空 patch → 400 `VALIDATION_ERROR`；`splitCustomStyle` 只存用户自定义追加词；两者皆空 → `artStyle=null`（清除）；写 `project.artStyle={presetId,presetName,presetPrompt,stylePrompt,style,updatedAt}`；不要求无运行任务 |
| `generateSceneDescription(projectId, input)` | `input {characterId?, chapterId?, hint?, freeform?, signal?}` → `{ sceneDescription, model, freeform, characterId, chapterId, usage }` | 先校验字段/资源（404 `CHARACTER_NOT_FOUND`/`CHAPTER_NOT_FOUND`），`freeform:true` 需要 `hint` 且不能带 `characterId`；`llm.ensureConfigured()` → 400 `MODEL_NOT_CONFIGURED`；`buildSceneDescriptionMessages`（prompts.js）+ `llm.chat({temperature:0.75, maxTokens:700, timeoutMs:60000, retries:1, thinking:false, label:'场景描述'})`；输出 `sanitizeSceneDescription`，正文 <10 字 → 502 `MODEL_BAD_RESPONSE`；不写任何数据 |
| `generateImage(projectId, input)` | `input {characterId?, sceneDescription, stylePreset?, stylePrompt?, caption?, freeform?, aspect?, size?, seed?, asPortrait?, signal?}` → `{ image, libraryImage, character, meta }`（201） | 校验：`sceneDescription` 必填 ≤1200（空白/超长 400）；`freeform` 与 `characterId` 互斥；`asPortrait:true` 必须带 `characterId`；`aspect ∈ portrait/square/landscape`；`size` 形如 `1024x1536`；`caption` 字符串 ≤300；未知字段 400；人物不存在 404 `CHARACTER_NOT_FOUND`；未配置画图 → 400 `IMAGE_MODEL_NOT_CONFIGURED`。解析画风（见下）；尺寸链：`[请求尺寸, (竖图且不同时) imageModel.characterSize, ...FALLBACK_SIZES]`，上游 `MODEL_BAD_REQUEST` 时换下一尺寸，其他错误立即抛出；`image.generate({prompt, negativePrompt, size, seed, timeoutMs:150000, signal})`；读临时文件 Buffer → `readImageDimensions` → `imageLibrary.registerGenerated`（`art_<ts>_<rand>.<ext>`；`type:'generated'`；`source: asPortrait?'character':'gallery'`；`freeform: freeform||!characterId`；记录 `sceneDescription/style/styleName/stylePrompt/stylePresetId/prompt/model/requestedModel/fallbackUsed/size/aspect/width/height/caption/characterId`）；若 `asPortrait` 调 `characterService._appendImage(projectId, characterId, {...libraryId}, { skipLibrary:true })` 更新人物当前/历史形象图（不再重复登记图库）；清理临时文件。默认图注：形象图 `<名>·形象图`、人物图 `<名>·插画`、自由创作 `自由创作·插画` |
| `insertIntoChapter(projectId, imageId, input)` | `input {chapterId, caption?}` → `{ chapter, version, imageId, marker, position:'end' }` | 校验 body 键；`imageLibrary.get(projectId, imageId)`（404 `IMAGE_NOT_FOUND`）；章节必须属于同作品（404 `CHAPTER_NOT_FOUND`）；说明文本优先级 `input.caption` > `image.caption` > `image.sceneDescription`，经 `sanitizeImageCaption`（去方括号/换行、≤120）；`formatImageMarker({caption, scheme:'img', id:imageId, width:'medium'})`；把标记以空行追加到正文末尾（空章节则只含标记），调用 `chapterService.saveManual` → 新版本 `action:'save'`、`wordCount` 不含图；路由层在调用前 `assertNoActiveTask`（自动连写/大纲进行中 409） |

**画风解析 `_styleFields(project, input)`**：请求**完全未带** `stylePreset` 与 `stylePrompt` 两个键 → 用 `project.artStyle`（默认画风自动带出）；只要带了任一键 → 按显式值（`stylePreset` 空/null 表示不用预设；`stylePrompt` 经 `cleanText` ≤500 后 `splitCustomStyle`），不回退默认。返回值 `{ preset, stylePrompt(自定义部分), stylePresetId, styleName, style }`；记录与 prompt 都用自定义部分，预设提示词由 `buildArtPrompt` 单独加入一次。

## 错误归一化
- 参数/资源：`VALIDATION_ERROR`(400)、`PROJECT_NOT_FOUND`/`CHARACTER_NOT_FOUND`/`CHAPTER_NOT_FOUND`/`IMAGE_NOT_FOUND`(404)。
- 模型：`MODEL_NOT_CONFIGURED`(400)、`IMAGE_MODEL_NOT_CONFIGURED`(400)、`MODEL_BAD_REQUEST`(400，附 `sizesTried`)、`MODEL_UPSTREAM_ERROR`(502)、`MODEL_TIMEOUT`/`MODEL_RATE_LIMITED`/`MODEL_AUTH_FAILED`/`MODEL_NETWORK_ERROR`/`MODEL_BAD_RESPONSE` 等沿用 `LLMAdapter`/`ImageAdapter` 归一化错误。失败不新增图片、不改人物。

## 调用方式 / 依赖
- 路由（`src/api/routes.projects.js`）：`GET /api/v1/art/style-presets`、`POST /projects/:id/images/generate`、`POST /projects/:id/images/:imageId/insert`、`POST /projects/:id/scene-description`、`PUT /projects/:id/art-style`。
- 依赖：`node:fs/promises`、`../core/errors.js`、`../core/ids.js`（`randomToken`）、`./prompts.js`（`buildSceneDescriptionMessages`、`SCENE_DESCRIPTION_SYSTEM`）、`./contentMarkdown.js`（`extractPlainText`、`formatImageMarker`、`sanitizeImageCaption`）、`./projectImages.js`（`readImageDimensions`）；实例依赖 `ProjectStore`、`LLMAdapter`、`SettingsStore`、`ImageAdapter`、`ProjectImageService`、`ChapterService`、`CharacterService`。`app.js` 在 `characterService` 之后创建并放入 `services.artService`。
- 真实冒烟：`tests/smoke/real-art.mjs`（1 次场景描述 + 1 张图）；自动化测试：`tests/art.test.mjs`（4 用例）。

## 数据流 / 示例
```js
// 1) 生成画面情节描述（人物 + 参考章节 + 补充想法）
const { sceneDescription } = await artService.generateSceneDescription(pid, { characterId, chapterId, hint: '站在码头回望' });
// 2) 用户修改 sceneDescription、选预设并追加画风词 → 出图入库
const out = await artService.generateImage(pid, { characterId, sceneDescription: sceneDescription + '——她抬头看向灯塔。', stylePreset: 'anime-jp', stylePrompt: '青蓝色调，胶片颗粒', aspect: 'portrait' });
// out.image: { type:'generated', source:'gallery', characterId, caption:'林晚·插画', sceneDescription, styleName:'日系二次元', stylePrompt:'青蓝色调，胶片颗粒', width, height, ... }
// 3) 人物图鉴联动：asPortrait:true → 人物 image/imageHistory 更新，图库 source:'character'
// 4) 插入章节文末：
const r = await artService.insertIntoChapter(pid, out.image.id, { chapterId });
// r.chapter.content 末尾：![林晚·插画](img:img_xxx){width=medium}；r.version 为新版本
```

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `SENSITIVE_KEYS` 新增 `override`；`generateSceneDescription(projectId, {characterId,chapterId,hint,freeform,override}) -> {sceneDescription,model,...}`：`ensureConfigured('art.scene', override)`；`llm.chat({taskId:'art.scene', override, temperature:0.75,maxTokens:700,...,label:'场景描述'})`（原固定 thinking:false 移除）。
- `generateImage(projectId, {... , override}) -> {image,libraryImage,character?,meta}`：先 `this.image.ensureConfigured({taskId:'image.generate', override})`（只把 `MODEL_NOT_CONFIGURED` 包装成 `IMAGE_MODEL_NOT_CONFIGURED`，能力/通道错误原样抛出）；`this.image.generate({..., taskId:'image.generate', override})`；记录与返回结构不变。
- `_notConfiguredError()` 文案指向 设置 → 模型与思考；`details` 保留旧 `setting:'imageModel.apiKey'` 并附 `channelsSetting:'channels'`、`taskId`。
### 依赖/数据流
- 新增依赖 modelResolver（经 Image/LLM 适配器）、任务 id art.scene/image.generate；override 只影响本次出图/描述，不改 taskModels。


## v0.5.0 增补（参考章节多选 + 单张生成）
- 常量：`MAX_REF_CHAPTERS=5`、`MAX_REF_CHAPTER_CHARS=1500`、`MAX_REF_TOTAL_CHARS=4500`。
- `generateSceneDescription(projectId, input)`：允许字段新增 `chapterIds`；校验数组/非空字符串/原始长度 ≤5/去重后与旧 `chapterId` 合并 ≤5（否则 400 VALIDATION_ERROR）；章节不存在 404 CHAPTER_NOT_FOUND（details.chapterId/chapterIds，不调用模型）；按章节 index 升序读取，每章 extractPlainText 摘录 ≤1500 字、合计 ≤4500 字，带 `【第 N 章 标题】` 拼成 chapterText；返回新增 `chapterIds`（按章号顺序），`chapterId` 兼容为首章；日志带 chapterCount。
- `generateImage()`：`image.generate` 调用显式 `n: 1`（上游 batch_size=1）；其余尺寸链/备用模型/失败路径不变，每次请求只保存 1 张。
- `prompts.buildSceneDescriptionMessages` chapterText 截断上限 1800→4600 字符（见 prompts.js.md）。

