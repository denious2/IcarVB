@echo off
rem Перенос текущего клипа в projects\Dense-BQ-Grave.
rem Ядро остаётся в корне: core, tools, docs, configs\library-config.json, package.json.
rem Скрипт можно запускать повторно: уже перенесённое пропускается.
rem
rem Запуск из корня проекта:  tools\migrate-to-projects.cmd

setlocal enabledelayedexpansion
set PROJ=projects\Dense-BQ-Grave

if not exist "%PROJ%" mkdir "%PROJ%"
if not exist "%PROJ%\configs" mkdir "%PROJ%\configs"
if not exist "%PROJ%\data" mkdir "%PROJ%\data"

echo === PERENOS KLIPA V %PROJ% ===

rem --- конфиги клипа (библиотека пресетов остаётся в ядре) ---
for %%F in (config.json director-config.json media_manifest.json) do (
  if exist "configs\%%F" (
    move /Y "configs\%%F" "%PROJ%\configs\%%F" >nul && echo [OK] configs\%%F
  )
)

rem --- огибающие звука в data\ ---
for %%F in (beats.json bass.json melody.json vocal.json drums.json accents.json) do (
  if exist "%%F" (
    move /Y "%%F" "%PROJ%\data\%%F" >nul && echo [OK] %%F -^> data
  )
)

rem --- медиа клипа ---
if exist "media" (
  if not exist "%PROJ%\media" (
    move /Y "media" "%PROJ%\media" >nul && echo [OK] media
  ) else (
    echo [SKIP] media уже перенесена
  )
)

rem --- бриф, версия, логи, видео, сборка ---
for %%F in (PROJECT_BRIEF.md VERSION.txt debug_log.txt render_log.txt) do (
  if exist "%%F" (
    move /Y "%%F" "%PROJ%\%%F" >nul && echo [OK] %%F
  )
)
for %%F in (*.mp4) do (
  if exist "%%F" (
    move /Y "%%F" "%PROJ%\%%F" >nul && echo [OK] %%F
  )
)
if exist "index.html"  move /Y "index.html" "%PROJ%\index.html" >nul && echo [OK] index.html
if exist "compositions" (
  if not exist "%PROJ%\compositions" (
    move /Y "compositions" "%PROJ%\compositions" >nul && echo [OK] compositions
  )
)
if exist ".hyperframes" (
  if not exist "%PROJ%\.hyperframes" (
    move /Y ".hyperframes" "%PROJ%\.hyperframes" >nul && echo [OK] .hyperframes
  )
)

echo.
echo Gotovo. Teper zapusk:
echo   npm run build -- --project Dense-BQ-Grave
echo   npm run snap  -- --project Dense-BQ-Grave --at 20
echo   npm start     -- v5.210_projects --project Dense-BQ-Grave
endlocal
