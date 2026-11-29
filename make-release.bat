@echo off
cd /d "%~dp0"
python make_release.py %*
if not errorlevel 1 python make_windows_installer.py
pause
