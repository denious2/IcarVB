# История версий — Robo-130

Автоматически пополняется `tools/backup.js` при каждом коммите.

## v0.2_robo-130-loop-fx — 2026-12-21 19:34

**Что сделано:**
- огни города в prlx за роботом
- единый бесшовный цикл
- тёплое выгорание на старте и финале
- дрейф облаков, мерцание звёзд и огней, джиттер героя

Файлов изменено: 7
- `AGENTS.md`
- `configs/library-config.json`
- `projects/Robo-130/PROJECT_BRIEF.md`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/config.json`
- `projects/Robo-130/configs/director-config.json`
- `projects/Robo-130/configs/media_manifest.json`

## v0.2_robo-130-loop-fx_2 — 2026-12-21 19:36

**Что сделано:**
- огни города в prlx за роботом
- единый бесшовный цикл
- тёплое выгорание на старте и финале
- дрейф облаков, мерцание звёзд и огней, джиттер героя

Файлов изменено: 0


## v0.4_robo-130-outro-bass-wave — 2026-12-21 20:12

**Что сделано:**
- 9 секций songStructure
- убран джиттер героя
- темнота 60-68 с
- дрейф облаков и мерцание звёзд
- басовая волна 82-97 с на #universe
- фикс envelope в reactors.js

Файлов изменено: 4
- `configs/library-config.json`
- `core/build/reactors.js`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v0.5_robo-130-newsprint-stars-clouds — 2026-12-21 20:56

**Что сделано:**
- стиль Newsprint robo-130-12
- динамический chroma-shift и VHS глитч-фаза
- 3 асинхронных слоя звёзд
- пинг-понг облаков внутри секций

Файлов изменено: 4
- `configs/library-config.json`
- `projects/Robo-130/CHECKLIST_v0.5.md`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v0.9_robo-130-hills-quake — 2026-12-21 22:32

**Что сделано:**
- дальние холмы robo-prlx-b82-11.png
- землетрясение ближнего холма на пиках drums/bass
- два видео-робота robo-21a.webm (24-33.95с) и robo-31.webm (70-79.95с)
- замедленные облака
- падающие звёзды и быстрый пульс Glow/Halation

Файлов изменено: 4
- `configs/library-config.json`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`
- `projects/Robo-130/configs/media_manifest.json`

## v1.0_robo-130-radio-anim-inner-glow-quake — 2026-12-21 23:01

**Что сделано:**
- синхронное землетрясение холма+робота+радио
- внутреннее свечение без ореола
- анимация радиостанции на 44-53.95с
- падающие звёзды в 4.5 раза реже

Файлов изменено: 2
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v1.1_robo-130-polish — 2026-12-21 23:25

**Что сделано:**
- убрано свечение героя и радио
- robo-31 пересобран в пинг-понг для бесшовного стыка
- голубая вспышка cut_cyan_soft на стыках радио
- зум-дрейф звёзд вправо-вверх и jitter дальних холмов в финале

Файлов изменено: 3
- `configs/library-config.json`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v1.2_robo-130-cuts-stars-jitter — 2026-12-21 23:55

**Что сделано:**
- мастер 24 fps
- джиттер дальних холмов уменьшен в 2 раза
- голубые вспышки cut_cyan_robo с отложенным остыванием на стыках видео робота
- падающие звёзды прорежены до 3 одиночных 2с-слайсов за 40с без первого слайса

Файлов изменено: 5
- `configs/library-config.json`
- `projects/Robo-130/Robo-130-11.mp3`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/config.json`
- `projects/Robo-130/configs/director-config.json`

## v1.3_robo-130-boiling-shadow — 2026-12-22 10:17

**Что сделано:**
- добавлена кипящая тень робота (b91-shadow.webm, opacity 0.85, смена каждые 2-3 кадра) между холмом и роботом в обоих видео-фрагментах синхронно с землетрясением

Файлов изменено: 2
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v1.4_robo-130-shadow-stars-tune — 2026-12-22 10:48

**Что сделано:**
- кипящая тень продлена на всю длительность клипа (17с webm, opacity 0.75 во всех 5 пулах)
- падающие звёзды подняты выше и смещены влево

Файлов изменено: 3
- `configs/library-config.json`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v1.5_robo-130-persistent-parallax — 2026-12-23 01:26

**Что сделано:**
- перевод Robo-130 на сквозной параллакс layerPersistent + extends/prlxPath + единый узел землетрясения
- облака увеличены до scale(1.16) с 3 плавными циклами хода ±5.5% за весь клип без рывков на стыках секций

Файлов изменено: 3
- `configs/library-config.json`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v1.6_robo-130-stars-drift-hill-breath — 2026-12-23 01:50

**Что сделано:**
- медленный дрейф звёзд вбок с уменьшением масштаба (stars_slow_drift) и бесшовной стыковкой в 96с
- живое дыхание холма+тени+робота+радио от звука с первых секунд трека

Файлов изменено: 3
- `configs/library-config.json`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v1.7_robo-130-stars-speed-clean-bass — 2026-12-23 09:16

**Что сделано:**
- усилен дрейф звёзд stars_slow_drift (-19%, scale 1.46 -> 1) со стыком в 96с
- убран механический --beat из холма, оставлено чистое дыхание от баса и пики землетрясения

Файлов изменено: 4
- `configs/library-config.json`
- `docs/Review_qustions.md`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v1.8_robo-130-stars-visible-drift — 2026-12-23 11:16

**Что сделано:**
- заметный бесшовный дрейф звёзд вправо (repeat-x 0->1080px + scale 1.36->1, скорость 11-15 px/с) с идеальной стыковкой на 96с

Файлов изменено: 3
- `configs/library-config.json`
- `projects/Robo-130/VERSION.txt`
- `projects/Robo-130/configs/director-config.json`

## v1.9_robo-130-stars-drift-left — 2026-12-23 11:44

**Что сделано:**
- инвертировано направление дрейфа звёзд (0->-1080px, влево в противоход облакам со старта) со стыковкой на 96с

Файлов изменено: 2
- `configs/library-config.json`
- `projects/Robo-130/VERSION.txt`

