#!/usr/bin/env node
/**
 * 知鱼 DeepFin · 里程碑 5 画图工坊真实 API 冒烟（不进 npm test，手动运行）：
 *   node tests/smoke/real-art.mjs
 *
 * 最小真实链路（只花 1 次文本 + 1 张图）：
 *   1) 读取 .env.local（仅解析，绝不打印内容）；临时数据目录 + 临时服务（127.0.0.1 随机端口）
 *   2) 直接写入演示作品 + 一个本地构造的大纲/人物（不调用模型）
 *   3) 真实 deepseek-flash 生成 1 次「画面情节描述」（artService.generateSceneDescription，thinking:false）
 *   4) 真实硅基流动 Z-Image-Turbo 生成 1 张竖图（artService.generateImage，失败自动备用模型；aspect=portrait 1024x1536）
 *   5) 校验落盘/图片库记录/宽高/受控媒体访问 → 复制到 tests/smoke/last-art-image.<ext>
 * 结果写入 tests/smoke/last-art-result.json（已 gitignore；仅脱敏摘要，不含密钥与完整提示词）。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(HERE, 'last-art-result.json');
const IMAGE_PREFIX = path.join(HERE, 'last-art-image');
const startedAt = new Date();
const steps = [];
const counts = { llm: 0, embedding: 0, image: 0 };
let app = null; let dataDir = null; let server = null;
const log = (line) => process.stdout.write(`${line}\n`);
function safeHost(url) { try { return new URL(url).host; } catch { return null; } }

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
    steps.push({ name, ok: false, ms, error: { code, message }, ...(optional ? { optional: true } : {}) });
    log(`  ✖ ${name}（${ms}ms）— ${code ? `${code}：` : ''}${message}`);
    return { ok: false, error: err };
  }
}
function must(r) { if (!r.ok) throw r.error || new Error('step failed'); return r.value; }

async function main() {
  log('知鱼 DeepFin · 画图工坊真实 API 冒烟（1 次文本画面情节描述 + 1 张真实生图）');
  let env = {};
  try { env = parseEnvText(await fsp.readFile(path.join(ROOT, '.env.local'), 'utf8')); } catch (err) { log(`无法读取 .env.local：${err?.code || err?.message}`); }
  const need = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL', 'IMAGE_API_KEY', 'IMAGE_BASE_URL'];
  const missing = need.filter((k) => !env[k] || (k.endsWith('_KEY') && env[k].length < 8));
  log(`  配置：文本=${env.LLM_API_KEY ? env.LLM_MODEL : '未配置'}（${safeHost(env.LLM_BASE_URL) || '—'}），画图=${env.IMAGE_API_KEY ? (env.IMAGE_MODEL || '—') : '未配置'}（${safeHost(env.IMAGE_BASE_URL) || '—'}），备用画图=${env.IMAGE_MODEL_FALLBACK || '—'}`);
  if (missing.length) throw new Error(`.env.local 缺少必要配置键：${missing.join(', ')}`);

  const tmpRoot = path.join(ROOT, 'tests', '.tmp');
  await fsp.mkdir(tmpRoot, { recursive: true });
  dataDir = await fsp.mkdtemp(path.join(tmpRoot, 'smoke-art-'));
  const logger = createLogger({ level: 'error', name: 'smoke-art' });
  app = await createApp({ rootDir: ROOT, dataDir, env: { ...env, DEEPFIN_DISABLE_UPDATE_CHECK: '1' }, logger });
  const info = await app.start({ port: 0 });
  const base = info.url;
  server = info;
  log(`  临时服务已启动：${base}`);

  const origFetch = globalThis.fetch;
  app.services.llm.fetchImpl = async (...args) => { counts.llm++; return origFetch(...args); };
  app.services.embedding.fetchImpl = async (...args) => { counts.embedding++; return origFetch(...args); };
  app.services.image.fetchImpl = async (...args) => { counts.image++; return origFetch(...args); };

  async function api(pathname, { method = 'GET', body } = {}) {
    const headers = {}; let payload;
    if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    const res = await origFetch(base + pathname, { method, headers, body: payload });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text };
  }

  let pid = null; let charId = null; let sceneText = ''; let imageInfo = null;

  must(await step('准备临时作品（演示数据 + 本地写入大纲/人物，不调用模型）', async () => {
    const seed = await app.services.demo.seed();
    const r = await api('/api/v1/projects', { method: 'POST', body: { title: '画图工坊真实冒烟', inspiration: '雾港旧钟下，等一封迟到三年的退信。', genre: '悬疑 / 情感', tags: ['港口', '旧物'], writingMode: 'original', pacing: 'collab', profileIds: ['global'], plannedChapters: 1, chapterLength: 800, perspective: '第三人称限知' } });
    if (r.status !== 201 || !r.json?.ok) throw new Error(`创建作品失败：${r.status} ${String(r.text).slice(0, 160)}`);
    pid = r.json.data.project.id;
    const nowIso = new Date().toISOString();
    charId = 'ch_smoke_linwan';
    await app.services.projectStore.mutateBible(pid, (b) => {
      b.characters = [{
        id: charId, name: '林晚', role: '主角', identity: '雾港邮局职员',
        appearance: ['腕上绕着旧橡皮筋', '总穿洗旧的蓝布围裙', '低马尾'], traits: ['克制', '念旧', '嘴硬心软'],
        motivation: '等一封迟到三年的回信', flaw: '不肯先开口', speechTics: '“…随你。”', arc: '独自等待 → 主动投递回信',
        relations: [{ with: '周叙白', relation: '多年未见的旧友' }], currentState: '傍晚的雾港码头，手里捏着一封退信',
        short: '雾港邮局职员；等一封迟到三年的回信', detailed: '克制寡言，习惯把心事折进信封里。', plotFunction: '主角：守着旧钟等回信',
        source: 'outline', appearIn: ['第 1 章'], image: null, imageHistory: [], createdAt: nowIso, updatedAt: nowIso,
      }];
      b.world = { era: '近现代港口小镇', rules: ['旧钟停摆后从未被修好'], powerSystem: '', locations: ['雾港邮局', '渡口', '防波堤'], taboos: [], entries: [] };
      b.timeline = []; b.foreshadowing = []; b.updatedAt = nowIso; b.revision = (Number(b.revision) || 1) + 1;
      return b;
    });
    await app.services.projectStore.saveOutline(pid, {
      schemaVersion: 1, projectId: pid, chapterCount: 1, confirmedAt: nowIso, createdAt: nowIso, updatedAt: nowIso,
      storyCore: { logline: '雾港邮局的女职员在停摆旧钟下等回一封迟到三年的信。', theme: '等待与克制的告别', hook: '旧钟重新走动的那一刻，退信有了回音' },
      mainPlot: { inciting: '周叙白在雾天回到邮局', turn1: '林晚发现另外半枚船票', midpoint: '旧钟在灯下重新走动', turn2: '回信被投入渡口邮筒', climax: '两人在渡口读完迟到的回信', ending: '旧钟照常走动，等待有了句号' },
      volumes: [{ id: 'v_smoke', title: '第一卷 雾港', chapters: [{ id: 'ch_smoke_1', index: 0, title: '旧钟下的退信', goal: '林晚在雾港码头等退信，回忆周叙白归来', keyEvent: '旧钟重新走动', endHook: '远处灯塔亮起', targetWords: 800, status: 'pending' }] }],
      foreshadowing: [{ setup: '第 1 章', reveal: '结局', content: '停摆在七点一刻的旧钟指针', status: 'planned' }],
    });
    assert2(Boolean(seed), 'demo seed 返回为空');
    return { summary: `作品 ${pid}；人物「林晚」+ 本地大纲已写入临时数据目录` };
  }));

  must(await step('真实文本：deepseek-flash 生成 1 次画面情节描述（thinking 关闭，最多 1 次网络请求）', async () => {
    const t0 = Date.now();
    const r = await app.services.artService.generateSceneDescription(pid, { characterId: charId, hint: '站在雾港码头的旧钟下回望，手里捏着一封泛黄退信，傍晚起雾' });
    const ms = Date.now() - t0;
    assert2(typeof r.sceneDescription === 'string' && r.sceneDescription.length >= 40 && r.sceneDescription.length <= 500, `描述长度异常：${r.sceneDescription?.length}`);
    sceneText = r.sceneDescription;
    return { summary: `${ms}ms · 模型 ${r.model || '—'} · ${r.sceneDescription.length} 字；${r.sceneDescription.slice(0, 70)}…`, data: { ms, model: r.model || null, length: r.sceneDescription.length, text: r.sceneDescription } };
  }));

  const imageStep = must(await step('真实画图：硅基流动生图 1 张（Z-Image-Turbo，竖图 1024x1536，失败自动备用）并入库', async () => {
    const t0 = Date.now();
    const r = await app.services.artService.generateImage(pid, {
      characterId: charId, asPortrait: true, sceneDescription: sceneText, stylePreset: 'anime-guofeng',
      stylePrompt: '青蓝色调，薄雾，电影感柔光', aspect: 'portrait', caption: '真实冒烟·雾港回望',
    });
    const ms = Date.now() - t0;
    const img = r.image;
    assert2(img && img.id && img.type === 'generated' && img.source === 'character', '图片记录异常（asPortrait 应为 generated / character）');
    assert2(img.characterId === charId && img.styleName === '国风二次元', '人物/画风记录异常');
    assert2(img.width > 0 && img.height > 0, '未解析到宽高');
    assert2(img.bytes > 1000, `图片过小：${img.bytes}`);
    const srcAbs = path.join(dataDir, 'projects', pid, 'images', img.file);
    const buf = await fsp.readFile(srcAbs);
    assert2(buf.length === img.bytes, '落盘文件大小与记录不一致');
    const ext = img.file.split('.').pop();
    const outFile = `${IMAGE_PREFIX}.${ext}`;
    await fsp.writeFile(outFile, buf);
    imageInfo = {
      ms, id: img.id, file: img.file, mime: img.mime, bytes: img.bytes, ext, width: img.width, height: img.height,
      model: img.model, requestedModel: img.requestedModel, fallbackUsed: img.fallbackUsed, size: img.size,
      caption: img.caption, styleName: img.styleName, localFile: path.relative(ROOT, outFile).replace(/\\/g, '/'),
      meta: r.meta, mediaUrl: img.url,
    };
    return { summary: `${ms}ms · 模型 ${img.model}${img.fallbackUsed ? '（备用模型）' : ''} · ${img.width}×${img.height} · ${(img.bytes / 1024).toFixed(1)}KB · ${img.mime} · size=${img.size}；已复制 ${imageInfo.localFile}`, data: imageInfo };
  }));

  must(await step('校验：图片库列表、人物形象图、受控媒体访问（1 次 GET，不调用模型）', async () => {
    const list = await app.services.imageLibrary.list(pid);
    assert2(list.items.length === 1 && list.items[0].id === imageInfo.id, '图片库应只有 1 张新图');
    const detail = await app.services.characterService.getDetail(pid, charId);
    assert2(detail.character.image && detail.character.image.fileName === imageInfo.file, '人物当前形象图未更新');
    const res = await origFetch(base + imageInfo.mediaUrl);
    assert2(res.status === 200, `媒体访问失败：${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    assert2(buf.length === imageInfo.bytes, '媒体返回字节数与记录不一致');
    assert2(res.headers.get('content-type') === imageInfo.mime, '媒体 Content-Type 不一致');
    const img2 = await app.services.imageLibrary.get(pid, imageInfo.id);
    assert2(img2.sceneDescription === sceneText && img2.prompt.length > 80, '情节描述/提示词未持久化');
    return { summary: `图片库 1 张；人物形象图=新图；GET 媒体 ${res.status} ${buf.length} 字节 ${imageInfo.mime}；情节描述与最终提示词已持久化` };
  }));

  const llmCalls = counts.llm; const imgCalls = counts.image;
  // 注意：ImageAdapter 在硅基流动返回图片 URL 时会用同一个 fetchImpl 下载图片，因此 1 张图通常计为 2 次 fetch（1 次生成 + 1 次下载）；
  // 返回 b64_json 时只计 1 次。此处按 fetch 计数展示，不代表重试。
  log(`  上游 fetch 计数：LLM=${llmCalls}，Embedding=${counts.embedding}，Image=${imgCalls}（1 张图 = 1 次生成 + 可能 1 次 url 下载）`);
  if (llmCalls > 1) log('  ⚠ 文本模型发生重试/超过 1 次请求');
}

function assert2(cond, msg) { if (!cond) throw new Error(msg); }

let ok = false; let fatal = null;
try { await main(); ok = steps.length >= 4 && steps.every((s) => s.ok); }
catch (err) { fatal = String(err?.message || err).slice(0, 500); log(`冒烟中止：${fatal}`); ok = false; }
finally {
  try { if (app) await app.close(); } catch { /* ignore */ }
  try { if (dataDir) await fsp.rm(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
const result = {
  ranAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime(), ok,
  note: '仅脱敏摘要；不含密钥、完整提示词或完整生成文本（摘要与步骤见 steps）。',
  counts, steps: steps.map((s) => ({ name: s.name, ok: s.ok, ms: s.ms, summary: s.info?.summary || null, error: s.error || null })),
  scene: (() => { const s = steps.find((x) => x.name.includes('画面情节描述')); return s?.info?.data || null; })(),
  image: (() => { const s = steps.find((x) => x.name.includes('真实画图')); return s?.info?.data || null; })(),
  estimatedCostCny: '约 ¥0.1（Z-Image-Turbo 1 张）+ 1 次短文本调用（费用以服务商账单为准）',
  fatal,
};
await fsp.mkdir(path.join(ROOT, 'tests', 'smoke'), { recursive: true });
await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2), 'utf8');
log(`结果：${ok ? '通过' : '未通过'}（${result.durationMs}ms）`);
log(`结果文件：${path.relative(ROOT, RESULT_FILE)}`);
process.exit(ok ? 0 : 1);
