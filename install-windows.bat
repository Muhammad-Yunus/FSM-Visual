@echo off
setlocal EnableExtensions

title FSM Visual (Teensy 4.1) - Windows Installer ^& Launcher

set "SCRIPT_DIR=%~dp0"
set "PS_SCRIPT=%SCRIPT_DIR%scripts\windows\install-and-run.ps1"

if not exist "%PS_SCRIPT%" (
    echo [ERROR] Installer script not found: "%PS_SCRIPT%"
    echo Please make sure you extracted the complete FSM Visual repository.
    pause
    exit /b 1
)

where pwsh.exe >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    set "PS_EXE=pwsh.exe"
) else (
    where powershell.exe >nul 2>&1
    if %ERRORLEVEL% EQU 0 (
        set "PS_EXE=powershell.exe"
    ) else (
        echo [ERROR] Neither PowerShell 7 ^(pwsh.exe^) nor Windows PowerShell ^(powershell.exe^) was found on PATH.
        pause
        exit /b 1
    )
)

echo Launching FSM Visual Windows Installer using %PS_EXE%...
"%PS_EXE%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%" %*
set "EXIT_CODE=%ERRORLEVEL%"

if %EXIT_CODE% NEQ 0 (
    echo.
    echo [ERROR] Installation or launch failed with exit code %EXIT_CODE%.
    echo Check the latest log file under: "%SCRIPT_DIR%logs\install-windows-latest.log"
    echo.
    pause
)

exit /b %EXIT_CODE%
