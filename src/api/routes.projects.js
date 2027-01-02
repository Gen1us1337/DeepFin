import { AppError, ErrorCodes } from '../core/errors.js';
import { readJsonBody, readRawBody, sendOk, parseBool, parseIntParam } from '../core/http.js';
import { parseMultipart } from '../core/multipart.js';

const JSON_LIMIT = 128 * 1024;

function needString(value, field, { max = 2000, allowEmpty = false } = {}) {
  if (typeof value !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, `${field} 必须是字符串`, { status: 400, details: { field } });
  if (!allowEmpty && value.trim() === '') throw new AppError(ErrorCodes.VALIDATION_ERROR, `${field} 不能为空`, { status: 400, details: { field } });
  if (value.length > max) throw new AppError(ErrorCodes.VALIDATION_ERROR, `${field} 长度不能超过 ${max}`, { status: 400, details: { field } });
  return value;
}

function queryStr(query, key) {
  const v = query.get(key);
  return v === null || v === '' ? undefined : v;
}

function queryInt(query, key, fallback, opts) {
  return parseIntParam(query.get(key) ?? undefined, fallback, opts);
}

function parseChapterIndexLoose(raw) {
  if (!/^\d+$/.test(String(raw))) throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节索引必须是非负整数', { status: 400, details: { field: 'index' } });
  return Number(raw);
}

/** 大纲/故事圣经/人物等写操作前：作品不能有正在运行的任务（大纲生成或自动连写）。 */
function assertNoActiveTask(services, projectId) {
  const active = services.tasks.activeForProject(projectId);
  if (active) {
    if (active.type === 'auto_write') {
      throw new AppError(ErrorCodes.AUTO_WRITE_IN_PROGRESS, '这部作品正在全自动连写中，请先暂停/取消后再修改大纲、故事圣经或作品设置', { status: 409, details: { taskId: active.id, type: active.type } });
    }
    throw new AppError(ErrorCodes.PROJECT_BUSY, '这部作品有正在运行的任务（如大纲生成），请等待完成后再操作', { status: 409, details: { taskId: active.id, type: active.type } });
  }
}

/**
 * 作品相关路由：/projects（CRUD/导出/媒体）、大纲（生成任务/读取/编辑/确认）、
 * 章节（列表/详情/保存/生成/版本/恢复/自检）、对话式创作（chat/messages）、全自动连写（start/pause/resume/cancel/state）。
 * 详细请求/响应见 docs/API.md。
 */
export function registerProjectRoutes(router, services) {
  // ------------------------------ 画图工坊：画风预设（不依赖具体作品） ------------------------------
  router.get('/api/v1/art/style-presets', async ({ res }) => {
    sendOk(res, services.artService.getStylePresets());
  });

  // ------------------------------ 作品 ------------------------------
  router.get('/api/v1/projects', async ({ res, query }) => {
    const limit = queryInt(query, 'limit', 100, { min: 1, max: 200 });
    const offset = queryInt(query, 'offset', 0, { min: 0 });
    const result = await services.projectService.list({ status: queryStr(query, 'status'), q: queryStr(query, 'q'), limit, offset });
    sendOk(res, result);
  });

  router.post('/api/v1/projects', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    const project = await services.projectService.create(body);
    sendOk(res, { project }, 201);
  });

  router.get('/api/v1/projects/:id', async ({ res, params }) => {
    const detail = await services.projectService.detail(params.id);
    sendOk(res, detail);
  });

  router.patch('/api/v1/projects/:id', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id); // 404 先于 body 校验
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    assertNoActiveTask(services, params.id);
    const project = await services.projectService.update(params.id, body);
    sendOk(res, { project });
  });

  router.delete('/api/v1/projects/:id', async ({ res, params }) => {
    await services.projectStore.getProject(params.id);
    assertNoActiveTask(services, params.id);
    const result = await services.projectService.remove(params.id);
    sendOk(res, result);
  });

  // 全书导出：txt / md / mdzip（Markdown + images/ 的 ZIP）/ epub（EPUB 3）；全部确定性代码生成，不调用 AI
  router.get('/api/v1/projects/:id/export', async ({ res, params, query }) => {
    const format = (queryStr(query, 'format') || 'txt').toLowerCase();
    const out = await services.projectService.exportProject(params.id, format);
    const buf = Buffer.isBuffer(out.buffer) ? out.buffer : Buffer.from(String(out.content ?? ''), 'utf8');
    const ext = format === 'mdzip' ? 'zip' : format;
    const asciiName = `project-${params.id}.${ext}`;
    const encoded = encodeURIComponent(out.filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.writeHead(200, {
      'Content-Type': out.contentType,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encoded}`,
      'X-Export-Chapters': String(out.chapters ?? 0),
      'X-Export-WordCount': String(out.wordCount ?? 0),
      'X-Export-Images': String(out.imageCount ?? 0),
      'X-Export-Format': format,
    });
    res.end(buf);
  });

  router.get('/api/v1/projects/:id/media/:file', async ({ res, params }) => {
    const media = await services.characterService.readMedia(params.id, params.file);
    if (!media) throw new AppError(ErrorCodes.NOT_FOUND, '图片不存在', { status: 404 });
    res.writeHead(200, {
      'Content-Type': media.mime,
      'Content-Length': media.buffer.length,
      'Cache-Control': 'private, max-age=300',
      'Content-Disposition': 'inline',
    });
    res.end(media.buffer);
  });

  router.get('/api/v1/projects/:id/summary', async ({ res, params }) => {
    const summary = await services.projectStore.getSummary(params.id);
    sendOk(res, { summary });
  });

  // ------------------------------ 项目图片库（AI 生成图 / 上传图；章节插图与画图工坊共用） ------------------------------
  router.get('/api/v1/projects/:id/images', async ({ res, params }) => {
    const result = await services.imageLibrary.list(params.id);
    sendOk(res, { items: result.items, total: result.items.length });
  });

  router.post('/api/v1/projects/:id/images', async ({ req, res, params, query }) => {
    await services.projectStore.getProject(params.id);
    const limit = services.settings.getEffective().security?.maxImageBytes || 8 * 1024 * 1024;
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.startsWith('application/json')) {
      throw new AppError(ErrorCodes.UNSUPPORTED_MEDIA_TYPE, '上传图片请使用 multipart/form-data（字段 file，可选 caption），或直接发送图片原始字节', { status: 415 });
    }
    let buffer; let filename = ''; let caption = '';
    if (contentType.startsWith('multipart/form-data')) {
      const raw = await readRawBody(req, { limit: limit + 1024 * 1024 });
      const { files, fields } = parseMultipart(raw, req.headers['content-type']);
      const file = files.find((f) => f.field === 'file') || files[0];
      if (!file) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'multipart 请求缺少图片字段 file', { status: 400, details: { field: 'file' } });
      buffer = file.data; filename = file.filename || '';
      if (fields && typeof fields.caption === 'string') caption = fields.caption;
    } else {
      buffer = await readRawBody(req, { limit });
      filename = String(query.get('filename') || 'upload');
      caption = String(query.get('caption') || '');
    }
    const result = await services.imageLibrary.upload(params.id, { buffer, filename, caption });
    sendOk(res, result, 201);
  });

  // 画图工坊：AI 生成图片（人物图 / 自由创作 / 人物形象图 asPortrait）；上游为设置里的画图模型（硅基流动预设）
  router.post('/api/v1/projects/:id/images/generate', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    const result = await services.artService.generateImage(params.id, body);
    sendOk(res, result, 201);
  });

  // 画图工坊：插入图片到章节文末（追加图片标记并生成新版本；自动连写进行中禁止写入）
  router.post('/api/v1/projects/:id/images/:imageId/insert', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    assertNoActiveTask(services, params.id);
    const result = await services.artService.insertIntoChapter(params.id, params.imageId, body);
    sendOk(res, result);
  });

  // 画图工坊：画面情节描述（官方 LLM 轻量调用；freeform=true 时只把用户描述写得更具体）
  router.post('/api/v1/projects/:id/scene-description', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    const result = await services.artService.generateSceneDescription(params.id, body);
    sendOk(res, result);
  });

  // 画图工坊：作品默认画风（project.artStyle；传空/清除即取消默认）
  router.put('/api/v1/projects/:id/art-style', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    const result = await services.artService.setDefaultStyle(params.id, body);
    sendOk(res, result);
  });

  router.patch('/api/v1/projects/:id/images/:imageId', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: 16 * 1024 });
    const result = await services.imageLibrary.update(params.id, params.imageId, body);
    sendOk(res, result);
  });

  router.delete('/api/v1/projects/:id/images/:imageId', async ({ res, params }) => {
    await services.projectStore.getProject(params.id);
    const result = await services.imageLibrary.remove(params.id, params.imageId);
    sendOk(res, result);
  });

  // ------------------------------ 大纲 ------------------------------
  router.post('/api/v1/projects/:id/outline/generate', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['instructions', 'override'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const task = await services.outlineService.startGenerate(params.id, { instructions: body.instructions, override: body.override || null });
    sendOk(res, { taskId: task.id, status: task.status, task }, 202);
  });

  router.get('/api/v1/projects/:id/outline', async ({ res, params }) => {
    const outline = await services.outlineService.getOutlineView(params.id);
    sendOk(res, { outline });
  });

  router.put('/api/v1/projects/:id/outline', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    assertNoActiveTask(services, params.id);
    const outline = await services.outlineService.updateOutline(params.id, body);
    sendOk(res, { outline });
  });

  router.post('/api/v1/projects/:id/outline/confirm', async ({ res, params }) => {
    const outline = await services.outlineService.confirm(params.id);
    sendOk(res, { outline });
  });

  // ------------------------------ 章节 ------------------------------
  router.get('/api/v1/projects/:id/chapters', async ({ res, params }) => {
    const result = await services.chapterService.listChapters(params.id);
    sendOk(res, result);
  });

  router.get('/api/v1/projects/:id/chapters/:cid', async ({ res, params }) => {
    const chapter = await services.chapterService.getChapter(params.id, params.cid);
    sendOk(res, { chapter });
  });

  // S4：本章套路词 / AI 腔确定性扫描（按当前 settings.analysis.clicheWords）
  router.get('/api/v1/projects/:id/chapters/:cid/cliches', async ({ res, params }) => {
    const result = await services.chapterService.scanChapterCliches(params.id, params.cid);
    sendOk(res, result);
  });

  // S5：手动文风贴合度评估 / 重评（本地指标对比 + 可选 LLM 评审；结果写入 chapter.styleFit）
  router.post('/api/v1/projects/:id/chapters/:cid/style-fit', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (key !== 'override') throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const result = await services.chapterService.evaluateStyleFitForChapter(params.id, params.cid, { override: body.override || null });
    sendOk(res, result);
  });

  // 单章 TXT 导出（文件名带序号+标题，如 第003章-标题.txt；插图位置输出「[插图：图注]」占位；不调用 AI）
  router.get('/api/v1/projects/:id/chapters/:cid/export', async ({ res, params, query }) => {
    const format = (queryStr(query, 'format') || 'txt').toLowerCase();
    if (format !== 'txt') throw new AppError(ErrorCodes.VALIDATION_ERROR, '单章导出目前仅支持 format=txt', { status: 400, details: { field: 'format' } });
    const out = await services.chapterService.exportChapter(params.id, params.cid);
    const buf = Buffer.from(out.content, 'utf8');
    const encoded = encodeURIComponent(out.filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.writeHead(200, {
      'Content-Type': out.contentType,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="chapter-${params.cid}.txt"; filename*=UTF-8''${encoded}`,
      'X-Export-Chapters': '1',
      'X-Export-WordCount': String(out.wordCount ?? 0),
      'X-Export-Images': String(out.imageCount ?? 0),
      'X-Export-Format': 'txt',
    });
    res.end(buf);
  });

  router.put('/api/v1/projects/:id/chapters/:cid', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: 512 * 1024 });
    const result = await services.chapterService.saveManual({ projectId: params.id, chapterId: params.cid, patch: body });
    sendOk(res, result);
  });

  router.post('/api/v1/projects/:id/chapters/:cid/generate', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['instructions', 'action', 'override'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const action = body.action === undefined ? 'generate' : String(body.action);
    const result = await services.chapterService.generate({
      projectId: params.id, chapterId: params.cid, instructions: body.instructions === undefined ? '' : body.instructions, action, override: body.override || null,
    });
    sendOk(res, {
      chapter: result.chapter, version: result.version, action: result.action,
      warnings: result.warnings || [], meta: result.meta || {},
      ...(result.styleFit ? { styleFit: result.styleFit } : {}),
      ...(result.styleFitError ? { styleFitError: result.styleFitError } : {}),
    });
  });

  router.post('/api/v1/projects/:id/chapters/:cid/check', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (key !== 'override') throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const result = await services.consistencyService.checkChapter(params.id, params.cid, { override: body.override || null });
    sendOk(res, result);
  });

  router.get('/api/v1/projects/:id/consistency-queue', async ({ res, params }) => {
    await services.projectStore.getProject(params.id);
    const status = services.consistencyQueue ? services.consistencyQueue.getStatus(params.id) : { running: null, pending: [], lastResult: null, lastError: null };
    sendOk(res, status);
  });

  router.get('/api/v1/projects/:id/chapters/:cid/versions', async ({ res, params }) => {
    const result = await services.chapterService.listVersions(params.id, params.cid);
    sendOk(res, result);
  });

  router.get('/api/v1/projects/:id/chapters/:cid/versions/:vid', async ({ res, params }) => {
    const version = await services.chapterService.getVersion(params.id, params.cid, params.vid);
    sendOk(res, { version });
  });

  router.post('/api/v1/projects/:id/chapters/:cid/versions/:vid/restore', async ({ res, params }) => {
    const result = await services.chapterService.restoreVersion({ projectId: params.id, chapterId: params.cid, versionId: params.vid });
    sendOk(res, { chapter: result.chapter, version: result.version });
  });

  // ------------------------------ 对话式创作 ------------------------------
  router.post('/api/v1/projects/:id/chat', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['message', 'action', 'chapterId', 'override'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const message = needString(body.message, 'message', { max: 2000 });
    if (body.chapterId !== undefined && typeof body.chapterId !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'chapterId 必须是字符串', { status: 400, details: { field: 'chapterId' } });
    const result = await services.chatService.chat(params.id, { message, action: body.action, chapterId: body.chapterId, override: body.override || null });
    sendOk(res, result);
  });

  router.get('/api/v1/projects/:id/messages', async ({ res, params, query }) => {
    const limit = queryInt(query, 'limit', 100, { min: 1, max: 500 });
    const offset = queryInt(query, 'offset', 0, { min: 0 });
    const result = await services.chatService.listMessages(params.id, { limit, offset });
    sendOk(res, result);
  });

  // ------------------------------ 全自动连写 ------------------------------
  router.post('/api/v1/projects/:id/auto-write', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['fromChapterId', 'limit', 'after'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    if (body.fromChapterId !== undefined && body.fromChapterId !== null && typeof body.fromChapterId !== 'string') {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'fromChapterId 必须是字符串', { status: 400, details: { field: 'fromChapterId' } });
    }
    // v0.5.0：limit（'all' | 正整数；1=写完本章，默认 all）与 after（'pause'|'cancel'，默认 pause）；
    // 合法性由 autoWriteService.sanitizeAutoWriteOptions 统一校验（非法 → 400）。
    const r = await services.autoWriteService.start(params.id, {
      fromChapterId: body.fromChapterId || undefined, limit: body.limit, after: body.after,
    });
    sendOk(res, { taskId: r.task.id, status: r.task.status, task: r.task, pendingChapterIds: r.pendingChapterIds, state: r.state }, 202);
  });

  router.post('/api/v1/projects/:id/auto-write/pause', async ({ res, params }) => {
    const state = await services.autoWriteService.pause(params.id);
    sendOk(res, { paused: true, ...state });
  });

  router.post('/api/v1/projects/:id/auto-write/resume', async ({ res, params }) => {
    const state = await services.autoWriteService.resume(params.id);
    sendOk(res, { paused: false, ...state });
  });

  router.post('/api/v1/projects/:id/auto-write/cancel', async ({ res, params }) => {
    const state = await services.autoWriteService.cancel(params.id);
    sendOk(res, { cancelling: true, ...state });
  });

  // v0.5.0：运行中一次性指令「写完本章后暂停 / 写完本章后取消」，action=null 撤销（不打断当前生成）
  router.post('/api/v1/projects/:id/auto-write/stop-after-chapter', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: 4 * 1024 });
    for (const key of Object.keys(body)) {
      if (key !== 'action') throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const action = body.action === undefined ? null : body.action;
    if (action !== null && action !== 'pause' && action !== 'cancel') {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, "action 只能是 'pause'、'cancel' 或 null（撤销）", { status: 400, details: { field: 'action' } });
    }
    const state = await services.autoWriteService.stopAfterChapter(params.id, action);
    sendOk(res, state);
  });

  router.get('/api/v1/projects/:id/auto-write', async ({ res, params }) => {
    const state = await services.autoWriteService.getState(params.id);
    sendOk(res, state);
  });
}

export { parseBool, parseChapterIndexLoose };