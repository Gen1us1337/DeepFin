/**
 * 知鱼 DeepFin · 冷启动口味问卷通用渲染器（v0.4.0 S5 / v0.4.1 复用）
 * 题目由后端 GET /api/v1/taste/questionnaire 提供（src/taste/questionnaireQuestions.js 可替换）；
 * 本模块只依赖字段 id/type/title/hint/options/maxSelect/min/max/required/mapsTo，不写死题目。
 * 支持类型：multi（最多 maxSelect 项，可选 exclusive 互斥项）、single、scale（min–max 整数）、text（≤maxLength）。
 * 答案草稿自动保存到 localStorage（deepfin.questionnaireDraft.v1）；可跳过（关闭）、重做（再次打开/提交覆盖）。
 *
 * v0.4.1：把题目渲染（questionnaireItemsHtml）、答案归一化/收集/校验（normalizeAnswers / collectAnswers / validateAnswers）、
 * 交互同步（applyQuestionnaireInput / applyQuestionnaireChange / syncQuestionnaireDom）与草稿读写抽成可复用导出，
 * 供「导入参考书」弹窗内嵌问卷与我的口味页问卷弹窗共用同一套逻辑；openQuestionnaireModal 行为保持不变。
 */
import { openModal, closeModal, icon, esc, toast, errorText } from './ui.js';

const DRAFT_KEY = 'deepfin.questionnaireDraft.v1';

/** 读取 localStorage 草稿答案（无/损坏返回 null）。 */
export function loadQuestionnaireDraft() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw);
    return j && typeof j.answers === 'object' && j.answers ? j.answers : null;
  } catch { return null; }
}
/** 保存草稿答案（{at, answers}）。 */
export function saveQuestionnaireDraft(answers) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: new Date().toISOString(), answers }));
  } catch { /* localStorage 不可用时仅内存 */ }
}
/** 清除草稿（提交成功后）。 */
export function clearQuestionnaireDraft() {
  try { if (typeof localStorage !== 'undefined') localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
}

/**
 * 把任意来源（服务端/草稿/初始值）的答案归一化为合法答案对象：未知题目/无效选项丢弃；multi 去重并截断到 maxSelect；空答案省略。
 * @param {Array<object>} questions
 * @param {object|null} rawAnswers
 * @returns {object}
 */
export function normalizeAnswers(questions = [], rawAnswers = null) {
  const answers = {};
  if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) return answers;
  for (const q of questions) {
    const src = rawAnswers[q.id];
    if (src === undefined || src === null) continue;
    if (q.type === 'multi') {
      if (!Array.isArray(src)) continue;
      const optIds = new Set((q.options || []).map((o) => o.id));
      const picked = [];
      for (const x of src) if (typeof x === 'string' && optIds.has(x) && !picked.includes(x)) picked.push(x);
      const max = Number(q.maxSelect) || picked.length || 1;
      const opts = q.options || [];
      const exclusive = new Set(opts.filter((o) => o.exclusive).map((o) => o.id));
      let sel = picked.slice(0, Math.max(1, max));
      if (sel.some((id) => exclusive.has(id))) {
        const ex = sel.find((id) => exclusive.has(id));
        sel = [ex];
      }
      const order = new Map(opts.map((o, i) => [o.id, i]));
      sel.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
      if (sel.length) answers[q.id] = sel;
    } else if (q.type === 'single') {
      if ((q.options || []).some((o) => o.id === src)) answers[q.id] = src;
    } else if (q.type === 'scale') {
      const n = Number(src); const min = q.min ?? 1; const max = q.max ?? 5;
      if (Number.isInteger(n) && n >= min && n <= max) answers[q.id] = n;
    } else if (q.type === 'text') {
      if (typeof src === 'string') {
        const text = src.slice(0, Number(q.maxLength) || 500);
        if (text) answers[q.id] = text;
      }
    }
  }
  return answers;
}

/**
 * 收集要提交的答案：只保留已作答题目（multi 非空数组；single/scale/text 非空值），键顺序按题目顺序。
 * @param {Array<object>} questions
 * @param {object} answers
 * @returns {object}
 */
export function collectAnswers(questions = [], answers = {}) {
  const out = {};
  for (const q of questions) {
    const v = answers?.[q.id];
    if (q.type === 'multi') {
      if (Array.isArray(v) && v.length) out[q.id] = v.slice();
    } else if (v !== undefined && v !== null && v !== '') {
      out[q.id] = v;
    }
  }
  return out;
}

/**
 * 通用必答校验（只有 required=true 的题才会报错；当前文心版 10 题全部可选）。
 * @returns {Array<{id:string, message:string}>}
 */
export function validateAnswers(questions = [], answers = {}) {
  const errors = [];
  for (const q of questions) {
    if (!q.required) continue;
    const v = answers?.[q.id];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) {
      errors.push({ id: q.id, message: `「${q.title}」为必答题` });
    }
  }
  return errors;
}

function questionItemHtml(q, idx, answers) {
  const hint = q.hint ? `<div class="tiny muted q-hint">${esc(q.hint)}</div>` : '';
  const req = q.required ? ' <span class="tag danger-soft">必答</span>' : ' <span class="opt">可跳过</span>';
  let input = '';
  if (q.type === 'multi') {
    const cur = Array.isArray(answers[q.id]) ? answers[q.id] : [];
    const max = Number(q.maxSelect) || 99;
    const opts = q.options || [];
    const exclusivePicked = cur.some((id) => opts.some((o) => o.id === id && o.exclusive));
    input = `<div class="q-options">${opts.map((o) => {
      const checked = cur.includes(o.id);
      const disabled = !checked && (cur.length >= max || (exclusivePicked && !o.exclusive));
      return `<label class="q-option ${checked ? 'on' : ''} ${disabled ? 'disabled' : ''}"><input type="checkbox" data-q-opt="${esc(q.id)}" value="${esc(o.id)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span>${esc(o.label)}${o.hint ? `<span class="q-opt-hint">${esc(o.hint)}</span>` : ''}</span></label>`;
    }).join('')}</div><div class="tiny muted q-count" data-q-count="${esc(q.id)}">已选 ${cur.length}/${max}${cur.length >= max ? '（已达上限）' : ''}</div>`;
  } else if (q.type === 'single') {
    input = `<div class="q-options">${(q.options || []).map((o) => `<label class="q-option ${answers[q.id] === o.id ? 'on' : ''}"><input type="radio" name="q-${esc(q.id)}" data-q-opt="${esc(q.id)}" value="${esc(o.id)}" ${answers[q.id] === o.id ? 'checked' : ''}><span>${esc(o.label)}${o.hint ? `<span class="q-opt-hint">${esc(o.hint)}</span>` : ''}</span></label>`).join('')}</div>`;
  } else if (q.type === 'scale') {
    const min = q.min ?? 1; const max = q.max ?? 5;
    const v = Number.isInteger(answers[q.id]) ? answers[q.id] : Math.round((min + max) / 2);
    input = `<div class="q-scale"><input type="range" min="${min}" max="${max}" step="1" value="${v}" data-q-scale="${esc(q.id)}" aria-label="${esc(q.title)}"><output data-q-scale-out="${esc(q.id)}">${v}</output><span class="tiny muted">（${min}=最不喜欢，${max}=最喜欢）</span></div>`;
  } else {
    input = `<textarea class="input" rows="2" maxlength="${Number(q.maxLength) || 500}" data-q-text="${esc(q.id)}" placeholder="选填，最多 ${Number(q.maxLength) || 500} 字">${esc(answers[q.id] || '')}</textarea>`;
  }
  return `<section class="q-item" data-q-item="${esc(q.id)}">
    <div class="q-head"><span class="q-no">${idx + 1}</span><div class="grow"><div class="q-title">${esc(q.title)}${req}</div>${q.section ? `<span class="tag accent">${esc(q.section)}</span>` : ''}${hint}</div></div>
    ${input}
  </section>`;
}

/**
 * 渲染问卷题目 HTML（纯字符串，可嵌入任意容器；不绑定事件）。
 * @param {Array<object>} questions
 * @param {object} answers
 * @param {{startIndex?:number}} [opts]
 * @returns {string}
 */
export function questionnaireItemsHtml(questions = [], answers = {}, { startIndex = 0 } = {}) {
  return (Array.isArray(questions) ? questions : []).map((q, i) => questionItemHtml(q, i + startIndex, answers || {})).join('');
}

/**
 * 同步问卷 DOM 的选中态/禁用态/多选计数（在 change/展开/重绘后调用）。不移动焦点、不重建节点。
 */
export function syncQuestionnaireDom(root, questions = [], answers = {}) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('[data-q-opt]').forEach((inp) => {
    const label = inp.closest('.q-option');
    if (label) label.classList.toggle('on', Boolean(inp.checked));
  });
  for (const q of questions) {
    if (q.type !== 'multi') continue;
    const cur = Array.isArray(answers[q.id]) ? answers[q.id] : [];
    const max = Number(q.maxSelect) || 99;
    const opts = q.options || [];
    const exclusivePicked = cur.some((id) => opts.some((o) => o.id === id && o.exclusive));
    root.querySelectorAll(`input[data-q-opt="${q.id}"]`).forEach((inp) => {
      const isEx = opts.some((o) => o.id === inp.value && o.exclusive);
      inp.disabled = !inp.checked && (cur.length >= max || (exclusivePicked && !isEx));
      if (inp.closest('.q-option')) inp.closest('.q-option').classList.toggle('disabled', inp.disabled);
    });
    const c = root.querySelector(`[data-q-count="${q.id}"]`);
    if (c) c.textContent = `已选 ${cur.length}/${max}${cur.length >= max ? '（已达上限）' : ''}`;
  }
}

/**
 * 处理问卷输入事件（range 滑块 / 文本题）。返回是否改动了答案。
 */
export function applyQuestionnaireInput(ev, questions = [], answers = {}) {
  const t = ev?.target?.closest?.('[data-q-scale],[data-q-text]');
  if (!t) return false;
  if (t.matches('[data-q-scale]')) {
    const qid = t.dataset.qScale;
    const q = (questions || []).find((x) => x.id === qid);
    if (!q) return false;
    const min = q.min ?? 1; const max = q.max ?? 5;
    const n = Number(t.value);
    answers[qid] = Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : min;
    const out = t.closest('.q-scale')?.querySelector(`[data-q-scale-out="${qid}"]`);
    if (out) out.textContent = String(answers[qid]);
    return true;
  }
  if (t.matches('[data-q-text]')) {
    const qid = t.dataset.qText;
    const q = (questions || []).find((x) => x.id === qid);
    if (!q) return false;
    const v = String(t.value || '').slice(0, Number(q.maxLength) || 500);
    if (v) answers[qid] = v; else delete answers[qid];
    return true;
  }
  return false;
}

/**
 * 处理选项勾选事件（multi/single）。支持 maxSelect 上限与 exclusive 互斥项；超出上限会回退并返回 message。
 * @returns {{changed:boolean, message?:string}}
 */
export function applyQuestionnaireChange(ev, questions = [], answers = {}) {
  const inp = ev?.target?.closest?.('[data-q-opt]');
  if (!inp) return { changed: false };
  const q = (questions || []).find((x) => x.id === inp.dataset.qOpt);
  if (!q) return { changed: false };
  let message = '';
  const opts = q.options || [];
  if (q.type === 'multi') {
    const max = Number(q.maxSelect) || 99;
    let cur = Array.isArray(answers[q.id]) ? answers[q.id].slice() : [];
    const isEx = opts.some((o) => o.id === inp.value && o.exclusive);
    if (inp.checked) {
      if (isEx) cur = [inp.value];
      else {
        cur = cur.filter((id) => !opts.some((o) => o.id === id && o.exclusive));
        if (!cur.includes(inp.value)) cur.push(inp.value);
        if (cur.length > max) {
          cur = cur.filter((id) => id !== inp.value);
          inp.checked = false;
          message = `「${q.title}」最多选择 ${max} 项`;
        }
      }
    } else {
      cur = cur.filter((id) => id !== inp.value);
    }
    const order = new Map(opts.map((o, i) => [o.id, i]));
    cur = [...new Set(cur)].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    if (cur.length) answers[q.id] = cur; else delete answers[q.id];
  } else if (q.type === 'single') {
    if (inp.checked) answers[q.id] = inp.value;
  } else {
    return { changed: false };
  }
  return { changed: true, ...(message ? { message } : {}) };
}

/**
 * 打开问卷弹窗（我的口味页「做口味问卷」使用；行为与 v0.4.0 一致）。
 * @param {{questions:Array<object>, initialAnswers?:object|null, title?:string, intro?:string, onSubmit?: (answers:object)=>Promise<any>}} opts
 * @returns {Promise<{submitted:boolean, answers?:object}|undefined>}
 */
export function openQuestionnaireModal({ questions = [], initialAnswers = null, title = '冷启动口味问卷', intro = '', onSubmit } = {}) {
  const draft = loadQuestionnaireDraft();
  const answers = normalizeAnswers(questions, initialAnswers || draft || {});

  let modalEl = null;
  let busy = false;
  let error = '';
  let resolveOuter;
  const resultPromise = new Promise((resolve) => { resolveOuter = resolve; });

  const render = () => {
    if (!modalEl) return;
    modalEl.innerHTML = `
      <div class="modal-head">
        <div><h2 class="modal-title">${icon('sparkles')} ${esc(title)}</h2><p class="modal-sub">${esc(intro || '告诉我们你喜欢读什么、受不了什么；完成后生成一份临时口味画像，导入并分析书籍后会以书籍为主自动校准。')}</p></div>
        <button type="button" class="icon-btn" data-q-action="skip" aria-label="关闭" ${busy ? 'disabled' : ''}>${icon('x')}</button>
      </div>
      <div class="modal-body">
        ${error ? `<div class="import-error" role="alert">${icon('info')}<div><b>提交失败</b><div>${esc(error)}</div></div></div>` : ''}
        ${questions.length ? questionnaireItemsHtml(questions, answers) : '<div class="note-empty">当前没有可用的问卷题目。</div>'}
        <div class="modal-note">答案草稿会自动保存在本机浏览器；可随时跳过，下次继续。提交会调用一次「我的口味」归纳（未配置模型时使用本地模板兜底并给出提示）。</div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" data-q-action="reset" ${busy ? 'disabled' : ''}>清空答案</button>
        <button type="button" class="btn ghost" data-q-action="skip" ${busy ? 'disabled' : ''}>跳过</button>
        <button type="button" class="btn primary" data-q-action="submit" ${busy || questions.length === 0 ? 'disabled' : ''}>${busy ? '<span class="spinner sm"></span> 正在生成临时画像…' : `${icon('check')} 提交并生成临时画像`}</button>
      </div>`;
  };

  openModal({
    className: 'modal-wide modal-questionnaire',
    ariaLabel: title,
    html: '<div class="modal-loading"><span class="spinner"></span> 正在准备问卷…</div>',
    onMount(el) {
      modalEl = el;
      render();
      el.addEventListener('input', (ev) => {
        if (applyQuestionnaireInput(ev, questions, answers)) saveQuestionnaireDraft(collectAnswers(questions, answers));
      });
      el.addEventListener('change', (ev) => {
        const res = applyQuestionnaireChange(ev, questions, answers);
        if (!res.changed) return;
        if (res.message) toast(res.message, 'warn');
        saveQuestionnaireDraft(collectAnswers(questions, answers));
        syncQuestionnaireDom(el, questions, answers);
      });
      el.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-q-action]');
        if (!btn || btn.disabled) return;
        const act = btn.dataset.qAction;
        if (act === 'skip') {
          if (busy) return;
          saveQuestionnaireDraft(collectAnswers(questions, answers));
          closeModal();
          resolveOuter({ submitted: false, answers: collectAnswers(questions, answers) });
          return;
        }
        if (act === 'reset') {
          if (busy) return;
          for (const k of Object.keys(answers)) delete answers[k];
          clearQuestionnaireDraft();
          error = '';
          render();
          return;
        }
        if (act === 'submit') {
          if (busy) return;
          const payload = collectAnswers(questions, answers);
          const errors = validateAnswers(questions, payload);
          if (errors.length) { error = errors[0].message; render(); return; }
          busy = true; error = ''; render();
          try {
            if (typeof onSubmit === 'function') await onSubmit(payload);
            busy = false;
            clearQuestionnaireDraft();
            closeModal();
            resolveOuter({ submitted: true, answers: payload });
          } catch (err) {
            busy = false; error = errorText(err); render();
          }
        }
      });
    },
    onClose() { modalEl = null; resolveOuter({ submitted: false }); },
  });
  return resultPromise;
}