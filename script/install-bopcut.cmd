@echo off
rem Double-click to install bopcut on Windows. It downloads and runs script/install.ps1.
title Install bopcut
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = 'Stop'; try { [Net.ServicePointManager]::SecurityProtocol = 'Tls12'; Invoke-RestMethod 'https://raw.githubusercontent.com/bohanyt/bopcut/main/script/install.ps1' | Invoke-Expression } catch { Write-Host ''; Write-Host ('Install failed: ' + $_.Exception.Message) -ForegroundColor Red }"
echo.
pause
