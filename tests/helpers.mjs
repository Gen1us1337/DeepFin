import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { createZip } from '../src/core/zip.js';
import { setFsyncEnabled } from '../src/core/atomic.js';

// 测试环境关闭 fsync（原子写的临时文件 + rename 仍保留），避免慢磁盘拖慢整套测试。
setFsyncEnabled(false);

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TMP_ROOT = path.join(ROOT, 'tests', '.tmp');

/** 静默 logger（测试用）：接口与真实 logger 一致，不输出。 */
export const silentLogger = {
  debug() {}, info() {}, warn() {}, error() {},
  child() { return silentLogger; },
  addSecret() {}, redact(s) { return s; },
};

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function makeTempDir(prefix = 'case') {
  await fsp.mkdir(TMP_ROOT, { recursive: true });
  return fsp.mkdtemp(path.join(TMP_ROOT, `${prefix}-`));
}

/**
 * 创建临时数据目录 + 启动 app（端口 0）。
 * @returns {Promise<{app:object, base:string, api:Function, dataDir:string, close:Function, info:object}>}
 */
export async function startTestApp({ env = {}, dataDir, fetchImpl, rootDir = ROOT, publicDir } = {}) {
  const dir = dataDir || (await makeTempDir('app'));
  // 默认关闭启动时的更新检查（避免测试访问外网）；需要测试时由用例显式传 DEEPFIN_DISABLE_UPDATE_CHECK:'0'
  const mergedEnv = { DEEPFIN_DISABLE_UPDATE_CHECK: '1', ...env };
  const app = await createApp({ rootDir, dataDir: dir, publicDir, env: mergedEnv, fetchImpl, logger: silentLogger });
  const info = await app.start({ port: 0 });
  const base = info.url;

  /**
   * 调 API。body 为对象时自动 JSON.stringify；Buffer 原样发送。
   * @returns {Promise<{res:Response, status:number, body:any, text:string}>}
   */
  async function api(pathname, { method = 'GET', body, headers = {}, token, raw = false } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    let payload = body;
    if (body !== undefined && !raw && !Buffer.isBuffer(body) && typeof body !== 'string') {
      payload = JSON.stringify(body);
      h['Content-Type'] = h['Content-Type'] || 'application/json';
    }
    const res = await fetch(base + pathname, { method, headers: h, body: payload });
    const ct = res.headers.get('content-type') || '';
    const text = await res.text();
    let parsed = null;
    if (ct.includes('application/json') && text) { try { parsed = JSON.parse(text); } catch { parsed = null; } }
    return { res, status: res.status, body: parsed, text };
  }

  async function close({ rm = true } = {}) {
    await app.close();
    if (rm) await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  return { app, base, api, dataDir: dir, close, info };
}

/** 轮询任务直到进入终态。 */
export async function waitForTask(api, taskId, { timeoutMs = 20000, intervalMs = 20 } = {}) {
  const started = Date.now();
  for (;;) {
    const r = await api(`/api/v1/tasks/${taskId}`);
    if (r.status !== 200) throw new Error(`GET task ${taskId} failed: HTTP ${r.status}`);
    const task = r.body.data.task;
    if (['completed', 'failed', 'interrupted', 'cancelled'].includes(task.status)) return task;
    if (Date.now() - started > timeoutMs) throw new Error(`waitForTask(${taskId}) timeout; last status=${task.status} stage=${task.stage}`);
    await sleep(intervalMs);
  }
}

/** 等待条件成立（轮询）。 */
export async function waitUntil(fn, { timeoutMs = 5000, intervalMs = 15, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - started > timeoutMs) throw new Error(`waitUntil timeout: ${label}`);
    await sleep(intervalMs);
  }
}

/** 读取 SSE 流直到 predicate(events) 为真或超时；返回已解析事件数组。 */
export async function readSse(url, { token, timeoutMs = 8000, until, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  const events = [];
  try {
    const target = token ? `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}` : url;
    const res = await fetch(target, { headers: { Accept: 'text/event-stream', ...headers }, signal: controller.signal });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '');
      return { status: res.status, events, text, contentType };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let stop = false;
    while (!stop) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const ev = {};
        const dataLines = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) ev.event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length) {
          try { ev.data = JSON.parse(dataLines.join('\n')); } catch { ev.data = dataLines.join('\n'); }
        }
        if (ev.event || ev.data !== undefined) events.push(ev);
        if (until && until(events)) { stop = true; break; }
      }
    }
    try { await reader.cancel(); } catch { /* ignore */ }
    return { status: res.status, events, contentType };
  } catch (err) {
    if (err?.name === 'AbortError') return { status: 200, events, aborted: true };
    throw err;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

// ---------------------------------------------------------------------------
// 书籍夹具
// ---------------------------------------------------------------------------

/** EPUB 夹具：nav 或（可选）NCX 目录，OPF + spine + XHTML 章节。 */
export function makeEpubBuffer({ title = '测试之书', author = '某作者', chapters = [], useNcx = false, withNav = true, nestedNcx = false } = {}) {
  const files = [];
  files.push({ name: 'mimetype', data: 'application/epub+zip' });
  files.push({
    name: 'META-INF/container.xml',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
  });
  const navItems = chapters.map((c, i) => `      <li><a href="ch${i + 1}.xhtml">${escapeXml(c.title)}</a></li>`).join('\n');
  const manifest = [
    ...(withNav ? ['    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'] : []),
    '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    ...chapters.map((c, i) => `    <item id="ch${i + 1}" href="ch${i + 1}.xhtml" media-type="application/xhtml+xml"/>`),
  ].join('\n');
  const spine = chapters.map((c, i) => `    <itemref idref="ch${i + 1}"/>`).join('\n');
  files.push({
    name: 'OEBPS/content.opf',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:test-${escapeXml(title)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>zh-CN</dc:language>
  </metadata>
  <manifest>
${manifest}
  </manifest>
  <spine toc="ncx">
${spine}
  </spine>
</package>`,
  });
  if (withNav) {
    files.push({
      name: 'OEBPS/nav.xhtml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>目录</title></head>
<body><nav epub:type="toc" id="toc"><h1>目录</h1><ol>
${navItems}
</ol></nav></body></html>`,
    });
  }
  let ncxPoints;
  if (nestedNcx) {
    // 卷 → 章 两级嵌套 NCX（验证嵌套 navPoint 也能正确读取子项标题）
    ncxPoints = `    <navPoint id="vol1" playOrder="1"><navLabel><text>第一卷</text></navLabel><content src="ch1.xhtml"/>
${chapters.map((c, i) => `      <navPoint id="np${i + 1}" playOrder="${i + 2}"><navLabel><text>${escapeXml(c.title)}</text></navLabel><content src="ch${i + 1}.xhtml"/></navPoint>`).join('\n')}
    </navPoint>`;
  } else {
    ncxPoints = chapters.map((c, i) => `    <navPoint id="np${i + 1}" playOrder="${i + 1}"><navLabel><text>${escapeXml(c.title)}</text></navLabel><content src="ch${i + 1}.xhtml"/></navPoint>`).join('\n');
  }
  files.push({
    name: 'OEBPS/toc.ncx',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="test"/></head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>
${ncxPoints}
  </navMap>
</ncx>`,
  });
  for (let i = 0; i < chapters.length; i++) {
    const c = chapters[i];
    const paras = (Array.isArray(c.paragraphs) ? c.paragraphs : String(c.content || '').split(/\n+/)).map((p) => `    <p>${escapeXml(p)}</p>`).join('\n');
    files.push({
      name: `OEBPS/ch${i + 1}.xhtml`,
      data: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeXml(c.title)}</title></head>
<body><h1>${escapeXml(c.title)}</h1>
${paras}
</body></html>`,
    });
  }
  return createZip(files);
}

export function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 一段中文示例文本（约 1100 字，3 章），供管线 / API 测试导入。 */
export const SAMPLE_TXT = `第一章 雾起
雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。邮局的铜铃响了两声，又归于安静。她抬头看了一眼墙上的旧钟，指针停在七点一刻，像一句没有说完的话。柜台上的信堆得很高，每一封都写着同一个名字：周叙白。三年前，他从这座港口离开，只留下一张字条和半枚船票。林晚把字条折好，放回抽屉最底层；她从不承认自己还在等。窗外的汽笛拖得很长，雾里的灯塔一闪一灭，像有人在远处反复划亮火柴。

第二章 半枚船票
周叙白回来那天，港口没有下雨。他穿着旧灰大衣，站在邮局门口，手里握着另外半枚船票。林晚隔着玻璃看见他，手里的印章落在地上，滚了半圈。两个人谁也没有先开口，只有铜铃替他们响了一声。“信都还在吗？”他问。林晚低头整理柜台上的信封，说：“退信都在，别的我忘了。”他说：“那就从退信开始看。”她没有接话，却把最上面那封推过去，指尖在信封边缘停了很久。柜台外，渡船拉响汽笛，惊起一群灰白的海鸟。

第三章 回信
夜里，林晚在灯下写了一封没有收信人的回信。她写港口的雾、停摆的旧钟、抽屉底层的字条，也写自己其实记得每一个细节。写到末尾，她把半枚船票压在信纸上，又把信纸抽出来，重新折好。第二天清晨，她把信投进邮局门前的邮筒，却没有写周叙白的名字，只写了“渡口”。雾还没有散，灯塔的光落在水面，像一枚迟到了三年的回信。她站在台阶上，第一次觉得等待也可以有一个句号。
`;

// ---------------------------------------------------------------------------
// 模拟上游（LLM / Embedding / Image）
// ---------------------------------------------------------------------------

/**
 * 启动本地 mock 上游 HTTP 服务。
 * handler(rec, ctx) 返回 {status?, headers?, body?, contentType?, raw?, sse?: string[]} 或 undefined（自行写响应）。
 * rec = {method, path, url, headers, body, raw}；ctx = {requests, res, state}
 */
export async function startMockUpstream(handler, { state = {} } = {}) {
  let current = handler;
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    let body = null;
    if (raw.length > 0) { try { body = JSON.parse(raw.toString('utf8')); } catch { body = null; } }
    const rec = { method: req.method, path: req.url, url: req.url, headers: req.headers, body, raw };
    requests.push(rec);
    try {
      const out = await current(rec, { requests, res, state });
      if (out === undefined || res.writableEnded) return;
      if (out.sse) {
        res.writeHead(out.status || 200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', ...(out.headers || {}) });
        for (const chunk of out.sse) {
          res.write(`data: ${typeof chunk === 'string' ? chunk : JSON.stringify(chunk)}\n\n`);
          if (out.delayMs) await sleep(out.delayMs);
        }
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      const payload = out.raw !== undefined ? out.raw : JSON.stringify(out.body ?? {});
      res.writeHead(out.status || 200, { 'Content-Type': out.contentType || 'application/json; charset=utf-8', ...(out.headers || {}) });
      res.end(payload);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { message: String(err?.message || err) } }));
      } else {
        try { res.end(); } catch { /* ignore */ }
      }
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const host = `127.0.0.1:${port}`;
  return {
    port,
    origin: `http://${host}`,
    baseUrl: `http://${host}/v1`,
    requests,
    setHandler(fn) { current = fn; },
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** chat.completions 成功响应信封。 */
export function chatBody(content, { model = 'mock-model', finish = 'stop', usage } = {}) {
  return {
    id: 'chatcmpl-mock',
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finish }],
    usage: usage || { prompt_tokens: 12, completion_tokens: 24, total_tokens: 36 },
  };
}

/** 确定性 embedding 向量（词袋计数 + 平滑），用于测试检索排序。 */
export function mockEmbeddingVector(text) {
  const vocab = ['修罗场', '船票', '雾', '克制', '对白', '等待', '悬疑', '打斗', '甜宠', '回信', '灯塔', '海鸟'];
  const s = String(text || '');
  const v = vocab.map((w) => (s.split(w).length - 1) * 1.0 + 0.05);
  const norm = Math.sqrt(v.reduce((n, x) => n + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

/** 把 {kind, model} 测试配置转为环境变量层（指向 mock 上游）。 */
export function modelEnv(upstream) {
  return {
    LLM_BASE_URL: upstream.baseUrl,
    LLM_API_KEY: 'test-llm-key-123456',
    LLM_MODEL: 'deepseek-flash',
    LLM_MODEL_PRO: 'deepseek-v4-pro',
    IMAGE_BASE_URL: upstream.baseUrl,
    IMAGE_API_KEY: 'test-image-key-123456',
    IMAGE_MODEL: 'image-main',
    IMAGE_MODEL_FALLBACK: 'image-fallback',
    EMBEDDING_BASE_URL: upstream.baseUrl,
    EMBEDDING_API_KEY: 'test-embed-key-123456',
    EMBEDDING_MODEL: 'bge-m3-mock',
  };
}

const SYSTEM_WORD_ANALYST = '你是一位严谨的小说口味分析师';
const SYSTEM_REDUCER = '你是一位小说口味分析师，负责把同一本书的多个「分块抽取结果」汇总';
const SYSTEM_GLOBAL = '你是一位用户偏好分析师';

function extractBlockText(user) {
  const marker = '请按 system 的要求，抽取这个块的口味观察，输出 JSON。';
  const start = user.indexOf('\n\n');
  const metaEnd = user.indexOf('\n\n', user.indexOf('块编号：'));
  const end = user.lastIndexOf(marker);
  if (metaEnd >= 0 && end > metaEnd) return user.slice(metaEnd + 2, end).replace(/\n+$/, '');
  return user;
}

function firstSentences(text, count = 3) {
  const cleaned = String(text || '').split('\n').filter((l) => l.trim() && l.trim() !== '……').join('');
  const sentences = cleaned.split(/(?<=[。！？!?])/).map((s) => s.trim()).filter((s) => s.replace(/\s+/g, '').length >= 8);
  const out = [];
  for (const s of sentences) if (!out.includes(s)) out.push(s);
  if (out.length === 0) out.push(cleaned.slice(0, 30));
  while (out.length < count) out.push(out[0]);
  return out;
}

/**
 * 口味分析模拟上游：根据提示词类型（01 map / 02 reduce / 03 global）生成含真实引文的 JSON。
 * state.mapCalls / reduceCalls / globalCalls / embedCalls 计数；state.invalidFirstMap=true 时首次 map 返回无效引文（测试重试）。
 */
export function createTasteMockHandler({ state = {} } = {}) {
  state.mapCalls = 0;
  state.reduceCalls = 0;
  state.globalCalls = 0;
  state.embedCalls = 0;
  state.failEmbedding = Boolean(state.failEmbedding);
  state.lastMapPrompts = [];
  // v0.2.0 阶段 2：逐章 / 总评 / 贴合度计数（保留外部预设的 chapterDelayMs / chapterInvalidCounts 等）
  state.chapterCalls = 0;
  state.chapterReduceCalls = 0;
  state.styleFitCalls = 0;
  state.chapterInflight = 0;
  state.chapterMaxInflight = 0;
  // v0.2.0 阶段 3：AI 关键词建议（keywords.suggest）
  state.keywordSuggestCalls = 0;
  state.lastKeywordSuggestPrompts = [];
  const handler = async (rec) => {
    if (rec.path === '/v1/embeddings') {
      if (state.failEmbedding) return { status: 500, body: { error: { message: 'mock embedding unavailable' } } };
      state.embedCalls++;
      const inputs = Array.isArray(rec.body?.input) ? rec.body.input : [rec.body?.input];
      return {
        status: 200,
        body: {
          object: 'list', model: rec.body?.model || 'bge-m3-mock',
          data: inputs.map((t, i) => ({ object: 'embedding', index: i, embedding: mockEmbeddingVector(t) })),
          usage: { prompt_tokens: inputs.length * 8, total_tokens: inputs.length * 8 },
        },
      };
    }
    if (rec.path !== '/v1/chat/completions') return { status: 404, body: { error: { message: 'not found' } } };
    const messages = rec.body?.messages || [];
    const sys = messages.find((m) => m.role === 'system')?.content || '';
    const user = messages.find((m) => m.role === 'user')?.content || '';
    const model = rec.body?.model || 'mock-model';

    if (user.includes('请只回复两个字符：OK')) return { status: 200, body: chatBody('OK', { model }) };

    // v0.2.0 阶段 3：AI 关键词建议（keywords.suggest）
    if (sys.includes('检索策略助手')) {
      state.keywordSuggestCalls = (state.keywordSuggestCalls || 0) + 1;
      state.lastKeywordSuggestPrompts = state.lastKeywordSuggestPrompts || [];
      state.lastKeywordSuggestPrompts.push({ sys, user });
      if (state.keywordSuggestFail) return { status: 500, body: { error: { message: 'mock keywords.suggest unavailable' } } };
      const defaults = [
        { term: '当众', weight: 3, reason: '当众发生的难堪场面' },
        { term: '对峙', weight: 3, reason: '双方僵持的对峙感' },
        { term: '难堪', weight: 2, reason: '角色下不来台' },
        { term: '醋意', weight: 2, reason: '关系里的醋意' },
        { term: '冷笑', weight: 2, reason: '常见的情绪动作' },
        { term: '沉默', weight: 2, reason: '尴尬时的沉默' },
        { term: '修罗场', weight: 3, reason: '多角关系同场' },
        { term: '打脸', weight: 2, reason: '当众翻盘的爽点' },
        { term: '目光', weight: 1, reason: '旁观者视线细节' },
        { term: '转身', weight: 1, reason: '拂袖离开的动作' },
      ];
      const keywords = Array.isArray(state.keywordSuggestKeywords) ? state.keywordSuggestKeywords : defaults;
      if (state.keywordSuggestBadJson) return { status: 200, body: chatBody('这不是 JSON', { model }) };
      return { status: 200, body: chatBody(JSON.stringify({ keywords }), { model }) };
    }

    // v0.2.0 阶段 2：S5 文风贴合度 LLM 评审（style.fit）
    if (sys.includes('文风审校')) {
      state.styleFitCalls = (state.styleFitCalls || 0) + 1;
      state.lastStyleFitPrompts = state.lastStyleFitPrompts || [];
      state.lastStyleFitPrompts.push({ sys, user });
      if (state.styleFitFail) return { status: 500, body: { error: { message: 'mock style.fit unavailable' } } };
      return {
        status: 200,
        body: chatBody(JSON.stringify({
          score: state.styleFitScore ?? 76,
          subScores: [{ dimension: '句法节奏', score: 78, comment: '长短句有起伏' }, { dimension: '对话风格', score: 74, comment: '对白克制' }],
          reasons: ['句法与本书档案接近', '对话占比略低于目标'],
        }), { model }),
      };
    }

    // v0.2.0 阶段 2：逐章分析（单章或短章合并批次）
    if (sys.includes('你是一位严谨的小说逐章分析师')) {
      state.chapterCalls = (state.chapterCalls || 0) + 1;
      state.lastChapterPrompts = state.lastChapterPrompts || [];
      state.lastChapterPrompts.push({ sys, user });
      state.chapterInflight = (state.chapterInflight || 0) + 1;
      state.chapterMaxInflight = Math.max(state.chapterMaxInflight || 0, state.chapterInflight);
      try {
        if (state.chapterDelayMs) await sleep(state.chapterDelayMs);
        const chapterUsage = { prompt_tokens: Number(state.chapterPromptTokens ?? 1200), completion_tokens: Number(state.chapterCompletionTokens ?? 300), total_tokens: Number(state.chapterPromptTokens ?? 1200) + Number(state.chapterCompletionTokens ?? 300), prompt_cache_hit_tokens: Number(state.chapterCacheHitTokens ?? 700), prompt_cache_miss_tokens: Number(state.chapterCacheMissTokens ?? 500), completion_tokens_details: { reasoning_tokens: Number(state.chapterReasoningTokens ?? 0) } };
        // v0.3.0 mock：content_filter / 空内容 / 缺章（用于重试分流测试）
        if (state.chapterContentFilterCount > 0) { state.chapterContentFilterCount--; return { status: 200, body: chatBody('', { model, finish: 'content_filter', usage: chapterUsage }) }; }
        if (state.chapterEmptyCount > 0) { state.chapterEmptyCount--; return { status: 200, body: chatBody('', { model, finish: 'length', usage: chapterUsage }) }; }
        const re = /=== 章节 index=(\d+) \| ([^\n]*?) ===\n([\s\S]*?)\n=== 章节结束 index=\1 ===/g;
        const blocks = [];
        for (const m of user.matchAll(re)) blocks.push({ index: Number(m[1]), label: m[2], text: m[3] });
        // 可配置失败/无效引文（按章节 index；测试重试、降级、并发）
        for (const b of blocks) {
          if (state.chapterFailCounts && state.chapterFailCounts[b.index] > 0) {
            state.chapterFailCounts[b.index]--;
            return { status: 500, body: { error: { message: `mock chapter ${b.index} failure` } } };
          }
        }
        const chapters = [];
        for (const b of blocks) {
          if (state.chapterOmitCounts && state.chapterOmitCounts[b.index] > 0) { state.chapterOmitCounts[b.index]--; continue; }
          const [q1, q2] = firstSentences(b.text, 2);
          const bad = state.chapterInvalidCounts && state.chapterInvalidCounts[b.index] > 0;
          if (bad) state.chapterInvalidCounts[b.index]--;
          const badText = '这句话并不存在于本章正文之中';
          const quoteText = (i) => (bad && i === 0 ? badText : [q1, q2][i % 2] || '本章正文引句');
          const scene = /“|「/.test(b.text) ? '对话' : '氛围';
          chapters.push({
            index: b.index,
            summary: `第 ${b.index + 1} 章：${String(q1 || '').slice(0, 28)}`,
            sceneType: scene,
            plotPoints: [`事件一：${String(q1 || '').slice(0, 20)}`, `事件二：${String(q2 || '').slice(0, 20)}`],
            characters: ['林晚', '周叙白'],
            plotTypes: ['克制留白'],
            style: [{ aspect: '句法', observation: '长短句交错，收束干净。' }, { aspect: '修辞', observation: '用物件与光影承载情绪。' }],
            structure: [{ aspect: '钩子', observation: '章末以物件或对白留白收束。' }],
            cautions: ['避免直白抒情'],
            quotes: [
              { text: quoteText(0), tag: '文笔' },
              { text: quoteText(1), tag: '情节' },
            ],
            anchor: { text: quoteText(1) },
          });
        }
        const payload = { chapters };
        return { status: 200, body: chatBody(JSON.stringify(payload), { model, usage: chapterUsage }) };
      } finally {
        state.chapterInflight = Math.max(0, (state.chapterInflight || 1) - 1);
      }
    }

    // v0.2.0 阶段 2：逐章总评（reduce）
    if (sys.includes('逐章分析记录') && sys.includes('小说口味分析师')) {
      state.chapterReduceCalls = (state.chapterReduceCalls || 0) + 1;
      state.lastChapterReducePrompts = state.lastChapterReducePrompts || [];
      state.lastChapterReducePrompts.push({ sys, user });
      if (state.chapterReduceFailCount > 0) { state.chapterReduceFailCount--; return { status: 500, body: { error: { message: 'mock chapter reduce failure' } } }; }
      // v0.2.1：模拟思考型模型耗尽输出预算（finish_reason=length、content 为空、usage 含 reasoning_tokens）——用于测试预算兜底与失败状态。
      if (state.chapterReduceTruncateCount > 0) {
        state.chapterReduceTruncateCount--;
        return {
          status: 200,
          body: chatBody('', {
            model, finish: 'length',
            usage: { prompt_tokens: 39059, completion_tokens: 8192, total_tokens: 47251, completion_tokens_details: { reasoning_tokens: 8192 } },
          }),
        };
      }
      const start = user.indexOf('逐章分析记录（JSON 数组）：\n');
      const end = user.indexOf('\n\n请汇总成单书口味报告');
      let records = [];
      try { records = JSON.parse(user.slice(start + '逐章分析记录（JSON 数组）：\n'.length, end)); } catch { records = []; }
      const allQuotes = [];
      for (const r of records) {
        for (const q of r.quotes || []) if (q && q.text) allQuotes.push({ text: q.text, source: `第 ${Number(r.index) + 1} 章` });
        if (r.anchor && r.anchor.text) allQuotes.push({ text: r.anchor.text, source: `第 ${Number(r.index) + 1} 章` });
      }
      const pick = (n = 0) => allQuotes[n % Math.max(1, allQuotes.length)] || { text: '未找到可用引文', source: '第 1 章' };
      const nCh = records.length || 1;
      const dims = ['叙事人称与视角', '叙述速度', '句法节奏', '词汇层', '修辞偏好', '描写配比', '对话风格', '情绪基调', '留白程度', '感官偏好'];
      const quoted = Array.from(new Set(allQuotes.map((q) => `${q.text}|${q.source}`))).map((k) => { const [text, source] = k.split('|'); return { text, source }; });
      const data = {
        book: (/书名：(.+)/.exec(user) || [])[1] || '书',
        overall: '你偏爱克制留白的叙事，把情绪藏在物件与停顿里。',
        style: [
          { dimension: '句法', conclusion: '长短句交错，收束干净，很少解释人物情绪。', frequency: nCh, quotes: [pick(0), pick(1)] },
          { dimension: '修辞', conclusion: '冷色意象承载情绪，比喻轻而克制。', frequency: Math.max(1, nCh - 1), quotes: [pick(1)] },
        ],
        structure: [{ aspect: '推进方式', conclusion: '以物件带出场景，用留白和回声收束章节。', frequency: nCh, quotes: [pick(2)] }],
        content: [{ aspect: '主题', conclusion: '等待、迟到的回信与体面的告别。', frequency: nCh, quotes: [pick(3)] }],
        avoids: [{ type: '直白抒情', conclusion: '不直接表白，情绪借景物与动作带出。', strength: '强', quotes: [pick(4)] }],
        plot_type_profiles: [{ type: '克制留白', how_it_is_written: '用信物、停摆旧钟和对白停顿代替直接抒情。', quotes: [pick(5)] }],
        style_scores: dims.map((dimension, i) => ({ dimension, score: 6 + (i % 4) + 0.5, weight: i === 2 ? 1.5 : 1, evidence: `基于 ${nCh} 章逐章记录的判断（${dimension}）`, quotes: quoted.length ? [pick(i)] : [] })),
        pov_styles: [
          { name: '林晚', type: 'character', description: '克制、简短、嘴硬，常把情绪压进动作与停顿里。', examples: quoted.length ? [pick(0)] : [] },
          { name: '第三人称限知', type: 'pov', description: '紧贴主视角，只写看得见与听得见的东西。', examples: quoted.length ? [pick(1)] : [] },
        ].map((v) => ({ ...v, examples: (v.examples || []).filter((q) => q && /[\u4e00-\u9fff]/.test(q.text) && !q.text.includes('未找到可用引文')) })).filter((v) => v.examples.length > 0),
        user_supplement_applied: sys.includes('【本书用户补充说明（优先级最高）】') && !sys.includes('（用户未填写本书补充说明）'),
      };
      return { status: 200, body: chatBody(JSON.stringify(data), { model }) };
    }

    if (sys.includes(SYSTEM_WORD_ANALYST)) {
      state.mapCalls++;
      state.lastMapPrompts.push({ sys, user });
      const blockText = extractBlockText(user);
      const [q1, q2, q3] = firstSentences(blockText, 3);
      const blockId = (/块编号：(block_\d+)/.exec(user) || [])[1] || 'block_1';
      const chapter = (/章节：(.+)/.exec(user) || [])[1] || '第 1 章';
      const useInvalid = (state.invalidFirstMap && state.mapCalls === 1) || state.invalidAlwaysMap;
      const bad = '这句话并不存在于原书任何章节之中';
      const quote = (text) => ({ text: useInvalid ? bad : text, source: chapter });
      const data = {
        book: (/书名：(.+)/.exec(user) || [])[1] || '书',
        chapter,
        block_id: blockId,
        style: [
          { dimension: '句法', observation: '长短句交错，句子收得干净，很少解释人物情绪。', quotes: [quote(q1)] },
          { dimension: '修辞', observation: '用冷色意象承载情绪，比喻轻而克制。', quotes: [quote(q2)] },
        ],
        structure: [{ aspect: '推进方式', observation: '以物件和场景切换推进，两个人物之间留出空白。', quotes: [quote(q1)] }],
        content: [{ aspect: '主题', observation: '等待、迟到与体面的告别。', quotes: [quote(q2)] }],
        avoids: [{ type: '直白抒情', observation: '不直接写情绪，借景物和动作带出。', evidence: '本块未见直接表白的句子。', quotes: [quote(q3)] }],
        plot_types: [{ type: '克制留白', description: '用信物、光线和对白停顿承担情绪。', quotes: [quote(q1)] }],
      };
      return { status: 200, body: chatBody(JSON.stringify(data), { model }) };
    }

    if (sys.includes(SYSTEM_REDUCER)) {
      state.reduceCalls++;
      const start = user.indexOf('分块抽取结果（JSON 数组）：\n');
      const end = user.indexOf('\n\n请汇总成单书口味报告');
      let extractions = [];
      try { extractions = JSON.parse(user.slice(start + '分块抽取结果（JSON 数组）：\n'.length, end)); } catch { extractions = []; }
      const pickQuote = (layer, n = 0) => {
        for (const ex of extractions) {
          const arr = ex?.[layer] || [];
          for (const e of arr) {
            const q = (e.quotes || [])[n] || (e.quotes || [])[0];
            if (q) return { text: q.text, source: q.source || '第 1 章' };
          }
        }
        return { text: '未找到可用引文', source: '第 1 章' };
      };
      const nBlocks = extractions.length || 1;
      const data = {
        book: (/书名：(.+)/.exec(user) || [])[1] || '书',
        overall: '你偏爱克制留白的叙事，把情绪藏在物件与停顿里。',
        style: [
          { dimension: '句法', conclusion: '长短句交错，收束干净，很少解释人物情绪。', frequency: nBlocks, quotes: [pickQuote('style'), pickQuote('style', 1)] },
          { dimension: '修辞', conclusion: '冷色意象承载情绪，比喻轻而克制。', frequency: Math.max(1, nBlocks - 1), quotes: [pickQuote('style', 1)] },
        ],
        structure: [{ aspect: '推进方式', conclusion: '以物件带出场景，用留白和回声收束章节。', frequency: nBlocks, quotes: [pickQuote('structure')] }],
        content: [{ aspect: '主题', conclusion: '等待、迟到的回信与体面的告别。', frequency: nBlocks, quotes: [pickQuote('content')] }],
        avoids: [{ type: '直白抒情', conclusion: '不直接表白，情绪借景物与动作带出。', strength: '强', quotes: [pickQuote('avoids')] }],
        plot_type_profiles: [{ type: '克制留白', how_it_is_written: '用信物、停摆旧钟和对白停顿代替直接抒情。', quotes: [pickQuote('plot_types')] }],
        user_supplement_applied: sys.includes('【本书用户补充说明（优先级最高）】') && !sys.includes('（用户未填写本书补充说明）'),
      };
      return { status: 200, body: chatBody(JSON.stringify(data), { model }) };
    }

    if (sys.includes(SYSTEM_GLOBAL)) {
      state.globalCalls++;
      const start = user.indexOf('已有单书口味报告（JSON 数组）：\n');
      const end = user.indexOf('\n\n', start + 1);
      let reports = [];
      try { reports = JSON.parse(user.slice(start + '已有单书口味报告（JSON 数组）：\n'.length, end > 0 ? end : undefined)); } catch { reports = []; }
      const count = Array.isArray(reports) ? reports.length : 1;
      const data = {
        summary: '你偏爱克制留白与短促对白，喜欢缓慢收紧的悬念。',
        style_prefs: [{ pref: '克制留白，把情绪藏在景物与动作里', confidence: '中', books: Math.min(1, count) }],
        plot_type_prefs: [{ type: '克制留白', confidence: '中', books: Math.min(1, count) }],
        content_prefs: [{ pref: '等待、迟到的回信与告别', confidence: '低', books: Math.min(1, count) }],
        avoids: [{ type: '直白抒情', confidence: '高', books: Math.min(1, count) }],
        diversity_note: '以上是默认偏好，不是硬性限制',
        sample_size_note: `已聚合 ${count} 本书`,
        user_supplement_applied: user.includes('【用户全局补充说明（优先级最高）】'),
      };
      return { status: 200, body: chatBody(JSON.stringify(data), { model }) };
    }

    return { status: 400, body: { error: { message: 'mock: 无法识别的提示词类型' } } };
  };
  return { handler, state };
}

// ---------------------------------------------------------------------------
// 里程碑 2：创作引擎 mock 上游（大纲 / 章节 / 编辑 / 自检 / 人物 / 口吻 / 圣经增量 / 对话 / 画图）
// ---------------------------------------------------------------------------

// 模拟画图返回可见图片：使用 build/icon.png（256×256 品牌小鱼图标），避免 1×1 透明图在 UI 自测/截图里不可见。
// 若文件缺失则回退 1×1 PNG。
const MOCK_PNG_B64 = fs.existsSync(path.join(ROOT, 'build', 'icon.png'))
  ? fs.readFileSync(path.join(ROOT, 'build', 'icon.png')).toString('base64')
  : 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';

function mockHandoffCard(extra = '') {
  return '\n\n<<<HANDOFF_CARD>>>\n[章末时间地点] 傍晚 · 雾港邮局柜台（' + extra + '）\n[人物状态]\n林晚|邮局柜台后|轻微疲惫|半枚船票×1、退信一叠\n周叙白|邮局门外|平静|另外半枚船票×1\n[欠账承诺]\n周叙白承诺三天内把迟到的信亲手交给林晚\n[未结悬念]\n旧钟为何停在七点一刻\n[下一章承接点] 从门外脚步声靠近、林晚抬头写起\n[注意事项] 林晚称呼周叙白为「周先生」；半枚船票共 2 枚\n<<<END_HANDOFF_CARD>>>';
}

function mockExtract(out) {
  const all = [...String(out || '').matchAll(/用户当前要求[^：\n]*：([^\n]*)/g)];
  return all.length ? all[all.length - 1][1].trim() : '';
}

/**
 * 创作引擎 mock 处理器：与 createTasteMockHandler 相同接口，可被 startMockUpstream 使用。
 * 通过系统提示词特征识别 04/05/08/06/07/09/圣经更新/对话回复/画图；不认识的 chat 提示词交给内部 taste mock 兜底
 * （因此同一 mock 上游可同时跑口味分析与创作流程）。
 * state 计数：outlineCalls / chapterCalls / editCalls / editOps / consistencyCalls / consistencyMode('ok'|'blocking'|'suggest'|'needs')
 *             personaCalls / characterExtractCalls / bibleUpdateCalls / chatReplyCalls / imageCalls / imageSizes / imageRejectSizes / imageFail
 */
export function createCreativeMockHandler({ state = {} } = {}) {
  Object.assign(state, {
    outlineCalls: 0, chapterCalls: 0, editCalls: 0, editOps: [], consistencyCalls: 0,
    personaCalls: 0, characterExtractCalls: 0, bibleUpdateCalls: 0, chatReplyCalls: 0,
    imageCalls: 0, imageSizes: [], imageRejectSizes: state.imageRejectSizes || [], imageFail: false,
    chatToolRounds: 0, lastChatToolMessages: [], chatToolScript: state.chatToolScript || [],
  });
  state.consistencyMode = state.consistencyMode || 'ok';
  const taste = createTasteMockHandler({ state: {} });
  state.tasteState = taste.state;
  state.lastChapterPrompts = [];
  state.lastEditPrompts = [];
  state.lastPersonaPrompts = [];
  // 里程碑 5 · 画图工坊
  state.sceneCalls = state.sceneCalls || 0;
  state.lastScenePrompts = state.lastScenePrompts || [];
  state.lastImagePrompts = state.lastImagePrompts || [];

  const handler = async (rec) => {
    if (rec.path === '/v1/embeddings') return taste.handler(rec);
    if (rec.path === '/v1/models') {
      return { status: 200, body: { object: 'list', data: [{ id: 'deepseek-flash', owned_by: 'deepseek' }, { id: 'deepseek-v4-pro', owned_by: 'deepseek' }, { id: 'image-main' }, { id: 'image-fallback' }] } };
    }
    if (rec.path === '/v1/images/generations') {
      state.imageCalls++;
      const size = rec.body?.image_size || '';
      state.imageSizes.push(size);
      state.lastImagePrompts.push({ prompt: rec.body?.prompt || '', negative: rec.body?.negative_prompt || '', model: rec.body?.model || '', size });
      if (state.imageFail) return { status: 500, body: { error: { message: 'mock image service down' } } };
      if (state.imageRejectSizes.includes(size)) return { status: 400, body: { error: { message: `unsupported image_size: ${size}` } } };
      return { status: 200, body: { model: rec.body?.model || 'image-main', data: [{ b64_json: MOCK_PNG_B64, seed: Number.isInteger(rec.body?.seed) ? rec.body.seed : 7 }] } };
    }
    if (rec.path !== '/v1/chat/completions') return { status: 404, body: { error: { message: 'not found' } } };
    const messages = rec.body?.messages || [];
    const sys = messages.find((m) => m.role === 'system')?.content || '';
    const user = messages.find((m) => m.role === 'user')?.content || '';
    const model = rec.body?.model || 'deepseek-flash';
    const respondJson = (obj) => ({ status: 200, body: chatBody(JSON.stringify(obj), { model }) });

    if (user.includes('请只回复两个字符：OK')) return { status: 200, body: chatBody('OK', { model }) };

    // 05（画图工坊）· 画面情节描述（里程碑 5；纯文本输出，不是 JSON）
    if (sys.includes('你是一位小说插画分镜策划')) {
      state.sceneCalls++;
      state.lastScenePrompts.push({ sys, user });
      let text;
      if (user.includes('【模式】自由创作')) {
        const src = (/【用户当前的画面描述（最高优先）】\n([^\n]+)/.exec(user)?.[1] || '画面').replace(/（[^）]*）$/, '').slice(0, 48);
        text = `${src}。主体位于画面中央，动作舒展自然，衣料褶皱与发丝在风中微微扬起；背景层次由近及远展开，暖色侧光勾出轮廓，空气里有细小光尘，整体氛围安静而富有故事感，三分法构图。`;
      } else {
        const name = (/姓名\/定位：([^\n·]+)/.exec(user)?.[1] || '人物').trim();
        const rawHint = /【用户补充想法（最高优先；为空则按人物与大纲自行发挥）】\n([^\n]+)/.exec(user)?.[1] || '';
        const idea = rawHint && !rawHint.startsWith('（无') ? rawHint.replace(/\s+/g, ' ').slice(0, 40) : '站在雾港码头回望';
        text = `${name}${idea.includes(name) ? '' : '静静'}伫立：${idea}。神情克制，目光落在画面之外；服饰整洁而略显旧意，手指轻握一封泛黄的信。背景是雾气弥漫的港口与停摆的旧钟，冷蓝暮色里一盏暖黄灯光勾勒侧脸，中景半身构图，氛围沉静。`;
      }
      return { status: 200, body: chatBody(text, { model }) };
    }

    // 04 大纲
    if (sys.includes('你是一位小说策划')) {
      state.outlineCalls++;
      const m = /预计\s*(\d+)\s*章/.exec(user);
      const n = Math.max(1, Math.min(6, Number(m?.[1]) || 3));
      const titles = ['雾起旧钟', '半枚船票', '灯下回信', '渡口来人', '潮声再起', '归航'];
      const chapters = Array.from({ length: n }, (_, i) => ({
        chapter: i + 1, title: titles[i % titles.length],
        goal: `第 ${i + 1} 章目标：让林晚面对一段被搁置的旧事`,
        key_event: `林晚在旧邮局发现第 ${i + 1} 条关于周叙白的线索`,
        end_hook: `章末：门外传来脚步声，旧钟忽然重新走动（第 ${i + 1} 章钩子）`,
      }));
      const data = {
        story_core: { logline: '雾港邮局的女职员在停摆旧钟下等回一封迟到三年的信。', theme: '等待与克制地告别', hook: '旧钟重新走动的那一刻，半枚船票有了回应' },
        characters: [
          { name: '林晚', role: '主角', identity: '雾港邮局职员', appearance: ['腕上绕着旧橡皮筋', '总穿洗旧的蓝布围裙'], traits: ['克制', '念旧', '嘴硬心软'], motivation: '等一封迟到三年的回信', flaw: '不肯先开口', speech_tics: '“…随你。”', arc: '独自等待 → 被迫面对 → 主动投递回信', is_original: true },
          { name: '周叙白', role: '核心配角', identity: '离开港口三年的旧友', appearance: ['旧灰大衣', '左手握着半枚船票'], traits: ['沉静', '迟疑', '固执'], motivation: '把没说完的话带回来', flaw: '习惯替别人做决定', speech_tics: '“那就从退信开始看。”', arc: '离开 → 归来 → 学会坦白', is_original: true },
        ],
        world: { era: '近现代港口小镇', rules: ['旧钟停摆后从未被修好', '邮局的退信必须按邮戳归档'], power_system: '', locations: ['雾港邮局', '渡口', '防波堤'], taboos: ['不直接说破心事'] },
        main_plot: { inciting: '周叙白在雾天回到邮局', turn1: '林晚发现另外半枚船票', midpoint: '旧钟在灯下重新走动', turn2: '回信被投入写着“渡口”的邮筒', climax: '两人在渡口读完迟到的回信', ending: '旧钟照常走动，等待有了句号' },
        foreshadowing: [
          { setup: '第 1 章', reveal: '第 3 章', content: '停摆在七点一刻的旧钟指针' },
          { setup: '第 1 章', reveal: '第 2 章', content: '抽屉最底层的字条与半枚船票' },
          { setup: '第 2 章', reveal: `第 ${Math.max(3, n)} 章`, content: '没有写收信人名字的回信' },
        ],
        outline: [{ volume: '第一卷 雾港', chapters }],
      };
      return respondJson(data);
    }

    // 05 章节生成
    if (sys.includes('你是一位小说写手')) {
      state.chapterCalls++;
      state.lastChapterPrompts.push({ sys, user });
      const brief = /本章大纲[^：\n]*：([^\n]+)/.exec(user)?.[1] || '';
      const n = /第\s*(\d+)\s*章/.exec(brief)?.[1] || '1';
      const title = /《([^》]+)》/.exec(brief)?.[1] || '未命名';
      const req = mockExtract(user + '\n\n');
      const requestLine = req && !req.startsWith('按本章大纲完成') ? `（本章按要求：${req.replace(/\s+/g, ' ').slice(0, 48)}）` : '';
      const text = `## 第 ${n} 章 ${title}

雾从港口漫上来，邮局的铜铃响了两声。林晚把退信码齐，压在旧钟下面，指针仍停在七点一刻，像一句没有说完的话。${requestLine}

柜台上的信堆得很高，每一封都写着同一个名字。她抬头时，玻璃门上映出一个穿旧灰大衣的身影；手里的印章落在地上，滚了半圈。

“信都还在吗？”他问。林晚低头整理信封，说：“退信都在，别的我忘了。”她没有接话，却把最上面那封推过去，指尖在信封边缘停了很久。

柜台外，渡船拉响汽笛，惊起一群灰白的海鸟。旧钟的指针轻轻动了一下，又停住。第 ${n} 章的夜雾里，像有什么迟到了三年的东西，终于开始往回走。`;
      return { status: 200, body: chatBody(text + mockHandoffCard(), { model }) };
    }

    // 08 编辑
    if (sys.includes('你是一位小说编辑')) {
      state.editCalls++;
      state.lastEditPrompts.push({ sys, user });
      const op = /操作：(续写|重写|扩写|润色)/.exec(user)?.[1] || '重写';
      state.editOps.push(op);
      const lenLine = /目标字数：([^\n]+)/.exec(user)?.[1] || '';
      const req = mockExtract(user + '\n');
      // v0.5.0：待处理正文标题带说明（「待处理正文（续写时以最后约 1200 字为衔接重点）：」）——按标题行定位
      const labelIdx = user.indexOf('待处理正文');
      const idx = labelIdx >= 0 ? user.indexOf('：\n', labelIdx) : -1;
      const reqIdx = user.indexOf('\n\n用户当前要求', idx);
      const execIdx = user.indexOf('\n\n请执行「', idx);
      const endIdx = reqIdx > idx ? reqIdx : execIdx;
      const original = idx >= 0 ? user.slice(idx + 2, endIdx > idx ? endIdx : undefined).trim() : '';
      const reqNote = req ? `（按要求：${req.replace(/\s+/g, ' ').slice(0, 48)}）` : '';
      const card = mockHandoffCard();
      if (op === '续写') {
        return { status: 200, body: chatBody(`\n\n【续写】${reqNote}她把旧钟重新拨快一刻，沿着台阶走进雾里；渡口的灯还亮着，像在等一个终于肯开口的人。` + card, { model }) };
      }
      if (op === '扩写') {
        const target = Number(/(\d{2,5})\s*字/.exec(lenLine)?.[1]) || Math.max(300, Math.round(original.replace(/\s+/g, '').length * 1.5));
        let out = original + (reqNote ? `\n\n${reqNote}` : '');
        let guard = 0;
        while (out.replace(/\s+/g, '').length < target && guard < 300) {
          out += '\n\n雨声落在窗棂上，她把旧钟又拨快了一刻，雾里的灯塔一闪一灭，像有人在远处反复划亮火柴。';
          guard++;
        }
        return { status: 200, body: chatBody(out + card, { model }) };
      }
      if (op === '润色') {
        const polished = original.replace(/。\n/g, '。\n\n').replace(/，像/g, '，仿佛');
        return { status: 200, body: chatBody(`${polished.trim()}\n\n${reqNote}`.trim() + card, { model }) };
      }
      // 重写
      const rewritten = `【重写】${reqNote}${original.split('\n').slice(0, 6).join('\n')}\n\n柜台上的旧钟响了一声，林晚把半枚船票推到灯下，终于抬起头。`;
      return { status: 200, body: chatBody(rewritten + card, { model }) };
    }

    // 06 一致性自检
    if (sys.includes('你是一位小说审校')) {
      state.consistencyCalls++;
      const start = user.indexOf('待检正文：\n');
      const end = user.indexOf('\n\n请做一致性自检', start);
      const text = start >= 0 ? user.slice(start + '待检正文：\n'.length, end > start ? end : undefined) : '';
      const line = text.split('\n').map((l) => l.trim()).find((l) => l.length >= 8) || '';
      const quote = line.slice(0, 16);
      const mode = state.consistencyMode || 'ok';
      let issues = [];
      if (mode === 'blocking') issues = [{ severity: '阻断', category: 'A', conflict: quote || '旧钟明明是停摆的', location: '第 1 段', reference: '世界规则：旧钟停摆后从未被修好', suggestion: '把旧钟恢复为停摆状态，或交代它被修好的过程', quote: quote || '旧钟明明是停摆的' }];
      else if (mode === 'needs') issues = [{ severity: '需改', category: 'B', conflict: quote || '天色突然从白天变成深夜', location: '第 2 段', reference: '上一章结尾仍是傍晚', suggestion: '补一句时间过渡，或调整场景顺序', quote: quote || '天色突然从白天变成深夜' }];
      else if (mode === 'suggest') issues = [{ severity: '建议', category: 'E', conflict: quote || '他很生气', location: '第 3 段', reference: '口味档案：避免情绪标签', suggestion: '改成具体动作或对话来呈现情绪', quote: quote || '他很生气' }];
      const summary = issues.length === 0 ? '未发现设定、时间线、伏笔与大纲吻合方面的明显问题。' : `发现 ${issues.length} 个问题，其中需处理 ${issues.filter((i) => i.severity !== '建议').length} 个。`;
      return respondJson({ issues, summary });
    }

    // 07 人物图鉴提取
    if (sys.includes('你是一位人物图鉴整理师')) {
      state.characterExtractCalls++;
      const data = {
        characters: [
          { name: '林晚', role: '主角', identity: '雾港邮局职员', appearance: ['腕上绕着旧橡皮筋', '蓝布围裙口袋里压着退信'], traits: ['克制', '念旧', '嘴硬心软'], motivation: '等一封迟到三年的回信', flaw: '不肯先开口', speech_tics: '“…随你。”', relations: [{ with: '周叙白', relation: '旧识，彼此都未说破' }, { with: '沈青', relation: '邮局旧同事' }], arc: '独自等待 → 被迫面对 → 主动回信', appear_in: ['第 1 章', '第 2 章'], source: 'bible' },
          { name: '周叙白', role: '核心配角', identity: '离开港口三年的旧友', appearance: ['旧灰大衣', '左手握着半枚船票'], traits: ['沉静', '迟疑', '固执'], motivation: '把没说完的话带回来', flaw: '习惯替别人做决定', speech_tics: '“那就从退信开始看。”', relations: [{ with: '林晚', relation: '旧识' }], arc: '离开 → 归来 → 坦白', appear_in: ['第 2 章'], source: 'bible' },
          { name: '沈青', role: '对手', identity: '邮局新来的稽查员', appearance: ['袖口别着铜制笔夹', '总带着一只黑色公文包'], traits: ['精明', '强硬', '守规矩'], motivation: '清查邮局积压的退信', flaw: '只看规矩不看人', speech_tics: '“信要按规矩来。”', relations: [{ with: '林晚', relation: '同事，立场相对' }], arc: '执行规矩 → 动摇 → 选择帮林晚留下信', appear_in: ['第 1 章'], source: 'written' },
        ],
        bible_updates_suggested: [
          { character: '林晚', field: 'appearance', new_value: '腕上多了一道旧钟齿轮留下的疤', quote: '旧钟指针停摆', source: '第 1 章' },
        ],
      };
      return respondJson(data);
    }

    // 09 口吻包装
    if (sys.includes('你负责把一段 AI 回复')) {
      state.personaCalls++;
      state.lastPersonaPrompts.push({ sys, user });
      const voice = /口吻开关：([^\n]+)/.exec(user)?.[1] || '对话口吻';
      const rules = /自定义口吻规则（可空）：([\s\S]*?)\n\n待包装内容：/.exec(user)?.[1] || '';
      const name = /人设名：([^\n]+)/.exec(rules)?.[1]?.trim() || '默认编辑';
      const cStart = user.indexOf('待包装内容：\n');
      const cEnd = user.lastIndexOf('\n\n请只换口吻、不改内容。');
      const content = cStart >= 0 ? user.slice(cStart + '待包装内容：\n'.length, cEnd > cStart ? cEnd : undefined) : '';
      const tag = voice.includes('报告') ? '报告' : '对话';
      return { status: 200, body: chatBody(`【${tag}·${name}】${content}`, { model }) };
    }

    // v0.5.3：全量「更新故事圣经与摘要」固定文本格式 mock
    if (sys.includes('<<<BIBLE_FULL_UPDATE>>>')) {
      state.bibleFullCalls = (state.bibleFullCalls || 0) + 1;
      state.lastBibleFullPrompt = { sys, user };
      const nums = [...user.matchAll(/第\s*(\d+)\s*章《/g)].map((m) => Number(m[1]));
      const uniq = [...new Set(nums)].filter((n) => n > 0).sort((a, b) => a - b);
      if (state.bibleFullBadFormat) return { status: 200, body: chatBody('这不是约定的格式，只是一段随意的 JSON：{"chapterSummary":"坏"}', { model }) };
      const lines = ['<<<BIBLE_FULL_UPDATE>>>', '[章节摘要]'];
      for (const n of uniq) lines.push(n + '|第 ' + n + ' 章：林晚在雾港邮局整理退信，旧钟重新走动，周叙白带着半枚船票归来。|章末：林晚把半枚船票收进围裙口袋，门外脚步声渐近。');
      lines.push('[人物更新]');
      lines.push('林晚|把半枚船票收进围裙口袋|第 1 章、第 ' + Math.max(2, uniq.length) + ' 章|推动回信线索|克制念旧，开始主动追查|周叙白：旧识');
      lines.push('[新人物]');
      lines.push('老邮差|核心配角|退休邮差|守着旧钟的秘密|第 1 章|提供线索|知道旧钟为何停摆|花白胡茬、旧制服|林晚：前辈');
      lines.push('[时间线]');
      lines.push('傍晚|旧钟重新走动，周叙白回到邮局|' + (uniq[0] || 1));
      lines.push('[伏笔]');
      lines.push('停摆在七点一刻的旧钟指针|第 1 章|第 ' + Math.max(3, uniq.length + 1) + ' 章|advanced');
      lines.push('[世界观]');
      lines.push('雾港邮局|港口边替人存信的旧邮局，柜台上有只停摆多年的旧钟。');
      lines.push('[全书摘要]');
      lines.push('林晚在雾港邮局等一封迟到三年的信，周叙白归来，旧钟与半枚船票牵出旧事。');
      lines.push('<<<END_BIBLE_FULL_UPDATE>>>');
      return { status: 200, body: chatBody(lines.join('\n'), { model }) };
    }

    // 故事圣经增量更新 + 章节摘要
    if (sys.includes('故事圣经') && sys.includes('维护员')) {
      state.bibleUpdateCalls++;
      const n = Number(/章节：第\s*(\d+)\s*章/.exec(user)?.[1]) || 1;
      const data = {
        chapterSummary: `第 ${n} 章：林晚在雾港邮局整理退信，旧钟忽然重新走动；她把半枚船票收回围裙口袋，门外脚步声渐近。`,
        endingState: `林晚把半枚船票压回抽屉，旧钟指向七点一刻，门外传来周叙白的脚步声。`,
        characters: [
          { name: '林晚', currentState: `第 ${n} 章后：她把半枚船票收进围裙口袋，决定不再只等回信`, appear_in: [`第 ${n} 章`], plotFunction: `在第 ${n} 章推动“回信”线索`, detailed: '林晚是雾港邮局的职员，克制念旧，把等待藏在旧钟与退信之间；她嘴硬，却记得每一个细节。', relations: [{ with: '周叙白', relation: '旧识，彼此都未说破' }], source: 'written' },
          { name: '周叙白', currentState: `第 ${n} 章后：他站在邮局门外，手里握着另外半枚船票`, appear_in: [`第 ${n} 章`], plotFunction: '带着三年前没说完的话归来', source: 'written' },
        ],
        timeline: [{ time: '第 ${n} 章傍晚', event: `第 ${n} 章：林晚重新拨动旧钟，半枚船票回到灯下`, chapter: n }],
        foreshadowing: [{ content: '停摆在七点一刻的旧钟指针', setupChapter: '第 1 章', revealChapter: `第 ${n + 1} 章`, status: n >= 2 ? 'advanced' : 'planted' }],
        worldEntries: [{ title: '雾港邮局', content: '港口边替人存信的旧邮局，柜台上有一只停摆多年的旧钟。' }],
      };
      return respondJson(data);
    }

    // v0.5.2：带作品编辑工具的对话——按 state.chatToolScript 队列返回 JSON 动作；队列空时 finish
    if (sys.includes('【可用方法与使用教程')) {
      state.chatToolRounds = (state.chatToolRounds || 0) + 1;
      state.lastChatToolMessages = state.lastChatToolMessages || [];
      state.lastChatToolMessages.push(messages.map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 6000) })));
      const queue = Array.isArray(state.chatToolScript) ? state.chatToolScript : [];
      const act = queue.length ? queue.shift() : { tool: 'finish', args: { reply: state.chatToolFinishReply || '已按你的要求处理完成。' } };
      if (typeof act === 'string') return { status: 200, body: chatBody(act, { model }) };
      return { status: 200, body: chatBody(JSON.stringify(act), { model }) };
    }

    // 对话式创作：咨询回复
    if (sys.includes('创作对话助手')) {
      state.chatReplyCalls++;
      const msg = /用户消息[^：\n]*：\n([\s\S]*?)\n\n请直接回复用户/.exec(user)?.[1]?.trim() || '';
      return { status: 200, body: chatBody(`先抓当前章的核心冲突，再用一个具体动作把情绪写出来；不必解释设定。（回应：${msg.slice(0, 60)}）`, { model }) };
    }

    // 口味分析 01/02/03 等兜底
    return taste.handler(rec);
  };
  return { handler, state };
}

/** 便于测试：查询 mock 上游收到的 chat 请求（按系统提示词片段过滤）。 */
export function countChatCalls(requests, systemPart) {
  return requests.filter((r) => r.path === '/v1/chat/completions' && (r.body?.messages?.[0]?.content || '').includes(systemPart)).length;
}