@echo off
rem Founder OS. Close this window to stop it.
cd /d "%~dp0"
start "" http://localhost:4400
node src\server.js
pause
