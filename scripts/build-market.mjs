#!/usr/bin/env node
/**
 * 构建示例插件市场：把 examples/plugins/ 下的插件打包为 zip，并生成市场注册表。
 *
 *   node scripts/build-market.mjs
 *
 * 产物：
 *   examples/market/packages/<pluginId>-<version>.zip   （stored ZIP，纯标准库）
 *   examples/market/registry.json                       （市场注册表）
 *
 * 注册表包含：
 *   - example-markdown-format（可安装的示例插件，源码在 examples/plugins/）
 *   - deepfin.pdf / deepfin.docx（占位条目，available:false；解析实现留待后续插件）
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZip } from '../src/core/zip.js';
import { validateManifest } from '../src/plugins/manifest.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginsSrcDir = path.join(rootDir, 'examples', 'plugins');
const marketDir = path.join(rootDir, 'examples', 'market');
const packagesDir = path.join(marketDir, 'packages');

async function listFilesRecursive(dir, base = dir) {
  const out = [];
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...(await listFilesRecursive(abs, base)));
    else if (ent.isFile()) out.push({ abs, rel: path.relative(base, abs).split(path.sep).join('/') });
  }
  return out;
}

/** 打包单个插件目录为 zip（文件位于 zip 根目录）。 */
export async function buildPluginZip(pluginDir) {
  const manifestRaw = JSON.parse((await fsp.readFile(path.join(pluginDir, 'manifest.json'), 'utf8')).replace(/^\uFEFF/, ''));
  const manifest = validateManifest(manifestRaw);
  const files = await listFilesRecursive(pluginDir);
  const zipFiles = [];
  for (const f of files) {
    zipFiles.push({ name: f.rel, data: await fsp.readFile(f.abs) });
  }
  const buffer = createZip(zipFiles);
  return { manifest, buffer, files: zipFiles.map((f) => f.name) };
}

/**
 * 构建市场（默认写入仓库的 examples/market/；测试可传 { marketDir } 写到临时目录以避免改动仓库文件）。
 * @param {{ marketDir?: string, pluginsSrcDir?: string, updatedAt?: string|Date }} [opts]
 */
export async function buildMarket({ marketDir: outMarketDir = marketDir, pluginsSrcDir: srcPluginsDir = pluginsSrcDir, updatedAt } = {}) {
  const outPackagesDir = path.join(outMarketDir, 'packages');
  await fsp.mkdir(outPackagesDir, { recursive: true });
  const srcDirs = await fsp.readdir(srcPluginsDir, { withFileTypes: true });
  const plugins = [];
  const built = [];
  for (const ent of srcDirs) {
    if (!ent.isDirectory()) continue;
    const dir = path.join(srcPluginsDir, ent.name);
    let builtInfo;
    try {
      builtInfo = await buildPluginZip(dir);
    } catch (err) {
      // 目录没有 manifest.json 时跳过（可能是说明文件）
      if (err?.code === 'ENOENT') continue;
      throw err;
    }
    const { manifest, buffer } = builtInfo;
    const zipName = `${manifest.id}-${manifest.version}.zip`;
    await fsp.writeFile(path.join(outPackagesDir, zipName), buffer);
    plugins.push({
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      author: manifest.author,
      homepage: manifest.homepage || undefined,
      apiVersion: manifest.apiVersion,
      permissions: manifest.permissions,
      category: '示例插件',
      available: true,
      downloadUrl: `packages/${zipName}`,
    });
    built.push({ id: manifest.id, zipName, bytes: buffer.length });
  }

  // 占位条目：未来由独立插件实现，当前不可下载。
  const placeholders = [
    {
      id: 'deepfin.pdf',
      name: 'PDF 解析插件',
      version: '0.0.0',
      description: '为 DeepFin 增加 PDF 书籍导入能力（占位条目：解析实现将在后续里程碑以独立插件提供，当前不可安装）。',
      author: 'DeepFin',
      apiVersion: '1',
      permissions: ['bookFormat'],
      category: '格式解析',
      available: false,
      message: 'PDF 解析插件尚未发布，当前仅占位；DeepFin 暂不支持直接导入 PDF。',
    },
    {
      id: 'deepfin.docx',
      name: 'DOCX 解析插件',
      version: '0.0.0',
      description: '为 DeepFin 增加 DOCX（Word）书籍导入能力（占位条目：解析实现将在后续里程碑以独立插件提供，当前不可安装）。',
      author: 'DeepFin',
      apiVersion: '1',
      permissions: ['bookFormat'],
      category: '格式解析',
      available: false,
      message: 'DOCX 解析插件尚未发布，当前仅占位；DeepFin 暂不支持直接导入 DOCX。',
    },
  ];

  const stamp = updatedAt instanceof Date ? updatedAt.toISOString() : (typeof updatedAt === 'string' ? updatedAt : new Date().toISOString());
  const registry = {
    schemaVersion: 1,
    name: 'DeepFin 示例插件市场',
    updatedAt: stamp,
    plugins: [...plugins, ...placeholders],
  };
  const registryPath = path.join(outMarketDir, 'registry.json');
  await fsp.writeFile(registryPath, JSON.stringify(registry, null, 2) + '\n');
  return { registry, built, registryPath };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { built, registryPath } = await buildMarket();
  console.log(`[build-market] 已生成 ${built.length} 个插件包：${built.map((b) => `${b.id}（${b.bytes} 字节）`).join('、') || '无'}`);
  console.log(`[build-market] 注册表：${registryPath}`);
}
