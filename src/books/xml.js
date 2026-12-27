/**
 * 轻量 XML/HTML 工具（无第三方依赖，容错优先）。
 * 仅覆盖 EPUB 解析所需：实体解码、取元素、取属性。
 */

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  hellip: '…', mdash: '—', ndash: '–', middot: '·', copy: '©', reg: '®', trade: '™',
};

/** 解码 XML/HTML 命名与数字实体。 */
export function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (m, ent) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return m; }
      }
      return m;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, ent) ? NAMED_ENTITIES[ent] : m;
  });
}

/** 解析标签属性串为对象（属性值中的实体已解码）。 */
export function parseAttrs(attrText) {
  const attrs = {};
  const re = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m;
  while ((m = re.exec(String(attrText || '')))) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

function escapeTagName(name) {
  return String(name).replace(/[^A-Za-z0-9_.:-]/g, '');
}

/**
 * 查找所有指定本地名（忽略命名空间前缀）的元素。
 * 对嵌套同名元素（如 navPoint）采用「向后找第一个闭合标签」的宽松策略，嵌套场景请逐个开始标签分析。
 * @param {string} xml
 * @param {string} localName 例如 'item'、'navPoint'（大小写敏感，按文档常见写法）
 * @returns {Array<{attrs: Record<string,string>, content: string, selfClosing: boolean, start: number, end: number}>}
 */
export function findElements(xml, localName) {
  const name = escapeTagName(localName);
  const openRe = new RegExp(`<(?:[A-Za-z_][\\w.-]*:)?${name}(?=[\\s/>])([^>]*?)(/?)>`, 'g');
  const out = [];
  let m;
  while ((m = openRe.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    const selfClosing = m[2] === '/';
    const start = m.index;
    let end = openRe.lastIndex;
    let content = '';
    if (!selfClosing) {
      const closeRe = new RegExp(`</(?:[A-Za-z_][\\w.-]*:)?${name}\\s*>`, 'g');
      closeRe.lastIndex = openRe.lastIndex;
      const cm = closeRe.exec(xml);
      if (cm) {
        content = xml.slice(openRe.lastIndex, cm.index);
        end = cm.index + cm[0].length;
        openRe.lastIndex = end;
      } else {
        end = xml.length;
      }
    }
    out.push({ attrs, content, selfClosing, start, end });
  }
  return out;
}

/** 去掉标签并解码实体，返回纯文本。 */
export function textContent(fragment) {
  return decodeEntities(String(fragment ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** 去掉命名空间前缀（'dc:title' → 'title'）。 */
export function localName(name) {
  const idx = String(name).indexOf(':');
  return idx >= 0 ? String(name).slice(idx + 1) : String(name);
}
