/**
 * v0.3.1：参考书 / 作品的统一删除流程（书卡、侧栏、作品卡、创作台共用同一确认文案与行为）。
 * - confirmDialog 二次确认（含名称 + 明确级联范围 + 不可恢复）
 * - 确认后调用 DELETE /api/v1/books/:id 或 /api/v1/projects/:id；请求期间禁用同名删除按钮防重复
 * - 成功：toast「已删除《书名》/已删除作品《书名》」并 emit books:changed / works:changed 刷新列表与侧栏
 * - 409（分析中 / 全自动连写中 / 项目有运行中任务）、404（已不存在→刷新）与其它错误给出中文提示
 * 仅做 UI 交互与错误提示；级联清理由后端完成（书目录含 chapters/、分析/会话/档案；作品目录含 images/ 等）。
 */
import * as api from './api.js';
import { icon, esc, confirmDialog, toast, errorText, emit } from './ui.js';

const busyBooks = new Set();
const busyProjects = new Set();

function displayTitle(title) {
  return String(title || '').trim() || '未命名';
}

/** 生成书籍删除确认框参数（纯函数，便于测试/复用）。 */
export function bookDeleteDialog(book) {
  const title = displayTitle(book?.title);
  return {
    title: '删除这本书？',
    confirmText: '删除书籍',
    cancelText: '取消',
    danger: true,
    html: `
      <div class="delete-confirm" data-delete-confirm="book">
        <p class="delete-confirm-lead">将永久删除《${esc(title)}》以及本机保存的全部相关数据：</p>
        <ul class="delete-confirm-list">
          <li>原文件备份与章节正文（<code>chapters.json</code>）</li>
          <li>章节独立纯文本（<code>chapters/</code> 目录下的全部 txt 与索引）</li>
          <li>口味档案、章节分析记录与检查点</li>
          <li>口味例句与向量、分析会话</li>
        </ul>
        <p class="delete-confirm-warn">${icon('trash')} 删除后不可恢复；参考书库的其他书与「我的作品」不受影响。</p>
      </div>`,
  };
}

/** 生成作品删除确认框参数（纯函数，便于测试/复用）。 */
export function projectDeleteDialog(project) {
  const title = displayTitle(project?.title);
  return {
    title: '删除这部作品？',
    confirmText: '删除作品',
    cancelText: '取消',
    danger: true,
    html: `
      <div class="delete-confirm" data-delete-confirm="project">
        <p class="delete-confirm-lead">将永久删除作品《${esc(title)}》的全部创作内容：</p>
        <ul class="delete-confirm-list">
          <li>全部章节正文与历史版本</li>
          <li>大纲、故事圣经与人物图鉴</li>
          <li>图片库与已插入的图片文件</li>
          <li>对话记录、全自动连写状态与其它创作数据</li>
        </ul>
        <p class="delete-confirm-warn">${icon('trash')} 删除后不可恢复；参考书库不受影响。</p>
      </div>`,
  };
}

/** 把删除失败错误翻译成中文可执行提示（不泄露内部堆栈）。 */
export function deleteErrorMessage(err, kind) {
  const status = Number(err?.status) || 0;
  const code = err?.code || '';
  const raw = String(err?.message || '').trim();
  if (kind === 'book') {
    if (code === 'ANALYSIS_IN_PROGRESS' || status === 409) return '这本书正在分析中，请先取消分析再删除。';
    if (code === 'BOOK_NOT_FOUND' || status === 404) return '这本书已不存在，已刷新列表。';
  } else {
    if (code === 'AUTO_WRITE_IN_PROGRESS') return '这部作品正在全自动连写中，请先暂停或取消连写后再删除。';
    if (code === 'PROJECT_BUSY' || status === 409) return '这部作品有正在运行的任务（如大纲生成），请等任务完成或取消后再删除。';
    if (code === 'PROJECT_NOT_FOUND' || status === 404) return '这部作品已不存在，已刷新列表。';
  }
  if (code === 'INTERNAL_ERROR' && raw) return raw;
  return errorText(err) || '删除失败，请稍后重试。';
}

function setButtonsBusy(kind, id, busy) {
  if (typeof document === 'undefined') return;
  const attr = kind === 'book' ? 'data-delete-book' : 'data-delete-project';
  for (const el of document.querySelectorAll('[' + attr + ']')) {
    if (el.getAttribute(attr) !== id) continue;
    if (busy) {
      el.disabled = true;
      el.setAttribute('aria-busy', 'true');
      el.classList.add('is-busy');
    } else {
      el.disabled = false;
      el.removeAttribute('aria-busy');
      el.classList.remove('is-busy');
    }
  }
}

/** 删除参考书：确认 → DELETE → 事件刷新 + toast；返回 {deleted|cancelled|missing|error|busy}。 */
export async function deleteBookFlow(book) {
  const id = String(book?.id || '');
  const title = displayTitle(book?.title);
  if (!id) return { deleted: false, error: '缺少书籍 ID' };
  if (busyBooks.has(id)) return { deleted: false, busy: true };
  if (!(await confirmDialog(bookDeleteDialog(book)))) return { deleted: false, cancelled: true };
  busyBooks.add(id);
  setButtonsBusy('book', id, true);
  try {
    await api.del('/books/' + encodeURIComponent(id));
    emit('books:changed');
    toast('已删除《' + title + '》', 'success');
    return { deleted: true, id };
  } catch (err) {
    const message = deleteErrorMessage(err, 'book');
    const missing = err?.status === 404 || err?.code === 'BOOK_NOT_FOUND';
    if (missing) {
      emit('books:changed');
      toast(message, 'warn');
      return { deleted: false, missing: true, error: message };
    }
    toast(message, 'error');
    return { deleted: false, error: message, status: err?.status || 0, code: err?.code || null };
  } finally {
    busyBooks.delete(id);
    setButtonsBusy('book', id, false);
  }
}

/** 删除作品：确认 → DELETE → 事件刷新 + toast；返回 {deleted|cancelled|missing|error|busy}。 */
export async function deleteProjectFlow(project) {
  const id = String(project?.id || '');
  const title = displayTitle(project?.title);
  if (!id) return { deleted: false, error: '缺少作品 ID' };
  if (busyProjects.has(id)) return { deleted: false, busy: true };
  if (!(await confirmDialog(projectDeleteDialog(project)))) return { deleted: false, cancelled: true };
  busyProjects.add(id);
  setButtonsBusy('project', id, true);
  try {
    await api.del('/projects/' + encodeURIComponent(id));
    emit('works:changed');
    toast('已删除作品《' + title + '》', 'success');
    return { deleted: true, id };
  } catch (err) {
    const message = deleteErrorMessage(err, 'project');
    const missing = err?.status === 404 || err?.code === 'PROJECT_NOT_FOUND';
    if (missing) {
      emit('works:changed');
      toast(message, 'warn');
      return { deleted: false, missing: true, error: message };
    }
    toast(message, 'error');
    return { deleted: false, error: message, status: err?.status || 0, code: err?.code || null };
  } finally {
    busyProjects.delete(id);
    setButtonsBusy('project', id, false);
  }
}
