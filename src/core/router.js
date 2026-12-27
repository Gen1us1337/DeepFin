/**
 * 极简路由：支持 /a/:param/b 与尾部通配 *。
 * 匹配结果包含 params（已 decodeURIComponent）与 query（URLSearchParams）。
 */
export class Router {
  constructor() {
    /** @type {Array<{method:string, pattern:string, regex:RegExp, keys:string[], wildcard:boolean, handler:Function}>} */
    this.routes = [];
  }

  /**
   * @param {'GET'|'POST'|'PUT'|'PATCH'|'DELETE'} method
   * @param {string} pattern 例如 /api/v1/books/:id/chapters/:index
   * @param {Function} handler async (ctx) => void（ctx: {req,res,params,query,url,app,rawBody?}）
   */
  add(method, pattern, handler) {
    const keys = [];
    let wildcard = false;
    const source = pattern
      .split('/')
      .map((seg) => {
        if (seg === '*') { wildcard = true; return '(.*)'; }
        if (seg.startsWith(':')) { keys.push(seg.slice(1)); return '([^/]+)'; }
        return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');
    const regex = new RegExp(`^${source || '/'}/?$`);
    this.routes.push({ method: method.toUpperCase(), pattern, regex, keys, wildcard, handler });
    return this;
  }

  get(pattern, handler) { return this.add('GET', pattern, handler); }
  post(pattern, handler) { return this.add('POST', pattern, handler); }
  put(pattern, handler) { return this.add('PUT', pattern, handler); }
  patch(pattern, handler) { return this.add('PATCH', pattern, handler); }
  delete(pattern, handler) { return this.add('DELETE', pattern, handler); }

  /**
   * 匹配请求。
   * @returns {{handler:Function, params:Record<string,string>, pattern:string}|{methodNotAllowed:true, allowed:string[]}|null}
   */
  match(method, pathname) {
    const m = String(method || 'GET').toUpperCase();
    let allowed = [];
    let pathMatched = false;
    for (const route of this.routes) {
      const hit = route.regex.exec(pathname);
      if (!hit) continue;
      pathMatched = true;
      if (route.method !== m) {
        if (!allowed.includes(route.method)) allowed.push(route.method);
        continue;
      }
      const params = {};
      route.keys.forEach((key, i) => {
        const raw = hit[i + 1] ?? '';
        try { params[key] = decodeURIComponent(raw); } catch { params[key] = raw; }
      });
      return { handler: route.handler, params, pattern: route.pattern };
    }
    if (pathMatched) return { methodNotAllowed: true, allowed };
    return null;
  }
}
