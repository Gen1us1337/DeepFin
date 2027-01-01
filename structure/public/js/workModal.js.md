# public/js/workModal.js

## 职责
「新建作品」弹窗：读取已分析口味档案（全局「我的口味」+ 单书档案），支持口味多选（最多 6 个）与逐项权重（0.1~5）、写作模式（原创参照 / 同人续写·改写，同人必须选来源原书）、创作节奏（人机协作 / 全自动连写）、每章字数（默认 2500，300~8000，常用档 chips）、更多设置（计划章数 1~100、视角、尺度）；客户端校验 + 内联服务端错误；真实 `POST /api/v1/projects` 成功后写 `sessionStorage['deepfin.justCreated']`、派发 `works:changed`、关闭弹窗并 `navigate('/work/<id>')`。无可用档案时给出「去参考书库 / 载入示例数据」引导。

## 导出与签名
- `openWorkModal({presetProfileIds = []} = {}): Promise<void>`：打开弹窗；`presetProfileIds`（如 `['<bookId>']` 来自单书页「按这个口味开始写 →」）会预选对应档案并作为同人来源书的首选；未传时若全局画像缓存有生成时间则预选 `'global'`。内部状态 `draft = {title, inspiration, genre, tags, mode:'original', rhythm:'collab', profileIds, weights:{}, fanficSourceBookId, chapterLength:2500, plannedChapters:12, perspective:'第三人称限知', rating:'全年龄'}`；`options` 由 `store.loadBooks(true)` 与 `store.loadGlobalTaste(true)` 构建；`validateAndBuild()` 返回 `{payload}` 或 `{msg, field}`。

## 调用方式 / 参数 / 返回
由 `app.js` 侧栏/作品页「新建作品」、书库侧栏/书页 CTA「按这个口味开始写 →」调用。事件委托 `[data-wm-action]`：`cancel`、`reload`、`submit`、`taste`（切换档案选中，至少 1 个/最多 6 个）、`mode`、`rhythm`、`length`、`go-library`、`seed-demo`（调 `/demo/seed` 后重新载入选项）。输入 `data-wm-field`：`title/inspiration/genre/tags/chapterLength/plannedChapters/perspective/rating`；权重输入 `data-wm-field="weight"` + `data-id`；`select#wmSource` 的 `change` 更新 `fanficSourceBookId`。

## 依赖
`api.js`（`post('/projects')`、`post('/demo/seed')`）、`store.js`（`loadBooks(true)`、`loadGlobalTaste(true)`、`getCached('globalTaste')`、`invalidate`、`analyzedBooks`）、`ui.js`（`openModal/closeModal/icon/esc/toast/errorText/emit`）、`router.js`（`navigate`）。

## 数据流
打开 → 加载 books + globalTaste → 构建选项/预选 → 用户编辑（不重绘输入，仅 chips/模式/节奏/字数点击会重绘并从 draft 恢复值）→ 提交校验 → `POST /projects` payload `{title, inspiration, genre, tags, writingMode, pacing, profileIds, profileWeights, fanficSourceBookId?, chapterLength, plannedChapters, perspective, rating}` → 201 `{project}` → 失效 works 缓存 + `emit('works:changed')` + `sessionStorage.deepfin.justCreated = project.id` → 关闭弹窗 → toast → `navigate('/work/<id>')`。失败：`showError(errorText(err))` 并重绘（服务端字段校验如 VALIDATION_ERROR 一并内联显示）。

## 示例
```js
openWorkModal();                                   // 从作品页/侧栏
openWorkModal({ presetProfileIds: [bookId] });     // 单书报告页 CTA 预选本书
```
payload 示例：
```json
{"title":"雾港来信","inspiration":"一封寄不到的信…","genre":"悬疑 / 情感","tags":["港口","旧物"],
 "writingMode":"fanfic","pacing":"auto","profileIds":["global","b_xxx"],"profileWeights":{"global":1,"b_xxx":1.5},
 "fanficSourceBookId":"b_xxx","chapterLength":2000,"plannedChapters":5,"perspective":"第三人称限知","rating":"全年龄"}
```

## 限制 / 备注
- 校验：作品名必填 ≤80；灵感必填 ≤500；题材 ≤40；标签 ≤10 个且每个 ≤20（中英文逗号/顿号/分号/换行分隔）；至少 1 个档案；权重 0.1~5 或留空=1；同人模式必须选来源书；每章字数 300~8000 整数；计划章数 1~100 整数；视角默认「第三人称限知」≤60；尺度默认「全年龄」≤30。
- 「同人来源原书」下拉列出参考书库全部书籍（含未分析，但会提示原书素材/口味档案在写作时使用）；参考书库为空时同人模式给出内联错误 + 去导入引导。
- 空选项时只展示引导空态（载入示例会调用 `/demo/seed`）；示例数据标注「示例」。
- 服务器为最终校验方（例如 `PACE`/模式枚举错误会以内联错误呈现）。


## v0.4.2 合并收尾增补（计划章数不设上限）
- 顶部注释：计划章数默认 12，必须是大于 1 的整数、不设上限。
- #wmPlanned：min="2"、移除 max；标签提示改为「大于 1 的整数，不设上限」；默认值仍 12。
- validateAndBuild：Number.isInteger(plannedChapters) && plannedChapters >= 2（不再限制 ≤100）；错误内联文案「计划章数必须是大于 1 的整数。」。
