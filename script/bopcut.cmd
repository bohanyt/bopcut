@echo off
rem Starts bopcut and opens it in the browser. This is what the bopcut shortcut runs.
title bopcut
rem Tools that the installer downloaded, for a computer that does not have them.
if not defined BOPCUT_TOOLS set "BOPCUT_TOOLS=%LOCALAPPDATA%\bopcut\tools"
if exist "%BOPCUT_TOOLS%\yt-dlp\yt-dlp.exe" set "PATH=%BOPCUT_TOOLS%\yt-dlp;%PATH%"
if exist "%BOPCUT_TOOLS%\ffmpeg\bin\ffmpeg.exe" set "PATH=%BOPCUT_TOOLS%\ffmpeg\bin;%PATH%"
if exist "%BOPCUT_TOOLS%\bun\bun.exe" set "PATH=%BOPCUT_TOOLS%\bun;%PATH%"
if exist "%BOPCUT_TOOLS%\node\node.exe" set "PATH=%BOPCUT_TOOLS%\node;%PATH%"
if exist "%BOPCUT_TOOLS%\git\cmd\git.exe" set "PATH=%BOPCUT_TOOLS%\git\cmd;%PATH%"
echo Starting bopcut. Keep this window open while you edit, and close it to stop bopcut.
echo A click inside this window pauses bopcut. If its title starts with Select, press Enter.
echo.
rem One line on purpose: an update can replace this file while bopcut runs, and nothing may be read from it afterwards.
call "%~dp0start-local.cmd" --open %* || (echo. & echo bopcut stopped with an error. The message above says why. & pause) & exit /b
