/**
 * v0.4.2 单元测试：Electron 关闭流程纯逻辑（electron/closeFlow.cjs）
 * 覆盖：活跃任务收集（queued/running，排除终态）、提示框文案/任务列表/按钮、确认分支判定、默认窗口 1100×720 与工作区夹取居中。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const flow = require('../electron/closeFlow.cjs');

test('v0.4.2 单元：活跃任务收集只保留 queued/running，并带任务类型/书名/进度', () => {
  const list = {
    total: 5,
    items: [
      { id: 't1', type: 'book_analysis', status: 'running', progress: 42.6, meta: { title: '雾港来信', mode: 'chapter' } },
      { id: 't2', type: 'outline_generate', status: 'queued', progress: 0, meta: { title: '星海编年' } },
      { id: 't3', type: 'book_analysis', status: 'completed', progress: 100, meta: { title: '已完成的书', mode: 'whole' } },
      { id: 't4', type: 'taste_rebuild', status: 'cancelled', progress: 20, meta: {} },
      { id: 't5', type: 'auto_write', status: 'failed', progress: 10, meta: { title: '失败作品' } },
      { id: 't6', type: 'book_analysis', status: 'running', progress: 80, meta: { title: '总评中的书', mode: 'summarize' } },
      { id: 't7', type: 'chapter_analysis', status: 'queued', meta: { bookTitle: '副标题书', title: '副标题书', mode: 'chapter' } },
      null,
    ],
  };
  const active = flow.collectActiveTasks(list);
  assert.deepEqual(active.map((t) => t.id), ['t1', 't2', 't6', 't7']);
  assert.equal(active[0].label, '逐章分析');
  assert.equal(active[0].title, '雾港来信');
  assert.equal(active[0].progress, 43);
  assert.equal(active[1].label, '生成大纲');
  assert.equal(active[2].label, '立即总评');
  assert.equal(active[3].label, '逐章分析');
  assert.equal(active[3].title, '副标题书');
  // 也接受数组与空值
  assert.equal(flow.collectActiveTasks([{ id: 'x', type: 'auto_write', status: 'running' }]).length, 1);
  assert.equal(flow.collectActiveTasks(null).length, 0);
  assert.equal(flow.collectActiveTasks([{ id: 'x', type: 'auto_write', status: 'completed' }]).length, 0);
});

test('v0.4.2 单元：关闭提示框文案/按钮/默认项——无任务、有任务、二次确认', () => {
  const idle = flow.buildClosePrompt({ stage: 'prompt', tasks: [] });
  assert.equal(idle.count, 0);
  assert.equal(idle.title, '关闭知鱼 DeepFin？');
  assert.match(idle.message, /没有正在进行的后台任务/);
  assert.deepEqual(idle.buttons.map((b) => b.id), ['minimize', 'close', 'cancel']);
  assert.equal(idle.buttons[0].label, '最小化到任务栏');
  assert.equal(idle.buttons[1].label, '关闭应用');
  assert.equal(idle.buttons[2].label, '取消');
  assert.equal(idle.defaultChoice, 'minimize');
  assert.equal(idle.cancelChoice, 'cancel');

  const tasks = [];
  for (let i = 1; i <= 8; i += 1) tasks.push({ id: 't' + i, type: 'book_analysis', status: i % 2 ? 'running' : 'queued', progress: i * 10, meta: { title: '书' + i, mode: 'chapter' } });
  const busy = flow.buildClosePrompt({ stage: 'prompt', tasks });
  assert.equal(busy.count, 8);
  assert.equal(busy.tasks.length, flow.MAX_TASK_LINES);
  assert.equal(busy.hiddenCount, 2);
  assert.match(busy.message, /还有 8 个任务正在进行/);
  assert.ok(busy.description.includes('最小化到任务栏') && busy.description.includes('关闭应用'));
  assert.deepEqual(busy.buttons.map((b) => b.id), ['minimize', 'close', 'cancel']);

  const confirm = flow.buildClosePrompt({ stage: 'confirm', tasks });
  assert.equal(confirm.stage, 'confirm');
  assert.equal(confirm.title, '还有 8 个任务正在进行');
  assert.match(confirm.message, /中断/);
  assert.match(confirm.message, /已完成进度会保留/);
  assert.deepEqual(confirm.buttons.map((b) => b.id), ['close', 'minimize', 'cancel']);
  assert.equal(confirm.buttons[0].label, '仍要关闭');
  assert.equal(confirm.buttons[0].tone, 'danger');
  assert.equal(confirm.defaultChoice, 'minimize');
});

test('v0.4.2 单元：选择 → 下一步（取消/最小化/无任务直接关闭/有任务先二次确认）', () => {
  assert.equal(flow.nextCloseAction({ stage: 'prompt', choice: 'cancel', hasActiveTasks: true }), 'cancel');
  assert.equal(flow.nextCloseAction({ stage: 'prompt', choice: 'minimize', hasActiveTasks: true }), 'minimize');
  assert.equal(flow.nextCloseAction({ stage: 'prompt', choice: 'close', hasActiveTasks: false }), 'close');
  assert.equal(flow.nextCloseAction({ stage: 'prompt', choice: 'close', hasActiveTasks: true }), 'confirm');
  assert.equal(flow.nextCloseAction({ stage: 'confirm', choice: 'close', hasActiveTasks: true }), 'close');
  assert.equal(flow.nextCloseAction({ stage: 'confirm', choice: 'minimize', hasActiveTasks: true }), 'minimize');
  assert.equal(flow.nextCloseAction({ stage: 'confirm', choice: 'cancel', hasActiveTasks: true }), 'cancel');
  assert.equal(flow.nextCloseAction({ stage: 'prompt', choice: '', hasActiveTasks: false }), 'cancel');
  assert.equal(flow.nextCloseAction({ stage: 'prompt', choice: 'bogus', hasActiveTasks: true }), 'cancel');
});

test('v0.4.2 单元：默认窗口 1100×720 并在屏幕工作区居中；小屏按工作区夹取', () => {
  const big = flow.fitWindowBounds({ x: 0, y: 0, width: 1920, height: 1080 }, { width: 1100, height: 720, minWidth: 1100, minHeight: 720 });
  assert.deepEqual(big, { x: 410, y: 180, width: 1100, height: 720, minWidth: 1100, minHeight: 720 });
  const offset = flow.fitWindowBounds({ x: 100, y: 40, width: 1600, height: 860 }, { width: 1100, height: 720 });
  assert.equal(offset.width, 1100); assert.equal(offset.height, 720);
  assert.equal(offset.x, 100 + 250); assert.equal(offset.y, 40 + 70);
  const small = flow.fitWindowBounds({ x: 0, y: 0, width: 1024, height: 700 }, { width: 1100, height: 720, minWidth: 1100, minHeight: 720 });
  assert.equal(small.width, 1024); assert.equal(small.height, 700);
  assert.equal(small.minWidth, 1024); assert.equal(small.minHeight, 700);
  assert.equal(small.x, 0); assert.equal(small.y, 0);
});

test('v0.4.2 单元：主进程/预加载/渲染层接线存在（关闭拦截 + 受控 IPC + 回退对话框）', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const root = path.resolve(import.meta.dirname, '..');
  const main = await fs.readFile(path.join(root, 'electron', 'main.cjs'), 'utf8');
  const preload = await fs.readFile(path.join(root, 'electron', 'preload.cjs'), 'utf8');
  assert.ok(main.includes("mainWindow.on('close'") && main.includes('event.preventDefault()') && main.includes('requestClose(mainWindow)'));
  assert.ok(main.includes('close:respond') && main.includes('close:request') && main.includes('CLOSE_RENDERER_TIMEOUT_MS = 1500'));
  assert.ok(main.includes('dialog.showMessageBox') && main.includes('allowClose = true') && main.includes('width: bounds.width'));
  assert.ok(main.includes('fitWindowBounds') && main.includes('DEFAULT_WINDOW = Object.freeze({ width: 1100, height: 720, minWidth: 1100, minHeight: 720 })'));
  assert.ok(!/width:\s*1440/.test(main) && !/height:\s*900/.test(main));
  assert.ok(preload.includes("'close:request'") && preload.includes("'close:respond'") && preload.includes('onCloseRequest') && preload.includes('respondClose'));
  assert.ok(preload.includes("['minimize', 'close', 'cancel'].includes(choice)"));
});

test('v0.5.0 单元：CloseGate 应答闸门——ack 取消回退；无 ack 才回退原生；迟到 ack 收起应用内弹窗', async () => {
  const timers = new Map(); let tid = 0; const cleared = []; const fallbacks = [];
  const setTimer = (fn, ms) => { tid += 1; const id = tid; timers.set(id, { ms, fn: () => { timers.delete(id); fn(); } }); return id; };
  const clearTimer = (id) => { cleared.push(id); timers.delete(id); };
  const gate = new flow.CloseGate({ timeoutMs: 1500, setTimer, clearTimer, onFallback: (rid) => fallbacks.push(rid) });

  // 1) 渲染层显示后立即 ack → 取消 1.5s 回退定时器，onFallback 永不触发
  gate.begin('r1');
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, 1500);
  assert.equal(gate.ack('r1'), 'cancel-timer');
  assert.equal(timers.size, 0);
  assert.equal(fallbacks.length, 0);
  assert.equal(gate.state().mode, 'acked');
  assert.equal(gate.ack('r1'), 'ignore', '同一请求重复 ack 不应重复处理');
  gate.finish();

  // 2) 1.5s 内没有任何 ack → 定时器到期才进入 native 回退并触发 onFallback
  gate.begin('r2');
  assert.equal(fallbacks.length, 0);
  [...timers.values()][0].fn();
  assert.deepEqual(fallbacks, ['r2']);
  assert.equal(gate.state().mode, 'native');
  // 3) 原生回退已弹出、ack 迟到 → 通知收起应用内弹窗
  assert.equal(gate.ack('r2'), 'dismiss-renderer');
  gate.finish();

  // 4) 无待处理请求的迟到 ack → dismiss；上一轮 requestId 不得误伤新请求
  assert.equal(gate.ack('r2'), 'dismiss-renderer');
  gate.begin('r3');
  assert.equal(gate.ack('r2'), 'ignore');
  assert.equal(timers.size, 1);
  // 同一请求重发（confirm 阶段）重置计时；finish 清理定时器
  gate.begin('r3');
  assert.equal(timers.size, 1);
  gate.finish();
  assert.equal(timers.size, 0);
  assert.equal(gate.state(), null);

  // 5) 接线：main 用 CloseGate + close:ack；preload 暴露受控 ackCloseRequest；closeDialog 显示后立即 ack 且按 requestId 收起
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const root = path.resolve(import.meta.dirname, '..');
  const main = await fs.readFile(path.join(root, 'electron', 'main.cjs'), 'utf8');
  const preload = await fs.readFile(path.join(root, 'electron', 'preload.cjs'), 'utf8');
  const dlg = await fs.readFile(path.join(root, 'public', 'js', 'closeDialog.js'), 'utf8');
  assert.ok(main.includes('new CloseGate(') && main.includes("ipcMain.on('close:ack'") && main.includes("dismissRendererCloseDialog(win, requestId)"));
  assert.ok(main.includes('closeGate.ack(requestId)') && main.includes('closeGate.begin(pending.requestId)') && main.includes('closeGate.finish()'));
  assert.ok(preload.includes('ackCloseRequest') && preload.includes("ipcRenderer.send('close:ack'"));
  assert.ok(dlg.includes('ackCloseRequest') && dlg.includes('ackCloseRequest?.({ requestId: data.requestId })'));
  assert.ok(/显示 → 立即 ack/.test(dlg) && dlg.includes('payload.requestId !== current.requestId'));
});

