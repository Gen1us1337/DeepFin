/**
 * S5 冷启动口味问卷服务（v0.4.0 E）。
 * - 读写 data/taste/questionnaire.json：{schemaVersion, updatedAt, current:{at, answers, summary, profile, model, fallback}, history:[{at, model, fallback, summary}]}。
 * - submit(answers)：校验 → 种子摘要 → 调用 taste.global 任务（LLM）生成临时全局画像 → 存盘（重做覆盖 current，history 保留时间线）。
 * - 未配置可用文本模型（MODEL_NOT_CONFIGURED / MODEL_AUTH_FAILED）时使用本地模板兜底（fallback:true），并给出清晰提示。
 * - 产出画像带 source:'questionnaire'、provisional:true、generatedAt；供 GlobalTasteService 注入（书籍为主、问卷补充、用户补充优先）与导出卡片标注来源。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, ensureDir, readJson } from '../core/atomic.js';
import { AppError, ErrorCodes } from '../core/errors.js';
import { buildQuestionnaireMessages, GLOBAL_SCHEMA_HINT } from './prompts.js';
import { sanitizeGlobalProfile } from './validate.js';
import { getQuestionnaire, validateQuestionnaireAnswers, summarizeQuestionnaireAnswers, validateQuestionnaireDefinition } from './questionnaireQuestions.js';

function emptyData() {
  return { schemaVersion: 1, updatedAt: null, current: null, history: [] };
}
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

/** 本地模板兜底画像（未配置模型时用；只根据答案直译，不调用模型）。 */
export function localQuestionnaireProfile(def, answers, summary) {
  const q = (id) => def.questions.find((x) => x.id === id);
  const labelsOf = (questionId) => {
    const qq = q(questionId);
    const v = answers[questionId];
    if (!qq || v === undefined) return [];
    const vals = Array.isArray(v) ? v : [v];
    return vals.map((id) => qq.options?.find((o) => o.id === id)?.value || qq.options?.find((o) => o.id === id)?.label || String(id));
  };
  // 通用：按 mapsTo 聚合所有题目的答案（不依赖具体题目 id，换题目后仍可用）
  const collect = (mapTo) => {
    const out = [];
    for (const qq of def.questions) {
      if (qq.mapsTo !== mapTo) continue;
      const v = answers[qq.id];
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
      if (qq.type === 'single' || qq.type === 'multi') {
        const vals = Array.isArray(v) ? v : [v];
        for (const id of vals) {
          const o = (qq.options || []).find((x) => x.id === id);
          out.push(String(o?.value || o?.label || id).trim());
        }
      } else if (qq.type === 'text') out.push(String(v).trim().slice(0, 60));
    }
    return [...new Set(out.filter(Boolean))];
  };
  const style = collect('style_prefs');
  const plots = collect('plot_type_prefs');
  const content = collect('content_prefs');
  const avoids = collect('avoids');
  const parts = [];
  if (style.length) parts.push(`偏爱${style.slice(0, 2).join('、')}的文风`);
  if (plots.length) parts.push(`喜欢${plots.slice(0, 3).join('、')}这类情节`);
  if (avoids.length) parts.push(`回避${avoids.slice(0, 3).join('、')}`);
  if (content.length) parts.push(`偏好${content.slice(0, 2).join('、')}的内容`);
  const summaryText = parts.length
    ? `根据问卷：你${parts.join('；')}。（来自问卷的临时画像，样本仅 1 份，建议导入书籍校准）`
    : '你还没有给出明确的口味答案；这是一份占位临时画像，导入并分析书籍后会生成真实口味。';
  return {
    summary: summaryText.slice(0, 160),
    style_prefs: style.slice(0, 6).map((pref) => ({ pref, confidence: '低', books: 0 })),
    plot_type_prefs: plots.slice(0, 6).map((type) => ({ type, confidence: '低', books: 0 })),
    content_prefs: content.slice(0, 6).map((pref) => ({ pref, confidence: '低', books: 0 })),
    avoids: avoids.slice(0, 6).map((type) => ({ type, confidence: '低', books: 0 })),
    diversity_note: '以上是默认偏好，不是硬性限制',
    sample_size_note: '来自冷启动口味问卷（仅 1 份自述，建议导入书籍校准）',
    seedSummary: summary,
  };
}

export class QuestionnaireService {
  /**
   * @param {{filePath:string, lock:object, settings:object, llm:object, now?:()=>Date, logger?:object}} deps
   */
  constructor({ filePath, lock, settings, llm, now = () => new Date(), logger = null }) {
    this.filePath = filePath;
    this.lock = lock;
    this.settings = settings;
    this.llm = llm;
    this.now = now;
    this.logger = logger;
    this._data = null;
    this._ready = null;
  }

  init() {
    if (!this._ready) {
      this._ready = (async () => {
        await ensureDir(path.dirname(this.filePath));
        let data = null;
        try { data = await readJson(this.filePath, null); } catch (err) {
          this.logger?.warn?.('问卷数据损坏，已备份并重建', { message: err?.message });
          try { await fsp.rename(this.filePath, `${this.filePath}.corrupt-${Date.now()}`); } catch { /* ignore */ }
        }
        const base = emptyData();
        this._data = data && typeof data === 'object' && !Array.isArray(data) ? { ...base, ...data, history: Array.isArray(data.history) ? data.history : [] } : base;
      })();
    }
    return this._ready;
  }

  async _persist() {
    await ensureDir(path.dirname(this.filePath));
    this._data.updatedAt = this.now().toISOString();
    await atomicWriteFile(this.filePath, JSON.stringify(this._data, null, 2) + '\n');
  }

  /** 当前问卷状态（题目定义 + 已保存答案/临时画像）。 */
  async getState() {
    await this.init();
    const def = getQuestionnaire();
    const cur = this._data.current;
    return {
      questionnaire: { id: def.id, version: def.version, title: def.title, intro: def.intro },
      questions: def.questions,
      answers: cur?.answers || null,
      summary: cur?.summary || '',
      profile: cur?.profile ? clone(cur.profile) : null,
      updatedAt: cur?.at || null,
      model: cur?.model || null,
      fallback: Boolean(cur?.fallback),
      historyCount: this._data.history.length,
      history: this._data.history.slice(-10).map((h) => ({ at: h.at, model: h.model || null, fallback: Boolean(h.fallback), summary: String(h.summary || '').slice(0, 120) })),
    };
  }

  /** 临时画像（无则 null）。 */
  async provisionalProfile() {
    await this.init();
    return this._data.current?.profile ? clone(this._data.current.profile) : null;
  }

  /** 问卷画像注入对象（供 GlobalTasteService.injectionProfile 与 buildGlobalMessages 使用）。 */
  async injectionProfile() {
    await this.init();
    const p = this._data.current?.profile;
    if (!p) return null;
    return {
      summary: p.summary || '', style_prefs: p.style_prefs || [], plot_type_prefs: p.plot_type_prefs || [],
      content_prefs: p.content_prefs || [], avoids: p.avoids || [], diversity_note: p.diversity_note || '以上是默认偏好，不是硬性限制',
      provisional: true, source: 'questionnaire', generatedAt: this._data.current?.at || null,
    };
  }

  /** 种子摘要（供全局 03 归纳参考；无则 ''）。 */
  async seedSummary() {
    await this.init();
    return this._data.current?.summary || '';
  }

  /**
   * 提交问卷答案：校验 → 种子摘要 → LLM（taste.global）或本地模板兜底 → 保存（重做覆盖 current，保留 history 时间）。
   * @param {{answers:object, override?:object|null, onProgress?:(p:object)=>void}} p
   */
  async submit({ answers, override = null, onProgress } = {}) {
    await this.init();
    const def = getQuestionnaire();
    validateQuestionnaireDefinition(def);
    const cleanAnswers = validateQuestionnaireAnswers(def, answers);
    const summary = summarizeQuestionnaireAnswers(def, cleanAnswers);
    return this.lock.run('taste:questionnaire', async () => {
      const ts = this.now().toISOString();
      let profile = null; let model = null; let fallback = false; const warnings = [];
      try {
        this.llm.ensureConfigured('taste.global', override);
        onProgress?.({ percent: 20, stage: 'questionnaire_aggregating', message: '正在根据问卷生成临时口味画像…' });
        const messages = buildQuestionnaireMessages({ summary, answers: cleanAnswers, questionnaire: def });
        const res = await this.llm.chatJson({
          messages, taskId: 'taste.global', override: override || null, temperature: 0.2, maxTokens: 4000, timeoutMs: 180000, retries: 1,
        });
        const { global: clean } = sanitizeGlobalProfile(res.data, { bookCount: 0 });
        profile = { ...clean, seedSummary: summary };
        model = res.model || null;
      } catch (err) {
        if (err?.code !== ErrorCodes.MODEL_NOT_CONFIGURED && err?.code !== ErrorCodes.MODEL_AUTH_FAILED) throw err;
        profile = localQuestionnaireProfile(def, cleanAnswers, summary);
        fallback = true; model = 'local-template';
        warnings.push('未配置可用的文本模型（或鉴权失败），已使用本地模板生成临时口味画像；建议配置模型后重新做问卷，或导入书籍校准。');
      }
      profile = {
        ...profile,
        source: 'questionnaire', provisional: true, questionnaireVersion: def.version,
        generatedAt: ts, sample: false, model, fallback, warnings,
        diversity_note: profile.diversity_note || '以上是默认偏好，不是硬性限制',
        sample_size_note: profile.sample_size_note || '来自冷启动口味问卷（仅 1 份自述，建议导入书籍校准）',
      };
      const prevCount = this._data.history.length;
      const history = [...this._data.history, { at: ts, model, fallback, summary }].slice(-20);
      this._data.current = { at: ts, answers: cleanAnswers, summary, profile, model, fallback };
      this._data.history = history;
      await this._persist();
      this.logger?.info?.('口味问卷已提交', { model, fallback, attempt: prevCount + 1 });
      return { state: await this.getState(), profile: clone(profile), summary, model, fallback, warnings };
    });
  }

  /** 清空当前问卷临时画像（保留历史时间线）。 */
  async clear() {
    await this.init();
    return this.lock.run('taste:questionnaire', async () => {
      if (this._data.current) {
        this._data.current = null;
        this._data.history = [...this._data.history, { at: this.now().toISOString(), cleared: true, summary: '' }].slice(-20);
        await this._persist();
      }
      return this.getState();
    });
  }
}
