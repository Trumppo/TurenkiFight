@echo off
rem TurenkiFight LAN host. Double-click, then open the printed address on every computer.
rem Extra options are passed through, for example: host-lan.cmd --port=9000
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install it from https://nodejs.org/ and try again.
  pause
  exit /b 1
)
if not exist node_modules\.bin\vite-node.cmd call npm ci --no-audit --no-fund
if errorlevel 1 (
  pause
  exit /b 1
)
call npm run serve:lan -- %*
pause
