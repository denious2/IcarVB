# Перекодирование видео с частыми ключевыми кадрами.
# Зачем: при редком ключевом кадре HyperFrames не может точно перемотать видео
# и кадр «замерзает» до следующего ключевого. Линтер рендера предупреждает об этом.
#
# Что делает:
#   1. копирует оригиналы в media/_orig/ (возврат: скопировать обратно);
#   2. перекодирует каждый файл на месте с -g 30 (ключевой кадр раз в секунду при 30 fps);
#   3. печатает таблицу «было / стало».
#
# Запуск из корня проекта:  npm run reencode
# или напрямую:             powershell -ExecutionPolicy Bypass -File tools/reencode-media.ps1

$ErrorActionPreference = "Stop"

$files = @(
  "media\Scenes\prlx\bar-11-prlx-b2.mp4",
  "media\Scenes\prlx\bar-21-prlx-b2.mp4",
  "media\Scenes\prlx\bar-22-prlx-b2.mp4",
  "media\Scenes\prlx\bar-31-prlx-b2.mp4",
  "media\Scenes\prlx\bar-41-prlx-b2.mp4",
  "media\Scenes\prlx\bar-51-prlx-b2.mp4",
  "media\Scenes\prlx\bar-61-prlx-b2.mp4",
  "media\Scenes\prlx\bar-71-prlx-b2.mp4",
  "media\Scenes\prlx\bar-81-prlx-b2.mp4",
  "media\Scenes\prlx\bar-91-prlx-b2.mp4",
  "media\sfx\Down-fire\dwn-fr-11.mp4"
)

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  Write-Host "❌ ffmpeg не найден в PATH. Установи или добавь в PATH и повтори." -ForegroundColor Red
  exit 1
}

$backupRoot = "media\_orig"
New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null

$done = 0
$skipped = 0
$rows = @()

foreach ($rel in $files) {
  if (-not (Test-Path $rel)) {
    Write-Host "⚠️  нет файла: $rel" -ForegroundColor Yellow
    $skipped++
    continue
  }

  $name = Split-Path $rel -Leaf
  $dir  = Split-Path $rel -Parent
  $backupDir = Join-Path $backupRoot (Split-Path $rel -Parent)
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
  $backup = Join-Path $backupDir $name

  if (-not (Test-Path $backup)) { Copy-Item $rel $backup }

  $tmp = Join-Path $dir "_tmp_$name"
  $before = [math]::Round((Get-Item $rel).Length / 1MB, 2)

  & ffmpeg -y -loglevel error -i $rel -c:v libx264 -preset slow -crf 14 -pix_fmt yuv420p -r 30 -g 30 -keyint_min 30 -movflags +faststart -an $tmp
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $tmp)) {
    Write-Host "❌ ошибка перекодирования: $rel" -ForegroundColor Red
    if (Test-Path $tmp) { Remove-Item $tmp -Force }
    $skipped++
    continue
  }

  Move-Item -Force $tmp $rel
  $after = [math]::Round((Get-Item $rel).Length / 1MB, 2)
  $rows += [pscustomobject]@{ Файл = $name; "Было МБ" = $before; "Стало МБ" = $after }
  Write-Host "✅ $name  ($before → $after МБ)"
  $done++
}

Write-Host ""
if ($rows.Count) { $rows | Format-Table -AutoSize }
Write-Host "Готово: $done перекодировано, $skipped пропущено."
Write-Host "Оригиналы: $backupRoot (возврат — скопировать файлы обратно поверх)."
Write-Host "Дальше: npm start -- vX.Y_media-keyframes"
