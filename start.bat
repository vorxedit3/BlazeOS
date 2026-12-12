@echo off
title BlazeOS OS Server
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is required to run the BlazeOS backend.
  echo  Install it from https://nodejs.org  ^(LTS version^), then run this file again.
  echo.
  choice /M "Try to install Node.js LTS now using winget"
  if errorlevel 2 goto :end
  winget install -e --id OpenJS.NodeJS.LTS
  echo.
  echo  Close this window and run start.bat again so Windows picks up Node.js.
  goto :end
)
start "" /min cmd /c "timeout /t 2 >nul & call open-ui.bat"
node server.js
:end
pause
