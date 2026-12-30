@echo off
setlocal
cd /d "%~dp0"

echo ==================================================
echo   Selfbooth Studio - 1-Click Update
echo ==================================================
echo.

echo [1/4] Stopping Selfbooth server on port 4000...
if not exist "%~dp0Tat_Selfbooth.bat" (
    echo [ERROR] Missing Tat_Selfbooth.bat in project root.
    pause
    exit /b 1
)
call "%~dp0Tat_Selfbooth.bat" < nul
timeout /t 2 /nobreak >nul
echo.

echo [2/4] Pulling latest code from GitHub (origin main)...
git pull origin main
if errorlevel 1 (
    echo.
    echo [ERROR] git pull origin main failed. Please check network or Git credentials.
    pause
    exit /b 1
)
echo.

echo [3/4] Installing dependencies and building workspaces...
call npm.cmd install
if errorlevel 1 (
    echo.
    echo [ERROR] npm.cmd install failed.
    pause
    exit /b 1
)

call npm.cmd run build
if errorlevel 1 (
    echo.
    echo [ERROR] npm.cmd run build failed.
    pause
    exit /b 1
)
echo.

echo [4/4] Starting Selfbooth server in background...
if not exist "%~dp0An_Selfbooth.vbs" (
    echo [ERROR] Missing An_Selfbooth.vbs in project root.
    pause
    exit /b 1
)
wscript.exe "%~dp0An_Selfbooth.vbs"

echo.
echo Update completed successfully. Selfbooth server is starting...
timeout /t 3 /nobreak >nul
endlocal
exit /b 0
