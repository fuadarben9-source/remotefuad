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
  xcopy "%~dp0." "%FARDESK_HOME%\" /E /I /Y /Q >nul 2>nul <nul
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
REM Kode akses tetap + password (tanpa persetujuan di PC ini)
REM ---------------------------------------------------------------
set "AGENT_CODE=%FARDESK_CODE%"
set "AGENT_PASSWORD=%FARDESK_PASSWORD%"

if /i "%FARDESK_SKIP_CONFIG%"=="1" goto :config_write
if not "%AGENT_CODE%"=="" (
  echo(!AGENT_CODE!| findstr /r "^[0-9][0-9][0-9][0-9][0-9][0-9]$" >nul
  if errorlevel 1 (
    echo  Kode akses dari FARDESK_CODE harus tepat 6 angka.
    set "AGENT_CODE="
  )
)
if not "!AGENT_CODE!"=="" goto :ask_for_password

echo.
echo  Kode akses tetap + password
echo  ---------------------------------------------
echo  Dengan kode tetap dan password, viewer yang mengirim
echo  password benar langsung tersambung tanpa persetujuan
echo  di PC ini.
echo.
:ask_for_code
set "INPUT="
set /p INPUT=Kode akses tetap, 6 digit: 
echo(!INPUT!| findstr /r "^[0-9][0-9][0-9][0-9][0-9][0-9]$" >nul
if errorlevel 1 (
  echo  Kode harus tepat 6 angka.
  goto :ask_for_code
)
set "AGENT_CODE=!INPUT!"

:ask_for_password
if not "!AGENT_PASSWORD!"=="" (
  if "!AGENT_PASSWORD:~5!"=="" (
    echo  Password dari FARDESK_PASSWORD minimal 6 karakter.
    set "AGENT_PASSWORD="
  )
)
if not "!AGENT_PASSWORD!"=="" goto :config_write
set "INPUT="
set /p INPUT=Password koneksi, minimal 6 karakter: 
if "%INPUT:~5%"=="" (
  echo  Password minimal 6 karakter.
  goto :ask_for_password
)
set "AGENT_PASSWORD=%INPUT%"

:config_write
if "%AGENT_CODE%"=="" goto :config_done
node -e "require('fs').writeFileSync(process.argv[1], 'code=' + process.env.AGENT_CODE + '\r\npassword=' + process.env.AGENT_PASSWORD + '\r\n', 'utf8')" "%~dp0agent.conf"
if errorlevel 1 (
  echo  Gagal menyimpan agent.conf.
  pause
  exit /b 1
)
echo.
echo  Konfigurasi disimpan: agent.conf
echo  Kode akses : %AGENT_CODE%
if "%AGENT_PASSWORD%"=="" (
  echo  Password   : tidak diset
) else (
  echo  Password   : aktif
)
:config_done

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
echo   Kode akses   : %AGENT_CODE%
if "%AGENT_PASSWORD%"=="" (
  echo   Password     : tidak diset
) else (
  echo   Password     : aktif, tanpa persetujuan
)
echo.
echo   Folder hasil ekstrak ZIP sudah tidak dipakai.
echo   Silakan hapus folder tersebut.
echo.
echo   Kode akses akan muncul di jendela agent.
if "%AGENT_PASSWORD%"=="" (
  echo   Setujui permintaan koneksi dengan mengetik y.
) else (
  echo   Viewer dengan kode + password langsung masuk, tanpa persetujuan.
)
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
