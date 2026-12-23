@echo off
REM Portable launcher: run Justmart from this folder (SQLite, no install).
cd /d "%~dp0"

REM Re-invoked detached (minimized) by the "start" below, to wait for the server
REM and open the browser. Checked before anything else so the helper copy does
REM not re-run the update swap. See :waitopen.
if /i "%~1"=="--wait-open" goto waitopen

REM Apply a staged update (from Settings -> Updates "Update now"): Windows can't
REM overwrite a running exe, so the swap happens here, before launch. The old
REM exe is kept as justmart.exe.bak for manual rollback.
if exist "justmart.exe.new" (
  echo Applying downloaded update...
  if exist "justmart.exe" move /y "justmart.exe" "justmart.exe.bak" >nul
  move /y "justmart.exe.new" "justmart.exe" >nul
)
echo ============================================================
echo  Justmart (portable, SQLite)
echo  A browser will open at http://localhost:__PORT__ once ready
__LICENSE_LAUNCHER_NOTE__
echo  Keep this window open. Close it to stop Justmart.
echo ============================================================
start "" /min "%~f0" --wait-open
justmart.exe
set JM_EXIT=%ERRORLEVEL%
echo.
REM Exit code 3: the database upgrade of a new version failed (or could not
REM start) and the data is EXACTLY as before. justmart.exe normally puts the
REM previous version back and runs it by itself; this is the fallback when it
REM could not. Exit code 4: the data could NOT be put back automatically - do
REM not start the previous version, start this one again (it retries).
if "%JM_EXIT%"=="3" goto upgrade_failed
if "%JM_EXIT%"=="4" goto restore_failed
echo Justmart has stopped. Press any key to close this window.
pause >nul
goto :eof

:upgrade_failed
echo ============================================================
echo  Pembaruan Justmart gagal. Data toko sudah dikembalikan
echo  seperti sebelum pembaruan (cadangan "Sebelum pembaruan"
echo  ada di folder backups).
echo  The Justmart update failed. Your data is back exactly as
echo  it was before the update.
echo ============================================================
if defined JM_ROLLED_BACK goto upgrade_failed_end
if not exist "justmart.exe.bak" goto upgrade_failed_end
echo Kembali ke versi sebelumnya / going back to the previous version...
set JM_ROLLED_BACK=1
if exist "justmart.exe.failed" del /f /q "justmart.exe.failed" >nul
move /y "justmart.exe" "justmart.exe.failed" >nul
copy /y "justmart.exe.bak" "justmart.exe" >nul
if exist "justmart.exe.new" del /f /q "justmart.exe.new" >nul
justmart.exe
echo.
echo Justmart has stopped. Press any key to close this window.
pause >nul
goto :eof

:upgrade_failed_end
echo Tutup jendela ini dan hubungi dukungan bila perlu.
echo Press any key to close this window.
pause >nul
goto :eof

:restore_failed
echo ============================================================
echo  Pembaruan Justmart gagal dan data BELUM bisa dikembalikan
echo  otomatis. Jangan jalankan versi lama. Jalankan Justmart
echo  lagi (akan mencoba lagi) atau hubungi dukungan.
echo  The update failed and the data could NOT be put back
echo  automatically. Do not run the old version; start Justmart
echo  again (it retries) or contact support.
echo ============================================================
pause >nul
goto :eof

:waitopen
REM Open the browser only once Justmart actually answers.
REM
REM A fixed delay is wrong here. On the LICENSED build the first run stops at the
REM activation page and does NOT bind this port until a licence is accepted, so a
REM timed open lands on a dead port - while the activation page the app opens
REM itself is on a different, ephemeral port. Polling also fixes the same race on
REM the free build, where a slow first boot (migrations) can outlast any guess.
where curl.exe >nul 2>&1 || goto waitopen_delay
REM ~1 hour: long enough for someone to be talked through activation, bounded so
REM this helper window can never linger forever.
for /l %%i in (1,1,3600) do (
  REM -f so only a real 2xx counts: without it any stray server (or an error
  REM page from something else already on this port) reads as "ready".
  curl -sf -o nul --max-time 2 http://localhost:__PORT__/healthz && goto waitopen_now
  timeout /t 1 >nul
)
goto :eof

:waitopen_delay
REM No curl.exe (Windows older than 10 1803): fall back to the old fixed guess.
timeout /t 3 >nul

:waitopen_now
start "" http://localhost:__PORT__
goto :eof
