@echo off
chcp 65001 >nul
echo 正在启动本地服务器...
echo.
echo 启动后在浏览器打开：
echo   http://localhost:3000/libai-journey.html
echo.
echo 按 Ctrl+C 可停止服务器
echo.
npx --yes serve "%~dp0" -l 3000
