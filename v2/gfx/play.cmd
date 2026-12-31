@echo off
rem Builds a game and starts it: play.cmd [lantern|skyhold]. Double-clicking starts Lantern.
"C:\Program Files\Git\bin\bash.exe" "%~dp0play.sh" %*
if errorlevel 1 pause
