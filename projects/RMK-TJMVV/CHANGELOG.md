# История версий — RMK-TJMVV

Автоматически пополняется `tools/backup.js` при каждом коммите.

## v0.3_bw-effects-full-hud-test — 2026-12-27 00:35

**Что сделано:**
- Внедрена 14-секционная структура
- собраны Ч/Б аудиореактивные эффекты и призрачный эхо-слой +0.28с
- добавлены Ч/Б пресеты
- включён полный тест с HUD (720p, 10fps)

Файлов изменено: 11
- `configs/library-config.json`
- `projects/RMK-TJMVV/CHECKLIST.md`
- `projects/RMK-TJMVV/PROJECT_BRIEF.md`
- `projects/RMK-TJMVV/VERSION.txt`
- `projects/RMK-TJMVV/configs/config.json`
- `projects/RMK-TJMVV/configs/director-config.json`
- `projects/RMK-TJMVV/configs/media_manifest.json`
- `tools/transcribe/README.md`
- `tools/transcribe/__pycache__/align_vocals.cpython-310.pyc`
- `tools/transcribe/align_vocals.py`
- `tools/transcribe/index.js`

## v0.4_kick-hud-dirty-vignette-ghost-glitch — 2026-12-27 01:14

**Что сделано:**
- Выделен стем гулкого барабана kick и 92 удара
- добавлены bass+kick+accents в HUD
- встряски и вспышки привязаны к kick
- добавлено дыхание призрака 0..max и глитч с затуханием
- грязная шумная виньетка и усиленная Ч/Б лампа
- тест 720p 15fps

Файлов изменено: 14
- `.gitignore`
- `ROADMAP.md`
- `configs/library-config.json`
- `projects/RMK-TJMVV/CHECKLIST.md`
- `projects/RMK-TJMVV/VERSION.txt`
- `projects/RMK-TJMVV/configs/config.json`
- `projects/RMK-TJMVV/configs/director-config.json`
- `tools/README.md`
- `tools/presentation/README.md`
- `tools/presentation/word-tuner/README.md`
- `tools/presentation/word-tuner/word-tuner.html`
- `tools/transcribe/README.md`
- `tools/transcribe/__pycache__/align_vocals.cpython-310.pyc`
- `tools/transcribe/align_vocals.py`

## v1.0_master-1080p-25fps — 2026-12-27 01:43

**Что сделано:**
- Прорежены встряски через 1 пик в секциях 05-08 (до кульминации 09_Climax)
- лампа смещена с чередованием левого и правого углов
- финальный чистовой мастер-рендер 1920x1080 25fps без HUD

Файлов изменено: 7
- `configs/library-config.json`
- `projects/RMK-TJMVV/CHECKLIST.md`
- `projects/RMK-TJMVV/VERSION.txt`
- `projects/RMK-TJMVV/configs/config.json`
- `projects/RMK-TJMVV/configs/director-config.json`
- `tools/presentation/word-tuner/README.md`
- `tools/presentation/word-tuner/word-tuner.html`

## v1.1_static-fine-vignette-1080p-25fps — 2026-12-27 02:17

**Что сделано:**
- Удалено масштабирование виньетки (дышит только opacity, неподвижна)
- зерно виньетки vignette_dirty_bw переведено на 1920x1080 и уменьшено в ~13 раз (baseFrequency 0.24)
- чистовой мастер-рендер 1920x1080 25fps без HUD

Файлов изменено: 10
- `.dsh/skills/ikar-director/SKILL.md`
- `AGENTS.md`
- `configs/library-config.json`
- `projects/RMK-TJMVV/CHECKLIST.md`
- `projects/RMK-TJMVV/VERSION.txt`
- `projects/RMK-TJMVV/configs/director-config.json`
- `tools/presentation/word-tuner/word-tuner.html`
- `tools/transcribe/README.md`
- `tools/transcribe/align_vocals.py`
- `tools/transcribe/index.js`

## v1.2_keep-color-ultrafine-vignette — 2026-12-27 10:48

**Что сделано:**
- Уменьшено зерно виньетки ещё в 10 раз (baseFrequency 2.4)
- возвращён цвет основного видео (Ч/Б остался только у ghost-слоя и эффектов)
- финальный рендер 1920x1080 25fps

Файлов изменено: 4
- `configs/library-config.json`
- `projects/RMK-TJMVV/CHECKLIST.md`
- `projects/RMK-TJMVV/VERSION.txt`
- `projects/RMK-TJMVV/configs/director-config.json`

## v1.3_no-lamp-master-1080p — 2026-12-27 11:50

**Что сделано:**
- Отключена накладка Ч/Б лампы и удалён её реактор
- финальный мастер-рендер 1920x1080 25fps

Файлов изменено: 3
- `projects/RMK-TJMVV/CHECKLIST.md`
- `projects/RMK-TJMVV/VERSION.txt`
- `projects/RMK-TJMVV/configs/director-config.json`

