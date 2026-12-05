@echo off
chcp 65001 >nul
REM ============================================================
REM  Забирает новые рендеры из Google Drive на ноутбук.
REM  Запускается на НОУТБУКЕ (Windows 7), не на рабочем ПК.
REM
REM  Требуется один раз:
REM    1. Скачать rclone с rclone.org (rclone-...-windows-386.zip для 32-бит
REM       или -amd64.zip для 64-бит), распаковать, например в C:\rclone
REM    2. В cmd: C:\rclone\rclone.exe config
REM       n → имя GDrive → storage drive → Enter до конца → Use web browser: y
REM       Браузер попросит войти в Google и разрешить доступ.
REM
REM  Дальше достаточно двойного клика по этому файлу.
REM ============================================================

set RCLONE=C:\rclone\rclone.exe
set SRC=GDrive:Icar
set DST=D:\Video

if not exist "%RCLONE%" (
  echo Не найден rclone: %RCLONE%
  echo Поправь путь RCLONE в начале этого файла.
  pause
  exit /b 1
)

if not exist "%DST%" mkdir "%DST%"

echo Забираю новые рендеры из %SRC% в %DST% ...
"%RCLONE%" copy "%SRC%" "%DST%" --include "*.mp4" --max-age 60d --progress
echo.
echo Готово. Файлы: %DST%
pause
