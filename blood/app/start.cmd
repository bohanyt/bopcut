@echo off
rem Opens the editor in the browser. Nothing is installed. This window closes by itself, and the editor stops from its
rem icon near the clock.
if not exist "%~dp0app\node.exe" (
	echo Take the whole folder out of the zip file first, then open this file there.
	pause
	exit /b 1
)
"%~dp0app\node.exe" "%~dp0app\blood\app\start.js"
