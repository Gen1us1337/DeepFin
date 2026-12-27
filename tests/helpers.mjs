import http from 'node:http';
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
  const app = await createApp({ rootDir, dataDir: dir, publicDir, env, fetchImpl, logger: silentLogger });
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
    if (['completed', 'failed', 'interrupted'].includes(task.status)) return task;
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
  const handler = async (rec) => {
    if (rec.path === '/v1/embeddings') {
      if (state.failEmbedding) return { status: 500, body: { error: { message: 'mock embedding unavailable' } } };
      state.embedCalls++;
      const inputs = Array.isArray(rec.body?.input) ? rec.body.input : [rec.body?.input];
      return {
        status: 200,
        body: { object: 'list', model: rec.body?.model || 'bge-m3-mock', data: inputs.map((t, i) => ({ object: 'embedding', index: i, embedding: mockEmbeddingVector(t) })) },
      };
    }
    if (rec.path !== '/v1/chat/completions') return { status: 404, body: { error: { message: 'not found' } } };
    const messages = rec.body?.messages || [];
    const sys = messages.find((m) => m.role === 'system')?.content || '';
    const user = messages.find((m) => m.role === 'user')?.content || '';
    const model = rec.body?.model || 'mock-model';

    if (user.includes('请只回复两个字符：OK')) return { status: 200, body: chatBody('OK', { model }) };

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
