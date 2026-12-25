# История версий — Zond-121

Автоматически пополняется `tools/backup.js` при каждом коммите.

## v1.0_zond-chorus-drums-25fps — 2026-12-24 20:52

**Что сделано:**
- в припевах добавлено дрожание кадра и тёмная виньетка от барабанов
- субтитры припевов постоянно мелко дрожат и на ударах барабанов увеличиваются и вспыхивают белым
- финальный рендер 25fps без HUD

Файлов изменено: 17
- `.dsh/skills/ikar-director/references/config_timeline.md`
- `.dsh/skills/ikar-director/references/dom_and_reactors.md`
- `configs/library-config.json`
- `core/build/images.js`
- `core/build/subs.js`
- `core/utils/images/html_generator.js`
- `core/utils/resolver/pass_free_vfx.js`
- `core/utils/resolver/pass_narrative.js`
- `projects/Zond-121/PROJECT_BRIEF.md`
- `projects/Zond-121/VERSION.txt`
- `projects/Zond-121/configs/config.json`
- `projects/Zond-121/configs/director-config.json`
- `projects/Zond-121/configs/media_manifest.json`
- `tools/presentation/IDEAS.md`
- `tools/presentation/README.md`
- `tools/presentation/camera-rig/README.md`
- `tools/presentation/camera-rig/camera-rig.html`

## v1.0_zond-chorus-drums-25fps_2 — 2026-12-24 20:52

**Что сделано:**
- в припевах добавлено дрожание кадра и тёмная виньетка от барабанов
- субтитры припевов постоянно мелко дрожат и на ударах барабанов увеличиваются и вспыхивают белым
- финальный рендер 25fps без HUD

Файлов изменено: 1
- `projects/Zond-121/configs/config.json`

## v1.1_zond-final-25fps — 2026-12-24 21:39

**Что сделано:**
- 6 точных рывков-наездов камеры (33.90, 39.40, 67.15, 80.85, 120.70, 137.70s)
- припевное покачивание, зум и дрожание перенесены на #host-visuals (без субтитров)
- шрифты Google Sans и Rubik Burned (без обводки, широкие пробелы)
- резкий fade-out звука 207.08-207.50s и видео раньше 206.55-207.15s после 'ничего'
- итоговый мастер 25fps

Файлов изменено: 6
- `.dsh/skills/ikar-director/references/dom_and_reactors.md`
- `configs/library-config.json`
- `projects/Zond-121/VERSION.txt`
- `projects/Zond-121/configs/config.json`
- `projects/Zond-121/configs/director-config.json`
- `projects/Zond-121/configs/media_manifest.json`

## v1.4_zond-palliative-flythrough — 2026-12-24 22:45

**Что сделано:**
- тоньше шумная дымка
- яркие белые вспышки субтитров в припевах и куплетах строго по живым пикам барабанов drum_hits.json
- усилено пословное выделение
- ускорено покачивание кадра в припевах 2.7x
- вылет ПАЛЛИАТИВ 10x сквозь камеру и динамическое затемнение
- фикс event-сигналов и envelope в testMode

Файлов изменено: 5
- `configs/library-config.json`
- `core/build/reactors.js`
- `core/build/subs.js`
- `projects/Zond-121/VERSION.txt`
- `projects/Zond-121/configs/director-config.json`

## v1.4_zond-palliative-flythrough_2 — 2026-12-24 22:46

**Что сделано:**
- тоньше шумная дымка
- яркие белые вспышки субтитров в припевах и куплетах строго по живым пикам барабанов drum_hits.json
- усилено пословное выделение
- ускорено покачивание кадра в припевах 2.7x
- вылет ПАЛЛИАТИВ 10x сквозь камеру и динамическое затемнение
- фикс event-сигналов и envelope в testMode

Файлов изменено: 0


## v2.1_zond-2eyes-matchcut-train-end — 2026-12-25 01:33

**Что сделано:**
- родная скорость 1.0x без ускорения
- стык 2 глаза->чёрная вспышка->кроссфейд 1.7s->2 глаза девушки
- короткий фейд-аут звука после финального пролёта ПАЛЛИАТИВ и финал на тёмном поезде
- дыхание букв/пробелов по биту в куплетах
- раздвижка пробелов при увеличении слов в припеве

Файлов изменено: 5
- `core/build/subs.js`
- `projects/Zond-121/VERSION.txt`
- `projects/Zond-121/configs/config.json`
- `projects/Zond-121/configs/director-config.json`
- `projects/Zond-121/configs/media_manifest.json`

