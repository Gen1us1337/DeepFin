# src/books/encoding.js

## 职责
TXT 书籍的编码检测与解码（纯标准库 `TextDecoder`）：UTF-8（BOM/无 BOM）、UTF-16 LE/BE（BOM 与无 BOM 零字节启发式）、GB18030/GBK/Big5、兜底回退；统一换行并移除 BOM/NUL。

## 导出与签名
- `export function normalizeText(text) -> string` — 去首 BOM、`\r\n`/`\r` → `\n`、删除 `\u0000`。
- `export function decodeTextBuffer(input) -> { text:string, encoding:string, confidence:'bom'|'strict'|'fallback' }`
  - 空 Buffer → `{text:'', encoding:'utf-8', confidence:'bom'}`。
  - 顺序：BOM（UTF-8 `EF BB BF`、UTF-16LE `FF FE`、UTF-16BE `FE FF`）→ 无 BOM 的 UTF-16 启发式（前 8192 字节零字节比例 >0.1 且奇/偶位比例满足）→ 严格 UTF-8（`fatal:true`）→ `gb18030` → `gbk` → `big5`（严格）→ 宽松 UTF-16LE（若仍含代理替换符则跳过）→ `latin1`。
  - 内部辅助：`tryDecode(buffer, encoding)`、`guessUtf16(buffer)`。

## 调用方式 / 参数 / 返回
```js
import { decodeTextBuffer } from './encoding.js';
const { text, encoding, confidence } = decodeTextBuffer(buffer);
// 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030' | 'gbk' | 'big5' | 'latin1'
```
`confidence==='fallback'` 时调用方（`parseTxt`）会加 warning。GBK 文本通常被识别为 `gb18030`（GB18030 为 GBK 超集，严格解码优先尝试）。

## 依赖
Node 内置 `TextDecoder`（global）。被 `books/txtParser.js` 使用；`tests/books.test.mjs` 覆盖 BOM、无 BOM、GBK 字节与 normalizeText。

## 数据流
TXT 原始字节 → BOM/启发式/严格解码 → `normalizeText` → 交给章节切分与元信息嗅探。编码名写入 `meta.encoding` 与解析结果。

## 示例
```js
decodeTextBuffer(Buffer.from([0xef,0xbb,0xbf, ...Buffer.from('第一章 你好')]));
// { text: '第一章 你好', encoding: 'utf-8', confidence: 'bom' }
```

## 限制 / 备注
无 BOM 的 UTF-16 依赖零字节启发式（对纯 ASCII 文本可能误判）；中文 ANSI 编码按 GB18030/GBK/Big5 顺序尝试，极少数内容可能被错误解码而不报错（严格解码只看字节合法性，不判断语义）；不做 HTML/实体解码（那是 EPUB 侧）。
