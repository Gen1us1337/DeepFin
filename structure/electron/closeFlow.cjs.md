# electron/closeFlow.cjs

## 职责
Electron 关闭流程的纯逻辑模块（CommonJS，v0.4.2）：把主进程 TaskManager.list() 结果中的非终态任务（queued/running）整理成可展示摘要，生成应用内关闭提示框 / 二次确认的标题、说明、按钮与默认项，判定用户选择后的下一步；并计算默认窗口 1100×720 在屏幕工作区内的尺寸/居中位置。不依赖 electron、不读写磁盘，可在 `node --test` 直接 require。

## 导出与签名
- `ACTIVE_STATUSES`（`['queued','running']`）、`TERMINAL_STATUSES`、`TASK_TYPE_LABELS`、`MAX_TASK_LINES=6`。
- `describeTask(task) -> {id,type,label,title,status,progress,message}`：标题取 `meta.title || meta.bookTitle || meta.projectTitle || task.title`；`book_analysis` 按 `meta.mode` 区分「立即总评 / 逐章分析 / 整本分析」；progress 取整夹取 0–100。
- `collectActiveTasks(listResult) -> Array<taskSummary>`：接受 `{items}` 或数组，仅保留 `status ∈ queued/running`。
- `buildClosePrompt({stage='prompt'|'confirm', tasks=[]}) -> {stage,count,activeCount,tasks,hiddenCount,title,message,description,buttons,defaultChoice:'minimize',cancelChoice:'cancel'}`：prompt 无任务/有任务/confirm 三种文案与按钮（minimize/close/cancel；confirm 为 close「仍要关闭」danger / minimize / cancel）；`tasks` 只列前 6 项，`hiddenCount` 记录其余数量。
- `nextCloseAction({stage='prompt', choice, hasActiveTasks=false}) -> 'minimize'|'confirm'|'close'|'cancel'`：choice=close 且首次提示且存在活跃任务 → `confirm`；confirm 阶段选 close（或无活跃任务）→ `close`；其余未知/空选择 → `cancel`。
- `fitWindowBounds(workArea, {width=1100,height=720,minWidth=1100,minHeight=720}) -> {x,y,width,height,minWidth,minHeight}`：按工作区夹取宽高并居中（含 workArea.x/y 偏移）；小屏时 minWidth/minHeight 同步收敛到实际宽高。

## 调用方式
```js
const { collectActiveTasks, buildClosePrompt, nextCloseAction, fitWindowBounds } = require('./closeFlow.cjs');
const tasks = collectActiveTasks(backend.services.tasks.list({ limit: 200 }));
const prompt = buildClosePrompt({ stage: 'prompt', tasks });
const bounds = fitWindowBounds(screen.getPrimaryDisplay().workArea, { width: 1100, height: 720 });
```

## 依赖
无（纯函数；调用方提供任务列表与 workArea）。

## 数据流
TaskManager.list() → `collectActiveTasks` → `buildClosePrompt` → IPC `close:request` / 原生 `dialog.showMessageBox` 按钮 → 渲染层选择 → `nextCloseAction` → 主进程 minimize / 二次确认 / allowClose 后关闭。

## 示例
```js
nextCloseAction({ stage: 'prompt', choice: 'close', hasActiveTasks: true });  // 'confirm'
buildClosePrompt({ stage: 'confirm', tasks }).title;                        // '还有 N 个任务正在进行'
fitWindowBounds({ x: 0, y: 0, width: 1920, height: 1080 });                // 1100×720 居中 (410,180)
```

## 限制 / 备注
纯函数，不持有状态；原生对话框与渲染层状态机由 `electron/main.cjs` 维护。单测见 `tests/close-flow.test.mjs`。

## v0.5.0 增补（CloseGate 应答闸门）
- 新增 `class CloseGate({ timeoutMs=1500, onFallback, setTimer=setTimeout, clearTimer=clearTimeout })`：
  - `begin(requestId)`：清旧计时，置 `current={requestId, mode:'renderer', acked:false, timer}` 并启动回退定时器；到期且仍为 renderer 时置 `mode='native'` 并回调 `onFallback(requestId)`。
  - `ack(requestId)`：无 current（迟到 ack）或当前 mode=native → 返回 `'dismiss-renderer'`；requestId 不匹配/缺失 → `'ignore'`；mode=renderer → 清计时、acked=true、mode='acked'，返回 `'cancel-timer'`。
  - `finish()` 清计时并清空；`state()` 返回 `{requestId, mode, acked, hasTimer}` 或 null。
- `electron/main.cjs` 用 `CloseGate` 管理关闭提示框回退；单测见 `tests/close-flow.test.mjs`（ack 取消回退/无 ack 才回退/迟到 ack 收起/错配忽略）。
- 依赖/数据流：纯逻辑，无 electron/fs 依赖；由 main.cjs require。

