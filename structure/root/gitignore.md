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
