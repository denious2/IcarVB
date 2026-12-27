---
name: ikar-director
description: Режиссура, аудиовизуальная хореография (Audio-Vision) и сборка клипов в Ikar Engine через director-config.json и HyperFrames.
whenToUse: Использовать при создании нового клипа, настройке director-config.json, добавлении переходов, аудио-реакторов, субтитров или отладке сборки Ikar Engine.
---

# Icar. Video builder — Рабочий цикл руководителя проекта (v1.1)

## Справочники (читай по мере задачи)
- **Художественная логика (Мишель Шион, Верналлис, Эйзенштейн/Мёрч, 7 объектов, матрица Звук → Эффект):** `references/audiovision.md`
- **Монтаж и слои (`songStructure`, `allowedLayers`, `assetPools`, `extends`, `prlxPath`, `directorOverrides`):** `references/config_timeline.md`
- **DOM и реактивность (селекторы, `audioReactors`, субтитры, `accents`):** `references/dom_and_reactors.md`
- **Переходы на стыках (модель расчёта, `cutTransition`, `leadIn`/`leadOut`):** `references/transitions.md` — читать перед любым переходом, свои формулы не придумывать
- **Утилиты ядра (хромакей/пинг-понг, кипящее видео/кадры, анализ стемов, `snap`, `preview`):** `tools/README.md` — загляни перед любой подготовкой медиа
- **Практические кейсы и рецепты сборки:** `docs/CASES.md`

## Жизненный цикл проекта (8 этапов)
1. **Знакомство с движком и проектом:** прочитай `PROJECT_BRIEF.md`, `tools/README.md` (если нужна подготовка медиа), прогони `npm run scan-media` и `npm run analyze` → `npm run stems` для точной карты трека.
   - **Субтитры (опционально, если нужны по брифу/запросу режиссёра и `media/subtitles.srt` ещё нет):** см. `tools/transcribe/README.md`:
     - Есть `media/lyrics.txt` (или текст в брифе) → сохрани в `media/lyrics.txt` и запусти `npm run transcribe -- --project <клип>` (100% офлайн CTC `MMS_FA` → `vocals.wav` + `subtitles.srt` + `words.json`).
     - Текста нет и ты мультимодальный агент → нарежь `--slice-only`, сними текст в `media/lyrics.txt` (или якоря) и запусти `npm run transcribe -- --project <клип>`.
     - Текста нет и ты текстовый агент (DeepSeek Harness) → запусти `npm run transcribe -- --project <клип> --draft`, покажи черновик `media/lyrics.txt` режиссёру, после правок запусти `npm run transcribe -- --project <клип>`.
     - `data/words.json` необязателен: если пословная точность не нужна, достаточно `media/subtitles.srt`.
2. **Быстрый первый видео-рендер:** собери базовую сцену и убедись, что пайплайн рендерит без ошибок линта.
3. **Тестовые правки с HUD:** работай на низком `fps`, коротких окнах и снимках (`npm run snap`, `npm run preview`, `--hud`) — так быстрее всего ловить баги, стыки и тайминги.
4. **Релизные прогоны на низком `fps`:** отсматривай клип целиком без HUD (например `15 fps`), докручивая динамику, переходы и баланс эффектов.
5. **Итоговый мастер-релиз на целевом `fps`:** рендер без HUD на финальной частоте кадров (например `24` или `30 fps`, совпадающей с видеовставками).
6. **Пуш на GitHub:** сразу отправь релизные коммиты (`npm run backup:push` или `git push origin main`), не копи локальную историю.
7. **Ревью проекта:** зафиксируй, что вызывало сложности/повторные заходы, какие нашлись баги ядра или пробелы в доках, и проведи точечные улучшения.
8. **Пуш после ревью:** закоммить и отправь улучшения ядра и документации в `origin`.

## Алгоритм сборки конфигов (4 шага итерации)
Не пиши финальный JSON вслепую — иди по шагам:

### Шаг 1. Инспекция рабочей области
1. Прочитай `PROJECT_BRIEF.md` (если файла нет — запроси у режиссёра идею, настроение и референсы).
2. Если `configs/media_manifest.json` устарел или отсутствует — запусти `npm run scan-media -- --project <клип>`.
3. Прочитай `configs/media_manifest.json`, `configs/library-config.json` и текущий `configs/director-config.json`.

### Шаг 2. План и согласование
1. Прочитай `references/audiovision.md` и проверь отчёт стемов (`npm run stems -- --project <клип>`).
2. Предложи режиссёру:
   - разбивку `songStructure` по секундам (с опорой на данные стемов, субтитры и длительность трека);
   - какие фоны, параллакс-слои, вуали и переходы работают в каждой секции;
   - аудиовизуальную карту (`--beat / --drums / --bass / --melody / --vocal / --gate`).
3. Если не хватает ассетов — напиши промпты или подготовь видео/слои утилитами из `tools/README.md`.
4. **Дождись подтверждения режиссёра.**

### Шаг 3. Сборка конфигов
1. Прочитай `references/config_timeline.md` и `references/dom_and_reactors.md`.
2. Обнови `configs/director-config.json` (и `configs/config.json`, если изменились `totalDuration`, `fps` или пути медиа).
3. Проверь перед сохранением:
   - нет дублей пары `target + cssProperty` в `audioReactors`;
   - все `formulaParts` разбиты на `{ "code": "...", "note": "..." }` с пробелами между CSS-функциями;
   - общие слои параллакса не дублируются — используй `extends` и `prlxPath`;
   - для дискретных переходов (`transition`) указаны `animIn: "fade_in_base"`, `animOut: "fade_in_base"` и открыт их `layerIndex` в `allowedLayers`.

### Шаг 4. Сборка и верификация
1. Проверь сборку без рендера (`npm run build -- --project <клип>`) — 0 ошибок линта и все цели реакторов найдены.
2. Статику проверяй через `npm run snap -- --project <клип> --at ...`, а динамику стыков/вспышек — через `npm run preview -- --project <клип> --at <сек> --span 4 --fps 15`.
3. При необходимости проверь сгенерированные `compositions/visuals.html`, `compositions/layer_map.json` и `compositions/reactors.css`.
4. Кратко отчитайся о результате, укажи таймкоды и дай готовую команду версионного рендера.
