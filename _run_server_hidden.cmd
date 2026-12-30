@echo off
cd /d "%~dp0"
if not exist "logs" mkdir "logs"
npm.cmd start > "logs\server.log" 2>&1
