@echo off
set "URL=http://localhost:3000"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if exist "%EDGE%" ( start "" "%EDGE%" --app=%URL% --start-fullscreen & exit /b )
if exist "%CHROME%" ( start "" "%CHROME%" --app=%URL% --start-fullscreen & exit /b )
start "" %URL%
