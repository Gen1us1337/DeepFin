/**
 * S5 冷启动口味问卷 · 可替换题目定义 + 校验 + 种子摘要（v0.4.0 E）。
 * ★ 题目与选项全部集中在 QUESTIONNAIRE 数据结构里；收到新题目后只替换本文件的 QUESTIONNAIRE / 版本号即可，
 *   渲染（public/js/questionnaire.js 通用渲染器）、校验、摘要、后端 service/API 不需要改动。
 * 当前题目来源：research/notes/07-冷启动口味问卷设计.md §5（文心调研 · 核心版 10 题，版本 wenxin-2027-01-01）。
 * 字段：
 *   id: 题目稳定 id（字母/数字/下划线）；type: 'single' | 'multi' | 'scale' | 'text'；
 *   title: 题面；hint?: 说明；required?: 是否必答（默认否，可跳过）；section?: 分组标签；
 *   options?: [{id, label, hint?}]（single/multi 用）；maxSelect?: multi 最多选择数；min/max?: scale 范围（默认 1–5）；
 *   mapsTo?: 'style_prefs' | 'plot_type_prefs' | 'content_prefs' | 'avoids'（摘要与本地模板画像归类）。
 * 注：选项的 hint 仅用于界面说明；答案存选项 id，摘要使用 label；「其他」选项按普通选项记录（不收集自由文本）。
 */
import { AppError, ErrorCodes } from '../core/errors.js';

export const QUESTIONNAIRE_VERSION = 'wenxin-2027-01-01';
export const QUESTIONNAIRE_ID = 'taste-cold-start';

const opt = (id, label, hint = '') => ({ id, label, ...(hint ? { hint } : {}) });

const QUESTIONNAIRE = {
  id: QUESTIONNAIRE_ID,
  version: QUESTIONNAIRE_VERSION,
  title: '口味快问快答',
  intro: '10 道题，约 2 分钟。答完生成一份「临时口味画像」，之后导入喜欢的书会自动校准。每题都可以跳过。',
  questions: [
    {
      id: 'q1_genre', type: 'multi', section: '题材', mapsTo: 'content_prefs', maxSelect: 3, required: false,
      title: '你最爱看（或最想写）的故事，通常发生在什么样的世界？',
      hint: '最多选 3 项；可跳过。',
      options: [
        opt('xifang_fantasy', '西方奇幻', '剑与魔法、龙与骑士、异世界冒险'),
        opt('xianxia', '东方仙侠·修真', '修仙、宗门、渡劫、飞升'),
        opt('dushi', '都市现实', '现代都市、职场、豪门、日常'),
        opt('gudai', '古代宫廷·宅斗', '皇宫、世家、宅院里的权谋'),
        opt('xuanyi', '悬疑推理·刑侦', '案件、线索、反转、破案'),
        opt('kehuan', '科幻末世', '星际、赛博、末日生存'),
        opt('xiaoyuan', '校园青春', '学生时代、青春悸动'),
        opt('zhongtian', '种田经营·日常', '种田、经商、经营、慢生活'),
        opt('wuxian', '无限流·规则怪谈', '副本、规则、生存游戏'),
        opt('yulequan', '娱乐圈', '选秀、剧组、粉丝、热搜'),
        opt('lishi', '历史穿越', '穿越回古代、改写历史'),
        opt('other', '其他', '上面没有？选这个'),
      ],
    },
    {
      id: 'q2_relation', type: 'multi', section: '主角与关系', mapsTo: 'content_prefs', maxSelect: 2, required: false,
      title: '你喜欢什么样的主角，或什么样的关系张力？',
      hint: '最多选 2 项；可跳过。',
      options: [
        opt('qiangqiang', '强强对等', '双强、旗鼓相当、互不相让'),
        opt('chengzhang', '成长逆袭', '从底层/弱小一路打脸升级'),
        opt('yinren', '隐忍克制', '表面风平浪静，心里暗流涌动'),
        opt('fengpi', '疯批·病娇', '偏执、极端、占有欲拉满'),
        opt('huanxi', '欢喜冤家', '互怼中升温、相爱相杀'),
        opt('zhiyu', '治愈救赎', '互相拉一把、彼此救赎'),
        opt('qunxiang', '群像·多视角', '不只一对 CP，多条线并行'),
        opt('other', '其他'),
      ],
    },
    {
      id: 'q3_tropes', type: 'multi', section: '情节爽点', mapsTo: 'plot_type_prefs', maxSelect: 3, required: false,
      title: '看到哪种情节最让你上头（或最想自己写）？',
      hint: '最多选 3 项；可跳过。',
      options: [
        opt('xiuluochang', '修罗场', '多方情感/势力正面对峙，暗流涌动'),
        opt('dalian', '打脸逆袭', '被轻视后当众翻盘、扬眉吐气'),
        opt('zhuiqi', '追妻火葬场', '错过后拼命挽回、悔不当初'),
        opt('gongdou', '宫斗·宅斗', '步步为营、宅院权谋'),
        opt('zhongtian_farm', '种田经营', '种田、经商、发家致富'),
        opt('xuanyi_fan', '悬疑反转', '层层反转、真相反转'),
        opt('nuelian', '虐恋情深', '爱而不得、痛彻心扉'),
        opt('tianchong', '甜宠日常', '高糖互动、稳定撒糖'),
        opt('shengji', '升级打怪', '打怪升级、变强路线'),
        opt('qunxiang_epic', '群像史诗', '多线并进、大时代'),
        opt('jinyu', '禁欲系拉扯', '克制暧昧、拉扯试探'),
        opt('other', '其他'),
      ],
    },
    {
      id: 'q4_avoids', type: 'multi', section: '雷点', mapsTo: 'avoids', maxSelect: 4, required: false,
      title: '哪些内容你绝对不能接受，看到就想弃？',
      hint: '最多选 4 项；可跳过。会把所选视为强雷点/回避项。',
      options: [
        opt('shengmu', '圣母·拖后腿主角', '无原则原谅、反复拖累队友'),
        opt('wunao', '无脑误会', '靠误会和降智推动剧情'),
        opt('jinzhi', '金手指过强', '主角一路横扫、没有阻力'),
        opt('nuedai', '过度虐·BE', '一路压抑、结局惨烈'),
        opt('shuojiao', '说教·上价值', '动不动讲道理、升华主题'),
        opt('hougong', '后宫·多角不清', '多角恋、感情不专一'),
        opt('jiangzhi', '强行降智', '角色为剧情装傻'),
        opt('xuexing', '血腥·暴力', '过度的血腥或暴力描写'),
        opt('nueshen', '虐身·凌虐', '过度的身体或精神凌虐'),
        opt('none', '无明显雷点', '以上都能接受（与其他互斥）'),
        opt('other', '其他'),
      ],
    },
    {
      id: 'q5_pov', type: 'single', section: '叙述视角', mapsTo: 'style_prefs', required: false,
      title: '你读小说时最舒服的叙述视角是？',
      hint: '单选；可跳过。',
      options: [
        opt('first', '第一人称', '「我」讲自己的故事，代入感强'),
        opt('third_limited', '第三人称限知', '跟着一个/几个角色的视角走'),
        opt('third_omniscient', '第三人称全知', '上帝视角，谁的心思都知道'),
        opt('any', '不限/看情况', '写得好就行'),
      ],
    },
    {
      id: 'q6_style', type: 'single', section: '文风', mapsTo: 'style_prefs', required: false,
      title: '你更喜欢哪种语言质感？',
      hint: '单选；可跳过。',
      options: [
        opt('baimiao', '白描克制', '少形容词，用动作和细节说话'),
        opt('xini', '细腻铺陈', '描写丰富、氛围感强'),
        opt('huai', '华丽辞藻', '辞藻华美、修辞密集'),
        opt('lengying', '冷硬简练', '短句、冷峻、克制'),
        opt('qingsong', '轻松口语', '吐槽、口语、轻快'),
        opt('gufeng', '古风韵致', '文言韵味、诗词意象'),
        opt('erciyuan', '二次元轻小说', '轻小说式、设定感强'),
        opt('other', '其他'),
      ],
    },
    {
      id: 'q7_pace', type: 'single', section: '节奏', mapsTo: 'style_prefs', required: false,
      title: '如果只能二选一，你更想要哪种阅读体验？',
      hint: '强制二选一；可跳过。',
      options: [
        opt('fast', '快节奏·强推进', '每章都有推进或爽点，翻页停不下来'),
        opt('slow', '慢热·后劲大', '慢慢铺，情绪和关系层层递进'),
      ],
    },
    {
      id: 'q8_tone', type: 'single', section: '情绪与结局', mapsTo: 'content_prefs', required: false,
      title: '你偏好的情绪走向和结局是？',
      hint: '单选；可跳过。',
      options: [
        opt('tian', '甜', '高糖、轻松、HE'),
        opt('nue', '虐', '虐心、遗憾、BE'),
        opt('tiannue', '甜虐交织', '又甜又虐、先虐后甜、HE'),
        opt('zhiyu', '治愈', '温暖、被治愈'),
        opt('zhiyu_dark', '致郁·暗黑', '压抑、沉重、现实向'),
        opt('open', '开放·留白', '不强行圆满，留白收尾'),
      ],
    },
    {
      id: 'q9_hook', type: 'single', section: '上瘾点', mapsTo: 'plot_type_prefs', required: false,
      title: '深夜你忍不住点开下一章，最可能是因为——',
      hint: '情境单选；可跳过。',
      options: [
        opt('xuanian', '悬念没解', '「真相到底是什么？」'),
        opt('tanpai', '关系要摊牌', '修罗场/表白/翻脸就在下一章'),
        opt('dalian_soon', '马上要打脸', '反派要倒霉了'),
        opt('tiandao', '甜到发齁', '想看他们多腻一会儿'),
        opt('fanzhuan', '反转要来了', '前面埋的线要收了'),
        opt('nixi', '主角要逆袭', '终于要翻身了'),
        opt('other', '其他'),
      ],
    },
    {
      id: 'q10_maturity', type: 'single', section: '内容尺度', mapsTo: 'content_prefs', required: false,
      title: '内容的尺度与成熟度，你更接近哪一种？',
      hint: '单选 · 可选；可跳过。',
      options: [
        opt('qingshui', '清水', '无亲密描写、纯情'),
        opt('qingnuanmei', '轻暧昧', '点到为止的暧昧/心动'),
        opt('chengren', '成人向·克制', '有亲密或黑暗描写但克制'),
        opt('heian', '偏黑暗重口', '不回避残酷、暴力、黑暗题材'),
        opt('suibian', '都可以', '不设限'),
      ],
    },
  ],
};

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function bad(field, message) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, message, { status: 400, details: { field } });
}

/** 返回问卷定义（深拷贝，防止调用方误改常量）。 */
export function getQuestionnaire() {
  return JSON.parse(JSON.stringify(QUESTIONNAIRE));
}

/** 校验问卷定义本身（替换数据后可用单测或启动自检发现格式问题）。 */
export function validateQuestionnaireDefinition(def = QUESTIONNAIRE) {
  if (!isPlainObject(def) || !Array.isArray(def.questions) || def.questions.length === 0) throw new Error('问卷题目定义必须包含非空 questions 数组');
  const ids = new Set();
  for (const q of def.questions) {
    if (!isPlainObject(q) || typeof q.id !== 'string' || !/^[A-Za-z0-9_]{2,60}$/.test(q.id)) throw new Error(`题目 id 非法：${q?.id}`);
    if (ids.has(q.id)) throw new Error(`题目 id 重复：${q.id}`);
    ids.add(q.id);
    if (!['single', 'multi', 'scale', 'text'].includes(q.type)) throw new Error(`题目 ${q.id} type 不支持：${q.type}`);
    if (typeof q.title !== 'string' || !q.title.trim()) throw new Error(`题目 ${q.id} 缺少 title`);
    if (q.type === 'single' || q.type === 'multi') {
      if (!Array.isArray(q.options) || q.options.length === 0) throw new Error(`题目 ${q.id} 需要 options`);
      const oids = new Set();
      for (const o of q.options) {
        if (!isPlainObject(o) || typeof o.id !== 'string' || !o.id || typeof o.label !== 'string' || !o.label) throw new Error(`题目 ${q.id} 的选项需要 id/label`);
        if (oids.has(o.id)) throw new Error(`题目 ${q.id} 选项 id 重复：${o.id}`);
        oids.add(o.id);
      }
      if (q.type === 'multi' && q.maxSelect !== undefined && (!Number.isInteger(q.maxSelect) || q.maxSelect < 1)) throw new Error(`题目 ${q.id} maxSelect 必须是正整数`);
    }
  }
  return true;
}

/**
 * 校验并规范化答案（未作答题目省略）。
 * @param {object} def 问卷定义
 * @param {object} rawAnswers {questionId: value}
 * @returns {object} 清洗后的答案（multi 为选项 id 数组，single 为选项 id，scale 为数字，text 为字符串）
 */
export function validateQuestionnaireAnswers(def, rawAnswers) {
  if (!isPlainObject(rawAnswers)) throw bad('answers', 'answers 必须是对象（题目 id → 答案）');
  const out = {};
  const byId = new Map(def.questions.map((q) => [q.id, q]));
  for (const key of Object.keys(rawAnswers)) {
    if (!byId.has(key)) throw bad(`answers.${key}`, `不支持的题目：${key}`);
  }
  for (const q of def.questions) {
    const raw = rawAnswers[q.id];
    if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)) {
      if (q.required) throw bad(`answers.${q.id}`, `「${q.title}」为必答题`);
      continue;
    }
    const optIds = new Set((q.options || []).map((o) => o.id));
    if (q.type === 'multi') {
      if (!Array.isArray(raw)) throw bad(`answers.${q.id}`, `「${q.title}」需要选择数组`);
      const picked = [];
      for (const x of raw) {
        if (typeof x !== 'string' || !optIds.has(x)) throw bad(`answers.${q.id}`, `题目「${q.title}」包含无效选项：${x}`);
        if (!picked.includes(x)) picked.push(x);
      }
      const max = q.maxSelect ?? 99;
      if (picked.length > max) throw bad(`answers.${q.id}`, `题目「${q.title}」最多选择 ${max} 项`);
      if (picked.length) out[q.id] = picked;
    } else if (q.type === 'single') {
      if (typeof raw !== 'string' || !optIds.has(raw)) throw bad(`answers.${q.id}`, `题目「${q.title}」包含无效选项`);
      out[q.id] = raw;
    } else if (q.type === 'scale') {
      const n = Number(raw);
      const min = q.min ?? 1; const max = q.max ?? 5;
      if (!Number.isInteger(n) || n < min || n > max) throw bad(`answers.${q.id}`, `题目「${q.title}」必须是 ${min}–${max} 的整数`);
      out[q.id] = n;
    } else {
      if (typeof raw !== 'string') throw bad(`answers.${q.id}`, `题目「${q.title}」必须是文本`);
      const text = raw.replace(/\r\n?/g, '\n').trim().slice(0, Number(q.maxLength) || 500);
      if (text) out[q.id] = text;
    }
  }
  return out;
}

function optionLabels(q, value) {
  const vals = Array.isArray(value) ? value : [value];
  return vals.map((v) => {
    const o = (q.options || []).find((x) => x.id === v);
    return o ? (o.value || o.label) : String(v);
  });
}

/**
 * 把答案转成中文结构化摘要（作为问卷画像种子 + 后续全局归纳参考）。
 * @returns {string}
 */
export function summarizeQuestionnaireAnswers(def, answers) {
  const lines = [
    '【冷启动口味问卷 · 种子摘要】',
    `问卷：${def.title || '口味问卷'}（版本 ${def.version || '-'}）`,
  ];
  const groups = { style_prefs: [], plot_type_prefs: [], content_prefs: [], avoids: [], other: [] };
  let answered = 0;
  for (const q of def.questions) {
    const v = answers?.[q.id];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    answered++;
    let text;
    if (q.type === 'single' || q.type === 'multi') text = optionLabels(q, v).join('、');
    else if (q.type === 'scale') text = `${q.min ?? 1}–${q.max ?? 5} 分制：${v}（1=最不喜欢，${q.max ?? 5}=最喜欢）`;
    else text = String(v).replace(/\s+/g, ' ').slice(0, 200);
    const target = ['style_prefs', 'plot_type_prefs', 'content_prefs', 'avoids'].includes(q.mapsTo) ? q.mapsTo : 'other';
    const label = { style_prefs: '文风偏好', plot_type_prefs: '情节类型偏好', content_prefs: '内容偏好', avoids: '雷点 / 回避', other: q.section || '其他' }[target];
    lines.push(`- ${label}（${q.title}）：${text}`);
    groups[target].push(...(Array.isArray(text) ? text : [text]));
  }
  if (answered === 0) lines.push('- 未作答任何题目（仅生成极简占位画像）');
  lines.push('说明：以上答案来自用户自述的冷启动问卷，仅代表初始偏好；导入并分析真实书籍后，应以书籍证据为主、问卷仅作补充参考，用户补充说明优先级最高。');
  return lines.join('\n');
}