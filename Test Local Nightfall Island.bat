@echo off
rem Launch the current workspace build without installing a published update.
call "%~dp0start.bat" --port 8170 --game-port 8171 --skip-startup-update %*
exit /b %errorlevel%
