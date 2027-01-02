# scripts/build-launcher.mjs（与 scripts/launcher/DeepFinLauncher.cs）

## 职责
编译 Windows 启动器 `dist/知鱼 DeepFin.exe`：用系统自带 .NET Framework 4.x `csc.exe` 编译 `scripts/launcher/DeepFinLauncher.cs`（无第三方依赖）。启动器与 electron-builder 便携版放同一目录，作为推荐的双击入口：
- 现代 Windows（build ≥ 19041）：**原样**启动最新 `DeepFin-*-portable.exe`（不改环境、不加参数，Chromium 沙箱保持开启）；
- 旧内核（build < 19041，如本机 Windows Server 2019 17763，Chromium 渲染进程沙箱无法初始化）：仅对本次子进程设置 `ELECTRON_DISABLE_SANDBOX=1` 并追加 `--no-sandbox`，使应用可运行；
- 支持环境变量 `DEEPFIN_APP_EXE` 指定目标 exe、`DEEPFIN_FORCE_SANDBOX=1` 强制不改沙箱。

## 导出与签名
- `build-launcher.mjs`：CLI。`findCsc()` 查找 `%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`（回退 Framework 32 位）；`main()` 调 `csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /r:System.Windows.Forms.dll /win32icon:build\icon.ico /out:dist\知鱼 DeepFin.exe scripts\launcher\DeepFinLauncher.cs`；无 csc 则打印提示跳过（0），编译失败打印 stdout/stderr 并返回 1；成功打印产物大小。
- `DeepFinLauncher.cs`：`[STAThread] static int Main(string[] args)`：读注册表 `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\CurrentBuildNumber` 判定内核 → 旧内核设进程级 `ELECTRON_DISABLE_SANDBOX=1` → `FindTarget(dir)`（`DEEPFIN_APP_EXE` → `DeepFin-*-portable.exe` 取排序最后 → `win-unpacked\*.exe` 优先非 electron 名）→ 拼接引用参数（必要时旧内核追加 `--no-sandbox`）→ `Process.Start(new ProcessStartInfo(target, args){UseShellExecute=false, WorkingDirectory=dir})` → `WaitForExit()` 返回子进程退出码；异常弹 MessageBox 返回 1；找不到目标弹提示返回 1。

## 调用方式 / 参数 / 返回
`node scripts/build-launcher.mjs`（`npm run launcher`；`npm run build:win` 最后一步）。参数：`dist\知鱼 DeepFin.exe [原样透传给主程序的参数…]`。启动器自身不解析 `--remote-debugging-port` 等参数，只透传。

## 依赖
系统 `csc.exe`（.NET Framework 4.x，本机 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` 存在）；`System.Windows.Forms.dll`；`build/icon.ico`（可选）。产物 `dist/知鱼 DeepFin.exe` 被 `start.bat`、`tests/ui/desktop-smoke.mjs` 优先选用。

## 数据流
双击/`start.bat`/自测 → 启动器 → 判定 OS build → （旧内核）设置 env+参数 → 启动便携版 stub → 解压到临时目录并运行 Electron 应用 → `electron/main.cjs` 解析 `PORTABLE_EXECUTABLE_DIR` → 数据写 `dist\data`、userData `dist\.deepfin-runtime`。启动器等待并透传退出码；Electron 正常退出后 stub 与启动器依次退出。

## 示例
```text
$ npm.cmd run launcher
[build-launcher] 已生成 dist/知鱼 DeepFin.exe（6 KB）
$ dist\知鱼 DeepFin.exe --remote-debugging-port=9222
```

## 限制 / 备注
- 启动器自身是 WinExe，不创建控制台窗口；MessageBox 提示仅在缺少目标 exe 或启动异常时出现。
- 仅在旧内核上关闭 Chromium 沙箱（取舍说明见 `docs/DESKTOP.md`）；现代 Windows 不受影响。
- 需要 .NET Framework 4.x（Windows 10/11 自带）；无 csc 的构建机只生成 portable/nsis，不生成启动器（脚本跳过且不失败）。若双击 `dist\知鱼 DeepFin.exe` 提示找不到目标，请确认 portable exe 与它同目录（先完成 `npm run build:win`）。
- `dist/` 不入库，启动器随构建生成；源码 `scripts/launcher/DeepFinLauncher.cs` 入库。

---

## v0.2.0 阶段 3 增补
- 启动器源码 `scripts/launcher/DeepFinLauncher.cs` 的程序集/文件版本由 `0.1.0.0` 更新为 `0.2.0.0`，与 `package.json` 的 0.2.0 构建对应；编译逻辑、旧内核 `--no-sandbox` 兼容与查找目标规则不变（`DeepFin-*-portable.exe` 按名称排序取最后一个，因此 0.2.0 打包后优先于旧 0.1.0；构建完成后已清理旧 0.1.0 产物避免混淆）。
- 启动器大小随图标/版本信息略变；产物仍为 `dist/知鱼 DeepFin.exe`，SHA256 以最终构建为准（见 `docs/RELEASE_NOTES_v0.2.0.md`）。

## v0.2.1 增补
- 启动器源码版本更新为 `0.2.1.0`，配合 `package.json` 0.2.1 便携版；查找目标仍按 `DeepFin-*-portable.exe` 名称排序取最后一个（旧 0.2.0 exe 构建后清理），编译参数/查找逻辑/旧内核 `--no-sandbox` 行为不变。最终文件大小/SHA256 见 `docs/RELEASE_NOTES_v0.2.1.md`。

## v0.3.0 增补
- 启动器源码 scripts/launcher/DeepFinLauncher.cs 的程序集/文件版本升为 0.3.0.0；构建脚本逻辑不变，产物 dist/知鱼 DeepFin.exe 的 FileVersion 应为 0.3.0.0。打包命令与 DESKTOP.md §12.2 相同（--config.electronDist + node scripts/build-launcher.mjs）。

## v0.3.1 增补
- 启动器源码 scripts/launcher/DeepFinLauncher.cs 程序集/文件版本升为 0.3.1.0；构建流程不变。

## v0.3.2 增补
- 启动器源码 scripts/launcher/DeepFinLauncher.cs 程序集/文件版本升为 0.3.2.0；构建流程不变。

---

## v0.4.0 增补
- 启动器程序集版本源（`scripts/launcher/DeepFinLauncher.cs` 的 AssemblyVersion/AssemblyFileVersion）升至 `0.4.0.0`；构建脚本逻辑不变。


---

### v0.4.1
- 启动器程序集版本源升至 `0.4.1.0`（`scripts/launcher/DeepFinLauncher.cs`）；脚本逻辑不变。



## v0.4.2 增补
- 启动器源码 `scripts/launcher/DeepFinLauncher.cs` 的 AssemblyVersion/AssemblyFileVersion 升为 **0.4.2.0**；构建命令不变（见 docs/DESKTOP.md §12.2）。

## v0.5.0 增补
- scripts/launcher/DeepFinLauncher.cs 的 AssemblyVersion/FileVersion 升到 0.5.0.0；启动器逻辑不变。

## v0.5.1 增补
- scripts/launcher/DeepFinLauncher.cs 的 AssemblyVersion / AssemblyFileVersion 升到 0.5.1.0；启动器逻辑不变。

## v0.5.2 增补
- scripts/launcher/DeepFinLauncher.cs 的 AssemblyVersion / AssemblyFileVersion 升到 0.5.2.0；启动器逻辑不变。

## v0.5.2 增补（启动器选择最高版本 win-unpacked*）
- `scripts/launcher/DeepFinLauncher.cs` 版本升至 0.5.2.0；`FindTarget(dir)` 在原 `DeepFin-*-portable.exe` 优先后，把「只查 `win-unpacked`」改为遍历 `dir/win-unpacked*` 目录、在各目录取首个非 electron 的 exe、比较 `FileVersionInfo.FileVersion` 并返回版本最高者（解析失败按 0.0.0.0）。解决旧 `win-unpacked` 被占用时新包放 `win-unpacked-<版本>` 仍可被根启动器拉起；正常单目录行为不变。环境变量 `DEEPFIN_APP_EXE` 覆盖逻辑未变。

## v0.5.2 修复增补（win-unpacked 启动补 PORTABLE_EXECUTABLE_DIR；真机验证通过）
- 问题：只交付 win-unpacked 时没有 electron-builder portable 外壳；启动器原逻辑只在旧内核加 `ELECTRON_DISABLE_SANDBOX=1` + `--no-sandbox`，未设 `PORTABLE_EXECUTABLE_DIR`。本机（Windows Server 2019 build 17763）直接运行 win-unpacked 主程序在缺少该环境变量时静默退出（exit 0、无日志）；只加 env 不加 `--no-sandbox` 也会秒退。
- 修复（`scripts/launcher/DeepFinLauncher.cs`）：启动子进程前，若外部未设置 `PORTABLE_EXECUTABLE_DIR`，则设置启动器自身进程环境 `Environment.SetEnvironmentVariable("PORTABLE_EXECUTABLE_DIR", <dir 去掉末尾分隔符>, EnvironmentVariableTarget.Process)`（dir=`AppDomain.CurrentDomain.BaseDirectory` 即 dist；外部已设则尊重）。注意：旧 .NET 上 `psi.EnvironmentVariables["PORTABLE_EXECUTABLE_DIR"]=...` 实测未传给子进程，必须用当前进程环境变量（与 `ELECTRON_DISABLE_SANDBOX` 同法）。
- 保留：旧内核（build<19041 且 DEEPFIN_FORCE_SANDBOX!=1）设置 `ELECTRON_DISABLE_SANDBOX=1` 并追加 `--no-sandbox`；`WorkingDirectory = dir`；参数透传（含 `--remote-debugging-port` 等）；`FindTarget` 在 `win-unpacked*` 中选 FileVersion 最高的主程序（跳过 electron 辅助 exe）；`DEEPFIN_APP_EXE` 覆盖；版本保持 0.5.2.0。
- 编译：`node scripts/build-launcher.mjs` → `dist/知鱼 DeepFin.exe` 14,848 B SHA256 `ff20759c2f626b998bc3803913e1dd5638da750d9b167b2db374e5a8d496e470`（FileVersion/ProductVersion 0.5.2.0）。
- 真机验证（2027-01-02，清空 ELECTRON_RUN_AS_NODE 后 `Start-Process dist/知鱼 DeepFin.exe`）：约 2.6s 后 `GET /api/v1/health` 200（version 0.5.2）；进程为启动器 0.5.2.0 + `dist\win-unpacked-0.5.2\知鱼 DeepFin.exe`（FileVersion 0.5.2/ProductVersion 0.5.2.0）及 3 个同目录子进程；`dist\.deepfin-runtime\desktop-startup.log` 新增 4 行，含 `sandbox policy: disableSandbox=true legacyWindows=true winBuild=17763`、`userData=G:\idea project\dsh\DeepFin\dist\.deepfin-runtime`、`dataDir=G:\idea project\dsh\DeepFin\dist\data portable=true`；`%APPDATA%\DeepFin\data` 未产生、无条目被修改；测试后已停止本次实例（dist 进程 0、8787 释放、health 不再响应）。
- 用户启动方式：从 `dist\知鱼 DeepFin.exe` 启动；不要直接双击 `dist\win-unpacked-0.5.2\知鱼 DeepFin.exe`（缺少 PORTABLE_EXECUTABLE_DIR 会静默退出）。`tests/ui/desktop-smoke.mjs` 默认优先启动器，传入 `--remote-debugging-port` 并设 `PORT`，新行为下 `portableMode=true`、dataDir=`<exeDir>/data`、userData=`<exeDir>/.deepfin-runtime`，与该脚本便携断言一致（本轮未运行）。
