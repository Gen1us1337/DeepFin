import { personaRulesText, buildPersonaMessages } from './prompts.js';

const SWITCH_LABELS = { report: '报告口吻', chat: '对话口吻' };

/** 清掉口吻包装输出外围的代码围栏/包裹引号。 */
export function cleanPersonaOutput(text) {
  let s = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  const fence = /^```(?:\w+)?\s*\n([\s\S]*?)\n```\s*$/.exec(s);
  if (fence) s = fence[1].trim();
  if (s.length >= 2 && ((s.startsWith('“') && s.endsWith('”')) || (s.startsWith('"') && s.endsWith('"')))) {
    const inner = s.slice(1, -1);
    if (!inner.includes('"') && !inner.includes('“')) s = inner.trim();
  }
  return s;
}

/**
 * 人设口吻包装（09）：两个独立开关 personaReport（口味分析报告）/ personaChat（创作对话）。
 * 只重写 AI 自己的说明性文字（profile.overall / global.summary / 对话 reply）；结构化数据、章节正文永不经过这里。
 * 口吻包装失败不阻断主流程：wrap() 内部捕获异常并返回原文（applied:false, error）。
 */
export class PersonaService {
  /**
   * @param {{personaStore:import('./personaStore.js').PersonaStore, settings:import('../config/settings.js').SettingsStore, llm:import('../models/llm.js').LLMAdapter, logger?:object}} deps
   */
  constructor({ personaStore, settings, llm, logger }) {
    this.personaStore = personaStore;
    this.settings = settings;
    this.llm = llm;
    this.logger = logger;
  }

  /**
   * 解析某个口吻开关的当前生效配置。
   * @param {'report'|'chat'} switchKey
   * @returns {Promise<{enabled:boolean, persona:object, personaId:string, fallbackToDefault:boolean}>}
   */
  async resolve(switchKey) {
    const eff = this.settings.getEffective();
    const cfg = (switchKey === 'report' ? eff.personaReport : eff.personaChat) || { enabled: false, personaId: 'default' };
    const defaultPersona = await this.personaStore.get('default');
    let persona = await this.personaStore.get(cfg.personaId);
    let fallbackToDefault = false;
    if (!persona) {
      persona = defaultPersona;
      fallbackToDefault = cfg.personaId !== 'default';
    }
    return { enabled: Boolean(cfg.enabled), persona, personaId: persona.id, fallbackToDefault };
  }

  /**
   * 用当前口吻包装一段 AI 说明文字。
   * @param {object} p
   * @param {'report'|'chat'} p.switchKey
   * @param {string} p.content
   * @param {AbortSignal} [p.signal]
   * @param {number} [p.maxTokens=1024]
   * @param {string} [p.taskLabel] 仅日志
   * @returns {Promise<{content:string, applied:boolean, personaId:string|null, personaName:string|null, fallbackToDefault?:boolean, personaLocked?:boolean, error?:{code:string,message:string}}>}
   */
  async wrap({ switchKey, content, signal, maxTokens = 1024, taskLabel = '口吻包装', override = null }) {
    const original = String(content ?? '');
    let resolved;
    try {
      resolved = await this.resolve(switchKey);
    } catch (err) {
      this.logger?.warn?.('解析人设失败，保持原文', { message: err?.message });
      return { content: original, applied: false, personaId: null, personaName: null, error: { code: err?.code || 'PERSONA_ERROR', message: String(err?.message || err) } };
    }
    if (!resolved.enabled) {
      return { content: original, applied: false, personaId: resolved.personaId, personaName: resolved.persona.name, fallbackToDefault: resolved.fallbackToDefault };
    }
    const persona = resolved.persona;
    try {
      const messages = buildPersonaMessages({
        voiceSwitch: SWITCH_LABELS[switchKey] || '对话口吻',
        rules: personaRulesText(persona),
        content: original,
      });
      const res = await this.llm.chat({
        messages,
        taskId: 'persona.wrap',
        override: override || null,
        temperature: 0.4,
        // 思考型模型需要为 reasoning 预留预算，包装短文字也给 4096 起
        maxTokens: Math.max(4096, Math.min(8192, maxTokens)),
        timeoutMs: 90000,
        retries: 1,
        signal,
        label: `${taskLabel}（口吻包装）`,
      });
      const wrapped = cleanPersonaOutput(res.content);
      if (!wrapped) {
        return { content: original, applied: false, personaId: persona.id, personaName: persona.name, fallbackToDefault: resolved.fallbackToDefault, error: { code: 'PERSONA_EMPTY', message: '口吻包装返回为空，保持原文' } };
      }
      return { content: wrapped, applied: true, personaId: persona.id, personaName: persona.name, fallbackToDefault: resolved.fallbackToDefault };
    } catch (err) {
      this.logger?.warn?.('口吻包装失败，保持原文', { task: taskLabel, code: err?.code, message: err?.message });
      return {
        content: original, applied: false, personaId: persona.id, personaName: persona.name, fallbackToDefault: resolved.fallbackToDefault,
        error: { code: err?.code || 'PERSONA_FAILED', message: String(err?.message || err) },
      };
    }
  }

  /**
   * 删除人设后，把设置里仍指向它的口吻开关回退到「默认编辑」。返回被回退的开关名数组。
   * @param {string} personaId
   * @returns {Promise<string[]>}
   */
  async fallbackAfterDelete(personaId) {
    const eff = this.settings.getEffective();
    const patch = {};
    const applied = [];
    if (eff.personaReport?.personaId === personaId) { patch.personaReport = { personaId: 'default' }; applied.push('personaReport'); }
    if (eff.personaChat?.personaId === personaId) { patch.personaChat = { personaId: 'default' }; applied.push('personaChat'); }
    if (Object.keys(patch).length) await this.settings.update(patch);
    return applied;
  }
}
