# structure/scripts/launcher/DeepFinLauncher.cs.md

## v0.5.3 增补
- 程序集版本/文件版本升至 `0.5.3.0`（保持 v0.5.2 修复：启动子进程前以 `Environment.SetEnvironmentVariable("PORTABLE_EXECUTABLE_DIR", AppDomain.CurrentDomain.BaseDirectory, Process)` 设置（外部已设则尊重）；旧内核 build<19041 且未设 DEEPFIN_FORCE_SANDBOX=1 时设 `ELECTRON_DISABLE_SANDBOX=1` 并追加 `--no-sandbox`；`FindTarget` 在 win-unpacked* 中选最高 FileVersion 主程序；WorkingDirectory=启动器目录；参数透传）。`node scripts/build-launcher.mjs` 重编译覆盖 `dist/知鱼 DeepFin.exe`。

