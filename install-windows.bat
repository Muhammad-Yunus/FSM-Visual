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

set "PS_EXE="

rem 1. Prefer PowerShell 7 (pwsh.exe) via standard install locations or native PATH lookup
if exist "%ProgramFiles%\PowerShell\7\pwsh.exe" set "PS_EXE=%ProgramFiles%\PowerShell\7\pwsh.exe"
if not defined PS_EXE if exist "%ProgramFiles%\PowerShell\7-preview\pwsh.exe" set "PS_EXE=%ProgramFiles%\PowerShell\7-preview\pwsh.exe"
if not defined PS_EXE if exist "%LOCALAPPDATA%\Microsoft\WindowsApps\pwsh.exe" set "PS_EXE=%LOCALAPPDATA%\Microsoft\WindowsApps\pwsh.exe"
if not defined PS_EXE (
    for %%I in (pwsh.exe) do (
        if not defined PS_EXE if not "%%~$PATH:I"=="" set "PS_EXE=%%~$PATH:I"
    )
)

rem 2. Fall back to Windows PowerShell 5.1 (powershell.exe) via full system paths or native PATH lookup
if not defined PS_EXE if exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" set "PS_EXE=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not defined PS_EXE if exist "%SystemRoot%\Sysnative\WindowsPowerShell\v1.0\powershell.exe" set "PS_EXE=%SystemRoot%\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
if not defined PS_EXE if exist "C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe" set "PS_EXE=C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
if not defined PS_EXE (
    for %%I in (powershell.exe) do (
        if not defined PS_EXE if not "%%~$PATH:I"=="" set "PS_EXE=%%~$PATH:I"
    )
)

if not defined PS_EXE (
    echo [ERROR] Neither PowerShell 7 ^(pwsh.exe^) nor Windows PowerShell ^(powershell.exe^) could be located.
    echo Checked PATH and standard folders under "%SystemRoot%" and "%ProgramFiles%\PowerShell".
    echo Alternatively, run directly from PowerShell:
    echo   powershell -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%"
    pause
    exit /b 1
)

echo Launching FSM Visual Windows Installer using "%PS_EXE%"...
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
