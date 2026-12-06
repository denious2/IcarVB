@echo off
REM ============================================================
REM  Pull new renders from Google Drive to the laptop (Windows 7).
REM  All text is ASCII on purpose: Cyrillic inside .cmd can break
REM  parsing on cp866 systems.
REM
REM  Run: double click, or from cmd, or from Task Scheduler with --auto
REM  Log: D:\Video\pull.log (fallback: next to this script)
REM ============================================================

set RCLONE=C:\rclone\rclone.exe
set SRC=GDrive:Icar
set DST=D:\Video
set CFG=%USERPROFILE%\AppData\Roaming\rclone\rclone.conf

if not exist "%DST%" mkdir "%DST%" 2>nul
if exist "%DST%" (set LOG=%DST%\pull.log) else (set LOG=%~dp0pull.log)

echo. >> "%LOG%" 2>nul
if not exist "%LOG%" (
  echo Cannot create log: %LOG%
  if /i not "%1"=="--auto" pause
  exit /b 3
)

echo ============================================================ >> "%LOG%"
echo [%DATE% %TIME%] START user=%USERNAME% script=%~f0 >> "%LOG%"

if not exist "%RCLONE%" (
  echo [%DATE% %TIME%] ERROR: rclone not found: %RCLONE% >> "%LOG%"
  echo rclone not found: %RCLONE%
  if /i not "%1"=="--auto" pause
  exit /b 2
)

"%RCLONE%" version >> "%LOG%" 2>&1
echo [%DATE% %TIME%] config: %CFG% >> "%LOG%"
if not exist "%CFG%" echo [%DATE% %TIME%] WARNING: config file not found >> "%LOG%"

echo [%DATE% %TIME%] copying %SRC% to %DST% >> "%LOG%"
"%RCLONE%" copy "%SRC%" "%DST%" --config "%CFG%" --include "*.mp4" --max-age 60d --log-level INFO --log-file "%LOG%" --stats 30s --stats-log-level NOTICE
set RC=%ERRORLEVEL%
echo [%DATE% %TIME%] rclone exit code %RC% >> "%LOG%"

if not "%RC%"=="0" (
  echo [%DATE% %TIME%] codes: 1 cmd, 2 args, 3 dir, 4 file, 5 retry, 6 no remote, 7 auth/quota, 8 timeout, 9 access >> "%LOG%"
  echo [%DATE% %TIME%] code 6 or 7 often means the task runs as another user and cannot see rclone config >> "%LOG%"
)

echo [%DATE% %TIME%] END code %RC%. Log: %LOG% >> "%LOG%"
echo Done. Code: %RC%. Log: %LOG%

if /i not "%1"=="--auto" pause
exit /b %RC%
