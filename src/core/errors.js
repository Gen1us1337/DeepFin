/**
 * 统一错误类型与错误响应归一化。
 * 所有对外错误响应格式：{ ok:false, error:{ code, message, details? } }
 */

export class AppError extends Error {
  /**
   * @param {string} code 稳定错误码（见 ErrorCodes）
   * @param {string} message 面向用户/调用方的中文说明
   * @param {object} [opts]
   * @param {number} [opts.status=400] HTTP 状态码
   * @param {any} [opts.details] 可序列化的附加信息（禁止包含密钥）
   * @param {Error} [opts.cause] 原始错误（仅日志使用）
   */
  constructor(code, message, { status = 400, details, cause } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    if (details !== undefined) this.details = details;
    if (cause !== undefined) this.cause = cause;
  }

  toJSON() {
    const error = { code: this.code, message: this.message };
    if (this.details !== undefined) error.details = this.details;
    return { ok: false, error };
  }
}

export function isAppError(err) {
  return err instanceof AppError || (err && typeof err === 'object' && typeof err.code === 'string' && typeof err.status === 'number' && err.name === 'AppError');
}

/** 常用错误码常量（文档 docs/API.md 为准）。 */
export const ErrorCodes = Object.freeze({
  BAD_REQUEST: 'BAD_REQUEST',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN_HOST: 'FORBIDDEN_HOST',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  DATA_CORRUPT: 'DATA_CORRUPT',
  MODEL_NOT_CONFIGURED: 'MODEL_NOT_CONFIGURED',
  EMBEDDING_NOT_CONFIGURED: 'EMBEDDING_NOT_CONFIGURED',
  MODEL_AUTH_FAILED: 'MODEL_AUTH_FAILED',
  MODEL_RATE_LIMITED: 'MODEL_RATE_LIMITED',
  MODEL_TIMEOUT: 'MODEL_TIMEOUT',
  MODEL_NETWORK_ERROR: 'MODEL_NETWORK_ERROR',
  MODEL_BAD_REQUEST: 'MODEL_BAD_REQUEST',
  MODEL_UPSTREAM_ERROR: 'MODEL_UPSTREAM_ERROR',
  MODEL_BAD_RESPONSE: 'MODEL_BAD_RESPONSE',
  MODEL_TASK_NOT_FOUND: 'MODEL_TASK_NOT_FOUND',
  MODEL_CHANNEL_NOT_FOUND: 'MODEL_CHANNEL_NOT_FOUND',
  MODEL_NOT_FOUND: 'MODEL_NOT_FOUND',
  MODEL_CAPABILITY_MISMATCH: 'MODEL_CAPABILITY_MISMATCH',
  BOOK_NOT_FOUND: 'BOOK_NOT_FOUND',
  CHAPTER_NOT_FOUND: 'CHAPTER_NOT_FOUND',
  IMPORT_FAILED: 'IMPORT_FAILED',
  FORMAT_UNSUPPORTED: 'FORMAT_UNSUPPORTED',
  FORMAT_INVALID: 'FORMAT_INVALID',
  FORMAT_CONFLICT: 'FORMAT_CONFLICT',
  FORMAT_PLUGIN_REQUIRED: 'FORMAT_PLUGIN_REQUIRED',
  EPUB_INVALID: 'EPUB_INVALID',
  ANALYSIS_IN_PROGRESS: 'ANALYSIS_IN_PROGRESS',
  ANALYSIS_FAILED: 'ANALYSIS_FAILED',
  ANALYSIS_NOTHING_TO_DO: 'ANALYSIS_NOTHING_TO_DO',
  NO_CHAPTER_ANALYSES: 'NO_CHAPTER_ANALYSES',
  PROFILE_NOT_FOUND: 'PROFILE_NOT_FOUND',
  NO_ANALYZED_BOOKS: 'NO_ANALYZED_BOOKS',
  VECTOR_INDEX_EMPTY: 'VECTOR_INDEX_EMPTY',
  PROJECT_NOT_FOUND: 'PROJECT_NOT_FOUND',
  OUTLINE_NOT_FOUND: 'OUTLINE_NOT_FOUND',
  OUTLINE_NOT_CONFIRMED: 'OUTLINE_NOT_CONFIRMED',
  VERSION_NOT_FOUND: 'VERSION_NOT_FOUND',
  CHARACTER_NOT_FOUND: 'CHARACTER_NOT_FOUND',
  IMAGE_NOT_FOUND: 'IMAGE_NOT_FOUND',
  ASSET_NOT_FOUND: 'ASSET_NOT_FOUND',
  PERSONA_NOT_FOUND: 'PERSONA_NOT_FOUND',
  PERSONA_BUILTIN: 'PERSONA_BUILTIN',
  AUTO_WRITE_IN_PROGRESS: 'AUTO_WRITE_IN_PROGRESS',
  AUTO_WRITE_NOT_ACTIVE: 'AUTO_WRITE_NOT_ACTIVE',
  PROJECT_BUSY: 'PROJECT_BUSY',
  IMAGE_MODEL_NOT_CONFIGURED: 'IMAGE_MODEL_NOT_CONFIGURED',
  IMAGE_INVALID: 'IMAGE_INVALID',
  PLUGIN_NOT_FOUND: 'PLUGIN_NOT_FOUND',
  PLUGIN_INVALID_MANIFEST: 'PLUGIN_INVALID_MANIFEST',
  PLUGIN_INCOMPATIBLE_API: 'PLUGIN_INCOMPATIBLE_API',
  PLUGIN_LOAD_FAILED: 'PLUGIN_LOAD_FAILED',
  PLUGIN_NOT_AVAILABLE: 'PLUGIN_NOT_AVAILABLE',
  PLUGIN_INSTALL_FAILED: 'PLUGIN_INSTALL_FAILED',
  MARKET_UNAVAILABLE: 'MARKET_UNAVAILABLE',
  MARKET_INVALID: 'MARKET_INVALID',
  TASK_NOT_FOUND: 'TASK_NOT_FOUND',
  TASK_CANCELLED: 'TASK_CANCELLED',
});

/** 把任意异常转成对外 JSON 错误对象（不泄露堆栈与内部细节）。 */
export function toErrorResponse(err, { logger } = {}) {
  if (isAppError(err)) return err.toJSON();
  if (logger) logger.error('unhandled error', { message: err?.message, stack: err?.stack });
  return { ok: false, error: { code: ErrorCodes.INTERNAL_ERROR, message: '服务器内部错误' } };
}
