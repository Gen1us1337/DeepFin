import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createLogger } from './core/logger.js';
import { AppError, ErrorCodes } from './core/errors.js';
import { applySecurityHeaders, sendError, sendJson, serveStatic } from './core/http.js';
import { Router } from './core/router.js';
import { KeyedLock } from './core/lock.js';
import { EventHub } from './core/events.js';
import { TaskManager } from './core/tasks.js';
import { ensureDir } from './core/atomic.js';
import { SettingsStore } from './config/settings.js';
import { FormatRegistry } from './books/formatRegistry.js';
import { parseTxt } from './books/txtParser.js';
import { parseEpub } from './books/epubParser.js';
import { ImportService } from './books/importService.js';
import { BookStore } from './storage/bookStore.js';
import { PluginManager } from './plugins/loader.js';
import { MarketManager } from './plugins/market.js';
import { LLMAdapter } from './models/llm.js';
import { EmbeddingAdapter } from './models/embedding.js';
import { ImageAdapter } from './models/image.js';
import { ExamplesStore } from './taste/examplesStore.js';
import { ExampleSearch } from './taste/exampleSearch.js';
import { GlobalTasteService } from './taste/globalTaste.js';
import { QuestionnaireService } from './taste/questionnaire.js';
import { ProfileVersionStore } from './taste/profileVersions.js';
import { BookAnalyzer } from './taste/analyzer.js';
import { DemoSeeder } from './taste/demo.js';
import { ProjectStore } from './storage/projectStore.js';
import { PersonaStore } from './creation/personaStore.js';
import { PersonaService } from './creation/personaService.js';
import { ProjectService } from './creation/projectService.js';
import { BibleService } from './creation/bibleService.js';
import { OutlineService } from './creation/outlineService.js';
import { ChapterService } from './creation/chapterService.js';
import { ConsistencyService } from './creation/consistencyService.js';
import { ConsistencyQueue } from './creation/consistencyQueue.js';
import { ChatService } from './creation/chatService.js';
import { CharacterService } from './creation/characterService.js';
import { ProjectImageService } from './creation/projectImages.js';
import { ArtService } from './creation/artService.js';
import { AutoWriteService } from './creation/autoWriteService.js';
import { UpdateChecker, DEFAULT_RELEASES_URL } from './update/updateChecker.js';
import { registerRoutes } from './api/routes.js';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT_DIR = path.resolve(SRC_DIR, '..');
const HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;

function readVersion(rootDir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ba.length !== bb.length) return false;
  try { return crypto.timingSafeEqual(ba, bb); } catch { return false; }
}

function bearerToken(req) {
  const h = String(req.headers.authorization || '');
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : '';
}

/** GET 请求允许用 ?token= 的路径：SSE（EventSource 不能设头）与受控媒体（<img> 不能设头）。 */
function allowsQueryToken(pathname) {
  return pathname === '/api/v1/events'
    || /^\/api\/v1\/tasks\/[^/]+\/events$/.test(pathname)
    || /^\/api\/v1\/projects\/[^/]+\/media\/[^/]+$/.test(pathname)
    || /^\/api\/v1\/books\/[^/]+\/assets\/[^/]+$/.test(pathname);
}

/**
 * 创建 DeepFin 应用（依赖装配 + HTTP 处理 + 生命周期）。
 *
 * @param {object} [options]
 * @param {string} [options.rootDir] 项目根（默认 src/..），用于解析本地市场注册表
 * @param {string} [options.dataDir] 数据目录（默认 <rootDir>/data）
 * @param {string} [options.publicDir] 静态目录（默认 <rootDir>/public）
 * @param {Record<string,string|undefined>} [options.env] 环境层（server.js 传入加载了 .env.local 的 process.env；测试传假配置）
 * @param {typeof fetch} [options.fetchImpl] 上游 HTTP 实现（测试注入 mock）
 * @param {object} [options.logger]
 * @param {() => Date} [options.now]
 * @param {string} [options.version]
 * @returns {Promise<object>} app：{handle, services, config, start, close, server, port}
 */
export async function createApp(options = {}) {
  const rootDir = path.resolve(options.rootDir || DEFAULT_ROOT_DIR);
  const dataDir = path.resolve(options.dataDir || path.join(rootDir, 'data'));
  const publicDir = path.resolve(options.publicDir || path.join(rootDir, 'public'));
  const env = options.env || {};
  const now = options.now || (() => new Date());
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const version = options.version || readVersion(rootDir);
  const logger = options.logger || createLogger({ level: String(env.DEEPFIN_LOG_LEVEL || 'info'), name: 'deepfin' });

  const dirs = {
    data: dataDir,
    books: path.join(dataDir, 'books'),
    taste: path.join(dataDir, 'taste'),
    tasks: path.join(dataDir, 'tasks'),
    plugins: path.join(dataDir, 'plugins'),
    images: path.join(dataDir, 'images'),
    projects: path.join(dataDir, 'projects'),
  };
  for (const dir of Object.values(dirs)) await ensureDir(dir);

  // ---------- 配置 ----------
  const settings = new SettingsStore({ filePath: path.join(dataDir, 'settings.json'), env, logger });
  await settings.ready();
  for (const secret of settings.getSecrets()) logger.addSecret?.(secret);

  // ---------- 基础服务 ----------
  const lock = new KeyedLock();
  const hub = new EventHub();
  const tasks = new TaskManager({ tasksDir: dirs.tasks, hub, logger, now });
  await tasks.init();

  const formats = new FormatRegistry();
  formats.register({ id: 'txt', name: 'TXT 文本', extensions: ['txt'], parse: parseTxt, source: 'builtin' });
  formats.register({ id: 'epub', name: 'EPUB 电子书', extensions: ['epub'], parse: parseEpub, source: 'builtin' });

  const plugins = new PluginManager({ pluginsDir: dirs.plugins, formats, logger });
  await plugins.init();
  const market = new MarketManager({ plugins, settings, rootDir, logger, fetchImpl });

  const bookStore = new BookStore({ booksDir: dirs.books, lock, logger });
  await bookStore.init();
  const importService = new ImportService({ bookStore, formats, logger, maxBytes: () => settings.getEffective().security.maxImportBytes });

  // ---------- 模型适配 ----------
  const llm = new LLMAdapter({ settings, logger, fetchImpl });
  const embedding = new EmbeddingAdapter({ settings, logger, fetchImpl });
  const image = new ImageAdapter({ settings, imagesDir: dirs.images, logger, fetchImpl });

  // ---------- 口味 / 例句 / 人设 ----------
  const personaStore = new PersonaStore({ filePath: path.join(dataDir, 'personas.json'), lock, logger, now });
  await personaStore.init();
  const personaService = new PersonaService({ personaStore, settings, llm, logger });
  const examplesStore = new ExamplesStore({ filePath: path.join(dirs.taste, 'examples.json'), lock, logger, now });
  await examplesStore.init();
  const questionnaire = new QuestionnaireService({ filePath: path.join(dirs.taste, 'questionnaire.json'), lock, settings, llm, logger, now });
  await questionnaire.init();
  const globalTaste = new GlobalTasteService({ filePath: path.join(dirs.taste, 'global.json'), lock, settings, llm, bookStore, personaService, questionnaire, logger, now });
  await globalTaste.init();
  const profileVersions = new ProfileVersionStore({ booksDir: dirs.books, now, logger });
  const exampleSearch = new ExampleSearch({ examplesStore, embedding, settings, logger });
  const analyzer = new BookAnalyzer({ bookStore, tasks, settings, llm, embedding, examplesStore, globalTaste, personaService, profileVersions, lock, logger, now });
  const demo = new DemoSeeder({ bookStore, importService, examplesStore, globalTaste, logger, now });

  // ---------- 创作引擎（里程碑 2） ----------
  const projectStore = new ProjectStore({ projectsDir: dirs.projects, lock, logger, now });
  await projectStore.init();
  const imageLibrary = new ProjectImageService({ store: projectStore, settings, logger, now });
  const projectService = new ProjectService({ store: projectStore, globalTaste, bookStore, logger, imageLibrary, now });
  const bibleService = new BibleService({ store: projectStore, llm, settings, lock, tasks, logger, now });
  const outlineService = new OutlineService({ store: projectStore, llm, settings, globalTaste, bookStore, bibleService, tasks, lock, logger, now });
  const chapterService = new ChapterService({ store: projectStore, llm, settings, globalTaste, bookStore, exampleSearch, outlineService, lock, logger, imageLibrary, now });
  const consistencyService = new ConsistencyService({ store: projectStore, llm, globalTaste, bookStore, logger, now });
  const consistencyQueue = new ConsistencyQueue({ consistencyService, logger, now });
  const chatService = new ChatService({ store: projectStore, llm, settings, globalTaste, bookStore, chapterService, personaService, outlineService, bibleService, lock, logger, now });
  const characterService = new CharacterService({ store: projectStore, llm, settings, image, lock, logger, imageLibrary, now });
  // 画图工坊（里程碑 5）：场景描述（LLM）+ 画图（ImageAdapter）+ 图片入库 + 人物形象图联动 + 插入章节
  const artService = new ArtService({ store: projectStore, llm, settings, image, logger, imageLibrary, chapterService, characterService, now });
  const autoWriteService = new AutoWriteService({ store: projectStore, tasks, chapterService, consistencyService, bibleService, outlineService, settings, llm, lock, consistencyQueue, logger, now });

  // ---------- 自动更新检查（只检查，不下载/覆盖；可用环境变量关闭启动检查或改写地址） ----------
  const updateChecker = new UpdateChecker({
    settings, filePath: path.join(dataDir, 'update-state.json'), version,
    releasesUrl: env.DEEPFIN_UPDATE_RELEASES_URL || DEFAULT_RELEASES_URL, fetchImpl, logger, now,
  });
  await updateChecker.init();
  if (env.DEEPFIN_DISABLE_UPDATE_CHECK !== '1') updateChecker.startScheduler();

  const services = {
    config: { rootDir, dataDir, publicDir, dirs, version },
    logger, settings, lock, hub, tasks,
    formats, plugins, market,
    bookStore, importService,
    llm, embedding, image,
    examplesStore, exampleSearch, globalTaste, questionnaire, profileVersions, analyzer, demo,
    personaStore, personaService,
    projectStore, projectService, bibleService, outlineService, chapterService, consistencyService, consistencyQueue, chatService, characterService, autoWriteService, imageLibrary, artService,
    updateChecker,
  };

  // ---------- 路由 ----------
  const router = new Router();
  registerRoutes(router, services);

  const app = {
    services,
    config: services.config,
    server: null,
    port: null,
    handle,
    start,
    close,
  };

  /**
   * HTTP 入口：Host/Origin 校验 → API Token → API 路由 / 静态文件 → 统一错误响应。
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   */
  async function handle(req, res) {
    applySecurityHeaders(res, { isHtml: false });
    try {
      const host = String(req.headers.host || '').trim().toLowerCase();
      if (!HOST_RE.test(host)) {
        sendError(res, new AppError(ErrorCodes.FORBIDDEN_HOST, '只允许通过 127.0.0.1 / localhost 访问本机服务', { status: 403 }));
        return;
      }
      let url;
      try {
        url = new URL(req.url || '/', 'http://127.0.0.1');
      } catch {
        sendError(res, new AppError(ErrorCodes.BAD_REQUEST, '请求 URL 非法', { status: 400 }));
        return;
      }
      const { pathname, searchParams: query } = url;
      const method = String(req.method || 'GET').toUpperCase();

      if (pathname === '/api' || pathname.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(method)) {
          const origin = req.headers.origin;
          if (origin !== undefined) {
            let originHost = '';
            try { originHost = new URL(origin).host.toLowerCase(); } catch { originHost = ''; }
            if (originHost !== host) {
              sendError(res, new AppError(ErrorCodes.FORBIDDEN_HOST, '跨源请求被拒绝（仅接受同源请求）', { status: 403 }));
              return;
            }
          }
        }
        const tokenCfg = settings.getEffective().apiToken || {};
        if (tokenCfg.enabled && pathname !== '/api/v1/health') {
          let provided = bearerToken(req);
          if (!provided && method === 'GET' && allowsQueryToken(pathname)) provided = String(query.get('token') || '');
          if (!tokenCfg.token || !provided || !timingSafeEqualStr(provided, tokenCfg.token)) {
            sendError(res, new AppError(ErrorCodes.UNAUTHORIZED, '需要有效的 API Token（Authorization: Bearer <token>；SSE 可用 ?token=）', { status: 401 }));
            return;
          }
        }
        if (method === 'HEAD') {
          // API 不实现 HEAD：用 GET 路由判断存在性后返回 405 更符合预期
        }
        const matched = router.match(method, pathname);
        if (!matched) {
          sendError(res, new AppError(ErrorCodes.NOT_FOUND, `接口不存在：${method} ${pathname}`, { status: 404 }));
          return;
        }
        if (matched.methodNotAllowed) {
          res.setHeader('Allow', matched.allowed.join(', '));
          sendError(res, new AppError(ErrorCodes.METHOD_NOT_ALLOWED, `不支持的请求方法：${method}`, { status: 405, details: { allowed: matched.allowed } }));
          return;
        }
        const ctx = { req, res, params: matched.params, query, url, services, app };
        try {
          await matched.handler(ctx);
        } catch (err) {
          if (res.headersSent) {
            logger.debug?.('响应已发送后发生错误，直接结束连接', { message: err?.message });
            try { res.end(); } catch { /* ignore */ }
          } else {
            sendError(res, err, { logger });
          }
        }
        return;
      }

      // 静态文件（public/）
      let served = false;
      try {
        served = await serveStatic(req, res, { publicDir, pathname });
      } catch (err) {
        sendError(res, err, { logger });
        return;
      }
      if (!served) {
        if (res.headersSent) return;
        sendError(res, new AppError(ErrorCodes.NOT_FOUND, '资源不存在', { status: 404 }));
      }
    } catch (err) {
      if (!res.headersSent) sendError(res, err, { logger });
      else { try { res.end(); } catch { /* ignore */ } }
    }
  }

  /**
   * 启动 HTTP 服务（仅 127.0.0.1）。port 省略用设置 server.port（默认 8787）；测试传 0 取随机端口。
   * @param {{port?: number, host?: string}} [opts]
   */
  async function start({ port, host = '127.0.0.1' } = {}) {
    if (app.server) throw new Error('服务已启动');
    const listenPort = port === undefined ? (Number(settings.getEffective().server.port) || 8787) : port;
    const server = http.createServer(handle);
    await new Promise((resolve, reject) => {
      const onError = (err) => { server.off('listening', onListening); reject(err); };
      const onListening = () => { server.off('error', onError); resolve(); };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(listenPort, host);
    });
    const addr = server.address();
    app.server = server;
    app.port = typeof addr === 'object' && addr ? addr.port : listenPort;
    return { server, port: app.port, host, url: `http://${host}:${app.port}` };
  }

  /** 优雅关闭：结束 SSE、停止监听、刷新任务持久化。 */
  async function close() {
    updateChecker.stop();
    hub.close();
    const server = app.server;
    app.server = null;
    if (server) {
      await new Promise((resolve) => {
        let settled = false;
        const done = () => { if (!settled) { settled = true; resolve(); } };
        server.close(done);
        server.closeIdleConnections?.();
        const timer = setTimeout(() => server.closeAllConnections?.(), 150);
        timer.unref?.();
      });
    }
    await tasks.flush().catch(() => {});
  }

  logger.debug?.('应用已初始化', { dataDir, version, textModelConfigured: llm.isConfigured(), embeddingConfigured: embedding.isConfigured() });
  return app;
}

export { DEFAULT_ROOT_DIR };