# 知鱼 DeepFin v0.4.3 发布说明

发布日期：2027-01-01 · 版本号：0.4.3 · 主题：**官方 DeepSeek 生成请求 max_tokens 自动取 384K 上限**

## 改动（仅此一项规则）

- **规则**：依据用户选择的思考模式，官方 DeepSeek 的 `max_tokens` 上限统一为 **384K（393216）**（官方文档：取值范围 1–384K；未设置时默认非思考 8K / 思考 64K / 思考强度 max 时 128K，所有思考档位允许的上限均为 384K）。
- **实现**（`src/models/llm.js`）：新增 `DEEPSEEK_MAX_OUTPUT_TOKENS = 393216`、`isOfficialDeepSeekConfig(cfg)`（`provider === 'deepseek'` 或 baseUrl 主机为 `api.deepseek.com` / `*.deepseek.com`）与 `resolveRequestMaxTokens(cfg, requestedMaxTokens, { autoMax = true })`；在 `_chatOnce`（`chat()` / `chatJson()`）与 `_streamOnce`（`chatStream()`）组装请求 body 前统一使用该 helper，官方 DeepSeek 无论调用方传 8192/700/900/6000/undefined 一律发送 `max_tokens: 393216`；`autoMaxTokens` 仅为内部开关，不会进入请求体。
- **例外**：`testConnection()` 传 `autoMaxTokens:false`，连通测试仍发送 `max_tokens: 64`。
- **其它供应商**：保持调用方传入的 maxTokens 原值不变（上限未知，不乱设）。
- **未改动**：prompt、校验、重试、thinking 档位解析等其它逻辑；W34 停工的多批大纲 / JSON 审计 / 预算自适应重试改动已全部回滚，不在本版本内。
- **版本**：0.4.3（package.json / package-lock.json、启动器程序集/文件版本 0.4.3.0、settings 关于页兜底 0.4.3、测试断言 0.4.3、README-user.md 文首适用于 v0.4.3）；`structure/models/llm.js.md`、`docs/MODELS.md §14` 同步。

## 验证（按要求本轮不跑测试）

- **未运行** `npm test`、E2E、desktop-smoke、截图或任何自检；直接构建三个 exe。
- 既有测试中按旧 max_tokens 数值断言的用例（如大纲 8192、style.fit 700、关键词 900、taste.global 6000、taste.map 8192 等）未更新，后续需要时再调整。
- 真实模型调用 0；未推 GitHub、未建 Release。

## 附件（v0.4.3 本地构建，打包后补全）

| 类型 | 文件名 | 字节数 | SHA256 |
|---|---|---|---|
| 便携版 | `DeepFin-0.4.3-portable.exe` | 80,558,664 | `d5371e497349a71681a6a26cd4124e96c2ee1bf990bcb638b36979e4ca5cac6c` |
| NSIS 安装包 | `DeepFin-Setup-0.4.3.exe` | 87,956,566 | `9f1e1784cdbc1b026fb4829438635c5cecb4856849ebf246e08334eb2f3f0ba7` |
| 启动器（0.4.3.0） | `知鱼 DeepFin.exe`（GitHub 附件名 `DeepFin.exe`） | 14,336 | `851956bd0c66951c8443476d30d07484059ffeeb5940c9f26161ad181e94510d` |

- 三个 exe 均已复制到 `dist/`（构建输出先到 `tests/.tmp/build-v043/dist`）；旧 0.4.2 portable/Setup 保留未清理；`dist/data` 未动；无文件占用失败。

## 已知限制

- 官方 DeepSeek 的生成请求一律使用 384K 上限，实际生成长度仍受模型自身输出能力与停止条件约束；若供应商拒绝该值，会按原有上游错误路径返回（本轮未做真实调用验证）。
- 既有单测的旧预算断言未同步更新；本轮未运行测试与桌面冒烟，仅直接打包。
