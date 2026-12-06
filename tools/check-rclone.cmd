@echo off
REM Minimal rclone check. ASCII only. Always pauses.
REM Writes result to C:\rclone\check.log

set OUT=C:\rclone\check.log
echo. > "%OUT%"
echo [%DATE% %TIME%] user=%USERNAME% >> "%OUT%"
echo [%DATE% %TIME%] path=%PATH% >> "%OUT%"

if exist C:\rclone\rclone.exe (
  echo [%DATE% %TIME%] rclone found >> "%OUT%"
  C:\rclone\rclone.exe version >> "%OUT%" 2>&1
) else (
  echo [%DATE% %TIME%] ERROR rclone.exe NOT found in C:\rclone >> "%OUT%"
)

echo [%DATE% %TIME%] config check >> "%OUT%"
C:\rclone\rclone.exe listremotes --config "%USERPROFILE%\AppData\Roaming\rclone\rclone.conf" >> "%OUT%" 2>&1
echo [%DATE% %TIME%] exit=%ERRORLEVEL% >> "%OUT%"

echo [%DATE% %TIME%] remote listing >> "%OUT%"
C:\rclone\rclone.exe lsd "GDrive:Icar" --config "%USERPROFILE%\AppData\Roaming\rclone\rclone.conf" >> "%OUT%" 2>&1
echo [%DATE% %TIME%] exit=%ERRORLEVEL% >> "%OUT%"

echo Check finished. See C:\rclone\check.log
type "%OUT%"
pause
