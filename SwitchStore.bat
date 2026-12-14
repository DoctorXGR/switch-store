@echo off
title Switch Store
cd /d "%~dp0"

rem ---------------------------------------------------------------------------
rem Switch Store - the LAN store EglantinePS5 pulls Switch games from.
rem
rem   storefront   http://localhost:%PORT%
rem   console      the same address, typed into Eglantine's RomM source, with
rem                the token shown in Settings.
rem
rem The port lives in data\settings.json. Closing this window stops the store;
rem the console keeps whatever it already downloaded copied into its own folder.
rem ---------------------------------------------------------------------------

for /f "delims=" %%p in ('node -e "const fs=require('fs');try{console.log(JSON.parse(fs.readFileSync('data/settings.json','utf8')).port)}catch{console.log(8799)}"') do set "PORT=%%p"

if not exist "node_modules" if not exist "package.json" (
  echo This does not look like the store folder.
  pause
  exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js is not on PATH. Install Node 22 or newer, then run this again.
  pause
  exit /b 1
)

call :port_listening
if not errorlevel 1 (
  echo   Switch Store is already running - opening http://localhost:%PORT%
  start "" "http://localhost:%PORT%"
  exit /b 0
)

echo.
echo   Switch Store - http://localhost:%PORT%
echo   (closing this window turns it off)
echo.

start "" /b powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$p=%PORT%; for($i=0;$i -lt 240;$i++){ try { $c=New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1',$p); $c.Close(); Start-Process ('http://localhost:'+$p); exit } catch { Start-Sleep -Milliseconds 250 } }"

node server.mjs
set "RC=%ERRORLEVEL%"
echo.
echo   Switch Store stopped (code %RC%). The reason, if there is one, is above.
pause
exit /b %RC%

:port_listening
netstat -ano | findstr /c:"LISTENING" | findstr /c:":%PORT% " >nul 2>&1
if errorlevel 1 exit /b 1
exit /b 0
