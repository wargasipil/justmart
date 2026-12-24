@echo off
REM Justmart: a one-time password reset link for a user, made on THIS PC (the
REM PC that runs Justmart). For a Pemilik (owner) who forgot the password when
REM no other Pemilik can make a reset token in the app. It opens the database
REM from config.yaml, prints a /reset link valid for 24 hours (one use), turns a
REM switched-off account on again, and writes a line in the log.
REM
REM Usage:
REM   justmart-reset-password.bat                     asks for the email
REM   justmart-reset-password.bat owner@toko.local    that user
REM
REM Justmart must be running to open the link (the link only works on this PC,
REM or on another PC when Justmart is shared on the network).

setlocal

REM --- Locate justmart.exe -----------------------------------------------------
REM Portable: this script sits next to the exe. Installed: {app}\scripts\.
set "EXE="
if exist "%~dp0justmart.exe"      set "EXE=%~dp0justmart.exe"
if not defined EXE if exist "%~dp0..\justmart.exe" set "EXE=%~dp0..\justmart.exe"
if not defined EXE if exist "%ProgramFiles%\Justmart\justmart.exe" set "EXE=%ProgramFiles%\Justmart\justmart.exe"
if not defined EXE (
  echo ERROR: justmart.exe not found next to this script, one folder up, or in
  echo        "%ProgramFiles%\Justmart".
  goto fail
)

REM --- Locate config.yaml ------------------------------------------------------
set "CFG="
if exist "%~dp0config.yaml"       set "CFG=%~dp0config.yaml"
if not defined CFG if exist "%~dp0..\config.yaml" set "CFG=%~dp0..\config.yaml"
if not defined CFG if exist "%ProgramData%\Justmart\config.yaml" set "CFG=%ProgramData%\Justmart\config.yaml"
if not defined CFG (
  echo ERROR: config.yaml not found next to this script, one folder up, or in
  echo        "%ProgramData%\Justmart".
  goto fail
)
REM The SQLite path in config.yaml is relative to the config's folder.
for %%F in ("%CFG%") do set "DATADIR=%%~dpF"
cd /d "%DATADIR%"

set "EMAIL=%~1"
if "%EMAIL%"=="" set /p "EMAIL=Email Pemilik (owner email): "
if "%EMAIL%"=="" (
  echo ERROR: no email given.
  goto fail
)

"%EXE%" reset-password --config "%CFG%" --email "%EMAIL%"
if errorlevel 1 goto fail
echo.
pause
endlocal
exit /b 0

:fail
echo.
pause
endlocal
exit /b 1
