@echo off
rem TurenkiFight LAN host, downloadable package. Double-click, then open the printed
rem address on every computer. Extra options are passed through: host-lan.cmd --port=9000
cd /d "%~dp0"
if not exist "runtime\node.exe" goto incomplete
if not exist "app\server\lan\serveLan.mjs" goto incomplete
rem A Node setting meant for some other program on this computer must not affect the game.
set NODE_OPTIONS=
"%~dp0runtime\node.exe" app\server\lan\serveLan.mjs %*
set code=%errorlevel%
pause
exit /b %code%
:incomplete
echo Files are missing. Extract the whole ZIP first and run host-lan.cmd from the extracted folder.
echo Tiedostoja puuttuu. Pura ensin koko ZIP-tiedosto ja avaa host-lan.cmd puretusta kansiosta.
pause
exit /b 1
