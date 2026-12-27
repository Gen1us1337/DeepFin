# src/creation/personaStore.js

## 职责
人设存储（全局，`data/personas.json`）：内置「默认编辑」+ 自定义人设的增删改查；校验字段非空与长度；内置默认不可编辑/删除；写操作经 `lock.run('personas')` 串行；损坏文件备份重建。

## 导出与签名
- `BUILTIN_PERSONA`（冻结）：`{id:'default', name:'默认编辑', voiceDescription:'克制、专业、简洁的编辑口吻，不抢戏。短句为主，先给判断再给理由。', exampleTone:'这一段节奏可以再收一收：删掉解释，只留下动作。', builtin:true}`。
- `class PersonaStore`
  - `constructor({filePath, lock?, logger?, now?})`（未传 lock 时自建 `KeyedLock`）。
  - `init() -> Promise<void>`（幂等；确保 default 存在并在首位）。
  - `list() -> Promise<persona[]>`（默认在前）；`get(id) -> Promise<persona|null>`。
  - `create({name, voiceDescription, exampleTone}) -> Promise<persona>`：三项必填 trim 非空；name ≤40、voiceDescription ≤500、exampleTone ≤300；生成 `id='p_<ts36>_<hex>'`、`builtin:false`。
  - `update(id, patch) -> Promise<persona>`：`default` → 400 `PERSONA_BUILTIN`；不存在 → 404 `PERSONA_NOT_FOUND`；只允许三字段的子集，未知键 → 400 `VALIDATION_ERROR`。
  - `delete(id) -> Promise<{id,deleted:true}>`：`default` → 400 `PERSONA_BUILTIN`；不存在 → 404 `PERSONA_NOT_FOUND`。
- 人设字段：`{id,name,voiceDescription,exampleTone,builtin,createdAt,updatedAt}`。

## 调用方式 / 参数 / 返回
由 `routes.creation.js` 的人设端点与 `PersonaService.resolve` 调用；`BUILTIN_PERSONA` 同时用于 API 测试断言与前端展示。

## 依赖
`node:fs/promises`、`node:path`、`../core/atomic.js`（`atomicWriteFile/ensureDir/readJson`）、`../core/errors.js`、`../core/lock.js`、`../core/ids.js`（`newId`）。

## 数据流
`data/personas.json` → init 载入内存（过滤 default/非法项）→ 锁内改内存并整体原子写盘。

## 示例
```js
const p = await personaStore.create({ name:'毒舌书评人', voiceDescription:'短句，先挑刺再给一句认可。', exampleTone:'这段节奏拖了：删。' });
await assert.rejects(() => personaStore.delete('default'), e => e.code === 'PERSONA_BUILTIN');
```
测试：`tests/creation.test.mjs`、`tests/projects-api.test.mjs`（人设 CRUD 与回退）。
