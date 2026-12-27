# src/update/updateChecker.js

## 职责
自动更新检查（只检查，不下载/不覆盖）：读取 `package.json version`，用 Node fetch 请求 GitHub Releases latest（默认 `https://api.github.com/repos/Gen1us1337/DeepFin/releases/latest`）；缓存 `data/update-state.json` 24 小时；启动时非阻塞检查一次 + 每 24h 定时；`force=1` 强制刷新；开关 `autoUpdateCheck` 关闭时非强制不联网；404 → `no_release`，网络/超时 → `offline`，其它失败 → `error`，全部优雅返回（不抛 500）。

## 导出与签名
- `DEFAULT_RELEASES_URL`、`UPDATE_CHECK_INTERVAL_MS = 24*60*60*1000`。
- `normalizeVersion(v) -> string|null`（去 v 前缀；只接受数字段 1~4 段，可带 -pre/+build）；`compareVersions(a,b) -> -1|0|1`（按数字段比较，缺失段按 0，忽略预发布）。
- `class UpdateChecker`
  - `constructor({settings, filePath, version, releasesUrl=DEFAULT_RELEASES_URL, fetchImpl=fetch, logger?, now?, timeoutMs=8000, intervalMs=24h})`。
  - `init() -> Promise<void>`（幂等读缓存；损坏忽略）。
  - `getCached() -> public`（不联网；status 初始 'never'）。
  - `check({force=false}) -> public`：`!force && !autoUpdateCheck` → `{status:'disabled',hasUpdate:false, latestVersion:null,…}` 不联网；`!force` 且缓存 checkedAt 在 24h 内 → 直接返回缓存；并发调用复用同一 in-flight Promise。
  - `_doCheck()`：请求头 `User-Agent: DeepFin/<version>`、`Accept: application/vnd.github+json`，AbortController 超时；404 → no_release；非 2xx → error（HTTP 状态）；网络/超时 → offline；JSON 解析失败/无有效 tag → error；成功 → `{status:'ok', error:null, currentVersion, latestVersion, hasUpdate: compareVersions(latest,current)>0, releaseName, releaseNotes(≤12000), releaseUrl, publishedAt, checkedAt}`；结果写缓存（失败也缓存 checkedAt/status）。
  - `checkIfStale()`：开关关闭返回缓存；缓存新鲜返回缓存；否则 `check({force:false})`，异常吞掉记录日志。
  - `startScheduler()`：`setInterval(intervalMs)`（unref）+ `setImmediate` 立即检查一次（非阻塞）；`stop()` 清理定时器。
- public 字段恒含：`currentVersion, latestVersion, hasUpdate, releaseName, releaseNotes, releaseUrl, publishedAt, checkedAt, status, error?(仅失败时)`。

## 调用方式 / 参数 / 返回
`app.js` 创建并 `init`；当 `env.DEEPFIN_DISABLE_UPDATE_CHECK !== '1'` 时调用 `startScheduler()`（非阻塞），`close()` 调 `stop()`；`releasesUrl` 可由 `DEEPFIN_UPDATE_RELEASES_URL` 覆盖（便于测试）。HTTP：`GET /api/v1/update/check?force=0|1` → `{ok:true,data:public}`（HTTP 200；`force=1` 时即使开关关闭也刷新）。

## 依赖
`node:path`、`../core/atomic.js`（`atomicWriteFile/readJson/ensureDir`）、全局 `fetch`（可注入 `fetchImpl`）。无其他模块依赖。

## 数据流
settings.autoUpdateCheck + 缓存文件（时间新鲜度）→（需要时）GitHub API → 归一化/比较版本 → update-state.json → public 视图。

## 示例
```js
const checker = new UpdateChecker({ settings, filePath, version:'0.1.0' });
const r = await checker.check({ force:true }); // { status:'ok'|'no_release'|'offline'|'error'|'disabled', hasUpdate, latestVersion, … }
```
测试：`tests/creation.test.mjs`（版本比较、新/同版本、404、离线、超时、500、坏 JSON、禁用、缓存、force、持久化）、`tests/projects-api.test.mjs`（启动自动检查、HTTP 端点、开关）。
