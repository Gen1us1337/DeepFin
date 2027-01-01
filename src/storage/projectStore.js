import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, readJson, writeJson, ensureDir, removePath, exists } from '../core/atomic.js';
import { AppError, ErrorCodes } from '../core/errors.js';

const ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp)$/i;

/** 空故事圣经（项目创建时写入）。 */
export function emptyStoryBible(projectId) {
  return {
    schemaVersion: 1,
    projectId,
    revision: 1,
    updatedAt: null,
    storyCore: { logline: '', theme: '', hook: '' },
    mainPlot: { inciting: '', turn1: '', midpoint: '', turn2: '', climax: '', ending: '' },
    characters: [],
    world: { era: '', rules: [], powerSystem: '', locations: [], taboos: [], entries: [] },
    timeline: [],
    foreshadowing: [],
    history: [],
  };
}

/** 空滚动摘要。 */
export function emptySummary(projectId) {
  return { schemaVersion: 1, projectId, bookSummary: '', chapterSummaries: [], updatedAt: null };
}

/** 自动连写状态（autowrite.json）。 */
export function emptyAutoWrite() {
  return {
    active: false, paused: false, cancelling: false, taskId: null, fromChapterId: null,
    currentChapterId: null, pendingChapterIds: [], writtenChapterIds: [], skippedChapterIds: [],
    startedAt: null, updatedAt: null, pausedAt: null, completedAt: null, lastError: null,
    interrupted: false, result: null,
    // v0.5.0：限额（'all' | 正整数）、达到后动作（pause|cancel）、本批已写/本次已写、是否已达限、
    // 一次性指令（写完本章后 pause|cancel）、停止原因
    limit: 'all', after: 'pause', batchWritten: 0, writtenThisRun: 0,
    limitReached: false, afterChapterAction: null, stopReason: null,
  };
}

/**
 * 作品数据仓库：data/projects/<projectId>/ 下的全部文件读写。
 * 目录：project.json、outline.json、story-bible.json、chapters.json、summary.json、messages.json、autowrite.json、
 *       versions/<chapterId>.json、images/<fileName>。
 * 写操作经 KeyedLock('project:<id>') 串行；读操作直接读盘（原子写保证不会读到半文件）。
 * id 校验：projectId 3~80 位 [A-Za-z0-9_-]；媒体文件名白名单 + 仅 png/jpg/jpeg/webp。
 */
export class ProjectStore {
  /**
   * @param {{projectsDir:string, lock:import('../core/lock.js').KeyedLock, logger?:object, now?:()=>Date}} deps
   */
  constructor({ projectsDir, lock, logger, now = () => new Date() }) {
    this.projectsDir = projectsDir;
    this.lock = lock;
    this.logger = logger;
    this.now = now;
  }

  async init() {
    await ensureDir(this.projectsDir);
  }

  _id(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) {
      throw new AppError(ErrorCodes.PROJECT_NOT_FOUND, '作品不存在', { status: 404, details: { id: String(id).slice(0, 80) } });
    }
    return id;
  }

  _cid(cid) {
    if (typeof cid !== 'string' || !ID_RE.test(cid)) {
      throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId: String(cid).slice(0, 80) } });
    }
    return cid;
  }

  _dir(id) {
    return path.join(this.projectsDir, this._id(id));
  }

  _file(id, name) {
    return path.join(this._dir(id), name);
  }

  imagesDir(id) {
    return path.join(this._dir(id), 'images');
  }

  versionsDir(id) {
    return path.join(this._dir(id), 'versions');
  }

  _exclusive(id, fn) {
    return this.lock.run(`project:${this._id(id)}`, fn);
  }

  // ---------------- 作品 ----------------

  async getProject(id) {
    const project = await readJson(this._file(id, 'project.json'), null);
    if (!project) throw new AppError(ErrorCodes.PROJECT_NOT_FOUND, '作品不存在', { status: 404, details: { id } });
    return project;
  }

  async projectExists(id) {
    try { await fsp.access(this._file(id, 'project.json')); return true; } catch { return false; }
  }

  /** 扫描 data/projects/ 下的 project.json（损坏目录 warn 跳过）。 */
  async listProjects() {
    let entries = [];
    try { entries = await fsp.readdir(this.projectsDir, { withFileTypes: true }); } catch { entries = []; }
    const out = [];
    for (const ent of entries) {
      if (!ent.isDirectory() || !ID_RE.test(ent.name)) continue;
      try {
        const p = await readJson(path.join(this.projectsDir, ent.name, 'project.json'), null);
        if (p && p.id) out.push(p);
      } catch (err) {
        this.logger?.warn?.('跳过损坏的作品目录', { id: ent.name, message: err?.message });
      }
    }
    out.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
    return out;
  }

  /** 新建作品目录与初始文件（project 由 ProjectService 构造完整对象）。 */
  async createProject(project) {
    const id = this._id(project.id);
    const dir = this._dir(id);
    await ensureDir(dir);
    await ensureDir(this.imagesDir(id));
    await ensureDir(this.versionsDir(id));
    await writeJson(this._file(id, 'project.json'), project);
    await writeJson(this._file(id, 'story-bible.json'), emptyStoryBible(id));
    await writeJson(this._file(id, 'summary.json'), emptySummary(id));
    await writeJson(this._file(id, 'chapters.json'), [], { pretty: false });
    await writeJson(this._file(id, 'messages.json'), [], { pretty: false });
    await writeJson(this._file(id, 'autowrite.json'), emptyAutoWrite());
    await writeJson(this._file(id, 'images.json'), { schemaVersion: 1, images: [] });
    return project;
  }

  /** 读-改-写 project.json（锁内）；mutator 可原地修改并返回结果。 */
  async mutateProject(id, mutator) {
    return this._exclusive(id, async () => {
      const project = await this.getProject(id);
      const result = await mutator(project);
      project.updatedAt = this.now().toISOString();
      await writeJson(this._file(id, 'project.json'), project);
      return result === undefined ? project : result;
    });
  }

  async saveProject(project) {
    await writeJson(this._file(project.id, 'project.json'), project);
    return project;
  }

  async deleteProject(id) {
    return this._exclusive(id, async () => {
      const project = await this.getProject(id);
      const dir = this._dir(id);
      // v0.3.1：整作品目录级联删除（project.json / outline / story-bible / chapters / versions / images / 对话与连写状态等）；
      // 失败或仍有残留时给出明确错误，不静默成功。
      try { await removePath(dir); } catch (err) {
        throw new AppError(ErrorCodes.INTERNAL_ERROR, '删除作品目录失败：文件可能被占用或权限不足，请关闭占用后重试', { status: 500, details: { id, cause: err?.code || null } });
      }
      if (await exists(dir)) {
        throw new AppError(ErrorCodes.INTERNAL_ERROR, '删除作品目录失败：目录仍有残留文件，请检查文件权限后重试', { status: 500, details: { id } });
      }
      return project;
    });
  }

  // ---------------- 大纲 ----------------

  async getOutline(id) {
    await this.getProject(id);
    return readJson(this._file(id, 'outline.json'), null);
  }

  async saveOutline(id, outline) {
    return this._exclusive(id, async () => {
      await writeJson(this._file(id, 'outline.json'), outline);
      return outline;
    });
  }

  // ---------------- 故事圣经 ----------------

  async getBible(id) {
    let bible = await readJson(this._file(id, 'story-bible.json'), null);
    if (!bible) {
      await this.getProject(id); // 作品不存在 → 404；存在但缺 bible → 补空
      bible = emptyStoryBible(id);
      await writeJson(this._file(id, 'story-bible.json'), bible);
    }
    return bible;
  }

  async saveBible(id, bible) {
    return this._exclusive(id, async () => {
      await writeJson(this._file(id, 'story-bible.json'), bible);
      return bible;
    });
  }

  /** 读-改-写 story-bible.json（锁内）。 */
  async mutateBible(id, mutator) {
    return this._exclusive(id, async () => {
      await this.getProject(id);
      let bible = await readJson(this._file(id, 'story-bible.json'), null);
      if (!bible) bible = emptyStoryBible(id);
      const result = await mutator(bible);
      await writeJson(this._file(id, 'story-bible.json'), bible);
      return result === undefined ? bible : result;
    });
  }

  // ---------------- 章节 ----------------

  async getChapters(id) {
    await this.getProject(id);
    const chapters = await readJson(this._file(id, 'chapters.json'), []);
    return Array.isArray(chapters) ? chapters : [];
  }

  async getChapter(id, chapterId) {
    const chapters = await this.getChapters(id);
    const cid = this._cid(chapterId);
    const found = chapters.find((c) => c.id === cid);
    if (!found) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId: cid } });
    return found;
  }

  /** 读-改-写 chapters.json（锁内）；mutator(chapters) 原地修改并可返回值。 */
  async mutateChapters(id, mutator) {
    return this._exclusive(id, async () => {
      await this.getProject(id);
      let chapters = await readJson(this._file(id, 'chapters.json'), []);
      if (!Array.isArray(chapters)) chapters = [];
      const result = await mutator(chapters);
      await writeJson(this._file(id, 'chapters.json'), chapters, { pretty: false });
      return result === undefined ? chapters : result;
    });
  }

  async saveChapters(id, chapters) {
    await writeJson(this._file(id, 'chapters.json'), chapters, { pretty: false });
    return chapters;
  }

  // ---------------- 版本 ----------------

  /** 读取某章全部版本（按写入顺序：旧 → 新）。 */
  async getVersions(id, chapterId) {
    const cid = this._cid(chapterId);
    const list = await readJson(path.join(this.versionsDir(id), `${cid}.json`), []);
    return Array.isArray(list) ? list : [];
  }

  async appendVersion(id, chapterId, version) {
    const cid = this._cid(chapterId);
    return this._exclusive(id, async () => {
      const file = path.join(this.versionsDir(id), `${cid}.json`);
      await ensureDir(this.versionsDir(id));
      const list = await readJson(file, []);
      const arr = Array.isArray(list) ? list : [];
      arr.push(version);
      // 版本数量上限（每章保留最近 200 版，避免无界增长）
      if (arr.length > 200) arr.splice(0, arr.length - 200);
      await writeJson(file, arr, { pretty: false });
      return version;
    });
  }

  async getVersion(id, chapterId, versionId) {
    const list = await this.getVersions(id, chapterId);
    const found = list.find((v) => v.versionId === versionId);
    if (!found) throw new AppError(ErrorCodes.VERSION_NOT_FOUND, '版本不存在', { status: 404, details: { chapterId, versionId } });
    return found;
  }

  async deleteVersions(id, chapterIds) {
    for (const cid of chapterIds) {
      try { await fsp.rm(path.join(this.versionsDir(id), `${this._cid(cid)}.json`), { force: true }); } catch { /* ignore */ }
    }
  }

  // ---------------- 消息（对话） ----------------

  async getMessages(id) {
    await this.getProject(id);
    const list = await readJson(this._file(id, 'messages.json'), []);
    return Array.isArray(list) ? list : [];
  }

  async appendMessage(id, message) {
    return this._exclusive(id, async () => {
      await this.getProject(id);
      const list = await readJson(this._file(id, 'messages.json'), []);
      const arr = Array.isArray(list) ? list : [];
      arr.push(message);
      await writeJson(this._file(id, 'messages.json'), arr, { pretty: false });
      return message;
    });
  }

  // ---------------- 摘要 ----------------

  async getSummary(id) {
    await this.getProject(id);
    const s = await readJson(this._file(id, 'summary.json'), null);
    return s || emptySummary(id);
  }

  async saveSummary(id, summary) {
    return this._exclusive(id, async () => {
      summary.updatedAt = this.now().toISOString();
      await writeJson(this._file(id, 'summary.json'), summary);
      return summary;
    });
  }

  async mutateSummary(id, mutator) {
    return this._exclusive(id, async () => {
      await this.getProject(id);
      const s = (await readJson(this._file(id, 'summary.json'), null)) || emptySummary(id);
      const result = await mutator(s);
      s.updatedAt = this.now().toISOString();
      await writeJson(this._file(id, 'summary.json'), s);
      return result === undefined ? s : result;
    });
  }

  // ---------------- 自动连写状态 ----------------

  async getAutoWrite(id) {
    await this.getProject(id);
    const s = await readJson(this._file(id, 'autowrite.json'), null);
    return s ? { ...emptyAutoWrite(), ...s } : emptyAutoWrite();
  }

  async saveAutoWrite(id, state) {
    return this._exclusive(id, async () => {
      const next = { ...state, updatedAt: this.now().toISOString() };
      await writeJson(this._file(id, 'autowrite.json'), next);
      return next;
    });
  }

  async mutateAutoWrite(id, mutator) {
    return this._exclusive(id, async () => {
      await this.getProject(id);
      const cur = (await readJson(this._file(id, 'autowrite.json'), null)) || emptyAutoWrite();
      const state = { ...emptyAutoWrite(), ...cur };
      const result = await mutator(state);
      state.updatedAt = this.now().toISOString();
      await writeJson(this._file(id, 'autowrite.json'), state);
      return result === undefined ? state : result;
    });
  }

  // ---------------- 项目图片库索引（images.json） ----------------

  /** 读取项目图片库索引（不存在时返回空结构并确保作品存在）。 */
  async getImageIndex(id) {
    await this.getProject(id);
    const idx = await readJson(this._file(id, 'images.json'), null);
    if (!idx || typeof idx !== 'object' || !Array.isArray(idx.images)) return { schemaVersion: 1, images: [] };
    return idx;
  }

  /** 读-改-写 images.json（锁内）；mutator(index) 可原地修改并返回结果（默认返回 index）。 */
  async mutateImageIndex(id, mutator) {
    return this._exclusive(id, async () => {
      await this.getProject(id);
      let idx = await readJson(this._file(id, 'images.json'), null);
      if (!idx || typeof idx !== 'object' || !Array.isArray(idx.images)) idx = { schemaVersion: 1, images: [] };
      const result = await mutator(idx);
      await writeJson(this._file(id, 'images.json'), idx);
      return result === undefined ? idx : result;
    });
  }

  /** 删除项目 images/ 下的受控文件（不存在忽略）。 */
  async deleteImageFile(id, fileName) {
    const resolved = this.resolveImagePath(id, fileName);
    if (!resolved) return false;
    try { await fsp.rm(resolved, { force: true }); return true; } catch { return false; }
  }

  // ---------------- 图片 / 受控媒体路径 ----------------

  /**
   * 解析受控媒体文件路径：只允许 data/projects/<id>/images/ 下的 png/jpg/jpeg/webp 普通文件名。
   * 非法/越界返回 null（调用方返回 404）。不访问磁盘。
   */
  resolveImagePath(id, fileName) {
    if (typeof fileName !== 'string' || !FILE_RE.test(fileName) || !IMAGE_EXT_RE.test(fileName) || fileName.includes('..')) return null;
    const root = path.resolve(this.imagesDir(id));
    const resolved = path.resolve(root, fileName);
    if (!resolved.startsWith(root + path.sep)) return null;
    return resolved;
  }

  /** 把图片字节写入作品 images/ 目录（文件名由调用方生成并校验）。 */
  async writeImage(id, fileName, buffer) {
    const resolved = this.resolveImagePath(id, fileName);
    if (!resolved) throw new AppError(ErrorCodes.IMAGE_INVALID, '图片文件名非法', { status: 400, details: { fileName: String(fileName).slice(0, 80) } });
    await ensureDir(this.imagesDir(id));
    await atomicWriteFile(resolved, buffer);
    return resolved;
  }

  async imageExists(id, fileName) {
    const resolved = this.resolveImagePath(id, fileName);
    if (!resolved) return false;
    try { const st = await fsp.stat(resolved); return st.isFile(); } catch { return false; }
  }
}
