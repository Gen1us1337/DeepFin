/**
 * 插件市场页（#/plugins）
 * 真实数据：GET /api/v1/plugins（已安装）、GET /api/v1/market（注册表条目 + 安装状态）；
 * 操作：启用 / 禁用 / 卸载（二次确认）/ 市场安装（真实下载安装，带进行中状态与结果）/ 刷新市场；
 * PDF、DOCX 占位条目说明「插件接口已就绪，解析插件后续上架」，不可安装。
 */
import * as api from '../api.js';
import * as store from '../store.js';
import { icon, esc, emptyState, toast, errorText, confirmDialog, emit, timeAgo } from '../ui.js';

const STATUS = {
  loaded: { label: '已启用', cls: 'ok', icon: 'check' },
  disabled: { label: '已禁用', cls: '', icon: 'pause' },
  error: { label: '加载失败', cls: 'danger', icon: 'info' },
};

export async function renderPlugins(container, ctx) {
  let state = { loading: true, error: '', installed: [], market: null, marketError: '', busy: null, uploading: false };

  const installedHtml = () => {
    if (state.installed.length === 0) {
      return `<div class="card">${emptyState('globe', '还没有安装插件', '从下方市场安装插件，或上传本地插件包（zip）。内置的 TXT / EPUB 解析无需插件。')}</div>`;
    }
    return `<div class="plugin-grid">${state.installed.map((p) => {
      const st = STATUS[p.status] || STATUS.disabled;
      const busy = state.busy === `inst:${p.id}`;
      const perms = (p.permissions || []).length ? p.permissions.map((x) => `<span class="tag">${esc(x)}</span>`).join('') : '<span class="muted small">无额外权限声明</span>';
      return `<article class="card plugin-card">
        <div class="plugin-main">
          <div class="plugin-ic">${icon('sparkles')}</div>
          <div class="grow">
            <div class="row wrap gap-6 between top">
              <h3 class="plugin-name">${esc(p.name || p.id)}</h3>
              <span class="tag ${st.cls}">${icon(st.icon)} ${st.label}</span>
            </div>
            <div class="plugin-meta"><span>${esc(p.id)}</span><span class="sep">·</span><span>v${esc(p.version || '—')}</span>${p.author ? `<span class="sep">·</span><span>${esc(p.author)}</span>` : ''}${p.installedAt ? `<span class="sep">·</span><span>安装于 ${esc(timeAgo(p.installedAt))}</span>` : ''}</div>
            <p class="plugin-desc">${esc(p.description || '（无描述）')}</p>
            ${p.status === 'error' && p.error ? `<div class="import-error" role="alert">${icon('info')}<div><b>插件加载失败</b><div>${esc(p.error.message || p.error.code || '未知错误')}</div></div></div>` : ''}
            <div class="plugin-perms"><span class="tiny muted">权限声明：</span>${perms}</div>
            ${p.formats?.length ? `<div class="plugin-formats"><span class="tiny muted">注册格式：</span>${p.formats.map((f) => `<span class="tag ok">${esc(f)}</span>`).join('')}</div>` : ''}
          </div>
        </div>
        <div class="plugin-foot">
          ${p.enabled ? `<button type="button" class="btn secondary sm" data-plugin-action="disable" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''}>${icon('pause')} 禁用</button>` : `<button type="button" class="btn primary sm" data-plugin-action="enable" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''}>${icon('play')} 启用</button>`}
          <button type="button" class="btn danger-outline sm" data-plugin-action="uninstall" data-id="${esc(p.id)}" ${busy ? 'disabled' : ''}>${icon('trash')} 卸载</button>
        </div>
      </article>`;
    }).join('')}</div>`;
  };

  const marketHtml = () => {
    if (state.marketError) {
      return `<div class="card">${emptyState('info', '市场注册表读取失败', state.marketError, `<div class="row wrap justify-center"><button type="button" class="btn primary" data-plugin-action="refresh-market">${icon('refresh')} 重试</button></div>`)}</div>`;
    }
    const m = state.market;
    if (!m) return `<div class="loading-block"><span class="spinner"></span> 正在读取插件市场…</div>`;
    const items = Array.isArray(m.plugins) ? m.plugins : [];
    if (items.length === 0) return `<div class="card">${emptyState('globe', '市场暂时没有条目', '稍后点击「刷新市场」再试。', `<button type="button" class="btn secondary" data-plugin-action="refresh-market">${icon('refresh')} 刷新市场</button>`)}</div>`;
    return `<div class="plugin-grid">${items.map((e) => {
      const placeholder = e.installable === false || e.available === false;
      const busy = state.busy === `install:${e.id}`;
      const isPdfDocx = ['deepfin.pdf', 'deepfin.docx'].includes(e.id) || /PDF|DOCX/i.test(e.name || '');
      const action = e.installed
        ? `<span class="tag ok">${icon('check')} 已安装${e.installedVersion ? ` · v${esc(e.installedVersion)}` : ''}</span>${e.updateAvailable ? `<button type="button" class="btn secondary sm" data-plugin-action="install" data-id="${esc(e.id)}" ${busy ? 'disabled' : ''}>${icon('refresh')} ${busy ? '更新中…' : '更新'}</button>` : ''}`
        : placeholder
          ? `<button type="button" class="btn secondary sm" disabled title="占位条目：解析插件后续上架">${icon('clock')} 暂未上架</button>`
          : `<button type="button" class="btn primary sm" data-plugin-action="install" data-id="${esc(e.id)}" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner sm"></span> 正在安装…' : `${icon('download')} 安装`}</button>`;
      return `<article class="card plugin-card ${placeholder ? 'is-placeholder' : ''}">
        <div class="plugin-main">
          <div class="plugin-ic">${icon(isPdfDocx ? 'file' : 'sparkles')}</div>
          <div class="grow">
            <div class="row wrap gap-6 between top">
              <h3 class="plugin-name">${esc(e.name || e.id)}</h3>
              <div class="row wrap gap-6">
                ${placeholder ? `<span class="tag warn">${icon('clock')} 占位 · 未上架</span>` : (e.installed ? '<span class="tag ok">已安装</span>' : '<span class="tag accent">可安装</span>')}
              </div>
            </div>
            <div class="plugin-meta"><span>${esc(e.id)}</span><span class="sep">·</span><span>v${esc(e.version || '—')}</span>${e.author ? `<span class="sep">·</span><span>${esc(e.author)}</span>` : ''}${e.category ? `<span class="sep">·</span><span>${esc(e.category)}</span>` : ''}</div>
            <p class="plugin-desc">${esc(e.description || '')}</p>
            ${placeholder ? `<div class="modal-note">${icon('info')} ${isPdfDocx ? '插件接口已就绪，解析插件后续上架。' : '该条目暂不可安装，后续上架后可直接在此外安装。'}${e.message ? ` ${esc(e.message)}` : ''}</div>` : ''}
            <div class="plugin-perms"><span class="tiny muted">权限声明：</span>${(e.permissions || []).map((x) => `<span class="tag">${esc(x)}</span>`).join('') || '<span class="muted small">无</span>'}</div>
          </div>
        </div>
        <div class="plugin-foot">${action}</div>
      </article>`;
    }).join('')}</div>`;
  };

  const html = () => {
    if (state.loading) return `<div class="page plugins-page"><div class="loading-block"><span class="spinner"></span> 正在读取插件与市场…</div></div>`;
    const m = state.market;
    return `<div class="page plugins-page">
      <header class="page-head">
        <div><h1 class="page-title">插件市场</h1><p class="page-sub">原生的 TXT / EPUB 解析已内置；PDF、DOCX 等更多格式以插件方式扩展。插件与本程序在同一进程内运行，请只安装可信来源的插件。</p></div>
        <div class="page-actions"><button type="button" class="btn secondary" data-plugin-action="refresh-market" ${state.marketError ? '' : ''}>${icon('refresh')} 刷新市场</button></div>
      </header>
      ${state.error ? `<div class="import-error" role="alert">${icon('info')}<div><b>插件列表读取失败</b><div>${esc(state.error)}</div></div></div>` : ''}
      <section class="section">
        <div class="section-head"><h2 class="section-title">已安装插件</h2><span class="section-sub">${state.installed.length} 个已安装 · 启停即时生效</span></div>
        ${installedHtml()}
      </section>
      <section class="section" id="marketSection">
        <div class="section-head"><h2 class="section-title">插件市场</h2><span class="section-sub">${m ? `${esc(m.registry?.name || '本地注册表')}${m.registry?.updatedAt ? ` · 更新于 ${esc(timeAgo(m.registry.updatedAt))}` : ''}` : '读取中…'}</span></div>
        <div class="callout u-mb12"><span>${icon('info')}</span><div><b>PDF / DOCX 解析插件：接口已就绪，解析插件后续上架</b><div class="sub">当前市场里的 PDF、DOCX 条目为占位说明，不能安装；原生支持 TXT、EPUB，Markdown 示例插件可真实安装并注册 .md 书籍格式。</div></div></div>
        ${marketHtml()}
      </section>
      <section class="section">
        <div class="section-head"><h2 class="section-title">本地安装</h2><span class="section-sub">从本机选择一个插件 zip 包（含 manifest.json 与入口文件）</span></div>
        <div class="plugin-local card">
          <div class="grow"><b>安装本地插件包</b><div class="tiny muted">插件包上限 20MB；安装前会校验 manifest、id 与路径穿越。</div></div>
          <input type="file" id="pluginZip" accept=".zip,application/zip" hidden>
          <button type="button" class="btn secondary" data-plugin-action="pick-zip" ${state.uploading ? 'disabled' : ''}>${state.uploading ? '<span class="spinner sm"></span> 正在安装…' : `${icon('upload')} 选择 zip 安装`}</button>
        </div>
      </section>
    </div>`;
  };

  const paint = () => { if (ctx.isActive()) container.innerHTML = html(); };

  const loadAll = async (force = true) => {
    state.error = ''; state.marketError = '';
    if (force) state.loading = true;
    paint();
    try {
      state.installed = await store.loadPlugins(force);
    } catch (err) {
      state.error = errorText(err);
      state.installed = [];
    }
    try {
      state.market = await api.get('/market');
    } catch (err) {
      state.marketError = errorText(err);
    }
    state.loading = false;
    paint();
  };

  const act = async (action, id) => {
    if (action === 'refresh-market') { state.market = null; await loadAll(false); return; }
    if (action === 'pick-zip') { container.querySelector('#pluginZip')?.click(); return; }
    const key = action === 'install' ? `install:${id}` : `inst:${id}`;
    if (state.busy) return;
    if (action === 'uninstall') {
      const ok = await confirmDialog({ title: '卸载插件？', text: `将移除插件 ${id} 及其注册的格式扩展；不会影响已导入的书籍数据。`, confirmText: '卸载', danger: true });
      if (!ok) return;
    }
    state.busy = key; paint();
    try {
      if (action === 'install') {
        await api.post('/market/install', { id });
        store.invalidate('plugins');
        toast(`插件 ${id} 已安装并加载`, 'success');
      } else if (action === 'enable') {
        await api.post(`/plugins/${encodeURIComponent(id)}/enable`, {});
        store.invalidate('plugins');
        toast(`插件 ${id} 已启用`, 'success');
      } else if (action === 'disable') {
        await api.post(`/plugins/${encodeURIComponent(id)}/disable`, {});
        store.invalidate('plugins');
        toast(`插件 ${id} 已禁用`, 'success');
      } else if (action === 'uninstall') {
        await api.del(`/plugins/${encodeURIComponent(id)}`);
        store.invalidate('plugins');
        toast(`插件 ${id} 已卸载`, 'success');
      }
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      state.busy = null;
      emit('plugins:changed');
      await loadAll(true);
    }
  };

  const uploadZip = async (file) => {
    if (!file || state.uploading) return;
    if (!/\.zip$/i.test(file.name || '')) { toast('请选择 .zip 插件包', 'warn'); return; }
    state.uploading = true; paint();
    try {
      const fd = new FormData();
      fd.append('file', file, file.name);
      await api.upload('/plugins/upload', fd);
      store.invalidate('plugins');
      toast('本地插件已安装', 'success');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      state.uploading = false;
      emit('plugins:changed');
      await loadAll(true);
    }
  };

  const onClick = (ev) => {
    const btn = ev.target.closest('[data-plugin-action]');
    if (!btn || btn.disabled) return;
    act(btn.dataset.pluginAction, btn.dataset.id);
  };
  const onChange = (ev) => {
    if (ev.target?.id === 'pluginZip' && ev.target.files?.[0]) {
      const f = ev.target.files[0]; ev.target.value = '';
      uploadZip(f);
    }
  };
  container.addEventListener('click', onClick);
  container.addEventListener('change', onChange);
  ctx.onCleanup(() => { container.removeEventListener('click', onClick); container.removeEventListener('change', onChange); });
  container.innerHTML = `<div class="page plugins-page"><div class="loading-block"><span class="spinner"></span> 正在读取插件与市场…</div></div>`;
  await loadAll(true);
}
