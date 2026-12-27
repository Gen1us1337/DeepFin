@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   DeepFin 知鱼 - 本地工作台
echo   默认地址: http://127.0.0.1:8787
echo ============================================
node server.js
if errorlevel 1 (
  echo.
  echo [DeepFin] 服务异常退出，请检查上方日志。
  pause
)
