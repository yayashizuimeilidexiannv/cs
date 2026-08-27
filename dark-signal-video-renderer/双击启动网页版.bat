@echo off
setlocal
chcp 65001 >nul
title DARK SIGNAL WEB

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [DARK SIGNAL] Node.js was not found.
  echo Please install Node.js 18 or newer, then run this file again.
  echo https://nodejs.org/
  echo.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo.
  echo [DARK SIGNAL] npm was not found.
  echo Please reinstall Node.js with npm enabled.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\express\package.json" (
  echo.
  echo [DARK SIGNAL] Installing required packages...
  call npm install
  if errorlevel 1 (
    echo.
    echo [DARK SIGNAL] Package installation failed.
    pause
    exit /b 1
  )
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-stale-web.ps1"
if errorlevel 1 (
  echo.
  echo [DARK SIGNAL] Unable to restart the existing web service.
  echo Close any rendering task or application using port 4173, then retry.
  echo.
  pause
  exit /b 1
)

echo.
echo ==============================================
echo   DARK SIGNAL v1.5.0 pose-only cyber renderer is starting
echo   URL: http://127.0.0.1:4173
echo   Close this window to stop the web service
echo ==============================================
echo.

start "" /b powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:4173/?v=1.5.0'"
call npm run web

echo.
echo [DARK SIGNAL] The web service has stopped.
pause
