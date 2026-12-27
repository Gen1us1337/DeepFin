/**
 * 按 key 串行化的轻量互斥锁（同进程内）。
 * 用途：同一本书/同一任务/例句库文件的并发写保护。
 */
export class KeyedLock {
  constructor() {
    /** @type {Map<string, Promise<void>>} */
    this._tails = new Map();
  }

  /**
   * 在 key 对应的互斥区内执行 fn；不同 key 互不阻塞。
   * @template T
   * @param {string} key
   * @param {() => Promise<T>|T} fn
   * @returns {Promise<T>}
   */
  async run(key, fn) {
    const prev = this._tails.get(key) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const tail = prev.then(() => gate, () => gate);
    this._tails.set(key, tail);
    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this._tails.get(key) === tail) this._tails.delete(key);
    }
  }

  /** 当前是否存在等待中的锁。 */
  isBusy(key) {
    return this._tails.has(key);
  }
}
