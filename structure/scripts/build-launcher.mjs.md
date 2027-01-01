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

