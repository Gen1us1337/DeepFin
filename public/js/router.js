/**
 * 知鱼 DeepFin · hash 路由
 * 支持：#/library（默认）、#/book/<id>、#/taste、#/works、#/work/<id>、#/settings、#/plugins
 * 刷新/直链可恢复；未知路由回退到 #/library；hash 变化时回调（由 app.js 负责渲染）。
 */

const ROUTES = [
  { name: 'library', re: /^\/library\/?$/ },
  { name: 'book', re: /^\/book\/([^/]+)\/?$/ },
  { name: 'taste', re: /^\/taste\/?$/ },
  { name: 'works', re: /^\/works\/?$/ },
  { name: 'work', re: /^\/work\/([^/]+)\/?$/ },
  { name: 'art', re: /^\/art\/?$/ },
  { name: 'settings', re: /^\/settings\/?$/ },
  { name: 'plugins', re: /^\/plugins\/?$/ },
];

/** 解析当前 location.hash（也用于测试）。 */
export function parseHash(hash = window.location.hash) {
  let raw = String(hash || '').replace(/^#/, '');
  if (!raw || raw === '/') return { name: 'library', id: null, hash: '#/library', known: true };
  const qIndex = raw.indexOf('?');
  if (qIndex >= 0) raw = raw.slice(0, qIndex);
  for (const r of ROUTES) {
    const m = r.re.exec(raw);
    if (m) return { name: r.name, id: m[1] ? decodeURIComponent(m[1]) : null, hash: `#${raw}`, known: true };
  }
  return { name: 'library', id: null, hash: '#/library', known: false };
}

/** 当前路由。 */
export function currentRoute() {
  return parseHash();
}

/** 跳转到指定 hash 路径（如 '/book/b_xxx'）；返回是否触发导航。 */
export function navigate(path) {
  const target = `#${path.startsWith('/') ? path : `/${path}`}`;
  if (window.location.hash === target) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return false;
  }
  window.location.hash = target;
  return true;
}

/** 启动路由监听；handler(route) 在初始与每次 hashchange 时调用（同一 hash 可 force 重新渲染）。 */
export function startRouter(handler) {
  const fire = () => {
    const r = parseHash();
    if (!r.known) {
      // 未知路由归一化到参考书库（replace 避免污染历史栈）
      try { window.history.replaceState(null, '', '#/library'); } catch { window.location.hash = '#/library'; }
      handler({ ...r, name: 'library', id: null, hash: '#/library' });
      return;
    }
    handler(r);
  };
  window.addEventListener('hashchange', fire);
  return { fire };
}

/** 设置页侧栏「分区快捷定位」的待滚动目标（跨路由时使用）。 */
let pendingScrollTarget = null;
export function setPendingScroll(id) { pendingScrollTarget = id; }
export function takePendingScroll() {
  const id = pendingScrollTarget;
  pendingScrollTarget = null;
  return id;
}
