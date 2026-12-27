/**
 * 设置页（#/settings）— 六个分区：
 * ① 模型 API（文本 DeepSeek / 画图 硅基流动 / Embedding 与检索；密钥只写不读，保存后仅显示已配置/掩码；测试连接=先保存再测；拉取模型可选）
 * ② 人设与口吻（人设 CRUD + 实时气泡预览 + 两个独立口吻开关，只换口吻不改数据与正文）
 * ③ 外观（亮/暗即时切换，localStorage 记忆）
 * ④ 自动更新（autoUpdateCheck 开关、当前版本、立即检查 → GET /update/check?force=1 结果面板）
 * ⑤ 应用间通信（API Token 生成/重置/复制/启停、本机 API 基地址；令牌只保存在本机浏览器 localStorage，启用后前端自身照常调用）
 * ⑥ 关于（版本、GitHub、许可证、数据目录、本地运行声明）
 *
 * 所有写操作走真实 PUT/POST/DELETE；各分区独立渲染，保存某一分区不会丢失其它分区未保存的输入。
 */
import * as api from '../api.js';
import * as store from '../store.js';
import * as theme from '../theme.js';
import {
  icon, esc, timeAgo, fmtDateTime, toast, errorText, confirmDialog, openModal, closeModal, copyWithToast,
  isModelConfigError, safeExternalUrl, DATA_DIR_LABEL, $$,
} from '../ui.js';

const TEXT_PRESET = { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash', proModel: 'deepseek-v4-pro' };
const IMAGE_PRESET = { baseUrl: 'https://api.siliconflow.cn/v1', model: 'Tongyi-MAI/Z-Image-Turbo', fallbackModel: 'Kwai-Kolors/Kolors' };
const EMBED_PRESET = { baseUrl: 'https://api.siliconflow.cn/v1', model: 'BAAI/bge-m3' };
const GITHUB_URL = 'https://github.com/Gen1us1337/DeepFin';

function fmtElapsed(ms) { return Number.isFinite(Number(ms)) ? `${Number(ms)} ms` : ''; }

function randomToken() {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function personaPreview(persona) {
  const name = String(persona?.name || '').trim() || '鱼';
  const ex = String(persona?.exampleTone || '').trim();
  return `<span class="tone-av">${esc(name.slice(0, 1))}</span><div class="mini-bubble">${esc(ex || '（在上方输入示例语气，会即时预览成气泡）')}</div>`;
}

export async function renderSettings(container, ctx) {
  let s = null; let appMeta = null; let version = '—'; let personas = [];
  let apiForm = null;
  let modelLists = { text: null, image: null };
  let apiTest = null; // {kind, ok, message, detail}
  let busy = { apiSave: false, apiTest: null, models: null, tone: {}, persona: false, autoSave: false, checkUpdate: false, token: false };
  let updateInfo = { loading: true, result: null, error: '', checking: false };
  let personaModalState = null;

  const setByPath = (obj, path, value) => {
    const ks = path.split('.'); let o = obj;
    for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    o[ks[ks.length - 1]] = value;
  };

  const syncApiForm = () => {
    const t = s.textModel || {}; const im = s.imageModel || {}; const em = s.embedding || {};
    apiForm = {
      text: { provider: t.provider === 'deepseek' ? 'deepseek' : 'custom', baseUrl: t.baseUrl || '', model: t.model || '', proModel: t.proModel || '', apiKey: '', clearKey: false },
      image: { provider: im.provider === 'siliconflow' ? 'siliconflow' : 'custom', baseUrl: im.baseUrl || '', model: im.model || '', fallbackModel: im.fallbackModel || '', apiKey: '', clearKey: false },
      embedding: { provider: ['siliconflow', 'custom', 'local'].includes(em.provider) ? em.provider : 'siliconflow', baseUrl: em.baseUrl || '', model: em.model || '', apiKey: '', clearKey: false },
      retrievalMode: s.retrieval?.mode || 'auto',
    };
    apiTest = null; modelLists = { text: null, image: null };
  };

  const applySettings = (next, { syncApi = false } = {}) => {
    s = next || s;
    if (syncApi) syncApiForm();
    if (s?.app) appMeta = s.app;
  };

  // ------------------------------------------------------------------ API 分区
  const keyHint = (sec, kind) => {
    const cfg = s[sec] || {};
    if (apiForm[kind].clearKey) return '保存后将清空已保存的 Key';
    if (cfg.apiKeyConfigured) return `已配置（${cfg.apiKeyMasked || '已隐藏'}）· 留空保持不变`;
    return '未配置 · 请输入 API Key';
  };
  const keyRow = (kind, label) => {
    const cfg = { text: s.textModel, image: s.imageModel, embedding: s.embedding }[kind] || {};
    const disabled = kind === 'embedding' && apiForm.embedding.provider === 'local';
    return `<div class="field">
      <label class="f-label" for="key_${kind}">API Key <span class="opt">${esc(keyHint({ text: 'textModel', image: 'imageModel', embedding: 'embedding' }[kind], kind))}</span></label>
      <div class="row gap-6 key-row">
        <input id="key_${kind}" class="input grow" type="password" autocomplete="new-password" spellcheck="false" data-api="${kind}.apiKey" value="${esc(apiForm[kind].apiKey)}" placeholder="${esc(keyHint({ text: 'textModel', image: 'imageModel', embedding: 'embedding' }[kind], kind))}" ${disabled ? 'disabled' : ''}>
        ${cfg.apiKeyConfigured && !apiForm[kind].clearKey ? `<button type="button" class="btn ghost sm" data-set-action="toggle-clear-key" data-kind="${kind}">清除 Key</button>` : ''}
        ${apiForm[kind].clearKey ? `<button type="button" class="btn ghost sm" data-set-action="toggle-clear-key" data-kind="${kind}">撤销清除</button>` : ''}
      </div>
      ${apiForm[kind].clearKey ? '<div class="field-note warn">保存后将清空已保存的 API Key（不会回显旧 Key）。</div>' : ''}
    </div>`;
  };
  const testResultHtml = (kind) => {
    if (!apiTest || apiTest.kind !== kind) return '';
    const cls = apiTest.ok ? 'ok' : 'bad';
    return `<div class="test-result ${cls}" role="status">${icon(apiTest.ok ? 'check' : 'info')}<span>${esc(apiTest.message)}</span></div>`;
  };
  const modelChips = (kind) => {
    const list = modelLists[kind];
    if (!list) return '';
    if (list.error) return `<div class="field-note warn">${icon('info')} ${esc(list.error)}</div>`;
    if (list.models.length === 0) return '<div class="field-note">接口返回了空的模型列表。</div>';
    return `<div class="model-chips"><span class="tiny muted">拉取到 ${list.models.length} 个模型（点击填入）：</span>${list.models.slice(0, 24).map((m) => `<button type="button" class="pick-chip sm" data-set-action="pick-model" data-kind="${kind}" data-model="${esc(m.id)}" title="${esc(m.id)}">${icon(kind === 'text' && apiForm.text.model === m.id || kind === 'image' && apiForm.image.model === m.id ? 'check' : 'plus')} ${esc(m.id)}</button>`).join('')}${list.models.length > 24 ? `<span class="tiny muted">等 ${list.models.length} 个</span>` : ''}</div>`;
  };
  const apiBusyBtns = (kind) => {
    const testing = busy.apiTest === kind;
    const loadingModels = busy.models === kind;
    return `<div class="row wrap gap-6 u-mt8">
      <button type="button" class="btn secondary sm" data-set-action="test-api" data-kind="${kind}" ${busy.apiSave || testing || loadingModels ? 'disabled' : ''}>${testing ? '<span class="spinner sm"></span> 测试中…' : `${icon('zap')} 测试连接`}</button>
      ${kind !== 'embedding' ? `<button type="button" class="btn ghost sm" data-set-action="list-models" data-kind="${kind}" ${busy.apiSave || testing || loadingModels ? 'disabled' : ''}>${loadingModels ? '<span class="spinner sm"></span> 拉取中…' : `${icon('list')} 拉取模型列表`}</button>` : '<span class="tiny muted self-center">测试会先保存当前表单，再验证连通性</span>'}
    </div>`;
  };

  const apiHtml = () => {
    if (!apiForm) return '';
    const t = apiForm.text; const im = apiForm.image; const em = apiForm.embedding;
    return `
      <div class="api-grid">
        <section class="card set-card api-card">
          <div class="set-head"><div><h3 class="set-title">${icon('pen')} 文本模型 <span class="tag accent">DeepSeek 官方</span></h3><p class="set-sub">小说分析、大纲与正文只走官方 DeepSeek（OpenAI 兼容 /chat/completions）。</p></div>${s.textModel?.apiKeyConfigured ? `<span class="tag ok">${icon('check')} 已配置 Key</span>` : '<span class="tag warn">未配置 Key</span>'}</div>
          <div class="field"><label class="f-label" for="textProvider">服务预设</label><select id="textProvider" class="input" data-api-provider="text"><option value="deepseek" ${t.provider === 'deepseek' ? 'selected' : ''}>DeepSeek 官方（推荐 · 默认）</option><option value="custom" ${t.provider === 'custom' ? 'selected' : ''}>自定义（OpenAI 兼容）</option></select></div>
          <div class="field"><label class="f-label" for="textBase">Base URL</label><input id="textBase" class="input" type="url" data-api="text.baseUrl" value="${esc(t.baseUrl)}" placeholder="https://api.deepseek.com/v1" spellcheck="false"></div>
          <div class="form-row">
            <div class="field"><label class="f-label" for="textModel">模型 <span class="opt">必填</span></label><input id="textModel" class="input" data-api="text.model" value="${esc(t.model)}" placeholder="deepseek-flash" spellcheck="false"></div>
            <div class="field"><label class="f-label" for="textPro">Pro 模型 <span class="opt">可选</span></label><input id="textPro" class="input" data-api="text.proModel" value="${esc(t.proModel)}" placeholder="deepseek-v4-pro" spellcheck="false"></div>
          </div>
          ${keyRow('text', '文本')}
          ${apiBusyBtns('text')}
          ${testResultHtml('text')}
          ${modelChips('text')}
        </section>
        <section class="card set-card api-card">
          <div class="set-head"><div><h3 class="set-title">${icon('image')} 画图模型 <span class="tag">硅基流动</span></h3><p class="set-sub">人物形象图走硅基流动（OpenAI 兼容 /images/generations）；测试连接只拉模型列表，不生成图片、不产生费用。</p></div>${s.imageModel?.apiKeyConfigured ? `<span class="tag ok">${icon('check')} 已配置 Key</span>` : '<span class="tag warn">未配置 Key</span>'}</div>
          <div class="field"><label class="f-label" for="imageProvider">服务预设</label><select id="imageProvider" class="input" data-api-provider="image"><option value="siliconflow" ${im.provider === 'siliconflow' ? 'selected' : ''}>硅基流动（默认）</option><option value="custom" ${im.provider === 'custom' ? 'selected' : ''}>自定义（OpenAI 兼容）</option></select></div>
          <div class="field"><label class="f-label" for="imageBase">Base URL</label><input id="imageBase" class="input" type="url" data-api="image.baseUrl" value="${esc(im.baseUrl)}" placeholder="https://api.siliconflow.cn/v1" spellcheck="false"></div>
          <div class="form-row">
            <div class="field"><label class="f-label" for="imageModelInput">模型</label><input id="imageModelInput" class="input" data-api="image.model" value="${esc(im.model)}" placeholder="Tongyi-MAI/Z-Image-Turbo" spellcheck="false"></div>
            <div class="field"><label class="f-label" for="imageFallback">备用模型 <span class="opt">可选</span></label><input id="imageFallback" class="input" data-api="image.fallbackModel" value="${esc(im.fallbackModel)}" placeholder="Kwai-Kolors/Kolors" spellcheck="false"></div>
          </div>
          ${keyRow('image', '画图')}
          ${apiBusyBtns('image')}
          ${testResultHtml('image')}
          ${modelChips('image')}
        </section>
      </div>
      <div class="settings-row2 u-mt12">
        <section class="card set-card api-card">
          <div class="set-head"><div><h3 class="set-title">${icon('globe')} Embedding 与检索</h3><p class="set-sub">例句库按相似度检索时使用；未配置或选「本地」时自动回退本地关键词（BM25），分析仍可完成。</p></div></div>
          <div class="field"><label class="f-label">检索方式 <span class="opt">retrieval.mode</span></label>
            <div class="seg" role="tablist" aria-label="检索方式">
              ${[['auto', '自动 auto', '有可用向量时混合，否则回退本地'], ['local', '本地 local', '只用本地关键词 BM25'], ['vector', '向量 vector', '必须使用 Embedding（无向量会报错）']].map(([k, label, hint]) => `<button type="button" role="tab" aria-selected="${apiForm.retrievalMode === k}" class="${apiForm.retrievalMode === k ? 'active' : ''}" data-set-action="retrieval-mode" data-value="${k}" title="${esc(hint)}">${label}</button>`).join('')}
            </div>
            <div class="field-note">当前：${{ auto: '自动（推荐）— 已配置 Embedding 且有例句向量时走混合检索，否则本地关键词', local: '本地关键词 — 不调用任何 Embedding 接口，离线可用', vector: '向量检索 — 需要配置 Embedding 并为例句生成向量' }[apiForm.retrievalMode]}</div>
          </div>
          <div class="field"><label class="f-label" for="embedProvider">Embedding 预设</label><select id="embedProvider" class="input" data-api-provider="embedding"><option value="siliconflow" ${em.provider === 'siliconflow' ? 'selected' : ''}>硅基流动（BAAI/bge-m3）</option><option value="custom" ${em.provider === 'custom' ? 'selected' : ''}>自定义（OpenAI 兼容 /embeddings）</option><option value="local" ${em.provider === 'local' ? 'selected' : ''}>本地关键词（不使用 Embedding）</option></select></div>
          <div class="form-row">
            <div class="field"><label class="f-label" for="embedBase">Base URL</label><input id="embedBase" class="input" type="url" data-api="embedding.baseUrl" value="${esc(em.baseUrl)}" placeholder="https://api.siliconflow.cn/v1" ${em.provider === 'local' ? 'disabled' : ''} spellcheck="false"></div>
            <div class="field"><label class="f-label" for="embedModel">模型</label><input id="embedModel" class="input" data-api="embedding.model" value="${esc(em.model)}" placeholder="BAAI/bge-m3" ${em.provider === 'local' ? 'disabled' : ''} spellcheck="false"></div>
          </div>
          ${keyRow('embedding', '向量')}
          ${em.provider === 'local' ? '<div class="field-note">当前使用本地关键词检索：无需填写 Base URL / 模型 / Key，也不调用任何外部接口。</div>' : ''}
          <div class="row wrap gap-6 u-mt8">
            <button type="button" class="btn secondary sm" data-set-action="test-api" data-kind="embedding" ${busy.apiSave || busy.apiTest === 'embedding' ? 'disabled' : ''}>${busy.apiTest === 'embedding' ? '<span class="spinner sm"></span> 测试中…' : `${icon('zap')} 测试连接`}</button>
            <span class="tiny muted self-center">测试会先保存当前表单，再实际请求一次 /embeddings</span>
          </div>
          ${testResultHtml('embedding')}
        </section>
        <section class="card set-card">
          <div class="set-head"><div><h3 class="set-title">${icon('shield')} 密钥与保存说明</h3></div></div>
          <ul class="tips-list">
            <li>点击下方 <b>保存模型与检索设置</b> 才会写入本机 <code>data/settings.json</code>（或桌面版数据目录）；「测试连接」会先保存当前表单再测试。</li>
            <li>API Key 只写不读：保存后仅显示「已配置」与掩码（如 <code>sk-…abcd</code>），绝不回显明文；留空表示保持已保存的 Key 不变。</li>
            <li>切换到别的预设或清空 Key 时，请确认后再保存；清空后相关功能会返回「未配置」并给出引导。</li>
            <li>本工具的文本只走官方 DeepSeek，画图只走硅基流动；填写其它地址前请确认你了解数据将发往哪里。</li>
            <li>修改 Embedding 模型后，旧例句向量会被忽略（auto 回退本地 / vector 报无向量），可在「我的口味」或参考书页重建向量。</li>
          </ul>
          ${apiTest && !['text', 'image', 'embedding'].includes(apiTest.kind) ? '' : ''}
          <div class="row wrap gap-8 u-mt12">
            <button type="button" class="btn primary" data-set-action="save-api" ${busy.apiSave ? 'disabled' : ''}>${busy.apiSave ? '<span class="spinner sm"></span> 正在保存…' : `${icon('check')} 保存模型与检索设置`}</button>
          </div>
        </section>
      </div>`;
  };

  // ------------------------------------------------------------------ 人设与口吻
  const personaRowHtml = (p) => `<div class="persona-row">
    <span class="tone-av">${esc(String(p.name || '鱼').slice(0, 1))}</span>
    <div class="grow"><div class="row gap-6 wrap"><b>${esc(p.name)}</b>${p.builtin ? '<span class="tag">内置 · 不可编辑/删除</span>' : ''}</div><div class="persona-desc">${esc(p.voiceDescription || '')}</div><div class="persona-ex">示例：“${esc(p.exampleTone || '')}”</div></div>
    ${p.builtin ? '' : `<div class="row gap-6"><button type="button" class="icon-btn sm" data-set-action="edit-persona" data-id="${esc(p.id)}" title="编辑人设" aria-label="编辑人设 ${esc(p.name)}">${icon('edit')}</button><button type="button" class="icon-btn sm" data-set-action="delete-persona" data-id="${esc(p.id)}" title="删除人设" aria-label="删除人设 ${esc(p.name)}">${icon('trash')}</button></div>`}
  </div>`;

  const toneRowHtml = (key, title, desc) => {
    const cfg = s[key] || { enabled: false, personaId: 'default' };
    const pid = personas.some((p) => p.id === cfg.personaId) ? cfg.personaId : 'default';
    const sel = personas.find((p) => p.id === pid) || personas[0];
    const isBusy = Boolean(busy.tone[key]);
    return `<div class="tone-row">
      <div class="row between top gap-10"><div><div class="tone-title">${title}</div><div class="tone-sub">${desc}</div></div>
        <button type="button" class="switch ${cfg.enabled ? 'on' : ''}" role="switch" aria-checked="${cfg.enabled}" aria-label="${title}开关" data-set-action="toggle-tone" data-key="${key}" ${isBusy ? 'disabled' : ''}></button>
      </div>
      <div class="field u-mt8"><label class="f-label" for="tone_${key}">使用人设</label>
        <select id="tone_${key}" class="input" data-set-action="change-tone-persona" data-key="${key}" ${isBusy || !cfg.enabled ? 'disabled' : ''}>
          ${personas.map((p) => `<option value="${esc(p.id)}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}${p.builtin ? '（内置）' : ''}</option>`).join('')}
        </select>
      </div>
      ${sel ? `<div class="persona-preview"><span class="persona-preview-label">口吻示例</span><div class="persona-preview-inner">${personaPreview(sel)}</div></div>` : ''}
      <div class="field-note">${cfg.enabled ? `开启时：${key === 'report' ? '口味分析报告/全局画像的说明文字' : '创作对话的回复文字'}会用「${esc(sel?.name || '')}」口吻重写；` : '当前关闭，保持默认编辑口吻；'}${key === 'report' ? '结构化数据、引文与原始文字不变。' : '章节草稿与正文永远不会经过口吻包装。'}只换口吻，不改数据与正文。</div>
    </div>`;
  };

  const personasHtml = () => `<section class="card set-card" id="sec-personas">
    <div class="set-head"><div><h3 class="set-title">${icon('users')} 人设</h3><p class="set-sub">自定义 AI 的说话方式，可被右侧两个口吻开关选用；内置「默认编辑」不可修改或删除。</p></div><button type="button" class="btn soft sm" data-set-action="new-persona">${icon('plus')} 新增人设</button></div>
    <div class="persona-list">${personas.map(personaRowHtml).join('')}</div>
  </section>`;
  const tonesHtml = () => `<section class="card set-card" id="sec-tone">
    <div class="set-head"><div><h3 class="set-title">${icon('sparkles')} 口吻开关</h3><p class="set-sub">两个开关彼此独立；关闭时回到「默认编辑」口吻，开启但所配人设不存在时也会自动回落到默认编辑。</p></div></div>
    <div class="tone-list">${toneRowHtml('personaReport', '口味分析报告口吻', '影响单书「总体画像」的一行与「我的口味」全局一句话。')}${toneRowHtml('personaChat', '创作对话口吻', '影响创作对话里的 AI 回复（后续创作台使用）。')}</div>
  </section>`;

  const openPersonaModal = (personaId = null) => {
    const editing = personas.find((p) => p.id === personaId) || null;
    const d = editing ? { name: editing.name, voiceDescription: editing.voiceDescription, exampleTone: editing.exampleTone } : { name: '', voiceDescription: '', exampleTone: '' };
    let modalEl = null; let saving = false; let err = '';
    const bodyHtml = () => `
      <div class="modal-head"><div><h2 class="modal-title">${editing ? '编辑人设' : '新增人设'}</h2><p class="modal-sub">人设只影响 AI 的说话口吻，不会改变分析结果、结构化数据与小说正文。</p></div><button type="button" class="icon-btn" data-pm-action="cancel" aria-label="关闭" ${saving ? 'disabled' : ''}>${icon('x')}</button></div>
      <div class="modal-body">
        ${err ? `<div class="import-error" role="alert">${icon('info')}<div><b>无法保存人设</b><div>${esc(err)}</div></div></div>` : ''}
        <div class="field"><label class="f-label" for="pmName">人设名 <span class="opt">必填 · 最多 40 字</span></label><input id="pmName" class="input" data-pm-field="name" value="${esc(d.name)}" placeholder="例如：娇羞女仆大肥鱼" maxlength="40" autocomplete="off"></div>
        <div class="field"><label class="f-label" for="pmDesc">口吻描述 <span class="opt">必填 · 最多 500 字</span></label><textarea id="pmDesc" class="input" rows="2" data-pm-field="voiceDescription" maxlength="500" placeholder="用一两句话描述说话方式、称呼和习惯。">${esc(d.voiceDescription)}</textarea></div>
        <div class="field"><label class="f-label" for="pmExample">示例语气 <span class="opt">必填 · 最多 300 字</span></label><textarea id="pmExample" class="input" rows="3" data-pm-field="exampleTone" maxlength="300" placeholder="写一句最能代表这个口吻的话，会即时预览成气泡。">${esc(d.exampleTone)}</textarea></div>
        <div class="field"><label class="f-label">示例语气预览</label><div class="persona-preview" id="pmPreview">${personaPreview(d)}</div></div>
      </div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-pm-action="cancel" ${saving ? 'disabled' : ''}>取消</button><button type="button" class="btn primary" data-pm-action="save" ${saving ? 'disabled' : ''}>${saving ? '<span class="spinner sm"></span> 保存中…' : `${icon('check')} 保存人设`}</button></div>`;
    const paintModal = () => { if (modalEl) modalEl.innerHTML = bodyHtml(); };
    const updatePreview = () => { const el = modalEl?.querySelector('#pmPreview'); if (el) el.innerHTML = personaPreview(d); };
    const save = async () => {
      if (saving) return;
      err = '';
      if (!d.name.trim()) { err = '请填写人设名。'; paintModal(); modalEl?.querySelector('#pmName')?.focus(); return; }
      if (!d.voiceDescription.trim()) { err = '请填写口吻描述。'; paintModal(); modalEl?.querySelector('#pmDesc')?.focus(); return; }
      if (!d.exampleTone.trim()) { err = '请填写示例语气。'; paintModal(); modalEl?.querySelector('#pmExample')?.focus(); return; }
      saving = true; paintModal();
      try {
        const payload = { name: d.name.trim(), voiceDescription: d.voiceDescription.trim(), exampleTone: d.exampleTone.trim() };
        if (editing) await api.put(`/personas/${encodeURIComponent(editing.id)}`, payload);
        else await api.post('/personas', payload);
        saving = false; closeModal();
        store.invalidate('personas');
        await refreshPersonasAndSettings();
        toast(editing ? '人设已更新' : '人设已新增', 'success');
      } catch (e) {
        saving = false; err = errorText(e); paintModal();
      }
    };
    openModal({
      className: 'modal-md', ariaLabel: editing ? '编辑人设' : '新增人设', html: bodyHtml(),
      onMount(el) {
        modalEl = el;
        el.addEventListener('input', (ev) => {
          const t = ev.target.closest('[data-pm-field]');
          if (!t) return;
          d[t.dataset.pmField] = t.value;
          updatePreview();
        });
        el.addEventListener('click', async (ev) => {
          const btn = ev.target.closest('[data-pm-action]');
          if (!btn) return;
          if (btn.dataset.pmAction === 'cancel') { if (!saving) closeModal(); }
          else if (btn.dataset.pmAction === 'save') save();
        });
      },
      onClose() { modalEl = null; },
    });
  };

  const refreshPersonasAndSettings = async () => {
    const [pList, settingsData] = await Promise.all([store.loadPersonas(true), api.get('/settings')]);
    personas = pList;
    applySettings(settingsData.settings);
    renderPersonasBox();
    renderTonesBox();
  };

  // ------------------------------------------------------------------ 外观 / 自动更新
  const appearanceHtml = () => {
    const cur = theme.currentTheme();
    return `<section class="card set-card" id="sec-appearance">
      <div class="set-head"><div><h3 class="set-title">${icon('sun')} 外观</h3><p class="set-sub">同一份界面，一键切换亮色与暗色；立即生效并记在这台电脑上，也可随时用左下角开关切换。</p></div></div>
      <div class="appearance-grid">
        <button type="button" class="theme-card ${cur === 'light' ? 'active' : ''}" data-set-action="set-theme" data-value="light" aria-pressed="${cur === 'light'}"><span class="theme-swatch"><i></i><b></b><i></i></span><span><span class="theme-name">亮色 · 清透冷白</span><span class="theme-sub">E 方案 · 青蓝点睛 #10A7C4</span></span></button>
        <button type="button" class="theme-card ${cur === 'dark' ? 'active' : ''}" data-set-action="set-theme" data-value="dark" aria-pressed="${cur === 'dark'}"><span class="theme-swatch dark"><i></i><b></b><i></i></span><span><span class="theme-name">暗色 · 现代深色</span><span class="theme-sub">F 方案 · 亮绿点睛 #8BE04C</span></span></button>
      </div>
      <div class="set-hint">默认亮色；支持用 <code>?theme=light</code> / <code>?theme=dark</code> 直接打开指定主题。主题保存在本机浏览器 localStorage（deepfin.theme）。</div>
    </section>`;
  };

  const updateResultHtml = () => {
    if (updateInfo.loading) return `<div class="loading-inline"><span class="spinner sm"></span> 正在读取上次检查结果…</div>`;
    if (updateInfo.error) return `<div class="update-box bad"><div class="update-title">${icon('info')} 检查更新失败</div><div class="update-sub">${esc(updateInfo.error)}</div></div>`;
    const r = updateInfo.result;
    if (!r) return '<div class="update-box"><div class="update-title">尚未检查过</div></div>';
    const at = r.checkedAt ? `检查于 ${esc(fmtDateTime(r.checkedAt))}（${esc(timeAgo(r.checkedAt))}）` : '';
    if (r.status === 'ok' && r.hasUpdate) {
      const url = safeExternalUrl(r.releaseUrl);
      const notes = String(r.releaseNotes || '').trim();
      return `<div class="update-box has-update">
        <div class="update-title">${icon('sparkles')} 发现新版本 v${esc(r.latestVersion)} <span class="tag accent">当前 v${esc(r.currentVersion)}</span></div>
        <div class="update-sub">${esc(r.releaseName || '')}${r.publishedAt ? ` · 发布于 ${esc(fmtDateTime(r.publishedAt))}` : ''} · ${at}</div>
        ${notes ? `<pre class="release-notes" tabindex="0">${esc(notes.slice(0, 4000))}${notes.length > 4000 ? '\n…（更新说明已截断）' : ''}</pre>` : ''}
        <div class="row wrap gap-8 u-mt8">${url ? `<a class="btn primary sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('link')} 查看发布页与下载</a>` : ''}<span class="tiny muted self-center">只检查不下载、不自动覆盖；请按发布页说明备份数据后手动更新。</span></div>
      </div>`;
    }
    const map = {
      ok: { t: `已是最新版本 v${r.currentVersion}`, s: `${r.releaseName ? `${r.releaseName} · ` : ''}${at}`, cls: 'ok' },
      no_release: { t: '暂无发布版本', s: `仓库或 Release 尚不存在（GitHub 404），不影响本机使用；${at}`, cls: '' },
      offline: { t: '离线或超时，暂时无法检查更新', s: `${r.error || '无法连接更新服务'}；${at}`, cls: 'bad' },
      error: { t: '检查更新失败', s: `${r.error || '更新服务返回异常'}；${at}`, cls: 'bad' },
      disabled: { t: '自动更新检查已关闭', s: '当前只用手动检查；可打开上方开关开启自动检查。', cls: '' },
      never: { t: '尚未检查过', s: '', cls: '' },
    };
    const m = map[r.status] || { t: '未知状态', s: String(r.error || ''), cls: '' };
    return `<div class="update-box ${m.cls}"><div class="update-title">${icon(m.cls === 'bad' ? 'info' : m.cls === 'ok' ? 'check' : 'clock')} ${esc(m.t)}</div>${m.s ? `<div class="update-sub">${esc(m.s)}</div>` : ''}</div>`;
  };

  const updateBoxHtml = () => `<section class="card set-card" id="sec-update">
    <div class="set-head"><div><h3 class="set-title">${icon('refresh')} 自动更新</h3><p class="set-sub">启动时非阻塞检查一次，此后每 24 小时检查一次 GitHub Release；只检查，不下载、不覆盖。</p></div><span class="tag">${esc(version)}</span></div>
    <div class="row between gap-10 update-switch-row">
      <div><b>启动时自动检查更新</b><div class="tiny muted">关闭后不联网检查；仍可随时点击「立即检查」。请求只发往 GitHub 的 Release 地址，无遥测。</div></div>
      <button type="button" class="switch ${s.autoUpdateCheck ? 'on' : ''}" role="switch" aria-checked="${s.autoUpdateCheck}" aria-label="自动更新检查开关" data-set-action="toggle-auto-update" ${busy.autoSave ? 'disabled' : ''}></button>
    </div>
    <div class="row wrap gap-8 u-mt8"><button type="button" class="btn secondary sm" data-set-action="check-update" ${busy.checkUpdate ? 'disabled' : ''}>${busy.checkUpdate ? '<span class="spinner sm"></span> 正在检查…' : `${icon('refresh')} 立即检查`}</button><span class="tiny muted self-center">当前版本 v${esc(version)} · 检查地址由官方 GitHub Release 提供</span></div>
    <div id="updateResult" class="u-mt8">${updateResultHtml()}</div>
  </section>`;

  // ------------------------------------------------------------------ 应用间通信
  const baseUrl = () => `${window.location.origin}/api/v1`;
  const tokenConfigured = () => Boolean(s.apiToken?.tokenConfigured);
  const connectHtml = () => {
    const a = s.apiToken || {};
    const stored = api.getToken();
    const hasStored = Boolean(stored);
    const tbusy = busy.token;
    return `<section class="card set-card" id="connectCard">
      <div class="set-head"><div><h3 class="set-title">${icon('link')} 应用间通信</h3><p class="set-sub">本机其它程序（脚本、编辑器插件、自动化工具）可通过本地 REST API 与知鱼通信；默认只监听 127.0.0.1，未启用令牌时同机即可访问。</p></div><span class="tag ${a.enabled ? 'ok' : ''}">${a.enabled ? `${icon('shield')} API Token 已启用` : '未启用 API Token'}</span></div>
      <div class="connect-grid">
        <div>
          <div class="f-label">本地 API 基地址</div>
          <div class="copy-row"><code class="copy-code" id="apiBaseUrl">${esc(baseUrl())}</code><button type="button" class="icon-btn sm" data-set-action="copy" data-copy="${esc(baseUrl())}" title="复制基地址" aria-label="复制 API 基地址">${icon('copy')}</button></div>
          <div class="f-label u-mt12">API Token</div>
          <div class="token-status">
            <span class="tag ${tokenConfigured() ? 'ok' : 'warn'}">${tokenConfigured() ? `${icon('check')} 服务器已配置${a.tokenMasked ? `（${esc(a.tokenMasked)}）` : ''}` : '服务器尚未配置令牌'}</span>
            <span class="tag ${hasStored ? 'ok' : (tokenConfigured() ? 'warn' : '')}">${hasStored ? `${icon('check')} 当前浏览器已保存令牌` : '当前浏览器未保存令牌'}</span>
          </div>
          ${hasStored ? `<div class="copy-row u-mt8"><code class="copy-code token-code" id="tokenShown">${esc(stored)}</code><button type="button" class="icon-btn sm" data-set-action="copy" data-copy="${esc(stored)}" title="复制 Token" aria-label="复制 Token">${icon('copy')}</button></div><div class="field-note">Token 仅保存在本机浏览器（localStorage: deepfin.apiToken）；服务端只返回掩码。请只在可信的本机程序中使用，不要提交到 git 或发给他人。</div>` : (tokenConfigured() ? `<div class="field"><label class="f-label" for="tokenPaste">已持有 Token？粘贴到本浏览器以继续访问</label><div class="row gap-6"><input id="tokenPaste" class="input grow" type="password" autocomplete="off" placeholder="粘贴已有 API Token（至少 8 位）" spellcheck="false"><button type="button" class="btn secondary sm" data-set-action="store-token" ${tbusy ? 'disabled' : ''}>保存并验证</button></div><div class="field-note warn">服务器已配置令牌，但当前浏览器没有保存它；在保存令牌前，本页面的后续请求会返回 401。若已找不到旧令牌，可点击下方「重置令牌」生成新的。</div></div>` : '')}
          <div class="row wrap gap-8 u-mt12">
            ${!tokenConfigured() ? `<button type="button" class="btn primary sm" data-set-action="generate-token" ${tbusy ? 'disabled' : ''}>${icon('shield')} 生成并启用令牌</button>` : `<button type="button" class="btn primary sm" data-set-action="reset-token" ${tbusy ? 'disabled' : ''}>${icon('refresh')} 重置令牌</button>${a.enabled ? `<button type="button" class="btn secondary sm" data-set-action="toggle-token" data-enable="false" ${tbusy ? 'disabled' : ''}>停用令牌</button>` : `<button type="button" class="btn secondary sm" data-set-action="toggle-token" data-enable="true" ${tbusy || !hasStored ? 'disabled' : ''} title="${!hasStored ? '请先让当前浏览器保存令牌，避免启用后把本页面锁在外面' : ''}">${icon('shield')} 启用令牌</button>`}`}
            ${hasStored ? `<button type="button" class="btn secondary sm" data-set-action="copy" data-copy="${esc(stored)}">${icon('copy')} 复制令牌</button>` : ''}
          </div>
        </div>
        <div>
          <div class="f-label">调用方式</div>
          <ul class="tips-list">
            <li><b>未启用令牌</b>：同机程序直接访问 <code>${esc(baseUrl())}</code>；只监听 127.0.0.1，不暴露到局域网。</li>
            <li><b>启用令牌后</b>：普通请求加 <code>Authorization: Bearer &lt;token&gt;</code>；SSE 与受控媒体（图片）可用 <code>?token=&lt;token&gt;</code>（EventSource / &lt;img&gt; 不能设置请求头）。</li>
            <li><b>本界面自身</b>：生成/重置令牌后会自动把令牌保存到本机浏览器并在后续请求、SSE、图片 URL 中自动携带；刷新后仍有效。若换了浏览器或清空站点数据，用上方「粘贴已有 Token」或重置令牌恢复。</li>
            <li><b>生成/重置</b>：旧令牌立即失效；令牌至少 8 位（本页生成 32 位随机十六进制）。</li>
            <li>鉴权开启后 <code>/api/v1/health</code> 保持公开；其余接口（含 <code>/api/v1/settings</code>）都需要令牌。完整端点见项目文档 <code>docs/API.md</code>。</li>
          </ul>
          <pre class="code-sample" tabindex="0">curl -s "${esc(baseUrl())}/projects" \\
  -H "Authorization: Bearer &lt;token&gt;"

# SSE / 图片：?token=&lt;token&gt;
${esc(baseUrl())}/events?token=&lt;token&gt;
${esc(baseUrl())}/projects/&lt;id&gt;/media/&lt;file&gt;.png?token=&lt;token&gt;</pre>
        </div>
      </div>
    </section>`;
  };

  const aboutHtml = () => `<section class="card set-card" id="aboutCard">
    <div class="set-head"><div><h3 class="set-title">${icon('info')} 关于</h3><p class="set-sub">知鱼 DeepFin · 本地优先的 AI 小说创作工作台</p></div><span class="tag">v${esc(version)}</span></div>
    <div class="about-list">
      <div class="about-row">${icon('folder')}<span class="k">本地数据</span><span class="v">${esc(DATA_DIR_LABEL)}<br><span class="tiny muted">Windows 桌面版：安装版 %APPDATA%\\DeepFin\\data，便携版 &lt;exe 所在目录&gt;\\data；浏览器/开发模式：项目根 data/（已 gitignore）。所有数据只保存在本机。</span></span></div>
      <div class="about-row">${icon('link')}<span class="k">GitHub</span><span class="v"><a href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">github.com/Gen1us1337/DeepFin ${icon('link')}</a></span></div>
      <div class="about-row">${icon('shield')}<span class="k">许可证</span><span class="v">PolyForm Noncommercial 1.0.0</span></div>
      <div class="about-row">${icon('globe')}<span class="k">运行方式</span><span class="v">本地运行 · 只监听 127.0.0.1 · 无遥测 · 无需登录；数据、密钥与作品只保存在这台电脑上。</span></div>
    </div>
  </section>`;

  // ------------------------------------------------------------------ paint 子分区
  const $box = (id) => container.querySelector(id);
  const renderApiBox = () => { const el = $box('#apiBox'); if (el) el.innerHTML = apiHtml(); };
  const renderPersonasBox = () => { const el = $box('#personasBox'); if (el) el.innerHTML = personasHtml(); };
  const renderTonesBox = () => { const el = $box('#toneBox'); if (el) el.innerHTML = tonesHtml(); };
  const renderAppearBox = () => { const el = $box('#appearBox'); if (el) el.innerHTML = appearanceHtml(); };
  const renderUpdateBox = () => { const el = $box('#updateBox'); if (el) el.innerHTML = updateBoxHtml(); };
  const renderConnectBox = () => { const el = $box('#connectBox'); if (el) el.innerHTML = connectHtml(); };
  const renderAboutBox = () => { const el = $box('#aboutBox'); if (el) el.innerHTML = aboutHtml(); };

  const loadUpdateCache = async () => {
    updateInfo.loading = true; updateInfo.error = '';
    try {
      const r = await api.get('/update/check?force=0');
      updateInfo.result = r;
    } catch (err) {
      updateInfo.error = errorText(err);
    }
    updateInfo.loading = false;
    if (ctx.isActive()) { const el = container.querySelector('#updateResult'); if (el) el.innerHTML = updateResultHtml(); }
  };

  // ------------------------------------------------------------------ API 表单动作
  const apiKeyValue = (k) => (k.clearKey ? '' : (k.apiKey ? k.apiKey : '__KEEP__'));
  const validateApiForm = () => {
    const t = apiForm.text; const im = apiForm.image; const em = apiForm.embedding;
    for (const [label, v, field] of [['文本模型 Base URL', t.baseUrl, 'textModel.baseUrl'], ['文本模型名', t.model, 'textModel.model'], ['画图模型 Base URL', im.baseUrl, 'imageModel.baseUrl'], ['画图模型名', im.model, 'imageModel.model']]) {
      if (!String(v || '').trim()) return { msg: `${label} 不能为空。`, field };
    }
    if (em.provider !== 'local') {
      if (!String(em.baseUrl || '').trim()) return { msg: 'Embedding Base URL 不能为空。' };
      if (!String(em.model || '').trim()) return { msg: 'Embedding 模型名不能为空。' };
    }
    if (!['auto', 'local', 'vector'].includes(apiForm.retrievalMode)) return { msg: '检索方式无效。' };
    return null;
  };
  const buildApiPayload = () => {
    const t = apiForm.text; const im = apiForm.image; const em = apiForm.embedding;
    return {
      textModel: { provider: t.provider, baseUrl: t.baseUrl.trim(), model: t.model.trim(), proModel: t.proModel.trim(), apiKey: apiKeyValue(t) },
      imageModel: { provider: im.provider, baseUrl: im.baseUrl.trim(), model: im.model.trim(), fallbackModel: im.fallbackModel.trim(), apiKey: apiKeyValue(im) },
      embedding: { provider: em.provider, baseUrl: em.baseUrl.trim(), model: em.model.trim(), apiKey: apiKeyValue(em) },
      retrieval: { mode: apiForm.retrievalMode },
    };
  };
  const doSaveApi = async (silent = false) => {
    if (busy.apiSave) return false;
    const bad = validateApiForm();
    if (bad) { toast(bad.msg, 'warn'); if (!silent) { apiTest = { kind: 'form', ok: false, message: bad.msg }; renderApiBox(); } return false; }
    busy.apiSave = true; renderApiBox();
    try {
      const data = await api.put('/settings', buildApiPayload());
      applySettings(data.settings, { syncApi: true });
      busy.apiSave = false;
      if (!silent) toast('模型与检索设置已保存（密钥只显示掩码）', 'success');
      renderApiBox();
      return true;
    } catch (err) {
      busy.apiSave = false;
      const msg = errorText(err);
      apiTest = { kind: 'form', ok: false, message: msg };
      renderApiBox();
      toast(msg, 'error');
      return false;
    }
  };
  const runTest = async (kind) => {
    if (busy.apiTest || busy.apiSave) return;
    busy.apiTest = kind; apiTest = null; renderApiBox();
    const okSave = await doSaveApi(true);
    if (!okSave) { busy.apiTest = null; renderApiBox(); return; }
    if (kind === 'embedding' && apiForm.embedding.provider === 'local') {
      apiTest = { kind, ok: true, message: '当前使用本地关键词检索（BM25），无需连接 Embedding 服务。' };
      busy.apiTest = null; renderApiBox(); return;
    }
    try {
      const data = await api.post('/models/test', { kind });
      if (data?.ok === false) {
        apiTest = { kind, ok: false, message: data.message || '连接失败：上游未通过测试' };
      } else {
        const bits = [data?.model ? `模型 ${data.model}` : '', data?.dimensions ? `${data.dimensions} 维` : '', Number.isFinite(Number(data?.latencyMs)) ? `延迟 ${fmtElapsed(data.latencyMs)}` : '', kind === 'image' && data?.checked === 'models' ? '只验证了模型列表，未生成图片' : ''].filter(Boolean);
        apiTest = { kind, ok: true, message: `${kind === 'text' ? '文本模型' : kind === 'image' ? '画图模型' : 'Embedding'}连接成功${bits.length ? '：' + bits.join(' · ') : ''}` };
      }
    } catch (err) {
      apiTest = { kind, ok: false, message: errorText(err) };
    }
    busy.apiTest = null; renderApiBox();
  };
  const fetchModels = async (kind) => {
    if (busy.models || busy.apiSave || busy.apiTest) return;
    if (!apiForm || (kind === 'text' && !(s.textModel?.apiKeyConfigured || apiForm.text.apiKey)) || (kind === 'image' && !(s.imageModel?.apiKeyConfigured || apiForm.image.apiKey))) {
      modelLists[kind] = { error: '请先填写并保存 API Key，再拉取模型列表。', models: [] }; renderApiBox(); return;
    }
    busy.models = kind; renderApiBox();
    try {
      if (!(apiForm[kind].apiKey === '' && !apiForm[kind].clearKey)) {
        // 表单里有未保存的 Key 或字段变化：先保存再拉取
        busy.models = null; const okSave = await doSaveApi(true); if (!okSave) { renderApiBox(); return; } busy.models = kind; renderApiBox();
      }
      const data = await api.get(`/models?kind=${kind}`);
      modelLists[kind] = { models: Array.isArray(data?.models) ? data.models : [] };
    } catch (err) {
      modelLists[kind] = { error: errorText(err), models: [] };
    }
    busy.models = null; renderApiBox();
  };

  // ------------------------------------------------------------------ 人设/口吻动作
  const onToneToggle = async (key) => {
    if (busy.tone[key]) return;
    const cur = Boolean(s[key]?.enabled);
    busy.tone[key] = true; renderTonesBox();
    try {
      const data = await api.put('/settings', { [key]: { enabled: !cur } });
      applySettings(data.settings);
      toast(!cur ? `已开启${key === 'personaReport' ? '口味分析报告口吻' : '创作对话口吻'}` : '已关闭，回到默认编辑口吻', 'success');
    } catch (err) { toast(errorText(err), 'error'); }
    busy.tone[key] = false; renderTonesBox();
  };
  const onTonePersona = async (key, personaId) => {
    if (busy.tone[key]) return;
    busy.tone[key] = true; renderTonesBox();
    try {
      const data = await api.put('/settings', { [key]: { personaId } });
      applySettings(data.settings);
      toast('口吻人设已更新；只换说话口吻，不改数据与正文', 'success');
    } catch (err) { toast(errorText(err), 'error'); }
    busy.tone[key] = false; renderTonesBox();
  };
  const removePersona = async (id) => {
    const p = personas.find((x) => x.id === id);
    const ok = await confirmDialog({ title: '删除这个人设？', text: `将删除人设「${p?.name || id}」。正在使用它的口吻开关会自动回退到内置「默认编辑」；历史分析结果与小说正文不受影响。`, confirmText: '删除', danger: true });
    if (!ok) return;
    busy.persona = true;
    try {
      const data = await api.del(`/personas/${encodeURIComponent(id)}`);
      store.invalidate('personas');
      await refreshPersonasAndSettings();
      const fb = data?.fallbackApplied || [];
      if (fb.length) toast(`人设已删除；${fb.map((k) => (k === 'personaReport' ? '报告口吻' : '对话口吻')).join('、')}已回退到默认编辑`, 'info');
      else toast('人设已删除', 'success');
    } catch (err) { toast(errorText(err), 'error'); }
    busy.persona = false;
  };

  // ------------------------------------------------------------------ 更新/令牌动作
  const toggleAutoUpdate = async () => {
    if (busy.autoSave) return;
    busy.autoSave = true; renderUpdateBox();
    try {
      const data = await api.put('/settings', { autoUpdateCheck: !s.autoUpdateCheck });
      applySettings(data.settings);
      updateInfo.result = { ...(updateInfo.result || {}), status: s.autoUpdateCheck ? (updateInfo.result?.status === 'disabled' ? 'never' : updateInfo.result?.status || 'never') : 'disabled' };
      toast(s.autoUpdateCheck ? '已开启自动更新检查（启动时 + 每 24 小时）' : '已关闭自动更新检查；仍可手动立即检查', 'success');
    } catch (err) { toast(errorText(err), 'error'); }
    busy.autoSave = false; renderUpdateBox();
  };
  const checkUpdateNow = async () => {
    if (busy.checkUpdate) return;
    busy.checkUpdate = true; updateInfo.error = ''; renderUpdateBox();
    try {
      const r = await api.get('/update/check?force=1');
      updateInfo.result = r; updateInfo.error = '';
      if (r.status === 'ok' && r.hasUpdate) toast(`发现新版本 v${r.latestVersion}`, 'success');
      else if (r.status === 'ok') toast('已是最新版本', 'success');
      else if (r.status === 'offline') toast('离线或超时，无法检查更新', 'warn');
      else if (r.status === 'no_release') toast('暂无发布版本（仓库或 Release 尚不存在）', 'info');
      else if (r.status === 'error') toast(`检查更新失败：${r.error || ''}`, 'error');
    } catch (err) {
      updateInfo.error = errorText(err);
      toast(updateInfo.error, 'error');
    }
    busy.checkUpdate = false; renderUpdateBox();
  };
  const generateToken = async (isReset = false) => {
    if (busy.token) return;
    if (isReset) {
      const ok = await confirmDialog({ title: '重置 API Token？', text: '旧 Token 会立即失效：其它正在使用旧 Token 的本机应用需要更新；本浏览器会自动保存新 Token，不受影响。', confirmText: '重置令牌', danger: true });
      if (!ok) return;
    }
    busy.token = true; renderConnectBox();
    const token = randomToken();
    try {
      const data = await api.put('/settings', { apiToken: { token, enabled: true } });
      api.setToken(token);
      applySettings(data.settings);
      toast(isReset ? 'API Token 已重置并启用；旧令牌已失效' : 'API Token 已生成并启用；本浏览器已自动保存', 'success');
    } catch (err) {
      toast(errorText(err), 'error');
    }
    busy.token = false; renderConnectBox();
  };
  const toggleTokenEnabled = async (enable) => {
    if (busy.token) return;
    if (enable && !api.getToken()) { toast('请先让当前浏览器保存这个 Token（生成/重置，或粘贴已有 Token），否则启用后本页面会被锁在外面。', 'warn'); return; }
    busy.token = true; renderConnectBox();
    try {
      const data = await api.put('/settings', { apiToken: { enabled: enable } });
      applySettings(data.settings);
      toast(enable ? 'API Token 已启用；本界面会自动携带令牌' : 'API Token 已停用（同机程序可直接访问本地 API）', 'success');
    } catch (err) { toast(errorText(err), 'error'); }
    busy.token = false; renderConnectBox();
  };
  const storeExistingToken = async () => {
    if (busy.token) return;
    const input = container.querySelector('#tokenPaste');
    const val = String(input?.value || '').trim();
    if (val.length < 8 || /\s/.test(val)) { toast('Token 长度至少 8 位且不能包含空白字符', 'warn'); return; }
    busy.token = true; renderConnectBox();
    try {
      await api.verifyToken(val);
      api.setToken(val);
      toast('Token 已保存到本浏览器并验证通过', 'success');
    } catch (err) { toast(errorText(err), 'error'); }
    busy.token = false; renderConnectBox();
  };

  // ------------------------------------------------------------------ 事件委托
  const onClick = async (ev) => {
    const copyBtn = ev.target.closest('[data-set-action="copy"]');
    if (copyBtn) { copyWithToast(copyBtn.dataset.copy, copyBtn.dataset.copy?.includes('/api/v1') ? 'API 基地址已复制' : '已复制到剪贴板'); return; }
    const btn = ev.target.closest('[data-set-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.setAction;
    if (action === 'save-api') doSaveApi(false);
    else if (action === 'test-api') runTest(btn.dataset.kind);
    else if (action === 'list-models') fetchModels(btn.dataset.kind);
    else if (action === 'pick-model') { const k = btn.dataset.kind; apiForm[k].model = btn.dataset.model; renderApiBox(); }
    else if (action === 'toggle-clear-key') { const k = btn.dataset.kind; const f = apiForm[k]; f.clearKey = !f.clearKey; if (f.clearKey) f.apiKey = ''; renderApiBox(); }
    else if (action === 'retrieval-mode') { apiForm.retrievalMode = btn.dataset.value; renderApiBox(); }
    else if (action === 'new-persona') openPersonaModal(null);
    else if (action === 'edit-persona') openPersonaModal(btn.dataset.id);
    else if (action === 'delete-persona') removePersona(btn.dataset.id);
    else if (action === 'toggle-tone') onToneToggle(btn.dataset.key);
    else if (action === 'set-theme') { const t = theme.applyTheme(btn.dataset.value, { persist: true }); renderAppearBox(); api.put('/settings', { theme: t }).then((d) => applySettings(d.settings)).catch(() => {}); }
    else if (action === 'toggle-auto-update') toggleAutoUpdate();
    else if (action === 'check-update') checkUpdateNow();
    else if (action === 'generate-token') generateToken(false);
    else if (action === 'reset-token') generateToken(true);
    else if (action === 'toggle-token') toggleTokenEnabled(btn.dataset.enable === 'true');
    else if (action === 'store-token') storeExistingToken();
  };
  const onChange = (ev) => {
    const prov = ev.target.closest('[data-api-provider]');
    if (prov) {
      const kind = prov.dataset.apiProvider; const value = prov.value;
      if (kind === 'text') { apiForm.text.provider = value; if (value === 'deepseek') Object.assign(apiForm.text, TEXT_PRESET); }
      else if (kind === 'image') { apiForm.image.provider = value; if (value === 'siliconflow') Object.assign(apiForm.image, IMAGE_PRESET); }
      else if (kind === 'embedding') { apiForm.embedding.provider = value; if (value === 'siliconflow') Object.assign(apiForm.embedding, EMBED_PRESET); }
      apiTest = null; renderApiBox(); return;
    }
    const tonePersona = ev.target.closest('select[data-set-action="change-tone-persona"]');
    if (tonePersona) { onTonePersona(tonePersona.dataset.key, tonePersona.value); }
  };
  const onInput = (ev) => {
    const el = ev.target.closest('[data-api]');
    if (!el) return;
    const path = el.dataset.api;
    setByPath(apiForm, path, el.value);
    if (path.endsWith('.apiKey')) {
      const kind = path.split('.')[0];
      if (el.value) apiForm[kind].clearKey = false;
    }
  };
  const onThemeEvent = () => { if (ctx.isActive()) renderAppearBox(); };

  container.addEventListener('click', onClick);
  container.addEventListener('change', onChange);
  container.addEventListener('input', onInput);
  document.addEventListener('deepfin:theme', onThemeEvent);
  ctx.onCleanup(() => {
    container.removeEventListener('click', onClick);
    container.removeEventListener('change', onChange);
    container.removeEventListener('input', onInput);
    document.removeEventListener('deepfin:theme', onThemeEvent);
  });

  // ------------------------------------------------------------------ 初始加载
  container.innerHTML = `<div class="page settings-page"><div class="loading-block"><span class="spinner"></span> 正在读取设置…</div></div>`;
  try {
    const [settingsData, personaList, health] = await Promise.all([api.get('/settings'), store.loadPersonas(true), store.loadHealth(true).catch(() => null)]);
    if (!ctx.isActive()) return;
    s = settingsData.settings; appMeta = settingsData.app || null;
    version = health?.version || appMeta?.version || '0.1.0';
    personas = personaList;
    syncApiForm();
  } catch (err) {
    if (!ctx.isActive()) return;
    container.innerHTML = `<div class="page settings-page"><div class="card">${emptyStateHtml('设置加载失败', errorText(err))}</div></div>`;
    return;
  }

  container.innerHTML = `<div class="page settings-page">
    <header class="page-head">
      <div><h1 class="page-title">设置</h1><p class="page-sub">模型、人设、外观与通信令牌都只保存在这台电脑上。密钥只写不读，保存后仅显示是否已配置与掩码。</p></div>
      <div class="page-actions"><span class="tag ok lg">${icon('shield')} 本地运行 · 无遥测</span></div>
    </header>
    <div class="settings-stack">
      <section class="set-section" id="sec-api">
        <div class="section-head"><h2 class="section-title">模型 API</h2><span class="section-sub">文本只走官方 DeepSeek · 画图只走硅基流动 · Embedding 可配（或本地关键词）</span></div>
        <div id="apiBox"></div>
      </section>
      <section class="set-section" id="sec-people">
        <div class="section-head"><h2 class="section-title">人设与口吻</h2><span class="section-sub">只换 AI 说话口吻，不改分析数据、结论与小说正文</span></div>
        <div class="settings-row2"><div id="personasBox"></div><div id="toneBox"></div></div>
      </section>
      <div class="settings-row2" id="sec-look">
        <div id="appearBox"></div><div id="updateBox"></div>
      </div>
      <section class="set-section" id="sec-connect"><div id="connectBox"></div></section>
      <section class="set-section" id="sec-about"><div id="aboutBox"></div></section>
    </div>
  </div>`;
  renderApiBox(); renderPersonasBox(); renderTonesBox(); renderAppearBox(); renderUpdateBox(); renderConnectBox(); renderAboutBox();
  loadUpdateCache();

  // 路由带待滚动目标（侧栏分区快捷定位）时定位
  const pending = ctx.takePendingScroll ? ctx.takePendingScroll() : null;
  if (pending) setTimeout(() => { const el = document.getElementById(pending); el?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
}

function emptyStateHtml(title, text) {
  return `<div class="empty"><div class="empty-ic">${icon('info')}</div><h3>${esc(title)}</h3><p>${esc(text)}</p><a class="btn primary" href="#/settings">${icon('refresh')} 重新加载</a></div>`;
}
