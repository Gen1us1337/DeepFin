/**
 * v0.4.2 单元测试：桌面导出保存纯逻辑（electron/saveFlow.cjs）与接线静态断言。
 * 覆盖：文件名清洗（basename/非法字符/保留名/长度/空）、filters 清洗、数据校验、可写目录探测与顺序、
 * 重名自动编号、权限失败自动回退到 exports（重名再加编号）、非回退错误中文提示。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const flow = require('../electron/saveFlow.cjs');

async function tempDir(prefix = 'deepfin-save-') {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

test('v0.4.2 saveFlow：sanitizeFileName 取 basename、去非法字符、规避 Windows 保留名、限制长度', () => {
  assert.equal(flow.sanitizeFileName('..\\..\\evil/报告.md'), '报告.md');
  assert.equal(flow.sanitizeFileName('a<b>:c|d?*.txt'), 'a_b__c_d__.txt');
  assert.equal(flow.sanitizeFileName('  name .md.  '), 'name .md');
  assert.equal(flow.sanitizeFileName('CON.txt'), '_CON.txt');
  assert.equal(flow.sanitizeFileName('lpt1'), '_lpt1');
  assert.equal(flow.sanitizeFileName('../../'), flow.sanitizeFileName(''));
  assert.equal(flow.sanitizeFileName('', 'fallback.bin'), 'fallback.bin');
  assert.equal(flow.sanitizeFileName(null, 'x.md'), 'x.md');
  const long = 'a'.repeat(300) + '.txt';
  const safeLong = flow.sanitizeFileName(long);
  assert.ok(safeLong.length <= 180 && safeLong.endsWith('.txt'));
  assert.ok(!/[\\/:*?"<>|]/.test(flow.sanitizeFileName('x<>:"|?*y.md')));
});

test('v0.4.2 saveFlow：sanitizeFilters 仅保留合法 name/extensions 并限制数量', async () => {
  const out = flow.sanitizeFilters([
    { name: 'Markdown 文件', extensions: ['.md', 'MD', 'bad ext', '../x', ''] },
    { name: '', extensions: ['txt'] },
    null,
    { name: 'ZIP', extensions: [] },
    { name: 'x'.repeat(100), extensions: Array.from({ length: 20 }, (_, i) => 'e' + i) },
  ]);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0].extensions, ['md']);
  assert.equal(out[1].name, '文件');
  assert.deepEqual(out[1].extensions, ['txt']);
  assert.ok(out[2].extensions.length <= 8 && out[2].name.length <= 60);
  assert.deepEqual(flow.sanitizeFilters('bad'), []);
});

test('v0.4.2 saveFlow：toBuffer 接受 ArrayBuffer/TypedArray 并校验类型与大小上限常量', () => {
  assert.equal(flow.MAX_EXPORT_BYTES, 200 * 1024 * 1024);
  const ab = new Uint8Array([1, 2, 3]).buffer;
  assert.deepEqual([...flow.toBuffer(ab)], [1, 2, 3]);
  const u8 = new Uint8Array([9, 8, 7, 6]).subarray(1, 3);
  assert.deepEqual([...flow.toBuffer(u8)], [8, 7]);
  assert.throws(() => flow.toBuffer('text'), /文件内容无效/);
  assert.throws(() => flow.toBuffer(null), /文件内容无效/);
});

test('v0.4.2 saveFlow：可写目录真实探针按桌面→下载→文档顺序选择；全不可写回退 exports 并 mkdir', async () => {
  const calls = [];
  const fsImpl = {
    async writeFile(p) { calls.push('w:' + path.basename(p)); if (p.startsWith(path.join('C:', 'bad'))) { const e = new Error('denied'); e.code = 'EPERM'; throw e; } },
    async unlink() { calls.push('unlink'); },
    async mkdir(p) { calls.push('mkdir:' + p); },
  };
  const picked = await flow.pickDefaultDir({ candidates: [path.join('C:', 'bad'), path.join('C:', 'good')], exportsDir: path.join('C:', 'data', 'exports'), fsImpl });
  assert.equal(picked, path.join('C:', 'good'));
  assert.ok(calls.some((c) => c.startsWith('w:.deepfin-write-test-')));
  assert.ok(calls.includes('unlink'));
  const calls2 = [];
  const fsImpl2 = { async writeFile() { const e = new Error('denied'); e.code = 'EACCES'; throw e; }, async unlink() {}, async mkdir(p) { calls2.push(p); } };
  const fb = await flow.pickDefaultDir({ candidates: ['D:\\a', 'D:\\b'], exportsDir: 'D:\\data\\exports', fsImpl: fsImpl2 });
  assert.equal(fb, 'D:\\data\\exports');
  assert.deepEqual(calls2, ['D:\\data\\exports']);
  const real = await tempDir();
  try {
    assert.equal(await flow.isWritableDir(real), true);
    assert.equal(await flow.isWritableDir(path.join(real, 'not-exist')), false);
    assert.equal(await flow.pickDefaultDir({ candidates: [path.join(real, 'not-exist'), real], exportsDir: path.join(real, 'exports') }), real);
  } finally { await fsp.rm(real, { recursive: true, force: true }); }
});

test('v0.4.2 saveFlow：uniqueFileName 重名自动加 (2)(3)；writeExportFile 直接写入与权限失败回退 exports', async () => {
  const dir = await tempDir();
  const exportsDir = path.join(dir, 'exports');
  try {
    await fsp.writeFile(path.join(dir, 'report.md'), 'a');
    await fsp.writeFile(path.join(dir, 'report (2).md'), 'b');
    assert.equal(await flow.uniqueFileName(dir, 'report.md'), 'report (3).md');
    assert.equal(await flow.uniqueFileName(dir, 'new.txt'), 'new.txt');
    assert.equal(await flow.uniqueFileName(dir, 'report.md', { fsImpl: { async access(p) { if (p.endsWith('report.md')) return; const e = new Error('x'); e.code = 'ENOENT'; throw e; } } }), 'report (2).md');

    const ok = await flow.writeExportFile(path.join(dir, 'direct.bin'), Buffer.from('hello'), { exportsDir });
    assert.deepEqual(ok, { saved: true, path: path.join(dir, 'direct.bin'), fallback: false });
    assert.equal(await fsp.readFile(path.join(dir, 'direct.bin'), 'utf8'), 'hello');

    // 真实只读文件：写失败 EPERM（Windows 只读属性）→ 自动回退 exports，重名加 (2)
    const roName = 'locked.md';
    const roPath = path.join(dir, roName);
    await fsp.writeFile(roPath, 'old');
    await fsp.chmod(roPath, 0o444);
    const fb1 = await flow.writeExportFile(roPath, Buffer.from('new-content-1'), { exportsDir });
    assert.equal(fb1.saved, true); assert.equal(fb1.fallback, true); assert.equal(fb1.originalPath, roPath);
    assert.equal(fb1.path, path.join(exportsDir, roName));
    assert.equal(await fsp.readFile(fb1.path, 'utf8'), 'new-content-1');
    const fb2 = await flow.writeExportFile(roPath, Buffer.from('new-content-2'), { exportsDir });
    assert.equal(fb2.fallback, true); assert.equal(fb2.path, path.join(exportsDir, 'locked (2).md'));
    assert.equal(await fsp.readFile(fb2.path, 'utf8'), 'new-content-2');
    await fsp.chmod(roPath, 0o666);

    // 非回退错误（磁盘满）抛出中文错误，不回退
    const enospc = { async writeFile() { const e = new Error('no space'); e.code = 'ENOSPC'; throw e; }, async mkdir() { throw new Error('should not mkdir'); } };
    await assert.rejects(() => flow.writeExportFile(path.join(dir, 'x.bin'), Buffer.from('x'), { exportsDir, fsImpl: enospc }), /磁盘空间不足/);
    // 回退也失败 → 中文错误
    const failAll = { async writeFile(p) { const e = new Error('denied'); e.code = 'EPERM'; throw e; }, async mkdir() { throw Object.assign(new Error('denied'), { code: 'EPERM' }); } };
    await assert.rejects(() => flow.writeExportFile(path.join(dir, 'y.bin'), Buffer.from('y'), { exportsDir, fsImpl: failAll }), /没有写入权限/);
  } finally {
    await fsp.chmod(path.join(dir, 'locked.md'), 0o666).catch(() => {});
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('v0.4.2 saveFlow：接线静态断言（main file:save / preload saveFile / download saveBlob / 无遗漏下载入口）', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const main = await fsp.readFile(path.join(root, 'electron', 'main.cjs'), 'utf8');
  const preload = await fsp.readFile(path.join(root, 'electron', 'preload.cjs'), 'utf8');
  const dl = await fsp.readFile(path.join(root, 'public', 'js', 'download.js'), 'utf8');
  const taste = await fsp.readFile(path.join(root, 'public', 'js', 'pages', 'taste.js'), 'utf8');
  assert.ok(main.includes("ipcMain.handle('file:save'") && main.includes('DEEPFIN_SAVE_DIR') && main.includes('showSaveDialog'));
  assert.ok(main.includes('pickDefaultDir') && main.includes('writeExportFile') && main.includes("path.join(dataDir, 'exports')"));
  assert.ok(preload.includes("ipcRenderer.invoke('file:save'") && preload.includes('saveFile:'));
  assert.ok(dl.includes('export async function saveBlob') && dl.includes('window.deepfinDesktop') && dl.includes('.saveFile('));
  assert.ok(dl.includes('showFallbackNotice') && dl.includes('文件已改存到应用数据目录'));
  assert.ok(taste.includes("from '../download.js'") && taste.includes('saveBlob(blob, filename)'));
  assert.ok(!taste.includes('createObjectURL'));
  const work = await fsp.readFile(path.join(root, 'public', 'js', 'pages', 'work.js'), 'utf8');
  const art = await fsp.readFile(path.join(root, 'public', 'js', 'pages', 'art.js'), 'utf8');
  assert.ok(!/createObjectURL/.test(work) && !/createObjectURL/.test(art));
});
