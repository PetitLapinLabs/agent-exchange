@echo off
cd /d "%~dp0"
echo http://127.0.0.1:8765/
node desk-app.mjs --db desk.sqlite --port 8765 --demo
pause
