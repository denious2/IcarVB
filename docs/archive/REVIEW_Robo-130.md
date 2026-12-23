# Ревью проекта `Robo-130` и TODO-план улучшений движка `Icar-VB`

**Проект:** `projects/Robo-130` (`1080×1920`, `24 fps`, `110.211 с`, бесшовный цикл)  
**Пройденный путь:** `v0.1` → `v1.4_robo-130-shadow-stars-tune` (`10` версионных коммитов, `111.5 MB` финальный мастер)  
**Дата ревью:** 2026-12-23  
**Статус:** План в работе (решения принимаются пошагово по каждому пункту)

---

## 1. Итоги ревью проекта `Robo-130`

### 1.1. Задачи, которые решались за несколько заходов
- **Падающие звёзды (4 захода):** слишком низкая траектория → маска и разреженный файл `fsrs-sparse-11.mp4` (пачки метеоров внутри 10 с остались) → возврат оригинала `fsrs-11.mp4` + прореживание 2-секундными слайсами (`falling_stars_slices`, 3 показа за 40 с без 1-го слайса) → подъём вверх и сдвиг влево.
- **Свечение Glow / Halation (3 захода → отказ в пользу внешней утилиты):** `drop-shadow` дал внешний ореол, `brightness`/`contrast` засвечивал силуэт целиком; честный threshold bloom поверх бликов — задача пост-шейдера.
- **Облака и секции (3 захода):** 1 секция ради цикла → пропали секции HUD → 11 секций → рывки облаков на стыках → пинг-понг `clouds_drift_x` внутри каждой секции → замедление в 3 раза.
- **AI-видео на хромакее (`robo-31.mp4`, `robo-prlx-b-1-11.mp4`) (2 захода):** H.264 сместил `#00d2ff` в `#38faf8` и `#04cef7`; у `robo-31.mp4` финал не возвращался в стартовую позу (заметили после полного рендера `v1.0`, пересобрали в 5+5 с пинг-понг).
- **Землетрясение + тень + `scale(1.03)` (2 захода):** увеличение только холма `b1` оторвало робота от тени; решилось синхронным `scale(1.03)` + общим сдвигом на `b1`, `.layer-hero`, `b-1` и кипящей тени `b91`.
- **Огни города (2 захода):** в VFX-пуле (`z = 4070`) перекрывали робота (`z = 1015`), перенесены в `prlx/` с `layerBlend: "screen"` и `layerDepth`.

### 1.2. Что было неочевидно и не хватало в документации
- `layerDepth` задаёт только Z-порядок, а `data-depth` в `html_generator.js` всегда парсится из имени файла `prlx-bN` через `parseInt` (дробные имена вроде `b1.5` молча обрезаются до `1` → коллизия ID).
- Инлайновый `animation: none <dur>s linear forwards` перебивает `transform` из `reactors.css`; для движения слоя реактором нужен неочевидный хак `"animation: none;"` в `layerStyle`.
- `<style>` с `[data-overlay="accentGlow"] { opacity: 0; }` в `visuals.html` идёт *после* `<link href="reactors.css">` — работает только селектор по `#id`.
- `layerMotionCycle` считает длительность цикла, но не добавляет `animation-iteration-count` (приходится дописывать руками в `layerStyle`).
- Видео-слот режется резолвером до `realDuration - 0.05` (`10.0 с → 9.95 с`); при секции ровно `10.0 с` возникает огрызок `0.05 с` и ошибка линта.
- У `<video>` в параллаксе нет атрибута `loop` — короткое видео (например 10 с кипящая тень) застывает в секциях длиннее 10 с.
- `drop-shadow` на 3 полноразмерных слоях звёзд увеличил время рендера почти вдвое (`~17 мин` → `~9 мин`).

### 1.3. Глюки движка и правки, уже внесённые в ходе проекта
- **Исправлено в ядре (`core/build/reactors.js`, `v0.4`):** счётчик `let envCounter = 0;` — устранена коллизия `--env_0` / `env_anim_0` при нескольких `envelope`-узлах без `activeFrom`.
- **Остался открытым баг (`core/build/info.js`):** игнорирует `.webm` → на каждой сборке `❌ Ошибка в info.js: Cannot read properties of undefined (reading 'realDuration')`.
- **Остался открытым баг (`tools/stem_report.js`):** ищет JSON-стемы в корне проекта вместо `data/`.
- **Ограничения:** `cutTransition` жёстко центрирован 50/50 вокруг `at`; `lint.js` ругается на списки селекторов через запятую в `audioReactors`; `npm.ps1` блокируется Windows `ExecutionPolicy`; в коммит `v1.2` попал случайный `projects/Robo-130/Robo-130-11.mp3`.
- **Добавлено в `configs/library-config.json`:** `ns_warmth`, `ns_black_lift`, `ns_vignette`, `cut_cyan_soft`, `cut_cyan_robo`, `cut_cooldown_tail`, `clouds_drift_x`, `stars_twinkle_c`, `stars_outro_drift`, `hills_micro_jitter`, `falling_stars_jump`, `falling_stars_slices`.

---

## 2. TODO-план внедрения правок

> **Принцип для документации:** основной `AGENTS.md` (58 КБ) **не раздуваем**. Частое и критичное разносим по профильным файлам `.dsh/skills/ikar-director/references/` (`config_timeline.md`, `dom_and_reactors.md`, `transitions.md`), а комплексные практические приёмы — в `docs/CASES.md`.

### Блок A. Баги и гигиена репозитория
- [x] **A1.** Починить поддержку `.webm` / `.mov` в `core/build/info.js` (устранить ошибку `realDuration` на пулах с WebM). *(Выполнено: вариант 1 — минимальный фикс + защита от пустого пула.)*
- [x] **A1b.** Удалить устаревший `core/build/info.js` из пайплайна (`core/run.js`) и упоминаний в документации — он дублирует старый резолвер, показывает мнимые данные и никем не используется (ни пользователем, ни агентом). *(Выполнено: файл удалён, убран из `core/run.js` и `AGENTS.md`.)*
- [x] **A2.** Починить путь чтения аудио-стемов (`data/`) в `tools/stem_report.js`. *(Выполнено: читает строго из `data/<file>`, без легаси-фоллбэка.)*
- [x] **A3.** Защитить репозиторий от случайных медиафайлов (`.gitignore` / `tools/backup.js` + убрать лишний `projects/Robo-130/Robo-130-11.mp3` из git). *(Выполнено: вариант 1 — жёсткий белый список внутри `projects/*/` в `.gitignore`, `Robo-130-11.mp3` убран из git-индекса.)*

### Блок B. Улучшения ядра (меньше хаков и копипасты)
- [x] **B1.** В `core/utils/images/html_generator.js` не генерировать инлайновый `animation: none <dur>s ...`, если `motion === "none"` (убирает хак `"animation: none;"` в `layerStyle`). *(Выполнено: вариант 2 — убран `none` из `animParts` + автоподстановка `cycles` при `layerMotionCycle`.)*
- [x] **B2.** Добавить штатные `layerOpacity` и `layerLoop` для параллакс-слоёв в `html_generator.js` (чтобы короткие видео-слои в параллаксе могли зацикливаться без перекодирования под самую длинную секцию). *(Выполнено: вариант 1 — добавлены `layerOpacity`, `layerLoop`, оживлён `layerMotionSeconds`, убран `animation: none` на строке 528.)*
- [x] **B3.** Поддержать наследование пулов (`extends` и/или `prlxPath`) в `director-config.json` (убирает дублирование 5 пулов и ручные Windows junction-ссылки). *(Выполнено: вариант 1 — `extends` с глубоким слиянием словарей в `core/config_loader.js` + `prlxPath` с дедупликацией в `html_generator.js`.)*
- [x] **B4.** Поправить порядок каскада `reactors.css` в `core/build/flat_host.js` (чтобы `[data-overlay="..."]` не проигрывал встроенному `<style>`). *(Выполнено: вариант 1 — `reactors.css` и `accents_camera.css` подключены после `</style>`.)*
- [x] **B5.** Добавить асимметрию (`leadIn` / `leadOut` или `offset`) в `overlays.cutTransition` в `core/build/index.js`. *(Выполнено: вариант 1 — поддержаны `leadIn` и `leadOut` на стыке и на уровне `cutTransition`.)*
- [x] **B6.** В `core/build/reactor_targets.js` поддержать списки селекторов через запятую в `audioReactors` + добавить мягкое предупреждение о тяжёлом `drop-shadow` на полноразмерных слоях. *(Выполнено: вариант 1 — разбивка `target` по `,` с точечным отчётом о ненайденных подселекторах + мягкая подсказка `ℹ️` при `drop-shadow` с размытием.)*

### Блок C. Инструменты продуктивности
- [x] **C1.** Прокачать `tools/chroma_key.js` (`--project`, `--auto-color`, `--check-loop`, `--pingpong`, `alpha_mode`) + добавить `tools/make_boil_video.js` (`npm run boil-video`) для склейки PNG в кипящее WebM с альфой. *(Выполнено: вариант 1.)*
- [x] **C2.** Добавить короткий видео-превью вокруг стыка (`tools/preview.js` / `npm run preview -- --at 24 --span 4`) для быстрой проверки динамики за ~20 с. *(Выполнено: вариант 1 — создан `tools/preview.js`, добавлен `npm run preview` в `package.json` и строка в `tools/README.md`.)*

### Блок D. Документация и инструкции (без раздувания `AGENTS.md`)
- [x] **D1.** Точечно дополнить профильные справочники в `.dsh/skills/ikar-director/references/`: *(Выполнено: вариант 1 — обновлены `config_timeline.md`, `dom_and_reactors.md`, `transitions.md`, `AGENTS.md` не раздувался.)*
  - `config_timeline.md` — `data-depth` vs `layerDepth`, целые `prlx-bN`, `realDuration - 0.05`.
  - `dom_and_reactors.md` — каскад реакторов, цена `drop-shadow`, синхронные группы слоёв.
  - `transitions.md` — маскировка стыков статика↔видео вспышками с остыванием.
- [x] **D2.** Добавить практические кейсы из `Robo-130` в `docs/CASES.md` (интеграция AI-видео на хромакее + кипящая тень; прореживание частых VFX 2-секундными слайсами). *(Выполнено: вариант 1 — добавлены Кейс 3 и Кейс 4 в `docs/CASES.md`.)*
- [x] **D3.** Прописать полный жизненный цикл работы над клипом в инструкциях (знакомство → первый быстрый рендер → тесты с HUD на низком fps/окнах → релизные рендеры на низком fps → финальный релиз на целевом FPS → `git push` → ревью проекта → `git push` после ревью). *(Выполнено: вариант 1 — прописан в `.dsh/skills/ikar-director/SKILL.md` v1.1 + уточнена строка 212 в `AGENTS.md`.)*

---

## 3. Журнал решений
- **A1:** внедрён вариант 1 (минимальный фикс `.webm/.mov/.m4v` и защита `!activePool.files.length` в `core/build/info.js`); добавлен пункт **A1b** на полное удаление `info.js` из движка.
- **A1b:** внедрён вариант 1 — удалён `core/build/info.js`, убран его вызов из `core/run.js` и упоминание из `AGENTS.md`.
- **A2:** `tools/stem_report.js` переведён строго на `data/<file>` (без обратной совместимости).
- **A3:** внедрён вариант 1 — жёсткий белый список `projects/*/*` в `.gitignore` (только `configs/`, `PROJECT_BRIEF.md`, `VERSION.txt`, `CHANGELOG.md`, `CHECKLIST*.md`), `projects/Robo-130/Robo-130-11.mp3` удалён из git-индекса (`git rm --cached`).
- **B1:** внедрён вариант 2 — в `html_generator.js` `motion === "none"` больше не генерирует `animation: none ...`, а `layerMotionCycle` автоматически ставит целое число повторов `cycles`.
- **B2:** внедрён вариант 1 — добавлены `layerOpacity` и `layerLoop`, починена передача `layerMotionSeconds`, убран `animation: none` в ветке `parallaxTags`. Добавлен пункт **D3** (жизненный цикл работы над клипом с обязательным `push` и ревью). Выполнен `git push origin main` (196 коммитов).
- **B3:** внедрён вариант 1 — наследование `extends` (с глубоким слиянием `layer*`-словарей и удалением ключа через `null`) в `core/config_loader.js` + `prlxPath` в `html_generator.js` (приоритет локального файла над общим `prlxPath`).
- **B4:** внедрён вариант 1 — `<link href="reactors.css">` и `accents_camera.css` перенесены после `</style>` в `core/build/flat_host.js`.
- **B5:** внедрён вариант 1 — в `overlays.cutTransition` (`core/build/index.js`) поддержаны `leadIn` и `leadOut` для асимметричных переходов.
- **B6:** внедрён вариант 1 — в `core/build/reactor_targets.js` поддержаны списки селекторов через запятую и добавлена мягкая подсказка `ℹ️` при `drop-shadow` с размытием.
- **C1:** внедрён вариант 1 — прокачан `tools/chroma_key.js` v2.1 (`--project`, `--auto-color`, `--check-loop`, `--pingpong`, `--key`, `alpha_mode`) + добавлен `tools/make_boil_video.js` (`npm run boil-video` в `package.json`); обновлены `tools/README.md` и блок «Навигация» в `AGENTS.md` (указатель на `tools/README.md` и `docs/CASES.md`).
- **C2:** внедрён вариант 1 — создан `tools/preview.js` (`npm run preview`), копирует результат в отдельный `test_mode/preview_at_<at>s_<dur>s_<fps>fps.mp4`, добавлен в `tools/README.md`.
- **D1:** внедрён вариант 1 — точечно дополнены `config_timeline.md`, `dom_and_reactors.md` и `transitions.md` в `.dsh/skills/ikar-director/references/`.
- **D2:** внедрён вариант 1 — добавлены Кейс 3 (AI-видео на хромакее + кипящая тень + стыки) и Кейс 4 (прореживание частых VFX 2с-слайсами) в `docs/CASES.md`.
- **D3:** внедрён вариант 1 — 8-этапный жизненный цикл работы над проектом (с обязательным `push`, ревью и `push` после ревью) прописан в `.dsh/skills/ikar-director/SKILL.md` v1.1, актуализированы ссылки (`visuals.html`, `tools/README.md`, `docs/CASES.md`), уточнена строка 4 раздела «Рабочий цикл» в `AGENTS.md`.
