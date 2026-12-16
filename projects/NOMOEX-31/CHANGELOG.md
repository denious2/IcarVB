# История версий — NOMOEX-31

Автоматически пополняется `tools/backup.js` при каждом коммите.

## v0.15_test-window — 2026-12-12 20:32

**Что сделано:**
- первый тестовый рендер окна 49-94
- свет 0.1

Файлов изменено: 36
- `.dsh/skills/ikar-director/references/config_timeline.md`
- `.dsh/skills/ikar-director/references/dom_and_reactors.md`
- `.dsh/skills/ikar-director/references/transitions.md`
- `.gitignore`
- `AGENTS.md`
- `configs/library-config.json`
- `core/build/accents.js`
- `core/build/audio.js`
- `core/build/beats.js`
- `core/build/flat_host.js`
- `core/build/images.js`
- `core/build/index.js`
- `core/build/info.js`
- `core/build/reactors.js`
- `core/build/subs.js`
- `core/build/visuals.js`
- `core/run.js`
- `core/utils/media_scanner.js`
- `core/utils/render_resolution.js`
- `projects/Dense-Gun/tools/Dense-Gun_1080x1920.mp4`
- `projects/Dense-Gun/tools/layer-stack-studio-v1.5.html`
- `projects/Dense-Gun/tools/newsprint-studio-v1.2.html`
- `projects/Dense-Gun/tools/newsprint-studio-v1.5.html`
- `projects/Dense-Gun/tools/newsprint-studio.html`
- `projects/Dense-Gun/tools/newsprint_custom.json`
- …и ещё 11

## v0.15_full-test720 — 2026-12-12 20:37

**Что сделано:**
- тест всего клипа на 720p 15 fps
- HUD включён

Файлов изменено: 2
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`

## v0.18_narrative-gaps — 2026-12-12 23:21

**Что сделано:**
- сюжетные кадры по инструменталам через плагин subtitle_gaps
- 20 файлов на 20 кадров без повторов
- огрызки у границ секций отброшены
- финал закрыт до 253.75

Файлов изменено: 11
- `AGENTS.md`
- `configs/library-config.json`
- `core/build/lint.js`
- `core/build/lint_after_plugins.js`
- `core/build/subs.js`
- `core/run.js`
- `core/utils/resolver/pass_global_vfx.js`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`
- `projects/NOMOEX-31/configs/director-config.json`
- `tools/diag_slots.js`

## v0.20_narrative-gaps — 2026-12-13 00:10

**Что сделано:**
- сюжет по инструменталам
- кадры в пределах длины файла
- элементы разметки соответствуют типу файла
- линт чист

Файлов изменено: 5
- `core/run.js`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`
- `projects/NOMOEX-31/configs/director-config.json`
- `projects/NOMOEX-31/configs/media_manifest.json`

## v0.21_narrative-gaps — 2026-12-13 11:39

**Что сделано:**
- сюжет по инструменталам
- кадры в пределах длины файлов
- сегмент разрезан на два
- сканер манифеста видит webm
- линт только после плагинов

Файлов изменено: 5
- `core/build/index.js`
- `core/utils/media_scanner.js`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`
- `projects/NOMOEX-31/configs/media_manifest.json`

## v0.22_narrative-free — 2026-12-13 13:06

**Что сделано:**
- чередование: атмосфера не играет в окнах сюжета, наложений нет
- чёрно-белый грейд с мягкой подкраской припевов

Файлов изменено: 4
- `configs/library-config.json`
- `core/build/visuals.js`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.23_effects — 2026-12-13 21:36

**Что сделано:**
- движения сюжета по layerMotion (4 типа)
- тряска кадра по барабанам
- пульс виньетки
- Брызги, Глитч, CCTV вспышками
- переходы на стыках

Файлов изменено: 2
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.25_cctv — 2026-12-13 22:38

**Что сделано:**
- CCTV привязан к кадрам помещений по две вспышки
- пульс на бит 106
- рывки по 46 акцентам
- тени на бочке

Файлов изменено: 3
- `core/build/index.js`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.26_ghost — 2026-12-13 22:44

**Что сделано:**
- призрачный дубль кадра на 6 стиллах (::after + дрейф + мигание)
- пустые обёртки кадров удалены (22 из 42)
- линт чист

Файлов изменено: 2
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.27_sfx — 2026-12-13 23:37

**Что сделано:**
- снег в Outro вместо гранжа (opacity 0.8, как у гранжа)
- глитч с горизонтальным разрывом
- CCTV стоящий и длиннее
- TV-помехи в интро двумя слоями
- призрак удлинён

Файлов изменено: 4
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`
- `projects/NOMOEX-31/configs/media_manifest.json`

## v0.29_half — 2026-12-14 01:25

**Что сделано:**
- половина клипа для приёмки: TV-помехи в интро, глитч-пятно, CCTV с жёсткой тряской, призрак кадра (повторы 127/64)
- окно теста 0-127

Файлов изменено: 4
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.31_full-test — 2026-12-14 02:12

**Что сделано:**
- полный тест 1920x1080 15 fps с HUD: параллакс ch-61/ch-81, призрак, CCTV с жёсткой тряской, TV-помехи, снег в Outro

Файлов изменено: 7
- `configs/library-config.json`
- `core/build/visuals.js`
- `core/utils/images/html_generator.js`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`
- `projects/NOMOEX-31/configs/director-config.json`
- `projects/NOMOEX-31/configs/media_manifest.json`

## v0.32_full-test2 — 2026-12-14 15:27

**Что сделано:**
- полный тест 1920x1080 15 fps: вспышка на AND SHINE (29.4), pan_down_jitter на ch-21, HUD с именем файла атмосферы, Verse 2 ровные 3.25 с, глитч-стробоскоп

Файлов изменено: 5
- `configs/library-config.json`
- `core/build/visuals.js`
- `core/utils/resolver/pass_free_vfx.js`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.35_end — 2026-12-14 16:16

**Что сделано:**
- Chorus 3 на chorus3_frames (2×4.5), Alt Chorus 3 на Дрон (4×3.4425), slotDuration 3.4426 против float-хвоста
- вспышка AND SHINE, ch-21 pan_down_jitter

Файлов изменено: 4
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`
- `projects/NOMOEX-31/configs/media_manifest.json`

## v0.35_end_2 — 2026-12-14 16:36

**Что сделано:**
- Chorus 3 на chorus3_frames (2×4.5), Alt Chorus 3 на Дрон (4×3.4425), slotDuration 3.4426 против float-хвоста
- вспышка AND SHINE, ch-21 pan_down_jitter

Файлов изменено: 0


## v0.36_full — 2026-12-14 18:01

**Что сделано:**
- полный тест 1920x1080: падение на библиотечном джиттере
- движения кадров без отскока (oneway) с чередованием вперёд/назад
- глитч opacity 0.15
- пул verse6_frames (своя папка)
- Outro mood_cold_whisper
- вспышка AND SHINE трёхслойная

Файлов изменено: 5
- `configs/library-config.json`
- `core/build/images.js`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`
- `tools/snap.js`

## v0.37_fix — 2026-12-14 22:10

**Что сделано:**
- TV-шум возвращён (animOut hard_cut)
- вспышка одним белым слоем с остаточным угасанием
- shadowCrush выключен
- подсветка цветом по секциям убрана (остался base_mono)
- Verse 6 на новых V6-*.jpg

Файлов изменено: 5
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`
- `projects/NOMOEX-31/configs/director-config.json`
- `projects/NOMOEX-31/configs/media_manifest.json`

## v0.37_test10 — 2026-12-14 22:16

**Что сделано:**
- тест окна 0–10 с
- 720p
- 10 fps
- HUD

Файлов изменено: 2
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`

## v0.38_tv — 2026-12-14 22:20

**Что сделано:**
- TV-шум сильнее и дольше: пик 0.8, видимая фаза шире, 10 с вместо 8

Файлов изменено: 3
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.39_tv — 2026-12-14 22:22

**Что сделано:**
- TV-шум: средние значения — пик 0.68, фазы 73–98%/44–98%, 9 с

Файлов изменено: 3
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.40_vignette — 2026-12-14 22:25

**Что сделано:**
- виньетка: пресет vignette_noir на весь кадр, base 0.6
- общее лёгкое затемнение после снятия цветов

Файлов изменено: 3
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.41_full — 2026-12-14 22:33

**Что сделано:**
- полный тест 1920x1080: TV-шум средний (пик 0.68, 9 с), вспышка одним белым слоем, shadowCrush выключен, цвет по секциям убран, виньетка vignette_noir на весь кадр (base 0.6), Verse 6 на V6-*.jpg, nm2-0045/nm3-0055a .mp4

Файлов изменено: 2
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`

## v0.43_clean — 2026-12-14 23:16

**Что сделано:**
- чистовой рендер 1920x1080 30 fps: TV-шум средний, вспышка 0.9, shadowCrush off, цвет по секциям убран, виньетка vignette_noir 0.6, nm2-0011 --base-opacity 0.82, Verse 6 V6-*, nm2-0045/nm3-0055a mp4

Файлов изменено: 4
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.45_cctv — 2026-12-15 16:14

**Что сделано:**
- CCTV: амплитуда покачивания вдвое меньше (±6 px, ±1°)
- два движения cctv_jitter_a/b чередуются по вспышкам

Файлов изменено: 4
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`
- `projects/NOMOEX-31/configs/media_manifest.json`

## v0.47_drums — 2026-12-15 17:10

**Что сделано:**
- реакторы на барабаны: кик-зум #host-visuals 1.8% по --drums, brightness +10% по --beat
- субтитры chorus_drag холодные
- CCTV jitter a/b
- параллакс chorus-1/3, verse-6, Объекты

Файлов изменено: 3
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.48_grunge_duck — 2026-12-15 18:00

**Что сделано:**
- гранж приглушается по max(vocal, scene): --base-opacity 0.8→0.36
- сигнал --scene из scene_windows.json (новый пас scene_envelope)

Файлов изменено: 4
- `core/build/scene_envelope.js`
- `core/run.js`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.49_subtle_tilt — 2026-12-15 21:48

**Что сделано:**
- субтитры: sludge и chorus_drag без цветного свечения (белый)
- новые движения tilt_zoom_in/out_left/right для ch-11, ch-81, ch3-*, alt-ch-*, 2alt-ch-*

Файлов изменено: 4
- `configs/library-config.json`
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`
- `projects/NOMOEX-31/configs/director-config.json`

## v0.50_20frames_even — 2026-12-15 23:27

**Что сделано:**
- субтитры новые
- subtitle_gaps: 20 окон из 20 файлов, длительности выровнены по паузам, пустышки в начале нет, финал 2×5.66

Файлов изменено: 2
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`

## v0.52_nomoex_parallax — 2026-12-16 00:30

**Что сделано:**
- nomoex-11: база focus_pull_zoom + слой parallax_soft_3 (screen, 0.55, depth -1)
- 21 окно из 21

Файлов изменено: 4
- `projects/NOMOEX-31/VERSION.txt`
- `projects/NOMOEX-31/configs/config.json`
- `projects/NOMOEX-31/configs/director-config.json`
- `projects/NOMOEX-31/configs/media_manifest.json`

## v0.53_nomoex_parallax — 2026-12-16 01:18

**Что сделано:**
- правки в субтитрах

Файлов изменено: 3
- `core/run.js`
- `core/utils/render_cost.js`
- `projects/NOMOEX-31/VERSION.txt`

## v0.54_nomoex_parallax — 2026-12-16 14:11

**Что сделано:**
- правки кадров и mp3-ozone-master

Файлов изменено: 1
- `projects/NOMOEX-31/VERSION.txt`

