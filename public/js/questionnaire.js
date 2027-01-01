/**
 * 知鱼 DeepFin · 冷启动口味问卷通用渲染器（v0.4.0 S5）
 * 题目由后端 GET /api/v1/taste/questionnaire 提供（src/taste/questionnaireQuestions.js 可替换）；
 * 本渲染器只依赖字段 id/type/title/hint/options/maxSelect/min/max/required/mapsTo，不写死题目。
 * 支持类型：multi（最多 maxSelect 项）、single、scale（min–max 整数）、text（≤maxLength）。
 * 答案草稿自动保存到 localStorage（deepfin.questionnaireDraft.v1）；可跳过（关闭）、重做（再次打开/提交覆盖）。
 */
import { openModal, closeModal, icon, esc, toast, errorText } from './ui.js';

const DRAFT_KEY = 'deepfin.questionnaireDraft.v1';

function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw);
    return j && typeof j.answers === 'object' && j.answers ? j.answers : null;
  } catch { return null; }
}
function saveDraft(answers) {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: new Date().toISOString(), answers })); } catch { /* localStorage 不可用时仅内存 */ }
}
function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
}

/**
 * 打开问卷弹窗。
 * @param {{questions:Array<object>, initialAnswers?:object|null, title?:string, intro?:string, onSubmit?: (answers:object)=>Promise<any>}} opts
 * @returns {Promise<{submitted:boolean, answers?:object}|undefined>}
 */
export function openQuestionnaireModal({ questions = [], initialAnswers = null, title = '冷启动口味问卷', intro = '', onSubmit } = {}) {
  const validIds = new Set(questions.map((q) => q.id));
  const draft = loadDraft();
  const answers = {};
  for (const q of questions) {
    const src = (initialAnswers && initialAnswers[q.id] !== undefined) ? initialAnswers[q.id] : (draft ? draft[q.id] : undefined);
    if (src === undefined || src === null) continue;
    if (q.type === 'multi' && Array.isArray(src)) {
      const optIds = new Set((q.options || []).map((o) => o.id));
      const picked = src.filter((x) => optIds.has(x));
      const max = q.maxSelect ?? picked.length;
      if (picked.length) answers[q.id] = picked.slice(0, max);
    } else if (q.type === 'single') {
      if ((q.options || []).some((o) => o.id === src)) answers[q.id] = src;
    } else if (q.type === 'scale') {
      const n = Number(src);
      if (Number.isInteger(n) && n >= (q.min ?? 1) && n <= (q.max ?? 5)) answers[q.id] = n;
    } else if (q.type === 'text' && typeof src === 'string') {
      answers[q.id] = src.slice(0, Number(q.maxLength) || 500);
    }
  }

  let modalEl = null;
  let busy = false;
  let error = '';
  let resolveOuter;
  const resultPromise = new Promise((resolve) => { resolveOuter = resolve; });

  const qHtml = (q, idx) => {
    const hint = q.hint ? `<div class="tiny muted q-hint">${esc(q.hint)}</div>` : '';
    const req = q.required ? ' <span class="tag danger-soft">必答</span>' : ' <span class="opt">可跳过</span>';
    let input = '';
    if (q.type === 'multi') {
      const cur = Array.isArray(answers[q.id]) ? answers[q.id] : [];
      const max = Number(q.maxSelect) || 99;
      input = `<div class="q-options">${(q.options || []).map((o) => {
        const checked = cur.includes(o.id);
        const disabled = !checked && cur.length >= max;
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
  };

  const render = () => {
    if (!modalEl) return;
    modalEl.innerHTML = `
      <div class="modal-head">
        <div><h2 class="modal-title">${icon('sparkles')} ${esc(title)}</h2><p class="modal-sub">${esc(intro || '告诉我们你喜欢读什么、受不了什么；完成后生成一份临时口味画像，导入并分析书籍后会以书籍为主自动校准。')}</p></div>
        <button type="button" class="icon-btn" data-q-action="skip" aria-label="关闭" ${busy ? 'disabled' : ''}>${icon('x')}</button>
      </div>
      <div class="modal-body">
        ${error ? `<div class="import-error" role="alert">${icon('info')}<div><b>提交失败</b><div>${esc(error)}</div></div></div>` : ''}
        ${questions.map(qHtml).join('') || '<div class="note-empty">当前没有可用的问卷题目。</div>'}
        <div class="modal-note">答案草稿会自动保存在本机浏览器；可随时跳过，下次继续。提交会调用一次「我的口味」归纳（未配置模型时使用本地模板兜底并给出提示）。</div>
      </div>
      <div class="modal-foot">
        <button type="button" class="btn ghost" data-q-action="reset" ${busy ? 'disabled' : ''}>清空答案</button>
        <button type="button" class="btn ghost" data-q-action="skip" ${busy ? 'disabled' : ''}>跳过</button>
        <button type="button" class="btn primary" data-q-action="submit" ${busy || questions.length === 0 ? 'disabled' : ''}>${busy ? '<span class="spinner sm"></span> 正在生成临时画像…' : `${icon('check')} 提交并生成临时画像`}</button>
      </div>`;
  };

  const syncOptionClasses = () => {
    if (!modalEl) return;
    modalEl.querySelectorAll('[data-q-opt]').forEach((inp) => {
      const label = inp.closest('.q-option');
      if (label) label.classList.toggle('on', Boolean(inp.checked));
    });
    for (const q of questions) {
      if (q.type !== 'multi') continue;
      const cur = Array.isArray(answers[q.id]) ? answers[q.id] : [];
      const max = Number(q.maxSelect) || 99;
      modalEl.querySelectorAll(`input[data-q-opt="${q.id}"]`).forEach((inp) => {
        inp.disabled = !inp.checked && cur.length >= max;
        if (inp.closest('.q-option')) inp.closest('.q-option').classList.toggle('disabled', inp.disabled);
      });
      const c = modalEl.querySelector(`[data-q-count="${q.id}"]`);
      if (c) c.textContent = `已选 ${cur.length}/${max}${cur.length >= max ? '（已达上限）' : ''}`;
    }
  };

  const collect = () => {
    const out = {};
    for (const q of questions) {
      const v = answers[q.id];
      if (q.type === 'multi' && Array.isArray(v) && v.length) out[q.id] = v.slice();
      else if ((q.type === 'single' || q.type === 'scale' || q.type === 'text') && v !== undefined && v !== '' && v !== null) out[q.id] = v;
      else if (q.type === 'multi') continue;
    }
    return out;
  };

  openModal({
    className: 'modal-wide modal-questionnaire',
    ariaLabel: title,
    html: '<div class="modal-loading"><span class="spinner"></span> 正在准备问卷…</div>',
    onMount(el) {
      modalEl = el;
      render();
      el.addEventListener('input', (ev) => {
        if (ev.target.matches('[data-q-scale]')) {
          const qid = ev.target.dataset.qScale; const v = Number(ev.target.value);
          answers[qid] = v;
          const out = el.querySelector(`[data-q-scale-out="${qid}"]`); if (out) out.textContent = String(v);
          saveDraft(collect());
        } else if (ev.target.matches('[data-q-text]')) {
          answers[ev.target.dataset.qText] = ev.target.value;
          saveDraft(collect());
        }
      });
      el.addEventListener('change', (ev) => {
        const inp = ev.target.closest('[data-q-opt]');
        if (!inp) return;
        const q = questions.find((x) => x.id === inp.dataset.qOpt);
        if (!q) return;
        if (q.type === 'multi') {
          const cur = new Set(Array.isArray(answers[q.id]) ? answers[q.id] : []);
          const max = Number(q.maxSelect) || 99;
          if (inp.checked) cur.add(inp.value); else cur.delete(inp.value);
          if (cur.size > max) { inp.checked = false; toast(`「${q.title}」最多选择 ${max} 项`, 'warn'); }
          const arr = [...cur];
          if (arr.length) answers[q.id] = arr; else delete answers[q.id];
        } else if (q.type === 'single') {
          if (inp.checked) answers[q.id] = inp.value;
        }
        saveDraft(collect());
        syncOptionClasses();
      });
      el.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-q-action]');
        if (!btn || btn.disabled) return;
        const act = btn.dataset.qAction;
        if (act === 'skip') {
          if (busy) return;
          saveDraft(collect());
          closeModal();
          resolveOuter({ submitted: false, answers: collect() });
          return;
        }
        if (act === 'reset') {
          if (busy) return;
          for (const k of Object.keys(answers)) delete answers[k];
          clearDraft();
          error = '';
          render();
          return;
        }
        if (act === 'submit') {
          if (busy) return;
          const payload = collect();
          for (const q of questions) {
            if (q.required) {
              const v = payload[q.id];
              if (v === undefined || (Array.isArray(v) && v.length === 0) || v === '') { error = `「${q.title}」为必答题`; render(); return; }
            }
          }
          busy = true; error = ''; render();
          try {
            if (typeof onSubmit === 'function') await onSubmit(payload);
            busy = false;
            clearDraft();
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