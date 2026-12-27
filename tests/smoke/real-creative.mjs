#!/usr/bin/env node
/**
 * 真实 API 冒烟 · 创作引擎（手动运行，不属于 npm test）：
 *
 *   npm run smoke:creative
 *
 * 使用 .env.local 的真实配置（不打印任何密钥）：
 *   - 文本：官方 DeepSeek deepseek-flash（LLM_*）
 *   - 画图：硅基流动（IMAGE_*，默认 Tongyi-MAI/Z-Image-Turbo，约 ¥0.1/张）
 *   - embedding：若配置了 EMBEDDING_* 则例句检索会用到（若干次免费调用，可无）
 *
 * 流程（临时数据目录，不污染 data/；控制在约 7 次 DeepSeek + 1 张画图）：
 *   1. 启动 app → 健康检查 → demo seed（示例书 + 示例「我的口味」，0 次调用）
 *   2. 新建同人续写作品（来源书 = 示例书）
 *   3. 04 真实生成大纲（任务）→ 读取 → 确认
 *   4. 05 真实生成第 1 章
 *   5. 对话式创作：续写（08）→ 润色（08）
 *   6. 06 一致性自检
 *   7. 故事圣经增量更新 + 滚动摘要
 *   8. 07 人物图鉴提取（失败不中止后续；角色表已由大纲初始化）
 *   9. 真实画图 1 张人物形象图（Z-Image-Turbo）→ 校验落盘/受控媒体访问 → 复制到 tests/smoke/last-creative-image.<ext>
 *  10. 导出 Markdown 校验
 * 结果写入 tests/smoke/last-creative-result.json（已 gitignore；仅脱敏摘要）。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(HERE, 'last-creative-result.json');
const IMAGE_PREFIX = path.join(HERE, 'last-creative-image');
const startedAt = new Date();
const steps = [];
let app = null;
let dataDir = null;
let imageFile = null;
let envUsed = {};
const counts = { llm: 0, embedding: 0, image: 0 };

const log = (line) => process.stdout.write(`${line}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function safeHost(url) {
  try { return new URL(url).host; } catch { return null; }
}

async function step(name, fn, { optional = false } = {}) {
  const t0 = Date.now();
  try {
    const info = await fn();
    const ms = Date.now() - t0;
    steps.push({ name, ok: true, ms, info: info ?? null, ...(optional ? { optional: true } : {}) });
    log(`  ✔ ${name}（${ms}ms）${info && typeof info === 'object' && info.summary ? ` — ${info.summary}` : ''}`);
    return { ok: true, value: info };
  } catch (err) {
    const ms = Date.now() - t0;
    const message = String(err?.message || err).slice(0, 500);
    const code = err?.code || null;
    const details = err?.details ? String(typeof err.details === 'string' ? err.details : JSON.stringify(err.details)).slice(0, 600) : undefined;
    steps.push({ name, ok: false, ms, error: { code, message, ...(details ? { details } : {}) }, ...(optional ? { optional: true } : {}) });
    log(`  ✖ ${name}（${ms}ms）— ${code ? code + '：' : ''}${message}`);
    return { ok: false, error: err };
  }
}

function must(r) {
  if (!r.ok) throw r.error || new Error('step failed');
  return r.value;
}

async function main() {
  log('知鱼 DeepFin · 创作引擎真实 API 冒烟（临时数据目录）');
  // 1) 读取 .env.local（仅解析，绝不打印内容）
  let env = {};
  try { env = parseEnvText(await fsp.readFile(path.join(ROOT, '.env.local'), 'utf8')); } catch (err) { log(`无法读取 .env.local：${err?.code || err?.message}`); }
  envUsed = env;
  const need = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL', 'IMAGE_API_KEY', 'IMAGE_BASE_URL'];
  const missing = need.filter((k) => !env[k] || (k.endsWith('_KEY') && env[k].length < 8));
  log(`  配置：文本=${env.LLM_API_KEY ? env.LLM_MODEL : '未配置'}（${safeHost(env.LLM_BASE_URL) || '—'}），画图=${env.IMAGE_API_KEY ? env.IMAGE_MODEL : '未配置'}（${safeHost(env.IMAGE_BASE_URL) || '—'}），embedding=${env.EMBEDDING_API_KEY ? (env.EMBEDDING_MODEL || '已配置') : '未配置（用本地检索）'}`);
  if (missing.length) throw new Error(`.env.local 缺少必要配置键：${missing.join(', ')}`);

  const tmpRoot = path.join(ROOT, 'tests', '.tmp');
  await fsp.mkdir(tmpRoot, { recursive: true });
  dataDir = await fsp.mkdtemp(path.join(tmpRoot, 'smoke-creative-'));
  const logger = createLogger({ level: 'error', name: 'smoke-creative' });
  const smokeEnv = { ...env, DEEPFIN_DISABLE_UPDATE_CHECK: '1' };
  app = await createApp({ rootDir: ROOT, dataDir, env: smokeEnv, logger });
  const info = await app.start({ port: 0 });
  const base = info.url;
  log(`  临时服务已启动：${base}`);

  // 统计上游调用（仅计数，不记录请求内容与密钥）
  const origFetch = globalThis.fetch;
  app.services.llm.fetchImpl = async (...args) => { counts.llm++; return origFetch(...args); };
  app.services.embedding.fetchImpl = async (...args) => { counts.embedding++; return origFetch(...args); };
  app.services.image.fetchImpl = async (...args) => { counts.image++; return origFetch(...args); };

  async function api(pathname, { method = 'GET', body } = {}) {
    const headers = {};
    let payload;
    if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    const res = await origFetch(base + pathname, { method, headers, body: payload });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text, headers: res.headers };
  }
  function expectOk(r, what) {
    if (r.status >= 400 || !r.json?.ok) {
      const err = new Error(`${what}失败：HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`.trim());
      err.code = r.json?.error?.code || null;
      err.details = r.json?.error?.details || null;
      throw err;
    }
    return r.json.data;
  }
  async function waitTask(taskId, timeoutMs = 300000) {
    const t0 = Date.now();
    for (;;) {
      const r = await api(`/api/v1/tasks/${taskId}`);
      const task = r.json?.data?.task;
      if (task && ['completed', 'failed', 'interrupted'].includes(task.status)) return task;
      if (Date.now() - t0 > timeoutMs) throw new Error(`任务 ${taskId} 超时（最后状态 ${task?.status || '未知'} / ${task?.stage || ''}）`);
      await sleep(1200);
    }
  }

  await step('健康检查', async () => {
    const r = await api('/api/v1/health');
    expectOk(r, '健康检查');
    return { summary: `版本 ${r.json.data.version}` };
  });

  const seeded = must(await step('demo seed（示例书 + 示例「我的口味」，不调用模型）', async () => {
    const r = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
    const d = expectOk(r, 'demo seed');
    return { bookId: d.bookId, globalSeeded: d.globalSeeded, examples: d.examples, summary: `示例书 ${d.bookId}，全局示例口味=${d.globalSeeded}，示例例句 ${d.examples} 条` };
  }));

  const project = must(await step('新建同人续写作品（来源书=示例书，人机协作，3 章 × 约 1000 字）', async () => {
    const r = await api('/api/v1/projects', { method: 'POST', body: {
      title: '雾港来信·迟到三年的回信', inspiration: '雾港邮局的女职员在停摆的旧钟下，等一封迟到三年的回信；这一次，她想亲手把信寄出去。',
      genre: '悬疑 / 情感', tags: ['港口', '旧物', '克制'], writingMode: 'fanfic', fanficSourceBookId: seeded.bookId,
      pacing: 'collab', profileIds: ['global'], plannedChapters: 3, chapterLength: 1000,
    } });
    const d = expectOk(r, '新建作品');
    return { id: d.project.id, summary: `项目 ${d.project.id}` };
  }));
  const pid = project.id;
  let chapter1Id = null;

  const outlineResult = must(await step('04 真实生成大纲（任务轮询）', async () => {
    const g = await api(`/api/v1/projects/${pid}/outline/generate`, { method: 'POST', body: {} });
    const d = expectOk(g, '发起大纲生成');
    const task = await waitTask(d.taskId);
    if (task.status !== 'completed') throw new Error(`大纲任务 ${task.status}：${task.error?.code || ''} ${task.error?.message || ''}`);
    const o = expectOk(await api(`/api/v1/projects/${pid}/outline`), '读取大纲').outline;
    return {
      outline: o,
      summary: `${o.chapterCount} 章 / ${o.volumes.length} 卷，人物 ${o.characters.length}，伏笔 ${o.foreshadowing.length}，模型 ${o.model || task.result?.model || '—'}`,
    };
  }));
  let outline = outlineResult.outline;
  {
    const chs = outline.volumes.flatMap((v) => v.chapters || []);
    log(`    分章：${chs.map((c) => `${c.index + 1}.${c.title}`).join(' / ')}`);
    log(`    一句话故事：${String(outline.storyCore?.logline || '').slice(0, 100)}`);
  }

  must(await step('确认大纲（POST outline/confirm）', async () => {
    const d = expectOk(await api(`/api/v1/projects/${pid}/outline/confirm`, { method: 'POST', body: {} }), '确认大纲');
    return { summary: `confirmedAt=${d.outline.confirmedAt}` };
  }));

  const ch1 = must(await step('05 真实生成第 1 章正文', async () => {
    const chs = outline.volumes.flatMap((v) => v.chapters);
    chapter1Id = chs[0].id;
    const r = await api(`/api/v1/projects/${pid}/chapters/${chapter1Id}/generate`, { method: 'POST', body: {} });
    const d = expectOk(r, '生成第 1 章');
    return {
      id: chapter1Id, title: d.chapter.title, wordCount: d.chapter.wordCount, versionId: d.version.versionId,
      preview: String(d.chapter.content).replace(/\s+/g, ' ').slice(0, 80),
      summary: `《${d.chapter.title}》${d.chapter.wordCount} 字（目标约 ${chs[0].targetWords} 字），版本 ${d.version.versionId}`,
    };
  }));

  const chatContinue = must(await step('对话式创作 · 续写（action=auto → continue）', async () => {
    const r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '续写一段：让旧钟的指针忽然动了一下，别急着解释原因。', chapterId: chapter1Id } });
    const d = expectOk(r, '对话续写');
    return { action: d.action, requestedAction: d.requestedAction, wordCount: d.draft?.wordCount, reply: d.reply, versionId: d.draft?.versionId, summary: `action=${d.action}，${d.draft?.wordCount} 字；回复：${String(d.reply).slice(0, 60)}` };
  }));
  log(`    续写后 action=${chatContinue.action}，回应：${String(chatContinue.reply).slice(0, 80)}`);

  const chatPolish = must(await step('对话式创作 · 润色（action=auto → polish）', async () => {
    const r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '润色一下，删掉解释人物情绪的句子，保留物件与动作。', chapterId: chapter1Id } });
    const d = expectOk(r, '对话润色');
    return { action: d.action, wordCount: d.draft?.wordCount, reply: d.reply, versionId: d.draft?.versionId, warnings: d.warnings, summary: `action=${d.action}，${d.draft?.wordCount} 字；回复：${String(d.reply).slice(0, 60)}` };
  }));

  const check = must(await step('06 一致性自检', async () => {
    const r = await api(`/api/v1/projects/${pid}/chapters/${chapter1Id}/check`, { method: 'POST', body: {} });
    const d = expectOk(r, '一致性自检');
    const verified = (d.issues || []).filter((i) => i.quoteVerified).length;
    return {
      ok: d.ok, summary: d.summary, counts: d.counts, issueCount: (d.issues || []).length, quoteVerified: verified,
      issues: (d.issues || []).slice(0, 6).map((i) => ({ type: i.type, severity: i.severity, description: String(i.description).slice(0, 100), quoteVerified: i.quoteVerified })),
      summaryText: `ok=${d.ok}，阻断 ${d.counts.blocking} / 需改 ${d.counts.needsFix} / 建议 ${d.counts.suggest}，引文校验 ${verified}/${(d.issues || []).length}`,
    };
  }));
  log(`    自检：${check.summaryText}`);

  const bibleUpdate = must(await step('故事圣经增量更新 + 滚动摘要', async () => {
    const r = await api(`/api/v1/projects/${pid}/story-bible/update`, { method: 'POST', body: {} });
    const d = expectOk(r, '更新故事圣经');
    const b = d.storyBible;
    return {
      chapterNumber: d.chapterNumber, changes: (d.changes || []).map((c) => ({ type: c.type, target: c.target })), chapterSummary: d.chapterSummary, endingState: d.endingState,
      revision: b.revision, characterCount: b.characters.length, timelineCount: b.timeline.length, foreshadowingCount: b.foreshadowing.length,
      charsWithCurrentState: b.characters.filter((c) => c.currentState).length, summaryCount: d.summary.chapterSummaries.length, bookSummary: String(d.summary.bookSummary || '').slice(0, 120),
      summaryText: `变更 ${d.changes.length} 项；摘要：${String(d.chapterSummary).slice(0, 60)}…`,
    };
  }));

  // 07 人物图鉴（可选：失败不中止，仍可对有角色卡的人物生图）
  const extract = await step('07 人物图鉴提取（可选项）', async () => {
    const r = await api(`/api/v1/projects/${pid}/characters/extract`, { method: 'POST', body: {} });
    if (r.status >= 400 || !r.json?.ok) throw new Error(`HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`);
    const d = r.json.data;
    return { added: d.added, updated: d.updated, characterCount: d.characters.length, suggestions: d.suggestions.length, summary: `新增 ${d.added.length}，更新 ${d.updated.length}，共 ${d.characters.length} 人，建议 ${d.suggestions.length} 条` };
  }, { optional: true });
  if (!extract.ok) log('    （07 提取失败，不中止：使用大纲初始化的人物卡继续生图）');

  const imageResult = must(await step('真实画图：生成 1 张人物形象图（Z-Image-Turbo，约 ¥0.1）', async () => {
    const cards = expectOk(await api(`/api/v1/projects/${pid}/characters`), '人物列表').characters;
    const target = cards.find((c) => c.name.includes('林晚')) || cards[0];
    if (!target) throw new Error('没有可用的人物卡，无法生成形象图');
    const r = await api(`/api/v1/projects/${pid}/characters/${target.id}/image/generate`, { method: 'POST', body: { prompt: '站在旧邮局柜台后，侧光，神情克制，半身立绘，电影感', seed: 20261227 } });
    const d = expectOk(r, '生成形象图');
    // 下载受控媒体校验并另存
    const media = await origFetch(base + d.imageUrl);
    if (media.status !== 200) throw new Error(`媒体下载失败：HTTP ${media.status}`);
    const buf = Buffer.from(await media.arrayBuffer());
    const ext = (d.image.mime === 'image/jpeg' ? 'jpg' : d.image.mime === 'image/webp' ? 'webp' : 'png');
    imageFile = `${IMAGE_PREFIX}.${ext}`;
    await fsp.writeFile(imageFile, buf);
    return {
      character: target.name, characterId: target.id, imageUrl: d.imageUrl, fileName: d.image.fileName,
      model: d.image.model, requestedModel: d.image.requestedModel, fallbackUsed: d.image.fallbackUsed, size: d.image.size, sizesTried: d.sizesTried,
      bytes: d.image.bytes, mime: d.image.mime, mediaBytes: buf.length, savedTo: path.relative(ROOT, imageFile).replace(/\\/g, '/'),
      summary: `角色「${target.name}」：${d.image.model}${d.image.fallbackUsed ? '（备用模型）' : ''}，尺寸 ${d.image.size}，${Math.round(buf.length / 1024)} KB，尝试尺寸 ${(d.sizesTried || []).join('/')}`,
    };
  }));

  must(await step('导出 Markdown 校验', async () => {
    const r = await api(`/api/v1/projects/${pid}/export?format=md`);
    if (r.status !== 200) throw new Error(`导出失败：HTTP ${r.status}`);
    const hasTitle = r.text.includes('# 《雾港来信·迟到三年的回信》');
    const hasChapter = r.text.includes('### 第 1 章');
    if (!hasTitle || !hasChapter) throw new Error('导出内容缺少书名或章节标题');
    return { summary: `Markdown ${r.text.length} 字符，章节数 ${r.headers.get('x-export-chapters')}，字数 ${r.headers.get('x-export-wordcount')}` };
  }));

  // 附：最终章节字数（步骤间共享）
  log(`  第 1 章《${ch1.title}》：${ch1.wordCount} 字；预览：${ch1.preview}…`);
}

let fatal = null;
try {
  await main();
} catch (err) {
  fatal = err;
  log(`\n冒烟中止：${err?.code || ''} ${String(err?.message || err).slice(0, 600)}`);
} finally {
  try { if (app) await app.close(); } catch { /* ignore */ }
  if (dataDir) { try { await fsp.rm(dataDir, { recursive: true, force: true }); } catch { /* ignore */ } }
}

const passed = steps.filter((s) => s.ok).length;
const failed = steps.filter((s) => !s.ok && !s.optional).length;
const optionalFailed = steps.filter((s) => !s.ok && s.optional).length;
const ok = !fatal && failed === 0 && passed > 0;
const result = {
  ranAt: startedAt.toISOString(),
  durationMs: Date.now() - startedAt.getTime(),
  ok, fatal: fatal ? { message: String(fatal.message || fatal).slice(0, 800), code: fatal.code || null } : null,
  passed, failed, optionalFailed,
  upstreamCalls: { llm: counts.llm, embedding: counts.embedding, image: counts.image, total: counts.llm + counts.embedding + counts.image },
  costEstimate: {
    note: '按次估算，实际以账单为准；400 被拒的尺寸请求通常不计费',
    deepseekFlashCalls: counts.llm,
    imageHttpAttempts: counts.image,
    imageRmbUpperBound: counts.image > 0 ? Number((counts.image * 0.1).toFixed(2)) : 0,
    imageNote: '按 Z-Image-Turbo 约 ¥0.1/张、每次成功最多一张估算上限；被拒/失败重试通常不计费，实际以账单为准',
    embeddingCalls: counts.embedding,
    embeddingNote: envUsed.EMBEDDING_MODEL?.includes('bge-m3') ? 'BAAI/bge-m3 在硅基流动为免费模型' : null,
  },
  steps,
  imageFile: imageFile ? path.relative(ROOT, imageFile).replace(/\\/g, '/') : null,
  note: '本文件仅含脱敏摘要与生成文本的短预览；不含任何密钥、请求头或完整原文。',
};
await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true });
await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2) + '\n');

log(`\n结果：${ok ? '通过' : '未通过'}（${passed} 步通过，${failed} 失败${optionalFailed ? `，${optionalFailed} 个可选步骤失败` : ''}；DeepSeek ${counts.llm} 次 / 画图 ${counts.image} 次 / embedding ${counts.embedding} 次；耗时 ${(result.durationMs / 1000).toFixed(1)}s）`);
log('结果文件：tests/smoke/last-creative-result.json');
process.exit(ok ? 0 : 1);
