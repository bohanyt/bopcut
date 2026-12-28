@echo off
rem Starts bopcut and opens it in the browser, with an icon near the clock. This is what the bopcut shortcut runs.
rem   --console keeps this window open instead, with all that bopcut says. The other flags are those of start-local.mjs.
title bopcut
for %%a in (%*) do if "%%~a"=="--console" set "BOPCUT_CONSOLE=1"
rem Tools that the installer downloaded, for a computer that does not have them.
if not defined BOPCUT_TOOLS set "BOPCUT_TOOLS=%LOCALAPPDATA%\bopcut\tools"
if exist "%BOPCUT_TOOLS%\yt-dlp\yt-dlp.exe" set "PATH=%BOPCUT_TOOLS%\yt-dlp;%PATH%"
if exist "%BOPCUT_TOOLS%\ffmpeg\bin\ffmpeg.exe" set "PATH=%BOPCUT_TOOLS%\ffmpeg\bin;%PATH%"
if exist "%BOPCUT_TOOLS%\bun\bun.exe" set "PATH=%BOPCUT_TOOLS%\bun;%PATH%"
if exist "%BOPCUT_TOOLS%\node\node.exe" set "PATH=%BOPCUT_TOOLS%\node;%PATH%"
if exist "%BOPCUT_TOOLS%\git\cmd\git.exe" set "PATH=%BOPCUT_TOOLS%\git\cmd;%PATH%"
rem Without an icon, an error starts it again in a window of its own, where it can be read.
rem One line on purpose: an update can replace this file while bopcut runs, and nothing may be read from it afterwards.
call "%~dp0start-local.cmd" --tray %* || (if defined BOPCUT_CONSOLE (echo. & echo bopcut stopped with an error. The message above says why. & echo If bopcut has never opened here, run its installer again: that repairs it. & pause) else start "bopcut" cmd.exe /d /c call "%~f0" --console %*) & exit /b
