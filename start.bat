@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem 知鱼 DeepFin · Windows 启动脚本（启动桌面应用；浏览器开发模式见 README：node server.js）
rem 启动前清掉 ELECTRON_RUN_AS_NODE：部分宿主环境会设置它，导致 Electron 退化成普通 Node 进程。
set "ELECTRON_RUN_AS_NODE="

rem 1) 优先启动已构建的免安装便携版 exe（dist\DeepFin-*-portable.exe）
for %%F in ("dist\DeepFin-*-portable.exe") do (
  if exist "%%~fF" (
    start "" "%%~fF" %*
    exit /b 0
  )
)

rem 2) 其次用本地已安装的 Electron 以开发模式启动桌面外壳
if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" "." %*
  exit /b 0
)

echo.
echo [知鱼 DeepFin] 尚未构建桌面程序，也未安装 Electron 依赖。
echo   构建 Windows 桌面版：npm.cmd install  ^&^& npm.cmd run build:win
echo   开发模式运行桌面壳：npm.cmd run desktop
echo   仅启动浏览器开发模式（旧方式）：node server.js  ^-^>  http://127.0.0.1:8787/
echo.
pause
exit /b 1
