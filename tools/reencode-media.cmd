@echo off
rem Перекодирование видео с частыми ключевыми кадрами (cmd, без PowerShell). Версия 2.
rem Исправлено: путь бэкапа без хвостовой косой черты (cmd ломал кавычки на "...\")
rem и добавлена проверка: если ключевые кадры уже частые — файл пропускается.
rem
rem Запуск из корня проекта:  npm run reencode

setlocal enabledelayedexpansion

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo [ERROR] ffmpeg not found in PATH.
  exit /b 1
)

set FILES=media\Scenes\prlx\bar-11-prlx-b2.mp4 media\Scenes\prlx\bar-21-prlx-b2.mp4 media\Scenes\prlx\bar-22-prlx-b2.mp4 media\Scenes\prlx\bar-31-prlx-b2.mp4 media\Scenes\prlx\bar-41-prlx-b2.mp4 media\Scenes\prlx\bar-51-prlx-b2.mp4 media\Scenes\prlx\bar-61-prlx-b2.mp4 media\Scenes\prlx\bar-71-prlx-b2.mp4 media\Scenes\prlx\bar-81-prlx-b2.mp4 media\Scenes\prlx\bar-91-prlx-b2.mp4 media\sfx\Down-fire\dwn-fr-11.mp4

set DONE=0
set SKIPPED=0

echo === REENCODE (dense keyframes) ===
for %%F in (%FILES%) do (
  if not exist "%%~F" (
    echo [SKIP] missing: %%~F
    set /a SKIPPED+=1
  ) else (
    rem --- сколько ключевых кадров в файле ---
    set KEYCOUNT=0
    for /f %%K in ('ffprobe -v error -select_streams v:0 -show_entries frame=key_frame -of csv=p=0 "%%~F" 2^>nul ^| find /c "1"') do set KEYCOUNT=%%K

    rem --- длительность в секундах (целое, вверх) ---
    set DUR=0
    for /f "delims=" %%D in ('ffprobe -v error -show_entries format^=duration -of default^=nw^=1:nk^=1 "%%~F" 2^>nul') do set DUR=%%D

    rem Если ключевых кадров уже 8 и больше — файл плотный, перекодировать не нужно.
    if !KEYCOUNT! GEQ 8 (
      echo [SKIP] already dense: %%~nxF  ^(keyframes=!KEYCOUNT!, dur=!DUR!s^)
      set /a SKIPPED+=1
    ) else (
      rem --- бэкап без хвостовой косой черты ---
      set "BDIR=media\_orig\%%~pF"
      if "!BDIR:~-1!"=="\" set "BDIR=!BDIR:~0,-1!"
      if not exist "!BDIR!" mkdir "!BDIR!"
      if not exist "media\_orig\%%~F" copy /Y "%%~F" "media\_orig\%%~F" >nul

      set "TMPF=%%~dpF_tmp_%%~nxF"
      ffmpeg -y -loglevel error -i "%%~F" -c:v libx264 -preset slow -crf 14 -pix_fmt yuv420p -r 30 -g 30 -keyint_min 30 -movflags +faststart -an "!TMPF!"
      if errorlevel 1 (
        echo [FAIL] %%~nxF
        if exist "!TMPF!" del /Q "!TMPF!"
        set /a SKIPPED+=1
      ) else (
        move /Y "!TMPF!" "%%~F" >nul
        echo [OK]   %%~nxF  ^(keyframes was !KEYCOUNT!^)
        set /a DONE+=1
      )
    )
  )
)

echo.
echo Done: !DONE! reencoded, !SKIPPED! skipped.
echo Backups (where created): media\_orig\
echo Next: npm start -- v5.179_media-keyframes
endlocal
