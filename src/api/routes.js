import { AppError, ErrorCodes } from '../core/errors.js';
import { readJsonBody, readRawBody, parseBool, parseIntParam, sendOk } from '../core/http.js';
import { parseMultipart } from '../core/multipart.js';
import { PLUGIN_REQUIRED_FORMATS } from '../books/formatRegistry.js';
import { summarizeProfile, chapterProgress } from '../taste/analyzer.js';
import { saveManualBookProfile } from '../taste/profileEditor.js';
import { saveManualChapterAnalysis, setChapterIgnored } from '../taste/chapterEditor.js';
import { computeMetaSupplementUpdate, normalizeUserRating, normalizeUserNote } from '../taste/supplement.js';
import { restoreProfileVersion } from '../taste/profileVersions.js';
import { compareBooks, buildTimeline } from '../taste/tasteCompare.js';
import { scanClicheWords, DEFAULT_CLICHE_WORDS } from '../taste/clicheWords.js';
import { searchBookKeywords } from '../taste/keywordRanking.js';
import { suggestKeywords } from '../taste/keywordSuggest.js';
import { extractPlainText } from '../creation/contentMarkdown.js';
import { registerProjectRoutes } from './routes.projects.js';
import { registerCreationRoutes } from './routes.creation.js';
import {
  TASKS, TASK_GROUPS, MODEL_CAPABILITIES, THINKING_LEVELS, PROVIDER_PRESETS, inferModelCapabilities,
} from '../models/taskCatalog.js';
import { pricingCatalog, pricingInfo } from '../models/pricing.js';
import { resolveTaskModel } from '../models/modelResolver.js';
import { publicSession } from '../taste/session.js';

const JSON_LIMIT = 256 * 1024;
const SMALL_JSON_LIMIT = 64 * 1024;

function appInfo(services) {
  return { name: 'DeepFin', nameZh: '知鱼', version: services.config.version };
}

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

function registerSystemRoutes(router, services) {
  router.get('/api/v1/health', ({ res }) => {
    sendOk(res, {
      status: 'ok',
      ...appInfo(services),
      time: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      apiTokenRequired: Boolean(services.settings.getEffective().apiToken.enabled),
    });
  });

  router.get('/api/v1/settings', ({ res }) => {
    sendOk(res, { settings: services.settings.getPublic(), app: appInfo(services) });
  });

  // v0.3.0：DeepSeek 官方 flash 价目/当前北京时间高峰或空闲 + 当前分析任务是否适用估算（仅官方 DeepSeek deepseek-flash）。
  router.get('/api/v1/pricing', ({ res }) => {
    const analysis = {};
    for (const taskId of ['taste.map', 'taste.reduce', 'taste.global']) {
      try {
        const r = resolveTaskModel(services.settings, taskId, null);
        analysis[taskId] = { taskId, ...pricingInfo({ provider: r.channel?.provider, baseUrl: r.channel?.baseUrl, model: r.model }) };
      } catch {
        analysis[taskId] = { taskId, provider: null, model: null, eligible: false, pricingModel: null };
      }
    }
    sendOk(res, pricingCatalog(new Date(), analysis));
  });

  router.put('/api/v1/settings', async ({ req, res }) => {
    const patch = await readJsonBody(req, { limit: JSON_LIMIT });
    const settings = await services.settings.update(patch);
    sendOk(res, { settings, app: appInfo(services) });
  });

  router.get('/api/v1/formats', ({ res }) => {
    const eff = services.settings.getEffective();
    sendOk(res, {
      formats: services.formats.list(),
      pluginRequired: PLUGIN_REQUIRED_FORMATS.map((f) => ({ extension: f.extension, name: f.name, pluginId: f.pluginId, message: f.message })),
      maxImportBytes: eff.security.maxImportBytes,
      maxJsonBytes: eff.security.maxJsonBytes,
    });
  });

  // ---------- 任务 ----------
  router.get('/api/v1/tasks', ({ res, query }) => {
    const limit = queryInt(query, 'limit', 50, { min: 1, max: 200 });
    const offset = queryInt(query, 'offset', 0, { min: 0 });
    const result = services.tasks.list({ type: queryStr(query, 'type'), status: queryStr(query, 'status'), bookId: queryStr(query, 'bookId'), projectId: queryStr(query, 'projectId'), limit, offset });
    sendOk(res, result);
  });

  router.get('/api/v1/tasks/:id', ({ res, params }) => {
    const task = services.tasks.get(params.id);
    if (!task) throw new AppError(ErrorCodes.TASK_NOT_FOUND, `任务不存在：${params.id}`, { status: 404, details: { id: params.id } });
    sendOk(res, { task });
  });

  // 取消任务（book_analysis / taste_rebuild 支持；其它类型 400；已终态幂等返回 cancelled:false）
  router.post('/api/v1/tasks/:id/cancel', async ({ res, params }) => {
    const result = await services.tasks.cancel(params.id);
    if (!result) throw new AppError(ErrorCodes.TASK_NOT_FOUND, `任务不存在：${params.id}`, { status: 404, details: { id: params.id } });
    sendOk(res, { taskId: params.id, cancelled: result.cancelled, task: result.task });
  });

  router.get('/api/v1/tasks/:id/events', ({ req, res, params }) => {
    const task = services.tasks.get(params.id);
    if (!task) throw new AppError(ErrorCodes.TASK_NOT_FOUND, `任务不存在：${params.id}`, { status: 404, details: { id: params.id } });
    services.hub.subscribe(req, res, `task:${params.id}`);
    // 连接后立即补发当前任务快照，避免客户端在任务已结束时一直等待
    try {
      res.write(`event: snapshot\ndata: ${JSON.stringify({ type: 'snapshot', taskId: params.id, task })}\n\n`);
    } catch { /* ignore */ }
  });

  router.get('/api/v1/events', ({ req, res, query }) => {
    const channel = queryStr(query, 'channel') || 'global';
    const valid = channel === 'global' || /^book:[A-Za-z0-9_-]{3,80}$/.test(channel) || /^task:[A-Za-z0-9_-]{3,80}$/.test(channel) || /^project:[A-Za-z0-9_-]{3,80}$/.test(channel);
    if (!valid) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'channel 只能是 global、book:<id>、project:<id> 或 task:<id>', { status: 400, details: { field: 'channel' } });
    }
    services.hub.subscribe(req, res, channel);
    try {
      res.write(`event: ready\ndata: ${JSON.stringify({ type: 'ready', channel, ts: new Date().toISOString() })}\n\n`);
    } catch { /* ignore */ }
  });

  // ---------- 演示数据（不调用任何模型） ----------
  router.post('/api/v1/demo/seed', async ({ res }) => {
    const result = await services.demo.seed();
    sendOk(res, result, 201);
  });
}

async function readImportPayload(req, query, services) {
  const eff = services.settings.getEffective();
  const limit = eff.security.maxImportBytes;
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType.startsWith('multipart/form-data')) {
    const buf = await readRawBody(req, { limit: limit + 1024 * 1024 });
    const { fields, files } = parseMultipart(buf, req.headers['content-type']);
    const file = files.find((f) => f.field === 'file') || files[0];
    if (!file) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'multipart 请求缺少文件字段 file', { status: 400, details: { field: 'file' } });
    return {
      buffer: file.data,
      filename: file.filename || fields.filename || queryStr(query, 'filename') || '未命名',
      format: fields.format || queryStr(query, 'format'),
      title: fields.title || queryStr(query, 'title'),
      author: fields.author || queryStr(query, 'author'),
    };
  }
  if (contentType.startsWith('application/json')) {
    throw new AppError(ErrorCodes.UNSUPPORTED_MEDIA_TYPE, '导入书籍请使用 multipart/form-data（字段 file）或直接上传原始字节（Content-Type: application/octet-stream）', { status: 415 });
  }
  const buffer = await readRawBody(req, { limit });
  const format = queryStr(query, 'format');
  const filename = queryStr(query, 'filename') || `book.${format || 'bin'}`;
  return { buffer, filename, format, title: queryStr(query, 'title'), author: queryStr(query, 'author') };
}

function registerBookRoutes(router, services) {
  router.post('/api/v1/books/import', async ({ req, res, query }) => {
    const payload = await readImportPayload(req, query, services);
    const meta = await services.importService.importBook(payload);
    sendOk(res, { book: meta }, 201);
  });

  router.get('/api/v1/books', async ({ res, query }) => {
    const limit = queryInt(query, 'limit', 100, { min: 1, max: 500 });
    const offset = queryInt(query, 'offset', 0, { min: 0 });
    const all = await services.bookStore.list({ status: queryStr(query, 'status'), q: queryStr(query, 'q') });
    sendOk(res, { total: all.length, items: all.slice(offset, offset + limit) });
  });

  router.get('/api/v1/books/:id', async ({ res, params }) => {
    const book = await services.bookStore.getMeta(params.id);
    // v0.3.0：旧书首次加载自动机械补拆分（幂等、不调模型、失败不阻塞）
    try { await services.bookStore.ensureChapterSplitFiles(params.id); } catch { /* ignore */ }
    let profile = null;
    try { profile = await services.bookStore.getProfile(params.id); } catch { profile = null; }
    sendOk(res, { book, hasProfile: Boolean(profile), profileSummary: summarizeProfile(profile) });
  });

  router.patch('/api/v1/books/:id', async ({ req, res, params }) => {
    const meta = await services.bookStore.getMeta(params.id);
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    const patch = {};
    for (const key of Object.keys(body)) {
      if (!['title', 'author', 'tags', 'analysis', 'userRating', 'userNote'].includes(key)) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持修改字段：${key}`, { status: 400, details: { field: key } });
      }
    }
    if ('title' in body) {
      const t = needString(body.title, 'title', { max: 200 });
      patch.title = t.trim();
    }
    if ('author' in body) {
      if (typeof body.author !== 'string' || body.author.length > 120) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'author 必须是不超过 120 字的字符串', { status: 400, details: { field: 'author' } });
      patch.author = body.author.trim();
    }
    if ('tags' in body) {
      if (!Array.isArray(body.tags) || body.tags.length > 30 || body.tags.some((t) => typeof t !== 'string' || t.length > 30)) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, 'tags 必须是最多 30 个、每个不超过 30 字的字符串数组', { status: 400, details: { field: 'tags' } });
      }
      patch.tags = [...new Set(body.tags.map((t) => t.trim()).filter(Boolean))];
    }
    let supplementInput;
    if ('analysis' in body) {
      if (!body.analysis || typeof body.analysis !== 'object' || Array.isArray(body.analysis)) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, 'analysis 必须是对象', { status: 400, details: { field: 'analysis' } });
      }
      for (const key of Object.keys(body.analysis)) {
        if (key !== 'supplement') throw new AppError(ErrorCodes.VALIDATION_ERROR, `analysis.${key} 不允许直接修改`, { status: 400, details: { field: `analysis.${key}` } });
      }
      if ('supplement' in body.analysis) {
        const s = needString(body.analysis.supplement, 'analysis.supplement', { max: 4000, allowEmpty: true });
        supplementInput = s.replace(/\r\n?/g, '\n').trim();
      }
    }
    // v0.4.0 C：评分（1–5 或 null）/ 我的说明（≤1000 字）→ 同步 supplement 中的系统生成块（不覆盖用户手写内容）
    if ('userRating' in body) normalizeUserRating(body.userRating);
    if ('userNote' in body) normalizeUserNote(body.userNote);
    const ratingChanged = 'userRating' in body;
    const noteChanged = 'userNote' in body;
    if (ratingChanged || noteChanged || supplementInput !== undefined) {
      const synced = computeMetaSupplementUpdate({
        meta,
        rating: ratingChanged ? body.userRating : undefined,
        note: noteChanged ? body.userNote : undefined,
        supplementInput,
      });
      const nowIso = new Date().toISOString();
      patch.analysis = { ...(patch.analysis || {}), supplement: synced.supplement, autoSupplementText: synced.autoSupplementText, supplementUpdatedAt: nowIso };
      if (ratingChanged) patch.userRating = synced.userRating;
      if (noteChanged) patch.userNote = synced.userNote;
      if (ratingChanged || noteChanged) {
        patch.userMetaUpdatedAt = nowIso;
        patch.analysis.userMetaUpdatedAt = nowIso;
      }
    }
    if (Object.keys(patch).length === 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, '没有可更新的字段', { status: 400 });
    const book = await services.bookStore.updateMeta(params.id, patch);
    sendOk(res, { book });
  });

  router.delete('/api/v1/books/:id', async ({ res, params }) => {
    await services.bookStore.getMeta(params.id);
    const active = services.tasks.activeForBook(params.id);
    if (active) {
      throw new AppError(ErrorCodes.ANALYSIS_IN_PROGRESS, '这本书正在分析中，暂时不能删除；请等待任务结束后再试', { status: 409, details: { taskId: active.id } });
    }
    await services.bookStore.delete(params.id);
    try {
      await services.examplesStore.removeForBook(params.id);
    } catch (err) {
      throw new AppError(ErrorCodes.INTERNAL_ERROR, '书籍目录已删除，但清理口味例句库中的本书例句失败；请检查数据文件权限后重试', { status: 500, details: { id: params.id, bookDeleted: true, cause: err?.code || null } });
    }
    sendOk(res, { deleted: true, id: params.id });
  });

  router.get('/api/v1/books/:id/chapters', async ({ res, params, query }) => {
    try { await services.bookStore.ensureChapterSplitFiles(params.id); } catch { /* ignore */ }
    const limit = queryInt(query, 'limit', 100, { min: 1, max: 500 });
    const offset = queryInt(query, 'offset', 0, { min: 0 });
    const result = await services.bookStore.listChapters(params.id, { limit, offset });
    sendOk(res, result);
  });

  router.get('/api/v1/books/:id/chapters/:index', async ({ res, params }) => {
    const index = parseChapterIndex(params.index);
    const chapter = await services.bookStore.getChapter(params.id, index);
    sendOk(res, { chapter });
  });

  // 受控原书插图（导入 EPUB 时解析出的插图；只服务 assets.json 白名单内、经魔数校验的 PNG/JPG/GIF/WEBP）
  router.get('/api/v1/books/:id/assets/:assetId', async ({ res, params }) => {
    const asset = await services.bookStore.readAsset(params.id, params.assetId);
    if (!asset) throw new AppError(ErrorCodes.ASSET_NOT_FOUND, '原书插图不存在', { status: 404, details: { assetId: params.assetId } });
    res.writeHead(200, {
      'Content-Type': asset.mime,
      'Content-Length': asset.buffer.length,
      'Cache-Control': 'private, max-age=300',
      'Content-Disposition': 'inline',
    });
    res.end(asset.buffer);
  });

  router.patch('/api/v1/books/:id/chapters/:index', async ({ req, res, params }) => {
    const index = parseChapterIndex(params.index);
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    const title = needString(body.title, 'title', { max: 120 });
    const chapter = await services.bookStore.renameChapter(params.id, index, title);
    sendOk(res, { chapter });
  });

  // 手动编辑单书口味档案（总体画像 / 四维要点与标签 / 雷点 / 偏好情节 / 补充说明）
  router.put('/api/v1/books/:id/profile', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: 128 * 1024 });
    const result = await saveManualBookProfile({ bookStore: services.bookStore, bookId: params.id, patch: body, versionStore: services.profileVersions || null });
    sendOk(res, { profile: result.profile, changes: result.changes, summary: summarizeProfile(result.profile) });
  });

  router.get('/api/v1/books/:id/profile', async ({ res, params }) => {
    await services.bookStore.getMeta(params.id);
    const profile = await services.bookStore.getProfile(params.id);
    if (!profile) throw new AppError(ErrorCodes.PROFILE_NOT_FOUND, '这本书还没有口味档案，请先发起分析', { status: 404, details: { bookId: params.id } });
    sendOk(res, { profile, summary: summarizeProfile(profile) });
  });

  // v0.4.0 S3：档案历史版本（快照列表 / 预览 / 恢复；恢复前自动备份当前版本）
  router.get('/api/v1/books/:id/profile/versions', async ({ res, params }) => {
    await services.bookStore.getMeta(params.id);
    const items = await services.profileVersions.list(params.id);
    sendOk(res, { bookId: params.id, items });
  });

  router.get('/api/v1/books/:id/profile/versions/:vid', async ({ res, params }) => {
    await services.bookStore.getMeta(params.id);
    const version = await services.profileVersions.get(params.id, params.vid);
    sendOk(res, { version });
  });

  router.post('/api/v1/books/:id/profile/versions/:vid/restore', async ({ res, params }) => {
    await services.bookStore.getMeta(params.id);
    const active = services.tasks.activeForBook(params.id);
    if (active) throw new AppError(ErrorCodes.ANALYSIS_IN_PROGRESS, '这本书正在分析中，暂时不能恢复历史档案；请等待任务结束或取消后再试', { status: 409, details: { taskId: active.id } });
    const result = await restoreProfileVersion({ bookStore: services.bookStore, versionStore: services.profileVersions, bookId: params.id, vid: params.vid });
    sendOk(res, { profile: result.profile, restoredFrom: result.restoredFrom, backupId: result.backupId, summary: summarizeProfile(result.profile) });
  });

  router.get('/api/v1/books/:id/report', async ({ req, res, params, query }) => {
    await services.bookStore.getMeta(params.id);
    let report = await services.bookStore.getReport(params.id);
    if (!report) throw new AppError(ErrorCodes.PROFILE_NOT_FOUND, '这本书还没有口味报告，请先发起分析', { status: 404, details: { bookId: params.id } });
    const accept = String(req.headers.accept || '');
    const raw = parseBool(query.get('raw'), false) || /text\/markdown/i.test(accept);
    if (raw) {
      const buf = Buffer.from(report, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
      res.end(buf);
      return;
    }
    const meta = await services.bookStore.getMeta(params.id);
    sendOk(res, { report, format: 'markdown', analyzedAt: meta.analysis?.lastAnalyzedAt || null });
  });

  router.post('/api/v1/books/:id/analyze', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['supplement', 'updateGlobal', 'override', 'mode', 'reset'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const task = await services.analyzer.startAnalysis(params.id, {
      supplement: body.supplement, updateGlobal: body.updateGlobal, override: body.override, mode: body.mode, reset: body.reset,
    });
    sendOk(res, { taskId: task.id, status: task.status, task }, 202);
  });

  router.get('/api/v1/books/:id/analysis', async ({ res, params }) => {
    const meta = await services.bookStore.getMeta(params.id);
    const running = services.tasks.activeForBook(params.id);
    const latest = services.tasks.list({ bookId: params.id, limit: 1 }).items[0] || null;
    let profile = null;
    try { profile = await services.bookStore.getProfile(params.id); } catch { profile = null; }
    const { progress } = await bookProgressFor(services, params.id, meta);
    const hasProfile = Boolean(profile);
    const profileStale = Boolean(meta.analysis?.profileStale && hasProfile);
    sendOk(res, {
      bookId: params.id,
      status: meta.status,
      running,
      latestTask: latest,
      lastAnalyzedAt: meta.analysis?.lastAnalyzedAt || null,
      profileAvailable: hasProfile,
      lastError: meta.analysis?.lastError || null,
      degraded: Boolean(meta.analysis?.degraded),
      // v0.2.0 阶段 2：逐章分析进度 / 总评过期 / 用量
      mode: meta.analysis?.mode || meta.analysis?.lastMode || null,
      profileStale,
      profileStaleAt: meta.analysis?.profileStaleAt || null,
      basedOnChapters: profile?.stats?.basedOnChapters ?? null,
      profileTotalChapters: profile?.stats?.totalChapters ?? progress.total,
      chapterProgress: progress,
      canSummarize: progress.anyDone,
      canResume: !progress.allDone && (progress.pending + progress.analyzing + progress.failed) > 0,
      lastRun: meta.analysis?.lastRun || null,
    });
  });

  // v0.3.0：本书独立分析会话（只读；缓存友好前缀指纹 + 短滚动摘要 + 批次数/版本）
  router.get('/api/v1/books/:id/analysis-session', async ({ res, params }) => {
    await services.bookStore.getMeta(params.id);
    let session = null;
    try { session = await services.bookStore.getAnalysisSession(params.id); } catch { session = null; }
    sendOk(res, { bookId: params.id, session: publicSession(session) });
  });

  // 逐章分析：章节记录列表（轻量，供单书页「章节分析」tab 的筛选/搜索/分页渲染）
  router.get('/api/v1/books/:id/chapter-analyses', async ({ res, params, query }) => {
    const meta = await services.bookStore.getMeta(params.id);
    const { chapters, analyses, progress } = await bookProgressFor(services, params.id, meta);
    const statusFilter = queryStr(query, 'status');
    const q = String(queryStr(query, 'q') || '').trim().toLowerCase();
    const limit = queryInt(query, 'limit', 100, { min: 1, max: 500 });
    const offset = queryInt(query, 'offset', 0, { min: 0 });
    const ignoredSet = new Set(Array.isArray(meta.analysis?.ignoredChapters) ? meta.analysis.ignoredChapters.filter((n) => Number.isInteger(n) && n >= 0) : []);
    let items = chapters.map((ch) => {
      const rec = analyses.chapters[String(ch.index)] || null;
      const ignored = ignoredSet.has(ch.index);
      const status = ignored ? 'ignored' : (rec?.status || (ch.plainEmpty ? 'skipped' : 'pending'));
      return {
        index: ch.index, title: ch.title, charCount: ch.charCount, status, ignored,
        degraded: Boolean(rec?.degraded), analyzedAt: rec?.analyzedAt || null, model: rec?.model || null,
        manualEdited: Boolean(rec?.manualEdited), manualEditedAt: rec?.manualEditedAt || null,
        batchWith: Array.isArray(rec?.batchWith) ? rec.batchWith : [],
        error: rec?.error || null,
        summary: rec?.result?.summary || (rec?.result?.plotPoints || [])[0] || '',
        plotTypes: rec?.result?.plotTypes || [], characters: (rec?.result?.characters || []).slice(0, 8),
        sceneType: rec?.result?.sceneType || null,
        clicheTotal: rec?.cliche ? (Number(rec.cliche.total) || 0) : null,
      };
    });
    if (statusFilter) items = items.filter((it) => it.status === statusFilter || (statusFilter === 'done' && it.status === 'done'));
    if (q) items = items.filter((it) => `${it.index + 1} ${it.title} ${it.summary} ${(it.characters || []).join(' ')} ${(it.plotTypes || []).join(' ')}`.toLowerCase().includes(q));
    const total = items.length;
    const page = items.slice(offset, offset + limit);
    sendOk(res, {
      bookId: params.id, total, allTotal: chapters.length, offset, limit, items: page, hasMore: offset + page.length < total,
      counts: progress, stale: Boolean(meta.analysis?.profileStale), profileStale: Boolean(meta.analysis?.profileStale),
    });
  });

  // 逐章分析：单章详情（含完整结果 + 当前词表的套路词扫描）
  router.get('/api/v1/books/:id/chapters/:index/analysis', async ({ res, params }) => {
    const index = parseChapterIndex(params.index);
    const meta = await services.bookStore.getMeta(params.id);
    const chapters = await plainChaptersFor(services, params.id);
    const ch = chapters[index];
    if (!ch) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节不存在：${index}`, { status: 404, details: { index, chapterCount: chapters.length } });
    const analyses = await services.bookStore.getChapterAnalyses(params.id);
    const rec = analyses.chapters[String(index)] || null;
    const cfg = services.settings.getEffective();
    const cliches = scanClicheWords(ch.content, cfg.analysis?.clicheWords || DEFAULT_CLICHE_WORDS);
    const ignoredSet = new Set(Array.isArray(meta.analysis?.ignoredChapters) ? meta.analysis.ignoredChapters.filter((n) => Number.isInteger(n) && n >= 0) : []);
    const ignored = ignoredSet.has(index);
    sendOk(res, {
      bookId: params.id, index, chapter: { index, title: ch.title, charCount: ch.charCount },
      record: rec, status: ignored ? 'ignored' : (rec?.status || (ch.plainEmpty ? 'skipped' : 'pending')),
      ignored, manualEdited: Boolean(rec?.manualEdited), manualEditedAt: rec?.manualEditedAt || null,
      cliches, profileStale: Boolean(meta.analysis?.profileStale),
    });
  });

  // v0.4.0 B：手动编辑章节分析结果（白名单字段；保留 analyzedAt/model/status；有总评则标过期）
  router.put('/api/v1/books/:id/chapters/:index/analysis', async ({ req, res, params }) => {
    const index = parseChapterIndex(params.index);
    await services.bookStore.getMeta(params.id);
    const active = services.tasks.activeForBook(params.id);
    if (active) throw new AppError(ErrorCodes.ANALYSIS_IN_PROGRESS, '这本书正在分析中，暂时不能编辑章节分析记录；请等待任务结束或取消后再试', { status: 409, details: { taskId: active.id } });
    const body = await readJsonBody(req, { limit: 128 * 1024 });
    const result = await saveManualChapterAnalysis({ bookStore: services.bookStore, bookId: params.id, index, patch: body });
    sendOk(res, { record: result.record, changes: result.changes, profileStale: result.profileStale, meta: await services.bookStore.getMeta(params.id) });
  });

  // v0.4.0 S2：忽略 / 恢复章节（忽略章节不参与逐章分析、整本分析、总评与例句抽取；关键词结果标「已忽略」默认不勾选）
  router.put('/api/v1/books/:id/chapters/:index/ignored', async ({ req, res, params }) => {
    const index = parseChapterIndex(params.index);
    const active = services.tasks.activeForBook(params.id);
    if (active) throw new AppError(ErrorCodes.ANALYSIS_IN_PROGRESS, '这本书正在分析中，暂时不能忽略/恢复章节；请等待任务结束或取消后再试', { status: 409, details: { taskId: active.id } });
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (key !== 'ignored') throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const result = await setChapterIgnored({ bookStore: services.bookStore, bookId: params.id, index, ignored: body.ignored });
    sendOk(res, { bookId: params.id, index, ...result });
  });

  // 逐章分析：单章分析 / 重新分析（只分析这一章，不自动总评）
  router.post('/api/v1/books/:id/chapters/:index/analyze', async ({ req, res, params }) => {
    const index = parseChapterIndex(params.index);
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (key !== 'override') throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const task = await services.analyzer.startChapterAnalysis(params.id, [index], { override: mapOverrideFromBody(body.override) });
    sendOk(res, { taskId: task.id, status: task.status, task, indexes: [index] }, 202);
  });

  // 逐章分析：批量分析指定章节（一次多个 index；供阶段 3 关键词选章复用）
  router.post('/api/v1/books/:id/chapters/analyze', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['indexes', 'override'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const task = await services.analyzer.startChapterAnalysis(params.id, body.indexes, { override: mapOverrideFromBody(body.override) });
    sendOk(res, { taskId: task.id, status: task.status, task, indexes: [...new Set(body.indexes)].sort((a, b) => a - b) }, 202);
  });

  // 立即总评：≥1 章已完成逐章分析即可；不重新分析章节
  router.post('/api/v1/books/:id/summarize', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['updateGlobal', 'override', 'supplement'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const task = await services.analyzer.startSummarize(params.id, {
      updateGlobal: body.updateGlobal, override: reduceOverrideFromBody(body.override), supplement: body.supplement,
    });
    sendOk(res, { taskId: task.id, status: task.status, task }, 202);
  });

  // 关键词找情节：确定性本地检索（不调用任何模型/网络）
  router.post('/api/v1/books/:id/keywords/search', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    const data = await searchBookKeywords({ bookStore: services.bookStore, bookId: params.id, body });
    sendOk(res, data);
  });

  // AI 关键词建议（可选辅助；任务 keywords.suggest；不落盘、不改书）
  router.post('/api/v1/books/:id/keywords/suggest', async ({ req, res, params }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    const data = await suggestKeywords({ llm: services.llm, bookStore: services.bookStore, bookId: params.id, body });
    sendOk(res, data);
  });

  // 单章套路词扫描（按当前 settings.analysis.clicheWords；确定性）
  router.get('/api/v1/books/:id/chapters/:index/cliches', async ({ res, params }) => {
    const index = parseChapterIndex(params.index);
    const chapter = await services.bookStore.getChapter(params.id, index);
    const plain = extractPlainText(chapter.content || '');
    const words = services.settings.getEffective().analysis?.clicheWords || [];
    const scan = scanClicheWords(plain, words);
    sendOk(res, { bookId: params.id, index, total: scan.total, distinct: scan.distinct, hits: scan.hits, wordCount: Array.isArray(words) ? words.length : 0 });
  });
}

/** 读取纯文本章节（用于进度与引文/套路词扫描）。 */
async function plainChaptersFor(services, bookId) {
  const raw = await services.bookStore.getChapters(bookId);
  return raw.map((c) => {
    const plain = extractPlainText(c.content || '');
    return { index: c.index, title: c.title, content: plain, charCount: plain.replace(/\s+/g, '').length, plainEmpty: plain.replace(/\s+/g, '').length === 0 };
  });
}

async function bookProgressFor(services, bookId, meta = null) {
  const chapters = await plainChaptersFor(services, bookId);
  let analyses = { chapters: {} };
  try { analyses = await services.bookStore.getChapterAnalyses(bookId); } catch { analyses = { chapters: {} }; }
  const m = meta || await services.bookStore.getMeta(bookId);
  return { meta: m, chapters, analyses, progress: chapterProgress(chapters, analyses, m?.analysis?.ignoredChapters || []) };
}

/** 单章/批量分析的 override：允许直接 {channelId, model, thinking} 或 {map:{...}}；统一成 analyzer 的 {map} 结构。 */
function mapOverrideFromBody(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'override 必须是对象', { status: 400, details: { field: 'override' } });
  const keys = Object.keys(raw);
  if (keys.length === 0) return undefined;
  if (keys.includes('map') || keys.includes('reduce')) {
    for (const k of keys) if (!['map', 'reduce'].includes(k)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `override 不支持字段：${k}`, { status: 400, details: { field: `override.${k}` } });
    return raw.map ? { map: raw.map } : undefined;
  }
  for (const k of keys) if (!['channelId', 'model', 'thinking'].includes(k)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `override 不支持字段：${k}`, { status: 400, details: { field: `override.${k}` } });
  return { map: raw };
}

/** 总评 override：允许直接 {channelId, model, thinking} 或 {reduce:{...}, map:{...}}；统一成 {reduce} 结构。 */
function reduceOverrideFromBody(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'override 必须是对象', { status: 400, details: { field: 'override' } });
  const keys = Object.keys(raw);
  if (keys.length === 0) return undefined;
  if (keys.includes('map') || keys.includes('reduce')) {
    for (const k of keys) if (!['map', 'reduce'].includes(k)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `override 不支持字段：${k}`, { status: 400, details: { field: `override.${k}` } });
    return raw.reduce ? { reduce: raw.reduce } : undefined;
  }
  for (const k of keys) if (!['channelId', 'model', 'thinking'].includes(k)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `override 不支持字段：${k}`, { status: 400, details: { field: `override.${k}` } });
  return { reduce: raw };
}

function parseChapterIndex(raw) {
  if (!/^\d+$/.test(String(raw))) throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节索引必须是非负整数', { status: 400, details: { field: 'index' } });
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节索引超出范围', { status: 400, details: { field: 'index' } });
  return n;
}

function registerPluginRoutes(router, services) {
  router.get('/api/v1/plugins', async ({ res }) => {
    const plugins = await services.plugins.list();
    sendOk(res, { plugins });
  });

  router.post('/api/v1/plugins/install', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    const id = needString(body.id, 'id', { max: 64 });
    const plugin = await services.market.install(id);
    sendOk(res, { plugin }, 201);
  });

  router.post('/api/v1/plugins/upload', async ({ req, res, query }) => {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    let buffer;
    if (contentType.startsWith('multipart/form-data')) {
      const raw = await readRawBody(req, { limit: 21 * 1024 * 1024 });
      const { files } = parseMultipart(raw, req.headers['content-type']);
      const file = files.find((f) => f.field === 'file') || files[0];
      if (!file) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'multipart 请求缺少插件包文件字段 file', { status: 400, details: { field: 'file' } });
      buffer = file.data;
    } else {
      buffer = await readRawBody(req, { limit: 20 * 1024 * 1024 });
    }
    if (!buffer || buffer.length === 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, '插件包为空', { status: 400, details: { filename: queryStr(query, 'filename') || null } });
    const plugin = await services.plugins.installZip(buffer, { source: 'upload' });
    sendOk(res, { plugin }, 201);
  });

  router.post('/api/v1/plugins/:id/enable', async ({ res, params }) => {
    const plugin = await services.plugins.enable(params.id);
    sendOk(res, { plugin });
  });

  router.post('/api/v1/plugins/:id/disable', async ({ res, params }) => {
    const plugin = await services.plugins.disable(params.id);
    sendOk(res, { plugin });
  });

  router.delete('/api/v1/plugins/:id', async ({ res, params }) => {
    const result = await services.plugins.uninstall(params.id);
    sendOk(res, result);
  });

  router.get('/api/v1/market', async ({ res }) => {
    const data = await services.market.list();
    sendOk(res, data);
  });

  router.post('/api/v1/market/install', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    const id = needString(body.id, 'id', { max: 64 });
    const plugin = await services.market.install(id);
    sendOk(res, { plugin }, 201);
  });
}

/** 把设置页表单里的未保存通道与已保存通道合并（__KEEP__/省略 Key 时沿用已保存值；绝不回显）。 */
function resolveDraftChannel(services, body) {
  const existingList = services.settings.getEffective().channels || [];
  let raw = null;
  if (body.channel && typeof body.channel === 'object' && !Array.isArray(body.channel)) raw = body.channel;
  else if (typeof body.channelId === 'string' && body.channelId) {
    raw = existingList.find((c) => c.id === body.channelId);
    if (!raw) throw new AppError(ErrorCodes.MODEL_CHANNEL_NOT_FOUND, `通道不存在：${body.channelId}`, { status: 404, details: { channelId: body.channelId } });
  } else {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, '缺少 channel（草稿通道对象）或 channelId', { status: 400, details: { field: 'channel' } });
  }
  const existing = existingList.find((c) => c.id === (body.channelId || raw.id));
  let apiKey = raw.apiKey;
  if (apiKey === undefined || apiKey === null || apiKey === '__KEEP__') apiKey = existing ? String(existing.apiKey || '') : '';
  const channel = {
    id: raw.id || existing?.id || null,
    name: String(raw.name || existing?.name || '通道'),
    provider: String(raw.provider || existing?.provider || 'custom'),
    baseUrl: String(raw.baseUrl || '').trim(),
    apiKey: String(apiKey),
    models: Array.isArray(raw.models) ? raw.models : (existing?.models || []),
  };
  if (!/^https?:\/\//i.test(channel.baseUrl)) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, '通道 Base URL 必须是合法的 http(s) 地址', { status: 400, details: { field: 'channel.baseUrl' } });
  }
  if (!channel.apiKey) {
    throw new AppError(ErrorCodes.MODEL_NOT_CONFIGURED, '该通道尚未填写 API Key（或在表单里输入本次要测试的 Key）', { status: 400, details: { setting: 'channel.apiKey', channelId: channel.id } });
  }
  return channel;
}

function pickChannelTestModel(channel, kind, modelOverride) {
  if (!MODEL_CAPABILITIES.includes(kind)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'kind 只能是 text / image / embedding', { status: 400, details: { field: 'kind' } });
  const models = Array.isArray(channel.models) ? channel.models : [];
  if (modelOverride) {
    const m = models.find((x) => x.id === modelOverride);
    if (!m) throw new AppError(ErrorCodes.MODEL_NOT_FOUND, `通道中不存在模型：${modelOverride}`, { status: 400, details: { field: 'model', model: modelOverride } });
    if (!Array.isArray(m.capabilities) || !m.capabilities.includes(kind)) {
      throw new AppError(ErrorCodes.MODEL_CAPABILITY_MISMATCH, `模型「${modelOverride}」不具备 ${kind} 能力，不能按 ${kind} 测试`, { status: 400, details: { field: 'kind', model: modelOverride, required: kind, actual: m.capabilities || [] } });
    }
    return m.id;
  }
  const found = models.find((x) => Array.isArray(x.capabilities) && x.capabilities.includes(kind));
  if (!found) {
    throw new AppError(ErrorCodes.MODEL_CAPABILITY_MISMATCH, `通道「${channel.name}」中没有具备 ${kind} 能力的模型`, { status: 400, details: { field: 'kind', required: kind } });
  }
  return found.id;
}

function registerModelRoutes(router, services) {
  // 模型目录（任务清单/分组/思考档位/提供商预设/能力标签）——供设置页渲染与文档对照
  router.get('/api/v1/model-catalog', ({ res }) => {
    sendOk(res, {
      tasks: TASKS, groups: TASK_GROUPS, capabilities: MODEL_CAPABILITIES, thinkingLevels: THINKING_LEVELS,
      providers: PROVIDER_PRESETS,
      modelIdPlaceholder: '例如 deepseek-flash / Tongyi-MAI/Z-Image-Turbo / BAAI/bge-m3',
    });
  });

  // 通道测试连接（可测试未保存草稿；支持按 kind 测试单项或一次测试该通道所有能力）
  router.post('/api/v1/channels/test', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['channel', 'channelId', 'kind', 'model'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const channel = resolveDraftChannel(services, body);
    const kinds = body.kind ? [String(body.kind)] : MODEL_CAPABILITIES.filter((c) => (channel.models || []).some((m) => Array.isArray(m.capabilities) && m.capabilities.includes(c)));
    if (kinds.length === 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, '请先为该通道添加至少一个模型（并标记能力）再测试连接', { status: 400, details: { field: 'channel.models' } });
    const results = [];
    for (const kind of kinds) {
      const started = Date.now();
      try {
        const model = pickChannelTestModel(channel, kind, kind === 'text' || kind === 'image' || kind === 'embedding' ? body.model : undefined);
        let r;
        if (kind === 'text') r = await services.llm.testConnection({ channel, model });
        else if (kind === 'image') r = await services.image.testConnection({ channel, model });
        else r = await services.embedding.testConnection({ channel, model });
        results.push({ kind, model, ok: Boolean(r?.ok), latencyMs: r?.latencyMs ?? (Date.now() - started), ...r });
      } catch (err) {
        results.push({ kind, ok: false, latencyMs: Date.now() - started, error: { code: err?.code || 'CONNECTION_FAILED', message: String(err?.message || err), details: err?.details } });
      }
    }
    const ok = results.length > 0 && results.every((r) => r.ok);
    sendOk(res, { ok, channelId: channel.id || null, name: channel.name, results, ...(results.length === 1 ? results[0] : {}) });
  });

  // 拉取通道模型列表（可测未保存 Base URL/Key 草稿；返回模型 id 与按名称推断的能力标签）
  router.post('/api/v1/channels/fetch-models', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['channel', 'channelId'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    const channel = resolveDraftChannel(services, body);
    const list = await services.llm.listModels({ channel });
    sendOk(res, {
      channelId: channel.id || null, latencyMs: list.latencyMs,
      models: list.models.map((m) => ({ id: m.id, ownedBy: m.ownedBy ?? null, suggestedCapabilities: inferModelCapabilities(m.id) })),
    });
  });

  router.post('/api/v1/models/test', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    const kind = body.kind === undefined ? 'text' : String(body.kind);
    if (kind === 'text') {
      const result = await services.llm.testConnection({ model: typeof body.model === 'string' && body.model ? body.model : undefined });
      sendOk(res, { kind, ...result });
      return;
    }
    if (kind === 'embedding') {
      const result = await services.embedding.testConnection();
      sendOk(res, { kind, ...result });
      return;
    }
    if (kind === 'image') {
      const result = await services.image.testConnection({ model: typeof body.model === 'string' && body.model ? body.model : undefined });
      sendOk(res, { kind, ...result });
      return;
    }
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 'kind 只能是 text / image / embedding', { status: 400, details: { field: 'kind' } });
  });

  router.get('/api/v1/models', async ({ res, query }) => {
    const kind = queryStr(query, 'kind') || 'text';
    if (kind === 'text') {
      const result = await services.llm.listModels();
      sendOk(res, { kind, ...result });
      return;
    }
    if (kind === 'image') {
      const result = await services.image.listModels();
      sendOk(res, { kind, ...result });
      return;
    }
    if (kind === 'embedding') {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'Embedding 服务暂不支持列出模型；可直接调用 POST /api/v1/models/test 测试连通性', { status: 400, details: { field: 'kind' } });
    }
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 'kind 只能是 text / image', { status: 400, details: { field: 'kind' } });
  });
}

function registerTasteRoutes(router, services) {
  router.get('/api/v1/taste/global', async ({ res }) => {
    const view = await services.globalTaste.getView();
    const analyzedBooks = await services.globalTaste.listAnalyzedBooks();
    let questionnaire = null;
    if (services.questionnaire) { try { questionnaire = await services.questionnaire.getState(); } catch { questionnaire = null; } }
    const hasGlobal = Boolean(view.generatedAt);
    sendOk(res, {
      global: hasGlobal ? view : null,
      userSupplement: view.userSupplement || '',
      supplementUpdatedAt: view.supplementUpdatedAt || null,
      analyzedBooks,
      hasRealGlobal: hasGlobal && !view.sample,
      sample: Boolean(hasGlobal && view.sample),
      questionnaire,
    });
  });

  // v0.4.0 S4：多书口味对比（2–4 本，纯本地）+ 口味时间线；不带 ids 时只返回时间线
  router.get('/api/v1/taste/compare', async ({ res, query }) => {
    const idsRaw = queryStr(query, 'ids');
    if (!idsRaw) {
      const timeline = await buildTimeline({ bookStore: services.bookStore });
      sendOk(res, { books: [], comparison: null, timeline });
      return;
    }
    const ids = String(idsRaw).split(',').map((s) => s.trim()).filter(Boolean);
    const result = await compareBooks({ bookStore: services.bookStore, ids });
    sendOk(res, result);
  });

  // v0.4.0 S5：冷启动口味问卷（题目定义 + 当前临时画像 / 提交生成 / 清空）
  router.get('/api/v1/taste/questionnaire', async ({ res }) => {
    const state = await services.questionnaire.getState();
    sendOk(res, state);
  });

  router.post('/api/v1/taste/questionnaire', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['answers', 'override'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    if (!body.answers || typeof body.answers !== 'object' || Array.isArray(body.answers)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'answers 必须是对象（题目 id → 答案）', { status: 400, details: { field: 'answers' } });
    const result = await services.questionnaire.submit({ answers: body.answers, override: body.override || null });
    sendOk(res, result);
  });

  router.delete('/api/v1/taste/questionnaire', async ({ res }) => {
    const state = await services.questionnaire.clear();
    sendOk(res, state);
  });

  router.put('/api/v1/taste/supplement', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    const supplement = needString(body.supplement, 'supplement', { max: 4000, allowEmpty: true });
    const result = await services.globalTaste.setSupplement(supplement);
    sendOk(res, result);
  });

  router.post('/api/v1/taste/rebuild', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['supplement', 'override'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    if (body.supplement !== undefined) needString(body.supplement, 'supplement', { max: 4000, allowEmpty: true });
    services.llm.ensureConfigured('taste.global', body.override || null);
    await services.tasks.init();
    const metas = await services.bookStore.list();
    if (!metas.some((m) => !m.sample && m.analysis?.lastAnalyzedAt)) {
      throw new AppError(ErrorCodes.NO_ANALYZED_BOOKS, '还没有已分析完成的真实书籍，无法归纳「我的口味」；请先分析至少一本书', { status: 400 });
    }
    const task = await services.lock.run('taste:rebuild', async () => {
      const active = services.tasks.list({ type: 'taste_rebuild', limit: 200 }).items.find((t) => t.status === 'queued' || t.status === 'running');
      if (active) {
        throw new AppError(ErrorCodes.ANALYSIS_IN_PROGRESS, '「我的口味」正在重新归纳中，请稍候', { status: 409, details: { taskId: active.id } });
      }
      if (body.supplement !== undefined) await services.globalTaste.setSupplement(body.supplement);
      return services.tasks.startTask('taste_rebuild', { broadcastProgress: false }, async (ctrl) => {
        const g = await services.globalTaste.update({
          signal: ctrl.signal,
          override: body.override || null,
          onProgress: (p) => ctrl.progress(Math.max(2, Math.min(95, Number(p?.percent) || 5)), p?.stage || 'global', p?.message || '重新归纳我的口味…').catch(() => {}),
        });
        return { updatedAt: g.updatedAt, summary: g.summary, books: g.sourceBookIds.length };
      });
    });
    sendOk(res, { taskId: task.id, status: task.status, task }, 202);
  });

  router.get('/api/v1/taste/examples/types', async ({ res }) => {
    const stats = await services.examplesStore.stats();
    sendOk(res, stats);
  });

  router.get('/api/v1/taste/examples/search', async ({ res, query }) => {
    const q = query.get('q') || '';
    const limitRaw = query.get('limit');
    const limit = limitRaw === null || limitRaw === '' ? 10 : Number(limitRaw);
    const result = await services.exampleSearch.search({
      q,
      type: queryStr(query, 'type'),
      kind: queryStr(query, 'kind'),
      mode: queryStr(query, 'mode'),
      limit,
      bookId: queryStr(query, 'bookId'),
      sceneType: queryStr(query, 'sceneType'),
      includeSample: parseBool(query.get('includeSample'), false),
    });
    sendOk(res, result);
  });

  // S4：AI 腔 / 套路词内置默认词表（设置里「一键恢复默认」用；不涉及密钥）
  router.get('/api/v1/taste/cliche-words/default', async ({ res }) => {
    sendOk(res, { clicheWords: [...DEFAULT_CLICHE_WORDS], count: DEFAULT_CLICHE_WORDS.length });
  });

  router.get('/api/v1/taste/examples', async ({ res, query }) => {
    const limit = queryInt(query, 'limit', 50, { min: 1, max: 200 });
    const offset = queryInt(query, 'offset', 0, { min: 0 });
    const result = await services.examplesStore.list({
      bookId: queryStr(query, 'bookId'),
      type: queryStr(query, 'type'),
      kind: queryStr(query, 'kind'),
      sceneType: queryStr(query, 'sceneType'),
      includeSample: parseBool(query.get('includeSample'), false),
      limit,
      offset,
    });
    sendOk(res, result);
  });

  router.post('/api/v1/taste/embed', async ({ req, res }) => {
    const body = await readJsonBody(req, { limit: SMALL_JSON_LIMIT });
    for (const key of Object.keys(body)) {
      if (!['bookId', 'batchSize'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的参数：${key}`, { status: 400, details: { field: key } });
    }
    let bookId = null;
    if (body.bookId !== undefined) {
      bookId = needString(body.bookId, 'bookId', { max: 80 });
      await services.bookStore.getMeta(bookId);
    }
    if (body.batchSize !== undefined && (!Number.isInteger(body.batchSize) || body.batchSize < 1 || body.batchSize > 128)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'batchSize 必须是 1~128 的整数', { status: 400, details: { field: 'batchSize' } });
    }
    services.embedding.ensureConfigured();
    const cfg = services.embedding.getConfig();
    const missing = await services.examplesStore.missingVectors({ bookId: bookId || undefined, model: cfg.model, includeSample: false });
    if (missing.length === 0) {
      const stats = await services.examplesStore.stats();
      sendOk(res, { embedded: 0, processed: 0, model: cfg.model, dimensions: null, message: '没有缺少向量的例句（或 embedding 模型未变化）', stats });
      return;
    }
    const emb = await services.embedding.embed(missing.map((e) => e.text), { batchSize: body.batchSize || 32, timeoutMs: 60000, retries: 1 });
    await services.examplesStore.attachVectors(missing.map((e, i) => ({ id: e.id, vector: emb.vectors[i], embeddingModel: emb.model })));
    // 刷新受影响书籍的 vectors.json 清单（失败不影响主流程）
    const nowIso = new Date().toISOString();
    const bookIds = [...new Set(missing.map((e) => e.bookId))];
    for (const bid of bookIds) {
      try {
        const all = await services.examplesStore.all();
        const ids = all.filter((e) => e.bookId === bid).map((e) => e.id);
        const withVec = all.filter((e) => e.bookId === bid && Array.isArray(e.vector) && e.vector.length > 0 && e.embeddingModel === emb.model);
        await services.bookStore.saveVectorsManifest(bid, { bookId: bid, embeddingModel: emb.model, dimensions: emb.dimensions, count: withVec.length, exampleIds: ids, attempted: true, skipped: null, error: null, updatedAt: nowIso });
      } catch { /* ignore */ }
    }
    sendOk(res, {
      embedded: missing.length,
      processed: missing.length,
      model: emb.model,
      dimensions: emb.dimensions,
      batches: emb.batches,
      books: bookIds.length,
      stats: await services.examplesStore.stats(),
    });
  });
}

/**
 * 注册全部 /api/v1 路由到 Router。
 * handler 上下文：{req, res, params, query, url, services, app}
 */
export function registerRoutes(router, services) {
  registerSystemRoutes(router, services);
  registerBookRoutes(router, services);
  registerPluginRoutes(router, services);
  registerModelRoutes(router, services);
  registerTasteRoutes(router, services);
  registerProjectRoutes(router, services);
  registerCreationRoutes(router, services);
}
