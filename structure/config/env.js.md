# src/config/env.js

## 职责
解析 `.env` 文本并加载到环境对象（默认 `process.env`），供 `server.js` 读取 `.env.local`；不打印/记录任何值。

## 导出与签名
- `export function parseEnvText(text) -> Record<string,string>` — 按行解析 `KEY=VALUE`：忽略空行与 `#` 注释；支持 `export KEY=VALUE`；值若被单/双引号包裹则去引号；未加引号时去掉空白后的行尾 ` #` 注释；`\n`（字面反斜杠 n）替换为换行；键名 `[A-Za-z_][A-Za-z0-9_]*`。
- `export function loadEnvFile(file, { target = process.env, override = false } = {}) -> Record<string,string>` — 读取文件（`ENOENT` 返回 `{}`，其它读错误抛出）；把解析结果写入 `target`（`override` 为 false 时不覆盖已有非空值）；返回解析出的键值对象。
- `export function envInt(env, key, fallback) -> number` — 正整数环境变量解析，否则 fallback。

## 调用方式 / 参数 / 返回
```js
import { loadEnvFile, parseEnvText } from './src/config/env.js';
loadEnvFile('.env.local');                 // 写入 process.env（不覆盖已存在变量）
const env = parseEnvText(await fs.readFile('.env.local', 'utf8')); // 仅解析（冒烟脚本用）
```
不得将返回值写入日志/响应；`server.js` 仅在内部传给 `createApp`。

## 依赖
Node 内置 `node:fs`。被 `server.js`、`tests/smoke/real-api.mjs`（仅 `parseEnvText`）与 `tests/settings.test.mjs` 使用；`buildEnvLayer` 在 `config/settings.js` 中消费 env。

## 数据流
`.env.local` 文本 → 行解析 → 键值对象 → `process.env`（或脚本内 env）→ `SettingsStore` 的 env 层 → 与 defaults / `data/settings.json` 合并。

## 示例
```js
parseEnvText('# c\nexport A=1\nB="x y"\nC=hello # tail\n') // { A:'1', B:'x y', C:'hello' }
```

## 限制 / 备注
不支持多行值、变量展开（`$VAR`）、转义引号；格式仅覆盖常见 dotenv 子集；不做类型转换（除 `envInt`）；重复键后者覆盖前者。`.env.local` 必须保持 gitignore。
