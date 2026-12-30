@echo off
setlocal enabledelayedexpansion

set "FOUND=0"
set "FAILED=0"

for /f "tokens=5" %%P in ('netstat -ano ^| findstr /R /I /C:"TCP.*:4000 .*LISTENING"') do (
    if not "%%P"=="0" (
        if not defined KILLED_%%P (
            set "KILLED_%%P=1"
            set "FOUND=1"
            echo Stopping Selfbooth server on port 4000 - PID %%P...
            taskkill /PID %%P /T /F >nul 2>&1
            if !errorlevel! equ 0 (
                echo Stopped PID %%P successfully.
            ) else (
                set "FAILED=1"
                echo Failed to stop PID %%P. Try running as Administrator.
            )
        )
    )
)

if "!FOUND!"=="0" (
    echo No Selfbooth server is currently running on port 4000.
) else if "!FAILED!"=="0" (
    echo Selfbooth server on port 4000 has been stopped.
) else (
    echo Finished with errors while stopping port 4000.
)

echo.
pause
endlocal
