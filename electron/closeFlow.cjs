/**
 * 知鱼 DeepFin · 窗口关闭流程的纯逻辑（v0.4.2，CommonJS，可在 node:test 中直接 require）
 *
 * 职责：收集仍在进行中的后台任务、生成关闭提示框文案/按钮、决定用户选择后的下一步、
 * 计算默认窗口在屏幕工作区内的尺寸与居中位置。不依赖 electron，不读写磁盘。
 */
'use strict';

const ACTIVE_STATUSES = Object.freeze(['queued', 'running']);
const TERMINAL_STATUSES = Object.freeze(['completed', 'failed', 'interrupted', 'cancelled']);
const MAX_TASK_LINES = 6;

const TASK_TYPE_LABELS = Object.freeze({
  book_analysis: '书籍口味分析',
  chapter_analysis: '逐章分析',
  taste_rebuild: '全局口味归纳',
  outline_generate: '生成大纲',
  auto_write: '自动连写',
  image_generate: '画图',
  style_fit: '文风贴合度评估',
  consistency_check: '一致性自检',
});

/** 把一个任务转成适合关闭弹窗展示的摘要（标题可能来自 meta.title / bookTitle / projectTitle）。 */
function describeTask(task) {
  const t = task && typeof task === 'object' ? task : {};
  const meta = t.meta && typeof t.meta === 'object' ? t.meta : {};
  let label = TASK_TYPE_LABELS[t.type] || String(t.type || '后台任务');
  if (t.type === 'book_analysis') {
    if (meta.mode === 'summarize') label = '立即总评';
    else if (meta.mode === 'chapter') label = '逐章分析';
    else if (meta.mode === 'whole') label = '整本分析';
  }
  const title = String(meta.title || meta.bookTitle || meta.projectTitle || t.title || '').trim();
  const status = String(t.status || '');
  const progress = Math.max(0, Math.min(100, Math.round(Number(t.progress) || 0)));
  const message = String(t.message || '').trim();
  return { id: String(t.id || ''), type: String(t.type || ''), label, title, status, progress, message };
}

/**
 * 从 TaskManager.list() 的返回值（{items} 或 {total,items}）或数组里筛出非终态任务。
 * 非终态严格按 queued / running 判定（与 TaskManager 的 TERMINAL 集合互斥）。
 */
function collectActiveTasks(listResult) {
  const items = Array.isArray(listResult) ? listResult : (Array.isArray(listResult?.items) ? listResult.items : []);
  return items
    .filter((t) => t && ACTIVE_STATUSES.includes(t.status))
    .map(describeTask);
}

/**
 * 生成关闭提示框内容。
 * @param {{stage?: 'prompt'|'confirm', tasks?: Array}} opts
 * @returns {{stage:string,count:number,activeCount:number,tasks:Array,hiddenCount:number,title:string,message:string,description:string,buttons:Array<{id:string,label:string,tone:string}>,defaultChoice:string,cancelChoice:string}}
 */
function buildClosePrompt({ stage = 'prompt', tasks = [] } = {}) {
  const active = collectActiveTasks(tasks);
  const count = active.length;
  const shown = active.slice(0, MAX_TASK_LINES);
  const hiddenCount = Math.max(0, count - shown.length);
  const confirmStage = stage === 'confirm';
  let title;
  let message;
  let description;
  let buttons;
  if (confirmStage) {
    title = `还有 ${count} 个任务正在进行`;
    message = '现在关闭应用会中断这些任务，已完成进度会保留，未完成部分需要之后重新发起。';
    description = '如果想让它们继续跑完，可以先最小化到任务栏。';
    buttons = [
      { id: 'close', label: '仍要关闭', tone: 'danger' },
      { id: 'minimize', label: '最小化到任务栏', tone: 'primary' },
      { id: 'cancel', label: '取消', tone: 'ghost' },
    ];
  } else if (count > 0) {
    title = '关闭知鱼 DeepFin？';
    message = `还有 ${count} 个任务正在进行`;
    description = '最小化到任务栏会保留窗口和所有后台任务；关闭应用将退出并中断正在进行的任务。';
    buttons = [
      { id: 'minimize', label: '最小化到任务栏', tone: 'primary' },
      { id: 'close', label: '关闭应用', tone: 'danger-outline' },
      { id: 'cancel', label: '取消', tone: 'ghost' },
    ];
  } else {
    title = '关闭知鱼 DeepFin？';
    message = '当前没有正在进行的后台任务';
    description = '最小化到任务栏会保留窗口并在后台继续运行；关闭应用将退出知鱼 DeepFin。';
    buttons = [
      { id: 'minimize', label: '最小化到任务栏', tone: 'primary' },
      { id: 'close', label: '关闭应用', tone: 'danger-outline' },
      { id: 'cancel', label: '取消', tone: 'ghost' },
    ];
  }
  return {
    stage: confirmStage ? 'confirm' : 'prompt',
    count,
    activeCount: count,
    tasks: shown,
    hiddenCount,
    title,
    message,
    description,
    buttons,
    defaultChoice: 'minimize',
    cancelChoice: 'cancel',
  };
}

/**
 * 用户选择后的下一步（主进程与单测共用）：
 * - minimize / cancel 直接执行
 * - close：若首次提示且存在进行中任务 → 'confirm'（弹二次确认）；否则 'close'
 */
function nextCloseAction({ stage = 'prompt', choice, hasActiveTasks = false } = {}) {
  if (choice === 'minimize') return 'minimize';
  if (choice === 'close') {
    if (stage === 'prompt' && hasActiveTasks) return 'confirm';
    return 'close';
  }
  return 'cancel';
}

/**
 * 计算默认窗口尺寸/位置：默认 1100×720，按主屏工作区夹取并居中。
 * 小屏时最小尺寸也相应收敛（不超过工作区），避免窗口无法完整显示。
 */
function fitWindowBounds(workArea, { width = 1100, height = 720, minWidth = 1100, minHeight = 720 } = {}) {
  const area = workArea && typeof workArea === 'object' ? workArea : {};
  const aw = Math.max(320, Math.floor(Number(area.width) || width));
  const ah = Math.max(240, Math.floor(Number(area.height) || height));
  const w = Math.max(320, Math.min(Math.floor(Number(width) || 1100), aw));
  const h = Math.max(240, Math.min(Math.floor(Number(height) || 720), ah));
  const ax = Math.floor(Number(area.x) || 0);
  const ay = Math.floor(Number(area.y) || 0);
  const mw = Math.max(320, Math.min(Math.floor(Number(minWidth) || 1100), w));
  const mh = Math.max(240, Math.min(Math.floor(Number(minHeight) || 720), h));
  return {
    x: ax + Math.max(0, Math.floor((aw - w) / 2)),
    y: ay + Math.max(0, Math.floor((ah - h) / 2)),
    width: w,
    height: h,
    minWidth: mw,
    minHeight: mh,
  };
}

/**
 * v0.5.0 关闭提示框应答闸门（消除「应用内弹窗 + 原生回退框」双弹）：
 * - begin(requestId)：渲染层请求已发出，启动回退定时器（仅 renderer 模式）。
 * - ack(requestId)：渲染层弹窗真正显示后回传；匹配当前请求且仍为 renderer → 取消回退定时器（'cancel-timer'）；
 *   原生回退已出（native）→ 收起应用内弹窗（'dismiss-renderer'）；无待处理请求（迟到 ack）→ 'dismiss-renderer'；
 *   requestId 不匹配（上一轮迟到）→ 'ignore'。
 * - 定时器到期仍无 ack → 标记 native 并调用 onFallback(requestId)。
 * 时间函数可注入（单测用假定时器）。
 */
class CloseGate {
  constructor({ timeoutMs = 1500, onFallback = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    this.timeoutMs = Math.max(1, Number(timeoutMs) || 1500);
    this.onFallback = typeof onFallback === 'function' ? onFallback : () => {};
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.current = null;
  }

  _clearTimer() {
    const cur = this.current;
    if (cur && cur.timer !== null && cur.timer !== undefined) {
      try { this.clearTimer(cur.timer); } catch { /* ignore */ }
      cur.timer = null;
    }
  }

  /** 发出/重发一次渲染层请求：重新计时，mode='renderer'。 */
  begin(requestId) {
    this._clearTimer();
    if (!requestId) { this.current = null; return; }
    const entry = { requestId, mode: 'renderer', acked: false, timer: null };
    this.current = entry;
    entry.timer = this.setTimer(() => {
      const cur = this.current;
      if (!cur || cur.requestId !== requestId || cur.mode !== 'renderer') return;
      cur.timer = null;
      cur.mode = 'native';
      this.onFallback(requestId);
    }, this.timeoutMs);
  }

  /** 渲染层显示后 ack：返回 'cancel-timer' | 'dismiss-renderer' | 'ignore'。 */
  ack(requestId) {
    const cur = this.current;
    if (!cur) return 'dismiss-renderer';
    if (!requestId || cur.requestId !== requestId) return 'ignore';
    if (cur.mode === 'native') return 'dismiss-renderer';
    if (cur.mode === 'renderer') {
      this._clearTimer();
      cur.acked = true;
      cur.mode = 'acked';
      return 'cancel-timer';
    }
    return 'ignore';
  }

  /** 原生流程结束/取消/最小化/关窗时清理。 */
  finish() {
    this._clearTimer();
    this.current = null;
  }

  state() {
    if (!this.current) return null;
    return { requestId: this.current.requestId, mode: this.current.mode, acked: this.current.acked, hasTimer: this.current.timer !== null };
  }
}

module.exports = {
  CloseGate,
  ACTIVE_STATUSES,
  TERMINAL_STATUSES,
  TASK_TYPE_LABELS,
  MAX_TASK_LINES,
  describeTask,
  collectActiveTasks,
  buildClosePrompt,
  nextCloseAction,
  fitWindowBounds,
};
