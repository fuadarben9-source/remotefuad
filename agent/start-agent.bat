@echo off
setlocal
cd /d "%~dp0"

if not exist "..\node_modules\ws" if not exist "node_modules\ws" (
  echo Memasang dependensi FarDesk...
  call npm install ws --no-audit --no-fund
  if errorlevel 1 (
    echo Gagal memasang dependensi. Pastikan Node.js sudah terpasang.
    pause
    exit /b 1
  )
)

set "SERVER=%~1"
if "%SERVER%"=="" set "SERVER=http://localhost:3000"

echo.
echo Menjalankan FarDesk Agent...
echo Server: %SERVER%
echo.

node agent.js --server "%SERVER%" %2 %3 %4 %5 %6 %7 %8 %9

echo.
echo Agent berhenti.
pause
