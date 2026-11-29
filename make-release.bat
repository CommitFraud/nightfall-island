@echo off
rem Double-click to package a new version of the game for your players.
cd /d "%~dp0"
set "PY="
py --version >nul 2>nul && set "PY=py"
if not defined PY set "PY=python"
%PY% make_release.py %*
pause
