/**
 * DeepFin 示例插件：Markdown 书籍格式。
 *
 * 约定（v1）：
 *   export async function activate(context) { context.registerBookFormat({...}) }
 *
 * 解析规则（故意保持简单、可测试）：
 *   - 如有 YAML 风格头部（--- 开头，含 title:/author:），读取 title / author 后跳过头部
 *   - 第一个「# 标题」作为书名（若没有头部 title 且文件名不覆盖）
 *   - 「## 小节标题」切分章节；没有二级标题时尝试按「# 标题」切；仍没有则整篇作为一章
 *   - 纯文本内容原样保留（不做 Markdown 渲染）
 */

function parseFrontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    meta[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return { meta, body: text.slice(m[0].length) };
}

function basenameNoExt(filename) {
  const base = String(filename || '未命名').replace(/\\/g, '/').split('/').pop() || '未命名';
  return base.replace(/\.[^.]+$/, '') || '未命名';
}

/**
 * 把 Markdown 文本解析为 DeepFin 书籍结构。
 * @param {string} text
 * @param {{filename?: string}} [opts]
 * @returns {{title:string, author:string, chapters:Array<{title:string,content:string}>, warnings:string[]}}
 */
export function parseMarkdown(text, { filename } = {}) {
  const warnings = [];
  let src = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const { meta, body } = parseFrontMatter(src);
  src = body;

  const lines = src.split('\n');
  let title = meta.title || '';
  let author = meta.author || '';
  const chapters = [];
  let current = null;
  let preamble = [];
  const h1Headings = [];
  for (const line of lines) {
    const h2 = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    const h1 = !h2 && /^#\s+(.+?)\s*#*\s*$/.exec(line);
    if (h2) {
      current = { title: h2[1].trim(), lines: [] };
      chapters.push(current);
    } else if (h1) {
      h1Headings.push(h1[1].trim());
      if (chapters.length > 0) {
        // 书内再次出现一级标题：作为新的分章起点
        current = { title: h1[1].trim(), lines: [] };
        chapters.push(current);
      } else {
        current = { title: h1[1].trim(), lines: [] };
        if (h1Headings.length === 1) {
          title = title || current.title;
        } else {
          chapters.push(current);
        }
      }
    } else if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }

  let out = chapters
    .map((ch, i) => ({ title: ch.title || `第 ${i + 1} 节`, content: ch.lines.join('\n').trim() }))
    .filter((ch) => ch.content.length > 0);

  if (out.length === 0) {
    const content = src.trim();
    if (content) out = [{ title: '正文', content }];
  } else if (preamble.join('\n').trim() && chapters.length > 0) {
    out.unshift({ title: '卷首', content: preamble.join('\n').trim() });
    warnings.push('第一个章节标题之前的内容已放入「卷首」');
  }

  if (!title) title = basenameNoExt(filename);
  if (out.length === 0) warnings.push('Markdown 文档为空');
  return { title, author, chapters: out, warnings };
}

/** 插件入口：由宿主在启用时调用。 */
export function activate(context) {
  context.logger.info('示例插件已激活', { plugin: context.plugin.id, hostApi: context.host.apiVersion });
  context.registerBookFormat({
    id: 'markdown',
    name: 'Markdown 文本',
    extensions: ['md', 'markdown'],
    parse(buffer, ctx) {
      const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer ?? '');
      return parseMarkdown(text, { filename: ctx?.filename });
    },
  });
}
