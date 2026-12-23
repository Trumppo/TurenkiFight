@echo off
rem TurenkiFight LAN host. Double-click, then open the printed address on every computer.
rem Extra options are passed through, for example: host-lan.cmd --port=9000
cd /d "%~dp0"
if not exist package.json (
  echo The game files are missing next to this script.
  echo If you downloaded a ZIP, extract all of it first and run host-lan.cmd from the extracted folder.
  pause
  exit /b 1
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js 22 or newer ^(LTS^) from https://nodejs.org/ and run this file again.
  pause
  exit /b 1
)
node -e "process.exit(parseInt(process.versions.node) < 22 ? 1 : 0)"
if errorlevel 1 (
  echo TurenkiFight needs Node.js 22 or newer. This computer has:
  node --version
  echo Install the current LTS version from https://nodejs.org/ and run this file again.
  pause
  exit /b 1
)
set npm_config_update_notifier=false
if exist node_modules\.bin\vite-node.cmd goto start
echo First start: downloading the libraries the game needs. This requires an internet connection.
call npm ci --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo Installing failed. Check the internet connection and run this file again.
  pause
  exit /b 1
)
:start
echo Building the game. The address to open is printed below in a moment.
call npm run serve:lan -- %*
pause
