# Ревью проекта `Palliativ` и TODO-план правок ядра `Icar-VB`

**Проект:** `projects/Palliativ` (`1920×1080`, `25 fps`, `259.0 с` / `4:19`, `BytesAndNotes — Паллиатив × ЗА-ПУСТЫРЁМ`)  
**Пройденный путь:** `v0.1` → `v2.1_zond-2eyes-matchcut-train-end` (перенесён из `Zond-121` в чистый `projects/Palliativ/`, финальный мастер `331.2 MB`)  
**Дата ревью:** 2026-12-26  
**Статус:** Все 5 пунктов внедрены и проверены сборкой (`Palliativ`, `Robo-130` + юнит-тест)

---

## 1. Итоги ревью проекта `Palliativ`

### 1.1. Что уже исправлено и добавлено в ядро по ходу проекта
- **`continuous: true`** ([pass_narrative.js](file:///D:/Antigravity/Icar-VB/core/utils/resolver/pass_narrative.js), [images.js](file:///D:/Antigravity/Icar-VB/core/build/images.js), [html_generator.js](file:///D:/Antigravity/Icar-VB/core/utils/images/html_generator.js)): единый длинный видеоклип идёт непрерывно через все секции `songStructure` без сброса на `0:00` и корректно смещается через `data-media-start` в `testMode`.
- **Пословная подсветка и кинетика субтитров** ([core/build/subs.js](file:///D:/Antigravity/Icar-VB/core/build/subs.js)): добавлены `wordHighlight` (`activeJumpY`, `activeMarginX`, `inactiveOpacity`, `pastOpacity`), посекционный `kinetic: true`, `clipAnim` (анимация на всю длительность клипа) и `--word-pad` для расширения пробелов.
- **Фиксы короткого `testMode`** ([core/build/reactors.js](file:///D:/Antigravity/Icar-VB/core/build/reactors.js)): обрезка и интерполяция `envelope` под окно `--start/--duration`, а также корректное определение event-файлов (`beats.json`, `drum_hits.json`) по `fullTotalFrames` вместо короткого окна.
- **Авто-уборка `media/_test_*.m4a`** ([core/build/audio.js](file:///D:/Antigravity/Icar-VB/core/build/audio.js)): старые тестовые аудио-нарезки удаляются автоматически на каждой сборке.
- **`pass_free_vfx.js`:** добавлен алиас `start` рядом с `absStart` и проброс `style`, `transitionIn`, `transitionOut`, `fadeIn`, `fadeOut`.

### 1.2. Типичные боли, выявленные в `Palliativ` (подлежат внедрению в ядро)
1. **Огибающие в долях `0..1` + ручные 14-точечные гейты по припевам:** при каждом изменении длины трека (`207.5 → 272.4 → 259.0 с`) все 4 огибающие пришлось пересчитывать скриптом; для эффектов «только в припевах» приходилось руками рисовать массив точек.
2. **Синкопы живых барабанов vs метроном `beats.json`:** на синкопах `beats.json` опаздывал на `180–210 мс`; извлечение реальных пиков из `drums.json` (`>= 0.74`, шаг `0.28 с`, опережение `-0.02 с`) дало идеальную синхронизацию, но потребовало ручного скрипта и лишнего `data/drum_hits.json`.
3. **Флаг `--no-hud` молча включал `testMode`:** передача `--no-hud` на полном релизе запускала 15-секундный тест `15 fps` вместо полного мастера.
4. **Игнорирование `project.fps` при отсутствии `render.fps`:** без явного блока `config.render.fps` `core/run.js` молча рендерил на `30 fps` вместо проектных `25 fps`.
5. **Шаблон `tools/new-clip.js`:** ранее падал с `EPERM` на подпапках `LifeIB12` (уже исправлено в v2.16), но в дефолтном `config.json` не хватает `render.fps` для явности.

---

## 2. TODO-план доработок ядра

- [x] **P1.** В `core/build/reactors.js` поддержать **секунды (`t`) в точках `envelope`** (рядом с `x: 0..1`) + авто-гейт **`sectionTypes: ["chorus", ...]`** прямо на узлах `audioReactors` (по `director.songStructure` с плавной рампой `sectionRamp`, по умолчанию `0.35 с`). *(Выполнено: `buildSectionEnvelope` со склейкой смежных секций + конвертация `pt.t / fullDur` с сохранением работы `isTest`-обрезки.)*
- [x] **P2.** В `core/build/signals_registry.js` и `core/build/reactors.js` добавить режим **`peakThreshold`** (плюс `minGap`, `leadSec`) для любого сигнала `director.signals` — автоматическое извлечение живых пиков из стема (`drums.json`, `bass.json`, `vocal.json`) в импульсы `1 → 0` с `decay` без отдельных скриптов и лишних JSON-файлов. *(Выполнено: `extractPeaksFromEnvelope` в `reactors.js`, поля прокинуты в `signals_registry.js`.)*
- [x] **P3.** В `core/config_loader.js` (`applyTestOverrides`) исправить обработку CLI-флагов: включать `testMode.enabled = true` только при `--start` / `--duration` (или если `testMode.enabled` уже `true`), а `--hud` / `--no-hud` и `--fps` применять к *текущему* режиму (и полному, и тестовому). *(Выполнено и проверено на `Palliativ --build-only --no-hud` → остаётся `259 с / 25 fps`.)*
- [x] **P4.** В `core/run.js` добавить фолбэк `config.render?.fps ?? config.project?.fps`, чтобы проектный FPS никогда не терялся при рендере. *(Выполнено.)*
- [x] **P5.** В `tools/new-clip.js` добавить `"render": { "fps": 24 }` в дефолтный `config.json` и обновить справочник `.dsh/skills/ikar-director/references/dom_and_reactors.md` под новые возможности (`t`, `sectionTypes`, `peakThreshold`). *(Выполнено.)*
