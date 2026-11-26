@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
title chat-demo launcher

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [X] Node.js not found. Install Node 20+ first: https://nodejs.org
  pause & exit /b 1
)

if not exist "node_modules" (
  echo [+] First run: installing dependencies ...
  call pnpm install || call npm install
)

if not exist "dist" (
  echo [+] Building frontend ...
  call pnpm build || call npm run build
)

echo [+] Starting gateway (8809) + frontend (8090) ...
start "chat-demo" cmd /c "npm start"

timeout /t 5 >nul

set LANIP=
for /f "tokens=2 delims=:" %%i in ('ipconfig ^| findstr /c:"IPv4"') do (
  if not defined LANIP set LANIP=%%i
)
set LANIP=%LANIP: =%

echo.
echo ============================================================
echo   Local : http://localhost:8090
if defined LANIP echo   Phone : http://%LANIP%:8090      ^(same Wi-Fi^)
echo ============================================================
echo.

if defined LANIP (
  echo http://%LANIP%:8090 | clip
  echo [+] Phone URL copied to clipboard.
)

set CF=E:\toolchain\cloudflared.exe
if /i "%~1"=="--public" (
  if exist "%CF%" (
    echo [+] Opening public tunnel ^(cloudflared^) ...
    start "cloudflared" cmd /k ""%CF%" tunnel --url http://localhost:8090"
    echo     Copy the https://xxxx.trycloudflare.com URL from the new window.
  ) else (
    echo [!] cloudflared not found at %CF%
  )
) else (
  echo Tip: run "start-lan.bat --public" to expose it to the internet.
)

echo.
start "" "http://localhost:8090"
echo Press any key to close this window ^(server keeps running^).
pause >nul
