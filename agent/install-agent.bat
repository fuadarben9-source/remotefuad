@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
title FarDesk Agent Installer

echo.
echo  ============================================
echo   FarDesk Agent - Instalasi PC Tujuan
echo  ============================================
echo.

REM ---------------------------------------------------------------
REM Alamat server
REM ---------------------------------------------------------------
set "SERVER=%~1"
if "%SERVER%"=="" if exist "server.txt" set /p SERVER=<server.txt
if "%SERVER%"=="" (
  set /p SERVER=Alamat server FarDesk, contoh http://192.168.1.10:3000: 
)
if "%SERVER%"=="" (
  echo Alamat server tidak boleh kosong.
  pause
  exit /b 1
)
> "server.txt" echo !SERVER!
echo Server : !SERVER!
echo.

REM ---------------------------------------------------------------
REM Salin ke folder permanen
REM Hasil ekstrak boleh di mana saja; installer menyalin sendiri.
REM ---------------------------------------------------------------
if not defined FARDESK_HOME set "FARDESK_HOME=%LOCALAPPDATA%\FarDesk"

if /i not "%~dp0"=="%FARDESK_HOME%\" (
  echo Menyalin file agent ke folder permanen:
  echo   %FARDESK_HOME%
  echo.
  if not exist "%FARDESK_HOME%" mkdir "%FARDESK_HOME%" >nul 2>nul
  xcopy "%~dp0." "%FARDESK_HOME%\" /E /I /Y /Q >nul
  if errorlevel 1 (
    echo Gagal menyalin file ke "%FARDESK_HOME%".
    echo Pastikan folder tersebut bisa ditulis, lalu coba lagi.
    pause
    exit /b 1
  )
  > "%FARDESK_HOME%\server.txt" echo !SERVER!
  call "%FARDESK_HOME%\install-agent.bat"
  exit /b !errorlevel!
)

REM ---------------------------------------------------------------
REM Node.js
REM ---------------------------------------------------------------
set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js belum terpasang di PC ini.
  echo.
  where winget >nul 2>nul
  if not errorlevel 1 (
    set "ANSWER="
    set /p ANSWER=Pasang Node.js LTS otomatis sekarang? [y/n]: 
    if /i "!ANSWER!"=="y" (
      echo.
      echo Memasang Node.js LTS via winget. Jika muncul prompt izin, pilih Yes.
      winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
      set "PATH=%ProgramFiles%\nodejs;%PATH%"
    )
  )
)
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js belum tersedia.
  echo Silakan pasang dari https://nodejs.org/ lalu jalankan install-agent.bat lagi.
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node --version') do echo Node.js : %%v

REM ---------------------------------------------------------------
REM Dependensi (ws sudah disertakan di paket; pasang jika belum ada)
REM ---------------------------------------------------------------
if not exist "node_modules\ws\package.json" (
  echo.
  echo Memasang dependensi agent...
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo Gagal memasang dependensi. Periksa koneksi internet lalu coba lagi.
    pause
    exit /b 1
  )
)

REM ---------------------------------------------------------------
REM Shortcut + autostart
REM ---------------------------------------------------------------
if /i not "%FARDESK_SKIP_SHORTCUT%"=="1" (
  echo.
  echo Membuat shortcut di Desktop...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws=New-Object -ComObject WScript.Shell; $p=[IO.Path]::Combine([Environment]::GetFolderPath('Desktop'),'FarDesk Agent.lnk'); $s=$ws.CreateShortcut($p); $s.TargetPath='%~dp0start-agent.bat'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='shell32.dll,13'; $s.Description='FarDesk Agent - akses remote PC ini'; $s.Save()"

  set "ANSWER="
  set /p ANSWER=Jalankan agent otomatis saat Windows menyala? [y/n]: 
  if /i "!ANSWER!"=="y" (
    powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws=New-Object -ComObject WScript.Shell; $p=[IO.Path]::Combine([Environment]::GetFolderPath('Startup'),'FarDesk Agent.lnk'); $s=$ws.CreateShortcut($p); $s.TargetPath='%~dp0start-agent.bat'; $s.WorkingDirectory='%~dp0'; $s.IconLocation='shell32.dll,13'; $s.Save()"
    echo Shortcut autostart dibuat.
  )
)

echo.
echo  ============================================
echo   Instalasi selesai
echo  ============================================
echo   Folder agent : %~dp0
echo   Server       : !SERVER!
echo.
echo   Folder hasil ekstrak ZIP sudah tidak dipakai.
echo   Silakan hapus folder tersebut.
echo.
echo   Kode akses akan muncul di jendela agent.
echo   Setujui permintaan koneksi dengan mengetik y.
echo.

if /i "%FARDESK_SKIP_LAUNCH%"=="1" (
  echo  Peluncuran agent dilewati: FARDESK_SKIP_LAUNCH=1
  exit /b 0
)

set "ANSWER="
set /p ANSWER=Jalankan agent sekarang? [y/n]: 
if /i "!ANSWER!"=="y" (
  start "" "%~dp0start-agent.bat"
)
exit /b 0
