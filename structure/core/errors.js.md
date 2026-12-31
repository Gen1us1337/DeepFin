# src/core/errors.js

## 职责
统一业务错误类型、错误码常量与对外错误响应转换。业务代码只抛 `AppError`；HTTP 层把任意异常归一化为 `{ok:false,error:{code,message,details?}}`，未知异常不泄露堆栈。

## 导出与签名
- `export class AppError extends Error`
  - `new AppError(code, message, { status = 400, details?, cause? } = {})`；字段 `name='AppError'`、`code`、`status`、`message`、可选 `details`、`cause`。
  - `toJSON() -> { ok:false, error:{ code, message, details? } }`
- `export function isAppError(err) -> boolean`（实例或形如 AppError 的 duck-type）
- `export const ErrorCodes`（冻结对象）：`BAD_REQUEST`、`VALIDATION_ERROR`、`NOT_FOUND`、`METHOD_NOT_ALLOWED`、`PAYLOAD_TOO_LARGE`、`UNSUPPORTED_MEDIA_TYPE`、`UNAUTHORIZED`、`FORBIDDEN_HOST`、`INTERNAL_ERROR`、`DATA_CORRUPT`、`MODEL_NOT_CONFIGURED`、`EMBEDDING_NOT_CONFIGURED`、`MODEL_AUTH_FAILED`、`MODEL_RATE_LIMITED`、`MODEL_TIMEOUT`、`MODEL_NETWORK_ERROR`、`MODEL_BAD_REQUEST`、`MODEL_UPSTREAM_ERROR`、`MODEL_BAD_RESPONSE`、`BOOK_NOT_FOUND`、`CHAPTER_NOT_FOUND`、`IMPORT_FAILED`、`FORMAT_UNSUPPORTED`、`FORMAT_INVALID`、`FORMAT_CONFLICT`、`FORMAT_PLUGIN_REQUIRED`、`EPUB_INVALID`、`ANALYSIS_IN_PROGRESS`、`ANALYSIS_FAILED`、`PROFILE_NOT_FOUND`、`NO_ANALYZED_BOOKS`、`VECTOR_INDEX_EMPTY`、`PLUGIN_NOT_FOUND`、`PLUGIN_INVALID_MANIFEST`、`PLUGIN_INCOMPATIBLE_API`、`PLUGIN_LOAD_FAILED`、`PLUGIN_NOT_AVAILABLE`、`PLUGIN_INSTALL_FAILED`、`MARKET_UNAVAILABLE`、`MARKET_INVALID`、`TASK_NOT_FOUND`
- `export function toErrorResponse(err, { logger } = {}) -> object`（非 AppError 记日志并返回 `INTERNAL_ERROR`）

## 调用方式 / 参数 / 返回
```js
import { AppError, ErrorCodes } from '../core/errors.js';
throw new AppError(ErrorCodes.BOOK_NOT_FOUND, '书籍不存在', { status: 404, details: { id } });
```
`details` 必须可 JSON 序列化，禁止放密钥/请求头；`cause` 仅用于日志关联，不序列化。

## 依赖
无内部依赖（叶子模块）；被几乎所有模块与 `src/core/http.js` 的 `sendError` 使用。`ErrorCodes` 与 `docs/API.md` 错误码表一一对应，改动要同步。

## 数据流
抛出点 → `sendError`/`toErrorResponse` → `AppError.toJSON()` → JSON 响应；任务执行中 → `TaskManager.fail()` 取 `{code,message,details}` 存入任务 JSON。

## 示例
```js
new AppError(ErrorCodes.VALIDATION_ERROR, '设置项无效', { status: 400, details: { field: 'theme' } }).toJSON()
// { ok:false, error:{ code:'VALIDATION_ERROR', message:'设置项无效', details:{ field:'theme' } } }
```

## 限制 / 备注
错误消息面向最终用户，使用简体中文；新增错误码同步更新本文档、`docs/API.md` 与测试。

## 里程碑 2 增补
- 新增错误码：`PROJECT_NOT_FOUND`、`OUTLINE_NOT_FOUND`、`OUTLINE_NOT_CONFIRMED`、`VERSION_NOT_FOUND`、`CHARACTER_NOT_FOUND`、`PERSONA_NOT_FOUND`、`PERSONA_BUILTIN`、`AUTO_WRITE_IN_PROGRESS`、`AUTO_WRITE_NOT_ACTIVE`、`PROJECT_BUSY`、`IMAGE_MODEL_NOT_CONFIGURED`、`IMAGE_INVALID`。
- 状态码映射见 `docs/API.md §12.1`（404/409/400/413/415/502 等）；既有码（`CHAPTER_NOT_FOUND`、`MODEL_BAD_RESPONSE`、`PAYLOAD_TOO_LARGE`、`UNSUPPORTED_MEDIA_TYPE` 等）继续复用。

## 里程碑 3 增补
- 新增错误码 `TASK_CANCELLED`（HTTP 409 语义；任务被用户取消后 runner 在安全点/上游 abort 时内部抛出，TaskManager 捕获后不写 `failed`，任务保持 `cancelled` 终态；用于 `book_analysis` 与 `taste_rebuild` 可取消任务）。
- 其它错误码保持不变；任务取消端点 `POST /tasks/:id/cancel` 对不可取消任务类型返回 400 `VALIDATION_ERROR`，不存在返回 404 `TASK_NOT_FOUND`。

---

## 里程碑 4 增补
- 新增错误码：`IMAGE_NOT_FOUND`（图片库/人物引用找不到图片）、`ASSET_NOT_FOUND`（原书插图资源不存在）。`ERROR_CODES` 等导出随新增枚举更新；HTTP 状态均 404。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `ErrorCodes` 新增：`MODEL_TASK_NOT_FOUND`、`MODEL_CHANNEL_NOT_FOUND`、`MODEL_NOT_FOUND`、`MODEL_CAPABILITY_MISMATCH`（均为 400；通道测试指定不存在 channelId 时用 404）。`toErrorResponse`/`AppError` 语义不变。

---

## v0.2.0 阶段 2 增补（错误码）
- 新增：'ANALYSIS_NOTHING_TO_DO'（409：逐章模式非 reset 且全部章节已完成）、'NO_CHAPTER_ANALYSES'（400：立即总评时无已完成章节）。'CHAPTER_NOT_FOUND'（既有）被单章/批量分析复用。其余错误码与 'toErrorResponse' 行为不变。
