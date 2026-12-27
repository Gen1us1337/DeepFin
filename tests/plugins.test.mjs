import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { validateManifest } from '../src/plugins/manifest.js';
import { PluginManager } from '../src/plugins/loader.js';
import { MarketManager } from '../src/plugins/market.js';
import { FormatRegistry } from '../src/books/formatRegistry.js';
import { SettingsStore } from '../src/config/settings.js';
import { createZip } from '../src/core/zip.js';
import { buildPluginZip, buildMarket } from '../scripts/build-market.mjs';
import { makeTempDir, silentLogger, startMockUpstream, ROOT } from './helpers.mjs';

const EXAMPLE_DIR = path.join(ROOT, 'examples', 'plugins', 'example-markdown-format');

function baseManifest(extra = {}) {
  return {
    id: 'test-plugin', name: '测试插件', version: '1.0.0', apiVersion: '1',
    entry: 'index.mjs', description: 'd', author: 't', permissions: ['bookFormat'],
    ...extra,
  };
}

function zipOf(files) {
  return createZip(Object.entries(files).map(([name, data]) => ({ name, data })));
}

function managerFor(pluginsDir, formats, logger = silentLogger) {
  return new PluginManager({ pluginsDir, formats, logger });
}

test('manifest：校验必填字段、id、版本、entry 越界、apiVersion 兼容性与权限', () => {
  const ok = validateManifest(baseManifest());
  assert.equal(ok.id, 'test-plugin');
  assert.deepEqual(ok.permissions, ['bookFormat']);
  assert.throws(() => validateManifest(null), (e) => e.code === 'PLUGIN_INVALID_MANIFEST');
  assert.throws(() => validateManifest(baseManifest({ id: 'BAD' })), (e) => e.code === 'PLUGIN_INVALID_MANIFEST' && e.details.field === 'id');
  assert.throws(() => validateManifest(baseManifest({ id: 'x' })), (e) => e.code === 'PLUGIN_INVALID_MANIFEST');
  assert.throws(() => validateManifest(baseManifest({ version: 'v1' })), (e) => e.code === 'PLUGIN_INVALID_MANIFEST');
  assert.throws(() => validateManifest(baseManifest({ entry: '../evil.mjs' })), (e) => e.code === 'PLUGIN_INVALID_MANIFEST');
  assert.throws(() => validateManifest(baseManifest({ entry: '/abs/index.mjs' })), (e) => e.code === 'PLUGIN_INVALID_MANIFEST');
  assert.throws(() => validateManifest(baseManifest({ entry: 'index.exe' })), (e) => e.code === 'PLUGIN_INVALID_MANIFEST');
  assert.throws(() => validateManifest(baseManifest({ permissions: 'bookFormat' })), (e) => e.code === 'PLUGIN_INVALID_MANIFEST');
  assert.throws(() => validateManifest(baseManifest({ apiVersion: '2.0' })), (e) => e.code === 'PLUGIN_INCOMPATIBLE_API' && e.status === 409);
  assert.throws(() => validateManifest(baseManifest({ apiVersion: 'abc' })), (e) => e.code === 'PLUGIN_INVALID_MANIFEST');
  const nestedOk = validateManifest(baseManifest({ entry: 'lib/main.mjs', apiVersion: '1.2.0' }));
  assert.equal(nestedOk.entry, 'lib/main.mjs');
  assert.equal(nestedOk.apiVersion, '1.2.0');
});

test('PluginManager：安装示例插件、启用/禁用/卸载、重启后自动加载', async () => {
  const dir = await makeTempDir('plugins');
  try {
    const formats = new FormatRegistry();
    formats.register({ id: 'txt', name: 'TXT', extensions: ['txt'], parse: () => ({}), source: 'builtin' });
    const mgr = managerFor(path.join(dir, 'plugins'), formats);
    await mgr.init();
    assert.deepEqual(await mgr.list(), []);

    const { buffer } = await buildPluginZip(EXAMPLE_DIR);
    const info = await mgr.installZip(buffer, { source: 'upload' });
    assert.equal(info.id, 'example-markdown-format');
    assert.equal(info.status, 'loaded');
    assert.equal(info.enabled, true);
    assert.deepEqual(info.formats, ['markdown']);
    const fmt = formats.getById('markdown');
    assert.ok(fmt);
    assert.equal(fmt.pluginId, 'example-markdown-format');
    assert.deepEqual(fmt.extensions, ['md', 'markdown']);

    const parsed = await fmt.parse(Buffer.from('# 海边笔记\n\n## 第一章 潮声\n今晚的潮声很轻。\n\n## 第二章 回信\n她把信折好。\n', 'utf8'), { filename: '海边笔记.md' });
    assert.equal(parsed.title, '海边笔记');
    assert.equal(parsed.chapters.length, 2);
    assert.equal(parsed.chapters[0].title, '第一章 潮声');
    assert.ok(parsed.chapters[0].content.includes('今晚的潮声很轻。'));
    assert.equal(parsed.chapters[1].title, '第二章 回信');

    // 重复安装被拒绝
    await assert.rejects(() => mgr.installZip(buffer), (e) => e.code === 'PLUGIN_INSTALL_FAILED' && e.status === 409);

    // 禁用 → 注销格式；再启用 → 重新加载
    const disabled = await mgr.disable('example-markdown-format');
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.status, 'disabled');
    assert.equal(formats.getById('markdown'), null);
    const enabled = await mgr.enable('example-markdown-format');
    assert.equal(enabled.status, 'loaded');
    assert.ok(formats.getById('markdown'));

    // 模拟重启：新的 FormatRegistry + PluginManager，同一 pluginsDir
    const formats2 = new FormatRegistry();
    const mgr2 = managerFor(path.join(dir, 'plugins'), formats2);
    await mgr2.init();
    assert.ok(formats2.getById('markdown'), '重启后应自动加载已启用插件并注册格式');
    const listed = await mgr2.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].status, 'loaded');

    // 禁用并重启：不再加载
    await mgr2.disable('example-markdown-format');
    const formats3 = new FormatRegistry();
    const mgr3 = managerFor(path.join(dir, 'plugins'), formats3);
    await mgr3.init();
    assert.equal(formats3.getById('markdown'), null);
    assert.equal((await mgr3.list())[0].enabled, false);

    // 卸载：目录、状态、格式都清除
    const del = await mgr3.uninstall('example-markdown-format');
    assert.deepEqual(del, { id: 'example-markdown-format', deleted: true });
    assert.deepEqual(await mgr3.list(), []);
    await assert.rejects(() => fsp.access(path.join(dir, 'plugins', 'example-markdown-format')), /ENOENT/);
    await assert.rejects(() => mgr3.enable('example-markdown-format'), (e) => e.code === 'PLUGIN_NOT_FOUND');
    await assert.rejects(() => mgr3.uninstall('nope'), (e) => e.code === 'PLUGIN_NOT_FOUND');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('PluginManager：非法 ZIP、缺 manifest、路径穿越、id 不一致与加载失败回滚', async () => {
  const dir = await makeTempDir('plugins2');
  try {
    const formats = new FormatRegistry();
    formats.register({ id: 'txt', name: 'TXT', extensions: ['txt'], parse: () => ({}), source: 'builtin' });
    const mgr = managerFor(path.join(dir, 'plugins'), formats);
    await mgr.init();

    await assert.rejects(() => mgr.installZip(Buffer.from('not a zip')), (e) => e.code === 'PLUGIN_INSTALL_FAILED' && e.status === 400);
    await assert.rejects(() => mgr.installZip(Buffer.alloc(0)), (e) => e.code === 'PLUGIN_INSTALL_FAILED');
    await assert.rejects(() => mgr.installZip(zipOf({ 'index.mjs': 'export function activate(){}' })), (e) => e.code === 'PLUGIN_INVALID_MANIFEST');
    await assert.rejects(() => mgr.installZip(zipOf({ 'manifest.json': JSON.stringify(baseManifest()), 'other.mjs': '' })), (e) => e.code === 'PLUGIN_INSTALL_FAILED' && /入口/.test(e.message));
    await assert.rejects(() => mgr.installZip(zipOf({ 'manifest.json': JSON.stringify(baseManifest()), 'index.mjs': 'export function activate(){}', '../evil.txt': 'x' })), (e) => e.code === 'PLUGIN_INSTALL_FAILED' && /非法路径/.test(e.message));
    await assert.rejects(
      () => mgr.installZip(zipOf({ 'manifest.json': JSON.stringify(baseManifest({ id: 'actual-id' })), 'index.mjs': 'export function activate(){}' }), { expectedId: 'expected-id' }),
      (e) => e.code === 'PLUGIN_INSTALL_FAILED' && /不一致/.test(e.message),
    );
    assert.deepEqual(await mgr.list(), []);

    // 加载失败（activate 抛错）→ 安装回滚，不留下目录/状态/格式
    const broken = zipOf({
      'manifest.json': JSON.stringify(baseManifest({ id: 'broken-plugin', name: '坏插件' })),
      'index.mjs': 'export function activate(context){ context.registerBookFormat({ id: "half", name: "半成品", extensions: ["half"], parse: () => ({ chapters: [] }) }); throw new Error("boom"); }',
    });
    await assert.rejects(() => mgr.installZip(broken), (e) => e.code === 'PLUGIN_LOAD_FAILED' && /boom/.test(e.message));
    assert.deepEqual(await mgr.list(), []);
    assert.equal(formats.getById('half'), null);
    await assert.rejects(() => fsp.access(path.join(dir, 'plugins', 'broken-plugin')), /ENOENT/);

    // 与内置格式冲突：启用失败且不残留注册
    const conflict = zipOf({
      'manifest.json': JSON.stringify(baseManifest({ id: 'conflict-plugin' })),
      'index.mjs': 'export function activate(context){ context.registerBookFormat({ id: "txt2", name: "占 txt", extensions: ["txt"], parse: () => ({ chapters: [] }) }); }',
    });
    await assert.rejects(() => mgr.installZip(conflict), (e) => e.code === 'PLUGIN_LOAD_FAILED' && /占用|冲突/.test(e.message));
    assert.equal(formats.list().length, 1);
    assert.deepEqual(await mgr.list(), []);

    // 没有 activate 导出
    const noActivate = zipOf({ 'manifest.json': JSON.stringify(baseManifest({ id: 'no-activate' })), 'index.mjs': 'export const foo = 1;' });
    await assert.rejects(() => mgr.installZip(noActivate), (e) => e.code === 'PLUGIN_LOAD_FAILED' && /activate/.test(e.message));

    // 损坏插件不会影响好插件安装
    const { buffer } = await buildPluginZip(EXAMPLE_DIR);
    const ok = await mgr.installZip(buffer);
    assert.equal(ok.status, 'loaded');
    assert.ok(formats.getById('markdown'));
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('PluginManager：isolate 加载失败的已装插件（状态 error，不影响其他插件）', async () => {
  const dir = await makeTempDir('plugins3');
  try {
    const pluginsDir = path.join(dir, 'plugins');
    // 手工放一个损坏 manifest 的插件目录 + 一个损坏入口的插件目录，状态文件标记 enabled
    await fsp.mkdir(path.join(pluginsDir, 'bad-entry', 'sub'), { recursive: true });
    await fsp.writeFile(path.join(pluginsDir, 'bad-entry', 'manifest.json'), JSON.stringify(baseManifest({ id: 'bad-entry', entry: 'sub/missing.mjs' })));
    await fsp.mkdir(path.join(pluginsDir, 'bad-manifest'), { recursive: true });
    await fsp.writeFile(path.join(pluginsDir, 'bad-manifest', 'manifest.json'), '{ broken');
    await fsp.writeFile(path.join(pluginsDir, 'plugins-state.json'), JSON.stringify({
      version: 1,
      plugins: {
        'bad-entry': { enabled: true, installedAt: new Date().toISOString(), source: 'local', version: '1.0.0' },
        'bad-manifest': { enabled: true, installedAt: new Date().toISOString(), source: 'local', version: '1.0.0' },
      },
    }));
    const formats = new FormatRegistry();
    const mgr = managerFor(pluginsDir, formats);
    await mgr.init(); // 不应抛错
    const list = await mgr.list();
    const badEntry = list.find((p) => p.id === 'bad-entry');
    const badManifest = list.find((p) => p.id === 'bad-manifest');
    assert.equal(badEntry.status, 'error');
    assert.match(badEntry.error.message, /入口文件不存在/);
    assert.equal(badManifest.status, 'error');
    assert.equal(formats.list().length, 0);
    // 禁用损坏插件仍可成功
    const d = await mgr.disable('bad-entry');
    assert.equal(d.enabled, false);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('MarketManager：本地注册表列表/安装/占位条目/异常注册表', async () => {
  const dir = await makeTempDir('market');
  try {
    const { buffer: exampleZip } = await buildPluginZip(EXAMPLE_DIR);
    const marketDir = path.join(dir, 'market');
    await fsp.mkdir(path.join(marketDir, 'pkgs'), { recursive: true });
    await fsp.writeFile(path.join(marketDir, 'pkgs', 'example.zip'), exampleZip);
    const registry = {
      schemaVersion: 1, name: '测试市场', updatedAt: '2026-12-27T00:00:00.000Z',
      plugins: [
        { id: 'example-markdown-format', name: 'Markdown 示例', version: '1.0.0', description: 'x', author: 'DeepFin', apiVersion: '1', permissions: ['bookFormat'], available: true, downloadUrl: 'pkgs/example.zip' },
        { id: 'deepfin.pdf', name: 'PDF 插件', version: '0.0.0', apiVersion: '1', available: false, message: '占位条目，暂不可安装' },
        { id: 'escape-plugin', name: '越界下载', version: '1.0.0', apiVersion: '1', available: true, downloadUrl: '../outside.zip' },
        { id: 'missing-file', name: '缺文件', version: '1.0.0', apiVersion: '1', available: true, downloadUrl: 'pkgs/missing.zip' },
      ],
    };
    const registryPath = path.join(marketDir, 'registry.json');
    await fsp.writeFile(registryPath, JSON.stringify(registry, null, 2));

    const formats = new FormatRegistry();
    const plugins = managerFor(path.join(dir, 'plugins'), formats);
    await plugins.init();
    const settings = new SettingsStore({ filePath: path.join(dir, 'settings.json'), env: {}, logger: silentLogger });
    await settings.ready();
    await settings.update({ market: { registryUrl: registryPath } });
    const market = new MarketManager({ plugins, settings, rootDir: dir, logger: silentLogger });

    const listed = await market.list();
    assert.equal(listed.plugins.length, 4);
    const md = listed.plugins.find((p) => p.id === 'example-markdown-format');
    assert.equal(md.installable, true);
    assert.equal(md.installed, false);
    const pdf = listed.plugins.find((p) => p.id === 'deepfin.pdf');
    assert.equal(pdf.installable, false);
    assert.equal(pdf.installed, false);
    const escape = listed.plugins.find((p) => p.id === 'escape-plugin');
    assert.equal(escape.installable, false);

    await assert.rejects(() => market.install('deepfin.pdf'), (e) => e.code === 'PLUGIN_NOT_AVAILABLE' && e.status === 409);
    await assert.rejects(() => market.install('no-such-plugin'), (e) => e.code === 'PLUGIN_NOT_FOUND' && e.status === 404);
    await assert.rejects(() => market.install('escape-plugin'), (e) => e.code === 'MARKET_INVALID');
    await assert.rejects(() => market.install('missing-file'), (e) => e.code === 'PLUGIN_NOT_AVAILABLE' && e.status === 404);

    const installed = await market.install('example-markdown-format');
    assert.equal(installed.status, 'loaded');
    assert.ok(formats.getById('markdown'));
    const listed2 = await market.list();
    const md2 = listed2.plugins.find((p) => p.id === 'example-markdown-format');
    assert.equal(md2.installed, true);
    assert.equal(md2.installedStatus, 'loaded');
    await assert.rejects(() => market.install('example-markdown-format'), (e) => e.code === 'PLUGIN_INSTALL_FAILED' && e.status === 409);

    // 默认注册表（项目自带示例市场）
    await settings.update({ market: { registryUrl: 'examples/market/registry.json' } });
    const defaultMarket = new MarketManager({ plugins, settings, rootDir: ROOT, logger: silentLogger });
    const realList = await defaultMarket.list();
    assert.ok(realList.plugins.some((p) => p.id === 'deepfin.pdf' && p.installable === false));
    assert.ok(realList.plugins.some((p) => p.id === 'example-markdown-format' && p.installable === true));

    // 异常：注册表不存在 / 非法 JSON / 缺 plugins
    await settings.update({ market: { registryUrl: path.join(dir, 'nope.json') } });
    await assert.rejects(() => market.list(), (e) => e.code === 'MARKET_UNAVAILABLE' && e.status === 502);
    const badJsonPath = path.join(dir, 'bad-registry.json');
    await fsp.writeFile(badJsonPath, '{ not json');
    await settings.update({ market: { registryUrl: badJsonPath } });
    await assert.rejects(() => market.list(), (e) => e.code === 'MARKET_INVALID' && e.status === 502);
    const noPluginsPath = path.join(dir, 'no-plugins.json');
    await fsp.writeFile(noPluginsPath, JSON.stringify({ name: 'x' }));
    await settings.update({ market: { registryUrl: noPluginsPath } });
    await assert.rejects(() => market.list(), (e) => e.code === 'MARKET_INVALID');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('MarketManager：HTTP 注册表（fetch）列表与安装；网络错误优雅报错', async () => {
  const dir = await makeTempDir('market-http');
  let upstream;
  try {
    const { buffer: exampleZip } = await buildPluginZip(EXAMPLE_DIR);
    upstream = await startMockUpstream(async (rec) => {
      if (rec.path === '/registry.json') {
        return { status: 200, body: { schemaVersion: 1, name: 'HTTP 市场', plugins: [{ id: 'example-markdown-format', name: 'MD', version: '1.0.0', apiVersion: '1', available: true, downloadUrl: 'packages/md.zip' }] } };
      }
      if (rec.path === '/packages/md.zip') return { status: 200, raw: exampleZip, contentType: 'application/zip' };
      return { status: 404, body: { error: 'not found' } };
    });
    const formats = new FormatRegistry();
    const plugins = managerFor(path.join(dir, 'plugins'), formats);
    await plugins.init();
    const settings = new SettingsStore({ filePath: path.join(dir, 'settings.json'), env: {}, logger: silentLogger });
    await settings.ready();
    await settings.update({ market: { registryUrl: `${upstream.origin}/registry.json` } });
    const market = new MarketManager({ plugins, settings, rootDir: dir, logger: silentLogger, fetchImpl: fetch, timeoutMs: 3000 });
    const listed = await market.list();
    assert.equal(listed.plugins[0].downloadUrl, 'packages/md.zip');
    assert.equal(listed.registryUrl, `${upstream.origin}/registry.json`);
    const installed = await market.install('example-markdown-format');
    assert.equal(installed.status, 'loaded');
    assert.ok(formats.getById('markdown'));
    assert.ok(upstream.requests.some((r) => r.path === '/packages/md.zip'));

    // 注册表 500 → MARKET_UNAVAILABLE
    upstream.setHandler(async () => ({ status: 500, body: { error: 'down' } }));
    await assert.rejects(() => market.list(), (e) => e.code === 'MARKET_UNAVAILABLE' && /HTTP 500/.test(e.message));
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('示例市场注册表已构建且与 build-market 脚本一致（含 example-markdown-format 与占位条目）', async () => {
  const registry = JSON.parse(await fsp.readFile(path.join(ROOT, 'examples', 'market', 'registry.json'), 'utf8'));
  assert.equal(registry.schemaVersion, 1);
  const md = registry.plugins.find((p) => p.id === 'example-markdown-format');
  assert.ok(md && md.available === true && md.downloadUrl.startsWith('packages/'));
  assert.ok(await fsp.stat(path.join(ROOT, 'examples', 'market', md.downloadUrl)));
  assert.ok(registry.plugins.some((p) => p.id === 'deepfin.pdf' && p.available === false));
  assert.ok(registry.plugins.some((p) => p.id === 'deepfin.docx' && p.available === false));
  // buildMarket 输出是幂等的（重新构建后条目 id 一致）；写到临时目录，避免改动仓库里的生成物
  const outDir = await makeTempDir('market-build');
  try {
    const { built, registry: rebuilt, registryPath } = await buildMarket({ marketDir: outDir, updatedAt: '2026-12-27T00:00:00.000Z' });
    assert.deepEqual(built.map((b) => b.id), ['example-markdown-format']);
    assert.equal(rebuilt.updatedAt, '2026-12-27T00:00:00.000Z');
    assert.equal(rebuilt.plugins.filter((p) => p.available === false).length, 2);
    assert.ok(await fsp.stat(registryPath));
    assert.ok(await fsp.stat(path.join(outDir, 'packages', 'example-markdown-format-1.0.0.zip')));
  } finally {
    await fsp.rm(outDir, { recursive: true, force: true });
  }
});
