@echo off
title Nightfall Island
rem Double-click to play. Solo, hosting and joining are all chosen in the game.
cd /d "%~dp0"

set "PY="
py --version >nul 2>nul && set "PY=py"
if not defined PY python --version >nul 2>nul && set "PY=python"
if not defined PY goto nopython

set "AGAIN="
:run
%PY% server.py %AGAIN% %*
if %errorlevel%==42 (
  rem an update was installed: start the new version, same browser tab
  set "AGAIN=--no-browser"
  goto run
)
if errorlevel 1 goto failed
goto :eof

:nopython
echo.
echo  Python was not found, so HOSTING is turned off.
echo  You can still play solo and join friends with their code.
echo  To host, install Python from python.org and tick "Add python.exe to PATH".
rem Falls back to the PowerShell server (one-off script permission, no settings change).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" %*
if errorlevel 1 goto failed
goto :eof

:failed
echo.
echo  Something went wrong - see the message above.
pause
