# src/api/routes.creation.js

## 职责
注册故事圣经、人物图鉴/形象图、人设、更新检查路由；含 multipart/裸字节图片上传解析与字段白名单校验；在自动连写/大纲任务进行中拒绝修改故事圣经与人物提取（409）。

## 导出与签名
- `registerCreationRoutes(router, services) -> void`（`services` 需含 `projectStore, bibleService, characterService, personaStore, personaService, settings, tasks, updateChecker`）。
- 内部 `assertNoActiveTask(services, projectId)`：auto_write 活动 → 409 `AUTO_WRITE_IN_PROGRESS`；其它活动任务 → 409 `PROJECT_BUSY`。
- 路由一览（前缀 `/api/v1`）：
  - 故事圣经：`GET /projects/:id/story-bible` → `{storyBible}`；`PUT /projects/:id/story-bible`（body ≤256KB；有活动任务 409）→ `{storyBible}`；`POST /projects/:id/story-bible/update`（body 仅可选 `chapterId`；有活动任务 409）→ updateFromChapter 结果。
  - 人物：`GET /projects/:id/characters` → `{characters}`；`POST /projects/:id/characters/extract`（body 必须 `{}`，任务期间 409）→ `{characters,added,updated,suggestions,model}`；`GET /projects/:id/characters/:cid` → `{character,appearances}`；`POST /projects/:id/characters/:cid/image/generate`（body 仅可选 `prompt≤500,size(\d{2,5}x\d{2,5}),seed 整数`）→ `{character,image,imageUrl,sizesTried}`（未配置 → 400 `IMAGE_MODEL_NOT_CONFIGURED`）。
  - 上传：`POST /projects/:id/characters/:cid/image/upload`：JSON → 415 `UNSUPPORTED_MEDIA_TYPE`；`multipart/form-data`（取字段 `file` 或首个文件；上限 `maxImageBytes+1MB`）或图片原始字节（raw，上限 maxImageBytes）→ `{character,image,imageUrl}`；校验/大小错误由 CharacterService 抛 `IMAGE_INVALID`(400)/`PAYLOAD_TOO_LARGE`(413)。
  - 人设：`GET /personas` → `{personas}`；`POST /personas`（body 仅 name/voiceDescription/exampleTone）→ 201 `{persona}`；`PUT /personas/:id`（同字段，至少一项）→ `{persona}`；`DELETE /personas/:id` → `{deleted:true,id,fallbackApplied:[…开关名]}`（先删再 `personaService.fallbackAfterDelete` 把设置引用重置 default）。
  - 更新检查：`GET /update/check?force=0|1`（`parseBool`，非法值按 false）→ `{ok:true,data:UpdateChecker public}`（HTTP 200）。

## 依赖
`../core/errors.js`、`../core/http.js`、`../core/multipart.js`（`parseMultipart`）；`bibleService`、`characterService`、`personaStore`、`personaService`、`updateChecker`；注册于 `api/routes.js`。

## 数据流
HTTP → 鉴权/路由 → 参数校验 + 活动任务检查 → 服务 → `{ok:true,data}`。上传：原始字节 → `parseMultipart`（或直接用 raw）→ `CharacterService.uploadImage`（魔数/大小 → store.writeImage → story-bible）。

## 示例
```js
registerCreationRoutes(router, services);
// DELETE /api/v1/personas/p_xxx → { ok:true, data:{ deleted:true, id:'p_xxx', fallbackApplied:['personaChat','personaReport'] } }
```
测试：`tests/projects-api.test.mjs`（故事圣经、人物、生图/上传、人设/回退、更新检查、互斥）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `POST /projects/:id/story-bible/update` 允许 `override` → `bibleService.updateFromChapter({chapterId, source:'manual_update', override})`。
- `POST /projects/:id/characters/extract` 允许 `{override}`（原只允许空对象）→ `characterService.extractCharacters(id,{override})`。
- `POST /projects/:id/characters/:cid/image/generate` 允许 `override` → `characterService.generateImage(...,{override})`。
- 其余人设/更新检查端点不变。

## v0.5.3 增补
- 新增 `POST /api/v1/projects/:id/story-bible/full-update`：校验项目存在；body 仅允许 `override`；`assertNoActiveTask`；调用 `services.bibleService.startFullUpdate(id, { override })`；成功返回 202 `sendOk(res, { taskId, status, task }, 202)`。错误：活跃任务 409（PROJECT_BUSY/AUTO_WRITE_IN_PROGRESS）、无已写章节 400（任务内抛）、格式不合规任务 failed（502 MODEL_BAD_RESPONSE，旧数据不动）。
- 旧 `POST /story-bible/update`（JSON 单章）保留。

