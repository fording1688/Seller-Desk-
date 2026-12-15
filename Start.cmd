@echo off
cd /d "%~dp0"
start "Amazon Desk" /min node server.mjs
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:18965/
