@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
title FarDesk Agent

set "PATH=%ProgramFiles%\nodejs;%PATH%"

REM ---------------------------------------------------------------
REM Alamat server: argumen > server.txt > default
REM Argumen yang diawali -- dianggap opsi agent (server dari server.txt)
REM ---------------------------------------------------------------
set "SERVER="
set "EXTRA="
if not "%~1"=="" (
  echo(%~1| findstr /b /c:"--" >nul
  if errorlevel 1 (
    set "SERVER=%~1"
    set "EXTRA=%2 %3 %4 %5 %6 %7 %8 %9"
  ) else (
    set "EXTRA=%*"
  )
)
if "%SERVER%"=="" if exist "server.txt" set /p SERVER=<server.txt
if "%SERVER%"=="" set "SERVER=http://localhost:3000"

REM ---------------------------------------------------------------
REM Node.js
REM ---------------------------------------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js tidak ditemukan.
  echo Jalankan install-agent.bat terlebih dahulu.
  echo.
  pause
  exit /b 1
)

REM ---------------------------------------------------------------
REM Dependensi
REM ---------------------------------------------------------------
if not exist "..\node_modules\ws" if not exist "node_modules\ws" (
  echo Memasang dependensi FarDesk...
  if exist "package.json" (
    call npm install --omit=dev --no-audit --no-fund
  ) else (
    call npm install ws --no-audit --no-fund
  )
  if errorlevel 1 (
    echo Gagal memasang dependensi. Pastikan Node.js dan internet tersedia.
    pause
    exit /b 1
  )
)

echo.
echo Menjalankan FarDesk Agent...
echo Server: %SERVER%
echo.

node agent.js --server "%SERVER%" !EXTRA!
set "AGENT_EXIT=%ERRORLEVEL%"

echo.
echo Agent berhenti (kode %AGENT_EXIT%).
pause
exit /b %AGENT_EXIT%
