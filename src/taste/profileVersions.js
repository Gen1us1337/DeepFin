/**
 * 单书口味档案版本备份 / 列表 / 预览 / 回滚（v0.4.0 S3）。
 * 目录：data/books/<bookId>/profile-versions/<vid>.json；每个快照 = 完整档案 + 摘要 + 原因 + 时间；
 * 保留最近 maxVersions（默认 10）版；写快照失败不阻塞主流程（调用方决定是否 catch）。
 * 覆盖 profile 前自动快照：手动编辑保存前、重新分析/总评覆盖前、恢复旧版前。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { AppError, ErrorCodes } from '../core/errors.js';
import { atomicWriteFile, ensureDir, readJson } from '../core/atomic.js';

const BOOK_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const VID_RE = /^v_[a-z0-9_]{4,60}$/;
const MAX_VERSIONS = 10;

function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

export function summarizeProfileForVersion(profile = {}) {
  const count = (k) => (Array.isArray(profile[k]) ? profile[k].length : 0);
  return {
    overall: String(profile.overall || ''),
    mode: profile.mode || profile.stats?.mode || null,
    analyzedAt: profile.analyzedAt || null,
    manualEdited: Boolean(profile.manualEdited),
    manualEditedAt: profile.manualEditedAt || null,
    manualEditCount: Number(profile.manualEditCount) || 0,
    basedOn: profile.stats?.basedOnChapters ?? null,
    totalChapters: profile.stats?.totalChapters ?? null,
    counts: {
      style: count('style'), structure: count('structure'), content: count('content'), avoids: count('avoids'),
      plotTypes: count('plot_type_profiles'), styleScores: count('styleScores'), povStyles: count('povStyles'),
      feedback: count('feedback'),
    },
    feedbackCount: count('feedback'),
  };
}

export class ProfileVersionStore {
  /**
   * @param {{booksDir:string, now?:()=>Date, maxVersions?:number, logger?:object}} deps
   */
  constructor({ booksDir, now = () => new Date(), maxVersions = MAX_VERSIONS, logger = null }) {
    this.booksDir = booksDir;
    this.now = now;
    this.maxVersions = Math.max(1, Math.min(50, Number(maxVersions) || MAX_VERSIONS));
    this.logger = logger;
  }

  _bookDir(bookId) {
    if (typeof bookId !== 'string' || !BOOK_ID_RE.test(bookId)) throw new AppError(ErrorCodes.BOOK_NOT_FOUND, '书籍不存在', { status: 404, details: { id: bookId } });
    return path.join(this.booksDir, bookId);
  }

  _versionsDir(bookId) {
    return path.join(this._bookDir(bookId), 'profile-versions');
  }

  _file(bookId, vid) {
    if (typeof vid !== 'string' || !VID_RE.test(vid)) throw new AppError('PROFILE_VERSION_NOT_FOUND', '历史版本不存在', { status: 404, details: { vid } });
    const dir = this._versionsDir(bookId);
    const resolved = path.resolve(dir, `${vid}.json`);
    if (!resolved.startsWith(path.resolve(dir) + path.sep)) throw new AppError('PROFILE_VERSION_NOT_FOUND', '历史版本不存在', { status: 404, details: { vid } });
    return resolved;
  }

  /**
   * 写入一个快照（保留最近 maxVersions 版）。
   * @param {string} bookId
   * @param {{reason?:string, profile:object, meta?:object, extra?:object}} p
   * @returns {Promise<object|null>} 快照元数据（无档案时 null）
   */
  async snapshot(bookId, { reason = '自动备份', profile, meta = null, extra = {} } = {}) {
    if (!profile || typeof profile !== 'object' || !profile.overall) return null;
    const dir = this._versionsDir(bookId);
    await ensureDir(dir);
    const now = this.now();
    const ts = now.toISOString();
    const vid = `v_${now.getTime().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const summary = summarizeProfileForVersion(profile);
    const entry = {
      schemaVersion: 1, id: vid, bookId, createdAt: ts, reason: String(reason || '自动备份').slice(0, 60),
      title: meta?.title || profile.bookTitle || '',
      analyzedAt: profile.analyzedAt || null,
      manualEdited: Boolean(profile.manualEdited),
      manualEditedAt: profile.manualEditedAt || null,
      basedOn: summary.basedOn, totalChapters: summary.totalChapters,
      summary,
      profile: clone(profile),
      ...(extra && typeof extra === 'object' ? { extra: clone(extra) } : {}),
    };
    await atomicWriteFile(path.join(dir, `${vid}.json`), JSON.stringify(entry, null, 2) + '\n');
    await this._trim(bookId);
    return { id: vid, createdAt: ts, reason: entry.reason, manualEdited: entry.manualEdited, basedOn: entry.basedOn, totalChapters: entry.totalChapters, summary };
  }

  async _listFiles(bookId) {
    const dir = this._versionsDir(bookId);
    let names = [];
    try { names = await fsp.readdir(dir); } catch { names = []; }
    return names.filter((n) => /^v_[a-z0-9_]+\.json$/.test(n));
  }

  async _trim(bookId) {
    const files = await this._listFiles(bookId);
    if (files.length <= this.maxVersions) return;
    const dir = this._versionsDir(bookId);
    const entries = [];
    for (const f of files) {
      try {
        const j = await readJson(path.join(dir, f), null);
        entries.push({ f, createdAt: j?.createdAt || '' });
      } catch { entries.push({ f, createdAt: '' }); }
    }
    entries.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    for (const e of entries.slice(this.maxVersions)) {
      try { await fsp.unlink(path.join(dir, e.f)); } catch (err) { this.logger?.warn?.('清理旧档案版本失败', { bookId, file: e.f, message: err?.message }); }
    }
  }

  /** 版本列表（从新到旧；不含完整 profile）。 */
  async list(bookId) {
    const dir = this._versionsDir(bookId);
    const files = await this._listFiles(bookId);
    const out = [];
    for (const f of files) {
      try {
        const j = await readJson(path.join(dir, f), null);
        if (!j || !j.id) continue;
        out.push({
          id: j.id, createdAt: j.createdAt, reason: j.reason || '自动备份', title: j.title || '',
          analyzedAt: j.analyzedAt || null, manualEdited: Boolean(j.manualEdited), manualEditedAt: j.manualEditedAt || null,
          basedOn: j.basedOn ?? null, totalChapters: j.totalChapters ?? null, summary: j.summary || summarizeProfileForVersion(j.profile || {}),
        });
      } catch (err) { this.logger?.warn?.('读取档案版本失败', { bookId, file: f, message: err?.message }); }
    }
    out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return out;
  }

  /** 读取单个版本（含完整 profile）；不存在 404。 */
  async get(bookId, vid) {
    let j = null;
    try { j = await readJson(this._file(bookId, vid), null); } catch { j = null; }
    if (!j || !j.profile) throw new AppError('PROFILE_VERSION_NOT_FOUND', '历史版本不存在或已清理', { status: 404, details: { vid } });
    return j;
  }
}

/**
 * 恢复历史版本：恢复前先把当前档案快照（原因「恢复前自动备份」），再写回旧档案、重建 report.md、同步 meta。
 * @param {{bookStore:object, versionStore:ProfileVersionStore, bookId:string, vid:string, now?:()=>Date}} p
 */
export async function restoreProfileVersion({ bookStore, versionStore, bookId, vid, now = () => new Date() }) {
  const meta = await bookStore.getMeta(bookId);
  const version = await versionStore.get(bookId, vid);
  let current = null;
  try { current = await bookStore.getProfile(bookId); } catch { current = null; }
  const nowIso = now().toISOString();
  let snapshotId = null;
  if (current && current.overall) {
    try {
      const snap = await versionStore.snapshot(bookId, { reason: '恢复前自动备份', profile: current, meta });
      snapshotId = snap?.id || null;
    } catch (err) { throw new AppError(ErrorCodes.INTERNAL_ERROR, `恢复前备份当前档案失败：${err?.message || err}`, { status: 500 }); }
  }
  const next = clone(version.profile);
  next.restoredAt = nowIso;
  next.restoredFrom = version.id;
  let chapters = [];
  try { chapters = await bookStore.getChapters(bookId); } catch { chapters = []; }
  const metaForReport = { ...meta, chapterCount: chapters.length, charCount: chapters.reduce((n, c) => n + (c.charCount || String(c.content || '').replace(/\s+/g, '').length), 0) };
  const { buildReportMarkdown } = await import('./report.js');
  await bookStore.saveProfile(bookId, next);
  await bookStore.saveReport(bookId, buildReportMarkdown(next, metaForReport));
  const nextMeta = await bookStore.updateMeta(bookId, {
    analysis: {
      overall: next.overall || '',
      manualEditedAt: next.manualEditedAt || nowIso,
      supplement: typeof next.userSupplement === 'string' ? next.userSupplement : (meta.analysis?.supplement || ''),
    },
  });
  return { profile: next, meta: nextMeta, restoredFrom: version.id, backupId: snapshotId };
}
