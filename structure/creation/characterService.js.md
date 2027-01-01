# src/creation/characterService.js

## 职责
人物图鉴与形象图：07 人物卡提取/刷新（合并进 story-bible.characters，保留图片/当前状态/已有字段）；人物卡列表与详情（出场情节）；形象图生成（本地确定性绘画提示词 → ImageAdapter，默认竖版 1024x1536，被 400 拒绝自动尝试其它尺寸）；上传本地图片（multipart/裸字节，PNG/JPG/WEBP 按魔数校验、大小上限、保留历史 20 张）；受控媒体读取（只读 images/ 下白名单图片）。

## 导出与签名
- `mediaUrl(projectId, fileName) -> string`：`/api/v1/projects/<id>/media/<encoded>`（不携带 token）。
- `class CharacterService`
  - `constructor({store, llm, settings, image, lock, logger?, now?})`。
  - `listCards(projectId) -> card[]`：`{id,name,role,identity,traits,short,plotFunction,appearIn,hasImage,imageUrl,image:{source,model,createdAt}|null}`。
  - `getDetail(projectId, characterId) -> {character:{...,imageUrl,imageHistory(带 url)}, appearances:[{chapterId,index,title,excerpt}]}`：不存在 → 404 `CHARACTER_NOT_FOUND`；appearances 为该人物姓名在正文首次出现处 ±片段，最多 12 条。
  - `extractCharacters(projectId, {signal?}) -> {characters:cards, added:[name], updated:[name], suggestions, model}`：锁 `characters:<projectId>`；素材=outline 摘要 + 圣经 + 最近 2 章已写正文（≤6000 字）→ 07 提示词 → `chatJson(temperature 0.25, maxTokens 3600, timeoutMs 150000, retries 1)` → `sanitizeCharacterExtract` → 合并：新人物新增、旧人物非空字段更新（数组去重合并、关系按 with 合并、保留 id/image/imageHistory/currentState 等）；history 追加 `characters_extract`；返回 suggestions（不自动应用）。
  - `generateImage(projectId, characterId, {prompt?, size?, seed?, signal?}) -> {character, image, imageUrl, sizesTried}`：
    - 未配置画图（`image.isConfigured()` 为 false）→ 400 `IMAGE_MODEL_NOT_CONFIGURED`（details.setting='imageModel.apiKey'），不发起请求。
    - 尺寸链：[传入 size 或 `imageModel.characterSize` 或 1024x1536, 1024x1536, 1024x1024, 768x1024, 512x512] 去重；每次 `image.generate({prompt:buildCharacterImagePrompt(...), negativePrompt, size, seed, timeoutMs:150000, signal})`；仅 `MODEL_BAD_REQUEST` 换下一尺寸（适配器内部还会用 fallbackModel 试同尺寸一次），其余错误直接抛；全部失败 → 400 `MODEL_BAD_REQUEST`（details.sizesTried）。
    - 成功：读临时文件 → `store.writeImage(projectId, 'char_<cid>_<ts36>_<hex>.<ext>', buffer)` → 删临时文件 → 写 `character.image`（最新）与 `imageHistory`（最近 20 条）并追加 history（`image_generate`）。
    - image 记录：`{fileName,path,source:'generated',prompt,model,requestedModel,fallbackUsed,size,seed,mime,bytes,createdAt}`（响应里另带 `url`）。
  - `uploadImage(projectId, characterId, {buffer, filename?, contentType?}) -> {character, image, imageUrl}`：空/非 Buffer → 400 `IMAGE_INVALID`；> `security.maxImageBytes` → 413 `PAYLOAD_TOO_LARGE`（details.limit）；`sniffImageMime` 只允许 png/jpeg/webp（GIF/SVG/假扩展名 → 400 `IMAGE_INVALID`）；记录 `source:'uploaded', originalFilename`。
  - `readMedia(projectId, fileName) -> {buffer, mime, fileName}|null`：`store.resolveImagePath` 白名单校验，非法/不存在/目录 → null。

## 调用方式 / 参数 / 返回
路由（routes.creation.js）：`GET /projects/:id/characters`、`POST .../characters/extract`、`GET .../characters/:cid`、`POST .../characters/:cid/image/generate`、`POST .../characters/:cid/image/upload`；媒体路由在 routes.projects.js（`GET /projects/:id/media/:file`，Token 开启时可用 `?token=`）。`uploadImage`/`generateImage` 在自动连写期间不强制阻塞；修改故事圣经的 extract 在任务期间由路由拒绝（409）。

## 依赖
`node:fs/promises`、`../core/errors.js`、`../core/ids.js`、`./prompts.js`、`./validate.js`、`./context.js`、`./bibleService.js`（`normalizeCharacter`）、`../models/image.js`（`sniffImageMime`、`ImageAdapter`）、`../storage/projectStore.js`、`llm`、`settings`、`lock`。

## 数据流
07 → LLM JSON → sanitize → mutateBible；生图：人物卡 → 本地提示词 → ImageAdapter（临时 `data/images/`）→ 复制到 `data/projects/<id>/images/` → story-bible character.image/imageHistory → 媒体路由读取。

## 示例
```js
const r = await characterService.generateImage(pid, cid, { prompt:'站在柜台后，侧光', seed: 42 });
// r.sizesTried=['1024x1536','1024x1024']; r.imageUrl='/api/v1/projects/…/media/char_…png'
```
测试：`tests/projects-api.test.mjs`（提取/详情/尺寸自适应/未配置/失败/上传魔数/413/路径穿越/Token 媒体）。

## 里程碑 2 真实冒烟修复
- `extractCharacters` 的 `chatJson` 传 `thinking: false`、maxTokens 8192。

---

## 里程碑 4 增补
- **构造**：新增 `imageLibrary`（ProjectImageService，可空）。
- **形象图生成/上传**（`_appendImage` 成功后）：调用 `imageLibrary.registerCharacterImage(projectId, characterId, characterName, image)` 将形象图登记进项目图片库（生成图 `type:'generated'`/上传图 `type:'uploaded'`、`characterId`、`prompt`/`model`、默认 caption「<名>·形象图」）；返回对象新增 `libraryImage`；登记失败仅 logger.warn，不影响人物接口成功与旧字段。
- 删除图库图片时由 ProjectImageService 反向解除人物 `image`/`imageHistory` 引用；旧数据懒登记在 ProjectImageService。

---

## 里程碑 5 增补
- import `readImageDimensions`（来自 `./projectImages.js`）：`generateImage` 与 `uploadImage` 构造人物 image 时解析并记录 `width/height`；`registerCharacterImage` 因而也写入宽高（旧接口生成的图片库记录不再为 null）。
- `_appendImage(projectId, characterId, image, { skipLibrary = false } = {})`：新增 `skipLibrary`；为 `true` 时跳过 `imageLibrary.registerCharacterImage`，但仍写故事圣经（当前/历史形象图）并返回 `{ character, image, imageUrl, libraryImage:null }`。供 `ArtService.generateImage({asPortrait:true})` 在已自行登记丰富图库记录后复用人物更新逻辑（避免重复登记）。
- 旧 `generateImage`/`uploadImage` 行为不变（保留兼容）；新前端人物图鉴改走 `POST /projects/:id/images/generate {asPortrait:true}`；上传本地图仍走 `POST .../characters/:cid/image/upload`（`source:'uploaded'` → 图库 `type:'uploaded'`、`source:'character-upload'`、宽高已解析）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `extractCharacters(projectId, {signal, override=null}) -> {characters,added,updated,suggestions,model}`：`ensureConfigured('characters.extract', override)`；`chatJson({taskId:'characters.extract', override, ...})`（移除 thinking:false）。
- `generateImage(projectId, characterId, {prompt,size,seed,signal,override=null})`（旧人物形象图接口兼容）：`image.ensureConfigured({taskId:'image.generate', override})`，仅 MODEL_NOT_CONFIGURED 转 `IMAGE_MODEL_NOT_CONFIGURED`；`image.generate({..., taskId:'image.generate', override})`。
- `_notConfiguredError()` 文案指向模型与思考；`details.setting='imageModel.apiKey'` + `channelsSetting:'channels'` + `taskId`。


## v0.5.0 增补（口吻字段 + 每次单张）
- 人物提取（`extractCharacters` 合并）：新人物 `normalizeCharacter` 传入 `speechExamples/speechAvoid`；已有且非空的 `speechExamples/speechAvoid` 用 setIf 更新（来源 sanitizeCharacterExtract 清洗为 ≤3 句/≤120 字、≤120 字；旧数据缺失为空）。
- `generateImage(...)`：`image.generate` 显式 `n: 1`（上游 batch_size=1），尺寸链/备用模型重试保留，每次只保存 1 张；返回结构不变。

