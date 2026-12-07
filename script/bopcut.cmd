@echo off
rem Starts bopcut and opens it in the browser. This is what the bopcut shortcut runs.
title bopcut
echo Starting bopcut. Keep this window open while you edit, and close it to stop bopcut.
echo.
call "%~dp0start-local.cmd" --open %*
if errorlevel 1 echo.
if errorlevel 1 echo bopcut stopped with an error. The message above says why.
if errorlevel 1 pause
