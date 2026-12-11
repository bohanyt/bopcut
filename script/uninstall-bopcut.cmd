@echo off
rem Double-click to remove bopcut from Windows. It downloads and runs script/uninstall.ps1, which asks before removing anything.
title Remove bopcut
cd /d "%USERPROFILE%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; try { [Net.ServicePointManager]::SecurityProtocol = 'Tls12'; Invoke-RestMethod 'https://raw.githubusercontent.com/bohanyt/bopcut/main/script/uninstall.ps1' | Invoke-Expression } catch { Write-Host ''; Write-Host ('Removing failed: ' + $_.Exception.Message) -ForegroundColor Red }"
echo.
pause
