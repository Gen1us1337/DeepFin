# src/creation/projectImages.js

## 职责
作品图片库服务（里程碑 4，为后续画图工坊复用）：管理 `data/projects/<id>/images.json` 与 `images/` 文件；上传校验（PNG/JPG/WEBP 魔数、大小上限）、图注/情节描述更新、删除（含人物引用解除与删文件）、人物形象图登记、旧人物图懒登记、有效图片 ID 集合（供章节标记校验）。所有写操作经 `ProjectStore` 锁内原子落盘。

## 导出与签名
- `class ProjectImageService`
  - `constructor({ store, settings, logger?, now? })`：`store` 为 `ProjectStore` 实例；`settings.getEffective()` 读取 `security.maxImageBytes`（默认 8MB）。
  - `async list(projectId) -> [image]`：读取索引（不存在则初始化），懒登记旧人物形象图（按 `file` 去重），按 `createdAt` 倒序，返回副本；每项带 `url: /api/v1/projects/<pid>/media/<file>`。
  - `async validIds(projectId) -> Set<string>`：当前图库全部图片 id（先执行懒登记）。
  - `async get(projectId, imageId) -> image`：不存在抛 `AppError(IMAGE_NOT_FOUND,404)`。
  - `async registerCharacterImage(projectId, characterId, characterName, image) -> {image, created}`：把人物生成/上传的 `image`（`{fileName, prompt?, model?, ...}`）登记为 `type:'generated'|'uploaded'`、`characterId`、默认 caption `<名>·形象图`；同一 `file` 再次登记返回已有记录（不重复）；返回记录（含 `url`）。
  - `async upload(projectId, { buffer, filename?, contentType?, caption? }) -> image`：
    - 空文件/缺少 buffer → 400 `IMAGE_INVALID`；超过 `security.maxImageBytes` → 413 `PAYLOAD_TOO_LARGE`；
    - `sniffImageMime(buffer)` 仅接受 png/jpeg/webp，否则 400 `IMAGE_INVALID`（GIF/SVG/伪装格式拒绝）；
    - caption 经 `trimCaption` 清洗（≤300 字）；文件名 `<id>.<ext>`；写 `images/<file>` 并在索引原子追加；`type:'uploaded'`、`characterId:null`、`source:'upload'`。
  - `async update(projectId, imageId, patch) -> image`：仅允许 `{caption}`（未知字段/缺少 caption → 400 `VALIDATION_ERROR`；caption >300 → 400；不存在 → 404 `IMAGE_NOT_FOUND`）；返回更新后的记录。
  - `async remove(projectId, imageId) -> {deleted:true, id}`：从索引移除并删除 `images/<file>`；扫描故事圣经 `characters[]`，清空匹配的 `image` 引用并从 `imageHistory` 移除；不存在 → 404 `IMAGE_NOT_FOUND`。
- 内部 `_syncCharacterImages(projectId, images)`：遍历 `story-bible` / `characters` 的 `character.image`，按 `file` 去重补登记到索引（保持旧数据兼容，不写回人物对象）。

## 记录字段
`{ id:'img_<时间前缀>_<随机>', type:'generated'|'uploaded', file, mime, bytes, characterId:string|null, caption, style:string|null, prompt:string|null, model:string|null, width:null, height:null, createdAt, source, url? }`。

## 调用方式 / 接口
- 由 `src/api/routes.projects.js` 的图片库路由调用：`GET /projects/:id/images`、`POST /projects/:id/images`、`PATCH /projects/:id/images/:imageId`、`DELETE /projects/:id/images/:imageId`；由 `routes.projects.js` 的人物生成/上传路由在成功后调用 `registerCharacterImage`。
- `chapterService` 通过 `this.imageLibrary.validIds(projectId)` 做正文标记白名单；`projectService` 通过 `get/list` 解析导出图片。
- 在 `src/app.js` 装配为 `services.imageLibrary` 并注入 `projectService/chapterService/characterService`。

## 依赖
`../core/errors.js`、`../core/ids.js`（`newId`，`img` 前缀）、`../storage/projectStore.js`（`getImageIndex/mutateImageIndex/deleteImageFile` 等）、图片魔数工具（`sniffImageMime`，来自 `src/books/epubParser.js` 或 core 工具，按现有实现导入）、`settings`、`logger`。

## 数据流
上传：HTTP multipart/raw → 上限检查 → 魔数识别 → 写文件 + 索引追加 → 响应 `{image}`；删除：索引移除 + 删文件 + 人物引用清理；章节读取/保存：validIds → 清理失效标记；人物形象图：CharacterService 写人物文件后登记同一索引。

## 示例
```js
const img = await projectImages.upload(pid, { buffer: png, filename: 'dock.png', caption: '雾港码头' });
await projectImages.update(pid, img.id, { caption: '雾港码头·插图' });
const ids = await projectImages.validIds(pid);
await projectImages.remove(pid, img.id);
```
测试：`tests/studio.test.mjs`（上传校验/图注/删除/旧图懒登记/人物图同库）。

---

## 里程碑 5 增补
- 新增导出 `readImageDimensions(buffer, mime='') -> { width, height }`：只读图片头解析尺寸（PNG IHDR / JPEG SOF0~3·5~7·9~11·13~15 / WEBP VP8、VP8L、VP8X / GIF 逻辑屏）；截断/损坏返回 `null`，不抛错。用于生成图、上传图与人物图。
- `_view` 新增字段：`sceneDescription`、`styleName`、`stylePrompt`、`stylePresetId`、`requestedModel`、`fallbackUsed`、`size`、`aspect`、`freeform`（旧记录返回 `''`/`null`）；`width/height` 现有真实值。
- `upload()`：写入 `width/height`（`build/icon.png` → 256×256）；`sceneDescription:''`、`styleName/stylePrompt:null`。`_syncCharacterImages`/`registerCharacterImage`：记录 `width/height`（若 image 提供）、`sceneDescription/styleName/stylePrompt/stylePresetId/prompt/model/size` 等；`source` 规则：`character`（新流程 `asPortrait`）· `character-upload`（上传）· `character-portrait`（旧人物接口/懒登记）。`registerCharacterImage` 的 `caption` 可由 image.caption 覆盖（默认「<名>·形象图」）。
- 新增 `registerGenerated(projectId, input)`：写入 `images/<fileName>` 后向索引追加 `type:'generated'` 记录（字段 `characterId, caption, sceneDescription, style, styleName, stylePrompt, stylePresetId, prompt, model, requestedModel, fallbackUsed, size, aspect, freeform, width, height, source, createdAt`）；文件名由调用方生成并校验 `^[A-Za-z0-9_.-]{1,120}$`；返回 `_view`。供 `ArtService.generateImage` 使用。
- `update(projectId, imageId, patch)`：允许字段扩展为 `caption`（≤300）与 `sceneDescription`（≤1200），至少一项；未知字段/类型/超长 → 400；`{ image }` 返回完整视图。`remove()` 逻辑不变（会同时解除人物引用，人物 `image.libraryId` 也能匹配）。
- 依赖新增无（仍仅 `core/errors`、`core/ids`、`models/image.sniffImageMime`）。

---

## 里程碑 6 增补
- 新增私有 `_backfillDimensions(projectId)`：读取图片库索引，对 `width/height` 为 null 的旧记录（M4 及更早）按 `store.resolveImagePath(projectId, file)` 读文件、`readImageDimensions(buf, mime)` 解析宽高，成功则 `mutateImageIndex` 写回 `images.json`；文件缺失/损坏/不可解析时保持 null、静默跳过，不阻塞列表/详情。
- `list()` 与 `get()` 在 `_syncCharacterImages` 之后调用 `_backfillDimensions`（懒登记旧人物形象图后也会顺手回填宽高）；不改变已有宽高；不修改 `createdAt`/其他字段。
- 测试：`tests/art.test.mjs` 第 4 用例新增「旧记录（width/height=null）读取回填并写回索引；缺失文件保持 null」断言。
