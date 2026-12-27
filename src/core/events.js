/**
 * 进程内 SSE 事件中心。
 * 频道（channel）约定：
 *  - task:<taskId>  单个任务事件
 *  - book:<bookId>  某本书相关事件（分析进度等）
 *  - global         全局事件（任务创建/完成、全局画像更新）
 * 事件格式：event: <type>\ndata: <JSON>\n\n
 */
export class EventHub {
  constructor({ heartbeatMs = 15000 } = {}) {
    this._channels = new Map(); // channel -> Set<client>
    this._seq = 0;
    this._heartbeatMs = heartbeatMs;
    this._timer = setInterval(() => this._heartbeat(), heartbeatMs);
    this._timer.unref?.();
    this._closed = false;
  }

  /**
   * 注册一个 SSE 连接。会立即写响应头与 connected 注释。
   * @param {import('node:http').IncomingMessage} req
   * @param {import('node:http').ServerResponse} res
   * @param {string} channel
   */
  subscribe(req, res, channel) {
    if (this._closed) return null;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n');
    res.write(': connected\n\n');
    const client = { res, channel, connectedAt: Date.now() };
    if (!this._channels.has(channel)) this._channels.set(channel, new Set());
    this._channels.get(channel).add(client);

    const cleanup = () => {
      const set = this._channels.get(channel);
      if (set) {
        set.delete(client);
        if (set.size === 0) this._channels.delete(channel);
      }
    };
    req.on('close', cleanup);
    res.on('error', cleanup);
    return client;
  }

  /**
   * 向频道广播事件。
   * @param {string} channel
   * @param {string} type 事件名（如 progress / completed / failed）
   * @param {object} payload
   * @returns {object} 已发布的事件信封
   */
  publish(channel, type, payload = {}) {
    const envelope = { id: ++this._seq, type, channel, ts: new Date().toISOString(), ...payload };
    const set = this._channels.get(channel);
    if (set && set.size > 0) {
      const frame = `id: ${envelope.id}\nevent: ${type}\ndata: ${JSON.stringify(envelope)}\n\n`;
      for (const client of set) {
        try {
          client.res.write(frame);
        } catch {
          set.delete(client);
        }
      }
    }
    return envelope;
  }

  subscriberCount(channel) {
    return this._channels.get(channel)?.size ?? 0;
  }

  _heartbeat() {
    for (const set of this._channels.values()) {
      for (const client of set) {
        try {
          client.res.write(`: ping ${Date.now()}\n\n`);
        } catch {
          set.delete(client);
        }
      }
    }
  }

  /** 关闭所有连接与定时器（优雅退出 / 测试清理）。 */
  close() {
    this._closed = true;
    clearInterval(this._timer);
    for (const set of this._channels.values()) {
      for (const client of set) {
        try { client.res.end(); } catch { /* ignore */ }
      }
    }
    this._channels.clear();
  }
}
