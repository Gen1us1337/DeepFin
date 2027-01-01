# .gitignore

## 职责
防止敏感配置与本地/临时产物进入 git。覆盖：`.env.local`、`.env.*.local`；用户数据目录 `data/`；`node_modules/`、日志；测试临时目录 `tests/.tmp/`、`tests/smoke/last-smoke-result.json`、`coverage/`；设计工具产生的浏览器缓存 `design/_tools/edge-profile-*/`；系统/编辑器文件（`.DS_Store`、`Thumbs.db`、`desktop.ini`、`.idea/`、`.vscode/`、`*.swp`）。

## 导出与签名
非代码文件。规则清单见文件本身；采用 gitignore 通配语法（`dir/` 忽略目录、`*.log` 忽略后缀等）。

## 调用方式 / 参数 / 返回
由 git 自动读取；无需参数。新增忽略项时直接编辑本文件，并用 `git status --ignored` 验证。

## 依赖
git；与 `docs/DEVELOPMENT.md` §1/§10、`docs/STRUCTURE_GUIDE.md` 的豁免范围一致。

## 数据流
不参与运行时数据流；影响 `git add`/`git status` 的可见文件集合。

## 示例
```powershell
git status --ignored --short | Select-String -Pattern 'env.local|data/|tests/.tmp'
```

## 里程碑 2 增补
- 新增忽略规则：`tests/smoke/last-creative-result.json`、`tests/smoke/last-creative-image.*`（真实创作冒烟产物；与 `tests/.tmp/`、`tests/smoke/last-smoke-result.json` 一样不入库）。
- `.env.local`、`data/`、`node_modules/` 等原有规则不变；真实密钥与用户数据始终不提交。

## 里程碑 3 增补
- 新增忽略：`dist/`、`release/`（Electron 打包产物：安装包、便携版、`win-unpacked/`、启动器 exe）；`.deepfin-userdata/`、`.deepfin-runtime/`（开发/便携模式 Chromium userData 运行目录）；`tests/smoke/last-ui-result.json`、`tests/smoke/last-desktop-result.json`（浏览器/桌面自测机器可读结果）；`docs/screenshots/_fail.png`、`docs/screenshots/_desktop-fail.png`（失败截图）。
- 保留入库：`build/icon.ico`、`build/icon.png`（应用图标，构建资源）、`docs/screenshots/{light,dark,desktop}-*.png`（正式截图，README 引用）、`package-lock.json`。
- `docs/screenshots/desktop-exe-*.png`、`light-*.png`、`dark-*.png` 均为 mock 数据截图，不含真实密钥或用户数据。

---

## 里程碑 5 增补
- 新增忽略：`tests/smoke/last-art-result.json`、`tests/smoke/last-art-image.*`（`npm run smoke:art` 的真实冒烟结果与真实生成图片，仅本机查看，不入库）。`docs/screenshots/` 仍只入库 mock 截图（M5 共 37 张：33 张浏览器 + 4 张桌面 exe）；真实冒烟图不放进 docs。


---

## 里程碑 6 增补
- 新增忽略：`tests/smoke/last-release-result.json`、`tests/smoke/last-release-image.*`、`tests/smoke/last-release-export.*`（`npm run smoke:release` 组合真实冒烟的结果与真实图片；真实导出 EPUB 副本放在已忽略的 `tests/.tmp/release-export.epub`）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- 新增忽略：`tests/smoke/last-desktop-dev-result.json`、`docs/screenshots/_desktop-dev-fail.png`。其余规则不变（`.env.local`、`data/`、`dist/`、`tests/.tmp/`、`last-*` 等继续忽略）。


## v0.2.0 阶段 2 增补
- 新增忽略 `tests/smoke/last-chapter-analysis-result.json`（真实逐章分析冒烟的脱敏结果，含用量与档案摘要，不入库）。

---

## v0.2.0 阶段 3 增补
- 新增忽略 `tests/smoke/last-keywords-result.json`（真实关键词建议冒烟的脱敏结果：用量、候选词、检索摘要，不入库）。其余规则不变；`research/notes/05-关键词检索与章节相关度排序.md` 与 `research/notes/keyword-ranking.demo.js` 属于研究资料，**要入库**（不是忽略项）。

## v0.2.1 增补
- 新增忽略 `tests/smoke/last-summarize-result.json`（真实总评诊断/验收脚本 `tests/smoke/real-summarize-book.mjs` 的脱敏结果：模型/usage/finishReason/内容长度/错误 details，不含密钥或正文全文；`tests/.tmp/` 副本仍忽略）。

## v0.3.0 增补
- 新增忽略 `tests/smoke/last-token-saving-result.json`（v0.3.0 真实省 Token 冒烟结果，仅脱敏统计/usage，不入库）；其余不变。

## v0.3.2 增补
- 新增忽略 `tests/smoke/last-bigbook-result.json`（大书 536 章真实复现脱敏结果）；其余不变。

## v0.5.0 增补
- 新增忽略 `tests/smoke/last-ab-voice.json`（去 AI 味真实 A/B 结果，含模型输出片段；不入库）；其它规则不变。

