import { AppError, ErrorCodes } from '../core/errors.js';
import { readJsonBody, readRawBody, sendOk, parseBool } from '../core/http.js';
import { parseMultipart } from '../core/multipart.js';

const JSON_LIMIT = 128 * 1024;

function assertNoActiveTask(services, projectId) {
  const active = services.tasks.activeForProject(projectId);
  if (active) {
    if (active.type === 'auto_write') {
      throw new AppError(ErrorCodes.AUTO_WRITE_IN_PROGRESS, '这部作品正在全自动连写中，请先暂停/取消后再修改故事圣经或刷新人物图鉴', { status: 409, details: { taskId: active.id, type: active.type } });
    }
    throw new AppError(ErrorCodes.PROJECT_BUSY, '这部作品有正在运行的任务（如大纲生成），请等待完成后再操作', { status: 409, details: { taskId: active.id, type: active.type } });
  }
}

/**
 * 故事圣经、人物图鉴/形象图、人设、更新检查路由。
 */
export function registerCreationRoutes(router, services) {
  // ------------------------------ 故事圣经 ------------------------------
  router.get('/api/v1/projects/:id/story-bible', async ({ res, params }) => {
    const storyBible = await services.bibleService.getBible(params.id);
    sendOk(res, { storyBible });
  });

  router.put('/api/v1/projects/:id/story-bible', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: 256 * 1024 });
    assertNoActiveTask(services, params.id);
    const storyBible = await services.bibleService.updateManual(params.id, body);
    sendOk(res, { storyBible });
  });

  router.post('/api/v1/projects/:id/story-bible/update', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['chapterId', 'override'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    if (body.chapterId !== undefined && typeof body.chapterId !== 'string') {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'chapterId 必须是字符串', { status: 400, details: { field: 'chapterId' } });
    }
    assertNoActiveTask(services, params.id);
    const result = await services.bibleService.updateFromChapter(params.id, { chapterId: body.chapterId, source: 'manual_update', override: body.override || null });
    sendOk(res, result);
  });

  router.post('/api/v1/projects/:id/story-bible/full-update', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (key !== 'override') throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    assertNoActiveTask(services, params.id);
    const task = await services.bibleService.startFullUpdate(params.id, { override: body.override || null });
    sendOk(res, { taskId: task.id, status: task.status, task }, 202);
  });

  // ------------------------------ 人物图鉴 ------------------------------
  router.get('/api/v1/projects/:id/characters', async ({ res, params }) => {
    const characters = await services.characterService.listCards(params.id);
    sendOk(res, { characters });
  });

  router.post('/api/v1/projects/:id/characters/extract', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (key !== 'override') throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    assertNoActiveTask(services, params.id);
    const result = await services.characterService.extractCharacters(params.id, { override: body.override || null });
    sendOk(res, result);
  });

  router.get('/api/v1/projects/:id/characters/:cid', async ({ res, params }) => {
    const detail = await services.characterService.getDetail(params.id, params.cid);
    sendOk(res, detail);
  });

  router.post('/api/v1/projects/:id/characters/:cid/image/generate', async ({ req, res, params }) => {
    await services.projectStore.getProject(params.id);
    const body = await readJsonBody(req, { limit: JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['prompt', 'size', 'seed', 'override'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    if (body.prompt !== undefined && (typeof body.prompt !== 'string' || body.prompt.length > 500)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'prompt 必须是不超过 500 字的字符串', { status: 400, details: { field: 'prompt' } });
    }
    if (body.size !== undefined && (typeof body.size !== 'string' || !/^\d{2,5}x\d{2,5}$/.test(body.size))) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'size 必须形如 1024x1536', { status: 400, details: { field: 'size' } });
    }
    if (body.seed !== undefined && !Number.isInteger(body.seed)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'seed 必须是整数', { status: 400, details: { field: 'seed' } });
    }
    const result = await services.characterService.generateImage(params.id, params.cid, { prompt: body.prompt, size: body.size, seed: body.seed, override: body.override || null });
    sendOk(res, result);
  });

  router.post('/api/v1/projects/:id/characters/:cid/image/upload', async ({ req, res, params, query }) => {
    await services.projectStore.getProject(params.id);
    const eff = services.settings.getEffective();
    const limit = eff.security?.maxImageBytes || 8 * 1024 * 1024;
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.startsWith('application/json')) {
      throw new AppError(ErrorCodes.UNSUPPORTED_MEDIA_TYPE, '上传形象图请使用 multipart/form-data（字段 file），或直接发送图片原始字节', { status: 415 });
    }
    let buffer = null;
    let filename = '';
    if (contentType.startsWith('multipart/form-data')) {
      const raw = await readRawBody(req, { limit: limit + 1024 * 1024 });
      const { files } = parseMultipart(raw, req.headers['content-type']);
      const file = files.find((f) => f.field === 'file') || files[0];
      if (!file) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'multipart 请求缺少图片字段 file', { status: 400, details: { field: 'file' } });
      buffer = file.data;
      filename = file.filename || '';
    } else {
      buffer = await readRawBody(req, { limit });
      filename = String(query.get('filename') || 'upload');
    }
    const result = await services.characterService.uploadImage(params.id, params.cid, { buffer, filename, contentType });
    sendOk(res, result);
  });

  // ------------------------------ 人设 ------------------------------
  router.get('/api/v1/personas', async ({ res }) => {
    const personas = await services.personaStore.list();
    sendOk(res, { personas });
  });

  router.post('/api/v1/personas', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: 16 * 1024 });
    for (const key of Object.keys(body)) {
      if (!['name', 'voiceDescription', 'exampleTone'].includes(key)) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的字段：${key}`, { status: 400, details: { field: key } });
      }
    }
    const persona = await services.personaStore.create(body);
    sendOk(res, { persona }, 201);
  });

  router.put('/api/v1/personas/:id', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: 16 * 1024 });
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(ErrorCodes.VALIDATION_ERROR, '请求体必须是对象', { status: 400 });
    for (const key of Object.keys(body)) {
      if (!['name', 'voiceDescription', 'exampleTone'].includes(key)) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的字段：${key}`, { status: 400, details: { field: key } });
      }
    }
    if (Object.keys(body).length === 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, '没有可更新的字段', { status: 400 });
    const persona = await services.personaStore.update(params.id, body);
    sendOk(res, { persona });
  });

  router.delete('/api/v1/personas/:id', async ({ res, params }) => {
    const result = await services.personaStore.delete(params.id);
    const fallbackApplied = await services.personaService.fallbackAfterDelete(params.id);
    sendOk(res, { ...result, fallbackApplied });
  });

  // ------------------------------ 更新检查 ------------------------------
  router.get('/api/v1/update/check', async ({ res, query }) => {
    const force = parseBool(query.get('force'), false);
    const result = await services.updateChecker.check({ force });
    sendOk(res, result);
  });
}