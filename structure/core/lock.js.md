# src/core/lock.js

## 职责
同进程内按 key 串行化的轻量异步互斥锁（不跨进程）；用于同一本书、例句库、全局画像、分析任务发起等写路径的并发保护，不同 key 互不阻塞。

## 导出与签名
- `export class KeyedLock`
  - `async run(key, fn) -> Promise<T>` — 等待该 key 前一个任务结束（无论成功/失败），执行 `fn()`（可 async），结束后释放并唤醒下一个；`fn` 抛错会传给调用方，锁仍正常释放。
  - `isBusy(key) -> boolean` — 该 key 当前是否有排队/执行中的锁。
- 内部：`_tails: Map<key, Promise>`；释放时若仍是队尾则删除条目，避免内存增长。

## 调用方式 / 参数 / 返回
```js
const lock = new KeyedLock();
const meta = await lock.run(`book:${id}`, async () => {
  const cur = await read();
  return write({ ...cur, ...patch });
});
```
- `key`：字符串，约定见 `docs/ARCHITECTURE.md` §3：`book:<id>`、`analyze:<bookId>`、`taste:rebuild`、`taste:examples`、`taste:global`。
- `fn`：`() => Promise<T> | T`。
- 返回 `fn` 的返回值；异常透传。**不要**在持有同一 key 的 `fn` 内再调用同一 key 的 `run`（会死锁）；不同 key 的嵌套也会增加阻塞风险，尽量保持锁粒度单一。

## 依赖
无内部/外部依赖。`src/app.js` 创建单例并注入 `BookStore`、`ExamplesStore`、`GlobalTasteService`、`BookAnalyzer`、路由（`taste/rebuild`）。

## 数据流
调用方 → 记下队尾 Promise → 等待前序完成 → 执行临界区 → `finally` 释放。纯内存状态；不持久化、不跨进程（多进程同时运行同一 `data/` 不受保护）。

## 示例
```js
const order = [];
const p1 = lock.run('a', async () => { order.push('a1-start'); await sleep(30); order.push('a1-end'); });
const p2 = lock.run('a', async () => { order.push('a2-start'); });
const p3 = lock.run('b', async () => { order.push('b-start'); });
await Promise.all([p1, p2, p3]); // a2-start 必在 a1-end 之后；b-start 与 a1-start 并行
```

## 限制 / 备注
仅单进程；本里程碑为单进程服务，足够。锁无超时；临界区内避免长时间外部网络调用（`taste:global` 含 03 LLM 调用是有意串行化全局画像，耗时可能较长但不会死锁）。
