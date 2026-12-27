/* 知鱼 DeepFin 占位页脚本（无依赖；只读接口，不提交 Token） */

const THEME_KEY = 'deepfin.theme';

function resolveTheme(choice) {
  if (choice === 'dark' || choice === 'light') return choice;
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function applyTheme(choice) {
  const stored = choice || localStorage.getItem(THEME_KEY) || 'system';
  document.documentElement.dataset.theme = resolveTheme(stored);
  document.documentElement.dataset.themeChoice = stored;
  for (const btn of document.querySelectorAll('[data-theme-choice]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.themeChoice === stored));
  }
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

async function getJson(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' }, cache: 'no-store' });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, ok: res.ok, body };
}

async function refresh() {
  setText('status-service', '检测中…');
  setText('status-version', '—');
  setText('status-text', '检测中…');
  setText('status-text-model', '—');
  setText('status-embedding', '检测中…');
  setText('status-embedding-model', '—');
  setText('status-token', '检测中…');

  try {
    const health = await getJson('/api/v1/health');
    if (health.ok && health.body?.ok) {
      const d = health.body.data;
      setText('status-service', '运行中');
      setText('status-version', `${d.nameZh || '知鱼'} ${d.name} v${d.version} · 已运行 ${d.uptimeSeconds}s`);
      setText('status-token', d.apiTokenRequired ? 'API Token 已启用（本页不提交 Token）' : '未启用 API Token（仅本机 127.0.0.1）');
    } else {
      setText('status-service', '服务异常');
      setText('status-version', `健康检查返回 HTTP ${health.status}`);
    }
  } catch (err) {
    setText('status-service', '无法连接服务');
    setText('status-version', String(err?.message || err));
  }

  try {
    const settings = await getJson('/api/v1/settings');
    if (settings.ok && settings.body?.ok) {
      const s = settings.body.data.settings;
      const t = s.textModel || {};
      setText('status-text', t.apiKeyConfigured ? '已配置' : '未配置（分析会返回 MODEL_NOT_CONFIGURED）');
      setText('status-text-model', `${t.provider || 'deepseek'} · ${t.model || '—'}（备用 ${t.proModel || '—'}）`);
      const e = s.embedding || {};
      const local = e.provider === 'local';
      setText('status-embedding', local ? '本地关键词（BM25）' : (e.apiKeyConfigured ? '已配置' : '未配置（自动回退本地关键词）'));
      setText('status-embedding-model', local ? '不调用外部 Embedding' : `${e.provider || 'siliconflow'} · ${e.model || '—'}`);
      if (s.apiToken?.enabled) setText('status-token', 'API Token 已启用（本页不提交 Token）');
    } else if (settings.status === 401) {
      setText('status-text', '受 API Token 保护');
      setText('status-text-model', '在请求头携带 Authorization: Bearer <token> 后可读取设置');
      setText('status-embedding', '受 API Token 保护');
      setText('status-embedding-model', '—');
    }
  } catch {
    setText('status-text', '设置读取失败');
  }
}

function initTheme() {
  let stored = 'system';
  try { stored = localStorage.getItem(THEME_KEY) || 'system'; } catch { stored = 'system'; }
  applyTheme(stored);
  for (const btn of document.querySelectorAll('[data-theme-choice]')) {
    btn.addEventListener('click', () => {
      const choice = btn.dataset.themeChoice;
      try { localStorage.setItem(THEME_KEY, choice); } catch { /* ignore */ }
      applyTheme(choice);
    });
  }
  try {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', () => {
      let current = 'system';
      try { current = localStorage.getItem(THEME_KEY) || 'system'; } catch { current = 'system'; }
      if (current === 'system') applyTheme('system');
    });
  } catch { /* ignore */ }
}

initTheme();
document.getElementById('refresh')?.addEventListener('click', refresh);
refresh();
