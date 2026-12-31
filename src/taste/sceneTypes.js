/**
 * S3 场景化例句库：场景枚举与归一化 / 从大纲文本推断场景。
 * 枚举：开篇 / 对话 / 心理 / 打斗 / 环境 / 氛围 / 转折 / 冲突 / 章末钩子 / 爽点 / 其他。
 * 在提示词（S3 章节分析 / S6 口吻）、examplesStore 存储、exampleSearch 过滤与写作上下文装配中保持一致。
 */

export const SCENE_TYPES = Object.freeze(['开篇', '对话', '心理', '打斗', '环境', '氛围', '转折', '冲突', '章末钩子', '爽点', '其他']);
export const DEFAULT_SCENE_TYPE = '其他';

/** 归一化场景标签：合法值原样；常见别名映射；其余归「其他」。 */
export function normalizeSceneType(value) {
  const s = String(value ?? '').trim();
  if (SCENE_TYPES.includes(s)) return s;
  if (!s) return DEFAULT_SCENE_TYPE;
  if (/钩子|悬念|结尾|章末/.test(s)) return '章末钩子';
  if (/对白|对话|交谈|谈判/.test(s)) return '对话';
  if (/内心|心理|独白|情绪/.test(s)) return '心理';
  if (/战斗|打斗|交手|厮杀|对决/.test(s)) return '打斗';
  if (/环境|景物|场景描写|风景/.test(s)) return '环境';
  if (/氛围|渲染|意境/.test(s)) return '氛围';
  if (/转折|反转|变故/.test(s)) return '转折';
  if (/冲突|对抗|争执|危机/.test(s)) return '冲突';
  if (/爽点|打脸|高光|爆发/.test(s)) return '爽点';
  if (/开篇|开篇钩子|开场/.test(s)) return '开篇';
  return DEFAULT_SCENE_TYPE;
}

const SCENE_HINTS = [
  ['对话', /对话|对白|交谈|谈判|质问|盘问|争辩|摊牌|告白/],
  ['打斗', /打斗|战斗|交手|厮杀|对决|血战|斗法|追捕/],
  ['心理', /心理|内心|独白|纠结|回忆|悔恨|思念|恐惧/],
  ['环境', /环境|景物|风景|街道|山景|雨夜|雪景|描写|景致/],
  ['氛围', /氛围|渲染|紧张|压抑|寂静|夜色|晨雾/],
  ['章末钩子', /章末|钩子|悬念|结尾|留下|未解/],
  ['爽点', /爽点|打脸|高光|反转打脸|逆袭|碾压/],
  ['转折', /转折|反转|突变|变故|意外|真相/],
  ['冲突', /冲突|对抗|争执|危机|对峙|矛盾/],
  ['开篇', /开篇|开场|第一章|序章|楔子/],
];

/** 从本章大纲/标题/用户要求文本粗推断场景（用于 S3 同场景例句优先检索）。无命中返回 null。 */
export function inferSceneTypeFromText(text) {
  const s = String(text ?? '');
  if (!s.trim()) return null;
  for (const [type, re] of SCENE_HINTS) if (re.test(s)) return type;
  return null;
}
