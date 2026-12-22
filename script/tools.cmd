@echo off
rem Runs a command with the tools that the installer downloaded, for a computer that does not have them:
rem   script\tools.cmd bun run agent status
if not defined BOPCUT_TOOLS set "BOPCUT_TOOLS=%LOCALAPPDATA%\bopcut\tools"
if exist "%BOPCUT_TOOLS%\yt-dlp\yt-dlp.exe" set "PATH=%BOPCUT_TOOLS%\yt-dlp;%PATH%"
if exist "%BOPCUT_TOOLS%\ffmpeg\bin\ffmpeg.exe" set "PATH=%BOPCUT_TOOLS%\ffmpeg\bin;%PATH%"
if exist "%BOPCUT_TOOLS%\bun\bun.exe" set "PATH=%BOPCUT_TOOLS%\bun;%PATH%"
if exist "%BOPCUT_TOOLS%\node\node.exe" set "PATH=%BOPCUT_TOOLS%\node;%PATH%"
if exist "%BOPCUT_TOOLS%\git\cmd\git.exe" set "PATH=%BOPCUT_TOOLS%\git\cmd;%PATH%"
%*
exit /b %errorlevel%
