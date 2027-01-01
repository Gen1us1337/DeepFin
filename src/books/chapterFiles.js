/**
 * 机械拆章文件命名（v0.3.0，纯本地、不调 AI）：
 *   data/books/<id>/chapters/第001章-标题.txt + chapters/index.json（index → 文件映射）。
 * 安全：文件名仅取 basename、清理 Windows 非法字符、过长截断、重名加后缀；禁止路径穿越。
 */

export const CHAPTERS_DIR = 'chapters';
export const CHAPTER_INDEX_FILE = 'index.json';

export const CHAPTER_FILE_MAX_TITLE = 60;

/** 把章节标题规范为可用于文件名的片段（去章节序号前缀、非法字符、截断；空则“未命名”）。 */
export function chapterFileTitle(title, index = 0) {
  let s = String(title ?? '').replace(/\r?\n/g, ' ').trim();
  // 去掉“第一章 / 第 001 章 / Chapter 1”等序号前缀，避免文件名重复“第001章-第一章 …”
  s = s.replace(/^第\s*[0-9０-９零〇一二三四五六七八九十百千万两]+\s*[章卷节回部篇集]\s*[:：、.．·\-—]?\s*/u, '');
  s = s.replace(/^chapter\s*(?:\d+|[ivxlcdm]+)\s*[:：.\-—]?\s*/i, '');
  s = s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim();
  s = s.replace(/[. ]+$/g, '');
  if (s.length > CHAPTER_FILE_MAX_TITLE) s = s.slice(0, CHAPTER_FILE_MAX_TITLE).trim();
  if (!s) s = (Number.isInteger(index) && index >= 0 ? `第${index + 1}章` : '未命名');
  return s;
}

/** 第 index（0 基）章的文件名：第001章-标题.txt（序号至少 3 位，更多位按实际）。 */
export function chapterFileName(index, title) {
  const n = Math.max(0, Number.isInteger(index) ? index : 0);
  const num = String(n + 1).padStart(3, '0');
  return `第${num}章-${chapterFileTitle(title, n)}.txt`;
}

/** 校验/取安全 basename（只接受单个文件名，不允许 / \ ..）。非法返回 null。 */
export function safeChapterBasename(name) {
  const s = String(name ?? '');
  if (!s || s.length > 180) return null;
  if (s !== s.replace(/[\\/]/g, '')) return null;
  if (s === '.' || s === '..' || s.includes('..')) return null;
  if (/[\u0000-\u001f]/.test(s)) return null;
  if (!/\.txt$/i.test(s)) return null;
  return s;
}

/** 生成一组章节的稳定文件名清单（按 index 唯一；重名时追加 -2/-3）。 */
export function buildChapterFileManifest(chapters = []) {
  const list = (Array.isArray(chapters) ? chapters : []).map((c, i) => ({ index: Number.isInteger(c.index) ? c.index : i, title: String(c.title || `第 ${(Number.isInteger(c.index) ? c.index : i) + 1} 章`) })).sort((a, b) => a.index - b.index);
  const used = new Map();
  const files = [];
  for (const c of list) {
    const base = chapterFileName(c.index, c.title);
    const key = base.toLowerCase();
    const n = (used.get(key) || 0) + 1;
    used.set(key, n);
    const file = n === 1 ? base : base.replace(/\.txt$/i, `-${n}.txt`);
    files.push({ index: c.index, title: c.title, file });
  }
  return files;
}
