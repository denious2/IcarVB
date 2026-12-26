# ⚙️ DOM, субтитры и аудио-реактивность (Icar. Video builder v5)

## 1. Иерархия DOM и Z-Index (`index.html`)
Привязывай узлы `audioReactors` строго к этим селекторам.

| Селектор / ID | Z-Index | Назначение и ограничения |
| :--- | :---: | :--- |
| `#root` | — | Корень композиции (первый в `<body>`). Постоянная базовая тряска/зум под `--drums`/`--beat`. |
| `#universe` | — | Контейнер внутри `#root`. Для Time-Gated эффектов, чтобы складывать `transform` поверх `#root`. |
| `#host-audio` | `-1` | Скрытый аудио-контейнер (`audio_scene.html`). |
| `#host-visuals` | `10` | **Все визуальные слои**: кадры сцены, их параллакс, атмосфера, акценты. Один документ, бленд на каждом слое. Адрес внутри задаётся только `z`. |
| `#host-dust` / `.texture-wrapper` | `90` | Пыль, шум, плёночные дефекты (`dust_scene.html`). |
| `#host-beats` | `95` | Ритмические вспышки (`beats_scene.html`). |
| `#shadow-crush-overlay` | `9950` | Затемнение/виньетка. Базовый `opacity: 0`. |
| `#screen-flash-overlay` | `9960` | Вспышки/градиент. Базовый `opacity: 0`. |
| `#host-color-grade` | `9998` | Глобальный LUT поверх всего кадра. |
| `#host-accents` / `[id^='global-filter-']` | `9999` | Видео-акценты и секционные CSS-фильтры. |
| `#host-subs` | `10000` | Контейнер субтитров. **Не «поверх всего»**: фронт-слой выше. |
| `#host-visuals-front` | `10050` | Камень, рамка, графические слова, финальный титр — выше субтитров. |
| `#black-flash-*` | `10100` | Чёрные вспышки на стыках кадров (`flashOutOn` в пуле). |

Хостов `visuals-bg`, `images`, `visuals-fg`, `visuals-mul`, `visuals-screen` **больше нет**:
они слиты в `#host-visuals-flat` (v5.67). Z-порядок внутри единого документа задаётся полями
`z` записей; диапазоны источников разводит `core/build/flat_host.js` (bg +0, images +1000,
fg +2000, mul +3000, screen +4000).

### 1.1. Блендинг, группы и адресация слоёв (проверено практикой)

1. **Бленд принадлежит слою.** `mix-blend-mode` на отдельном элементе работает, даже если этот элемент сам анимирует `transform` и `opacity`. Проверено на видео-слое с анимацией: фон под ним остаётся видимым.
2. **Группа ломает бленд.** Любой элемент между слоем и фоном, создающий stacking context (`opacity < 1`, `filter`, суб-композиция, `isolation: isolate`), заставляет слой блендиться только внутри группы. Практический симптом: кадр **темнеет в такт анимации прозрачности** — значит слой изолирован. Рабочий слой только **добавляет** свет, изолированный — **отнимает**.
3. **`screen` требует чистого чёрного.** Сжатое видео хранит «чёрный» не как ноль; экранный бленд поднимает его в серое, и кадр покрывается вуалью. Если появилась муть — сначала проверяй чёрный в исходнике, а не силу бленда.
4. **Адрес слоя задаётся z, а не блендом.** С v5.67 визуальные слои живут в одном документе, поэтому порядок — только `z`. Бленд отвечает исключительно за смешивание и на место слоя не влияет.
5. **Непрозрачный слой закрывает всё под собой.** Кадры сцены занимают весь кадр, поэтому слой ниже них не виден никогда. «Положить самым первым» имеет смысл только там, где у кадров есть прозрачные зоны.
6. **`backdrop-filter` на оверлее** действует на всё, что под ним, не создавая группу — единственный способ сделать расфокус/дисторсию «по композиту» без группы. Проверено в capture.

### Вложенные селекторы для `audioReactors`
- **Сюжет:** `.image-layer` (только фото/PNG), `.video-layer` (видео). Для фото+видео вместе: `#host-visuals-flat .image-layer, #host-visuals-flat .video-layer`. Для параллакса (`prlx/`): `.layer-bg`, `.layer-hero`, `.layer-fg`. Для конкретной глубины: `.layer-depth-n2` (камень), `.layer-depth-n3` (рамка), `.layer-depth-p0` (база кадра).
- **VFX (persistent: true):** `.pool-<poolName>` (напр. `.pool-down_fire`). Персистентный пул режется на отрезок на каждую секцию, поэтому `id` у отрезков уникальный (`host-vfx-<pool>-<start>`), а общий якорь — класс.
- **VFX (persistent: false / переходы):** `[id^='wrap-vfx-<poolName>']` (напр. `[id^='wrap-vfx-Leafs-splash']`). Обязательно префиксный селектор `^=`, т.к. движок добавляет `_local_1`, `_local_2`.
- **Субтитры:** `#host-subs`, `.subtitle-text-inline`, `.word`, `.char`.
- **Крючки без вложенности (у каждого визуального слоя):** `data-zone` (`scene` / `parallax` / `vfx` / `front` / `overlay`), `data-clip` (база клипа, напр. `bar-31`), `data-section` (тип секции, напр. `drop`), `data-depth` (глубина из имени файла, `-2` у камня), `data-pool` (имя пула).
  Примеры: `[data-clip="bar-31"] { filter: saturate(.9); }` — весь клип; `[data-section="drop"] .layer-atmosphere { opacity: .8; }` — атмосфера в секции; `.layer-depth-n2` — все камни.
- **Сигналы (открытый реестр `director.signals`):**
  - **Стемы (`0…1`):** `var(--bass)`, `var(--melody)`, `var(--drums)`, `var(--vocal)`.
  - **События с импульсом и спадом (`0…1`):** `var(--beat)` (`signals.beat`: `beats.json`, `decay: 0.82`) и `var(--accent)` (`signals.accent`: `accents.json`, `decay: 0.85`).
  - **Встроенные генераторы волн (`0…1`, детерминированные):** `var(--sine-slow)` (`period: 12 с`) и `var(--sine-med)` (`period: 4 с`). Для колебания `-1…+1` используй `calc((var(--sine-slow) - 0.5) * 2)`.
  - **Пользовательские сигналы:** любой новый ключ в `director.signals` (например, `"guitar": { "enabled": true, "sourceFile": "guitar.json", "decay": 0.85 }` или `"breath": { "enabled": true, "type": "sine", "period": 16 }`) сразу доступен как `var(--guitar)` / `var(--breath)` и в `overlays.*.source`.
  - **Честный `enabled: false`:** если в `signals.<имя>` стоит `enabled: false`, сигнал **не загружается** (остаётся `0`), а ссылка на него из узла или оверлея выводит предупреждение `⚠️`. При этом `beatsConfig.enabled: false` и `accents.enabled: false` отключают **только** вспышки/тряски/глитчи и не затрагивают `signals.beat` / `signals.accent`.
  - **Тайм-гейты:** `var(--gate, 0)` / `var(--gate-0, 0)` (в узлах с `activeFrom` и `activeDuration`; для всех сигналов из реестра гейт подставляется автоматически). Неиспользуемые каналы не попадают в `@keyframes`.

---

## 1.2. Осознанные отступления от контракта HF (не «чинить» молча)

- **`window.__timelines` = DOM-элемент.** Канон HF — paused GSAP-таймлайн. У нас движение делают CSS-анимации, а видимость клипов HF считает по `data-start`; объект в `__timelines` служит только регистрацией. Не строить на нём логику (нет `duration/seek/play`). Заменяется на объект-заглушку отдельным шагом.
- **`transition` в реакторах** — сглаживание реакции на звук; HF числит его недетерминированным, но вариация признана допустимой (как и у дрожи).
- **Бесконечные кейфреймы** (`title_jitter … infinite`, `dynamic_lamp … infinite alternate`) — допустимы как исключение; вместо них по умолчанию считать конечное число повторов от длины окна.
- **Суб-композиции со `<style>` в `<head>` и без `<template>`** — работают через фолбэк рантайма на `<body>`. В новых эффектах на `<head>` не полагаться.

Полная таблица с причинами и шагами устранения — в `AGENTS.md`, раздел «Осознанные отступления».

## 2. `subtitlesConfig` и кинетика букв
- `enabled`: вкл/выкл слоя `#host-subs`.
- `kinetic`: `true` разбивает каждую строку на `.word` (слова) и `.char` (буквы). При `false` рендерится целая строка `.subtitle-text-inline`, а реакторы на `.char` простаивают.
- `defaultStyle`, `defaultAnimIn`, `defaultAnimOut`: базовый шрифт/стиль и анимации входа/выхода из `library-config.json`.
- `accentWords` + `accentMotion`: массив ключевых слов и CSS-анимация их подсветки (работает даже при `kinetic: false`).
- `accentStyle`: ключ `textStyles` **только для ударных слов** из `accentWords`. Класс `sub-style-<ключ>` вешается на тот же `.acc`-span; анимация `accentMotion` остаётся инлайновой и не конфликтует с классом. Если поле не задано, ударные слова наследуют стиль строки.
- `handDrawn`: `{ enabled, svgFilter, maxRotate, maxOffsetY }` — эффект рукописных чернил и живой разброс угла/высоты строк.
- `wordHighlight`: `{ enabled, inactiveOpacity, pastOpacity, activeColor, activeGlow, activeScale, activeJumpY, activeMarginX }` — детерминированная пословная подсветка активного слова внутри короткой фразы (конечные `@keyframes sub_wh_*` без `animation-delay`, переопределяется по секциям в `overrideBySectionType[sec].wordHighlight`). Если в клипе есть `data/words.json` (создаётся через `npm run transcribe -- --project <клип>`, см. `tools/transcribe/README.md`), `subs.js` автоматически берёт точные миллисекунды каждого слова оттуда вместо равномерного деления строки `.srt` (отключается `"useWordTimings": false`).
- `overrideBySectionType`: объект вида `{ "2": { ... } }` для переопределения стиля текста в конкретной секции.

**Воздействие на текст через `audioReactors`:**
- `#host-subs` — позиционирование всего блока (`transform: translateY(12vh)`).
- `.subtitle-text-inline` — межбуквенный интервал (`letter-spacing: calc(2px + var(--beat) * 8px)`), цвет (`color`), тень (`text-shadow`). Не вешать `transform`, если его уже двигают `defaultAnimIn`/`Out`.
- `.word` — воздействие на отдельные слова (при `kinetic: true`).
- `.char` — независимая физика каждой буквы (при `kinetic: true`): масштаб (`scale` от `--vocal`), вращение (`rotate` от `--melody`), сдвиг (`translate` от `--drums`/`--beat`), цвет (`color`).

---

## 3. Реестр сигналов (`director.signals`) и разделение с модулями эффектов
Источники сигналов настраиваются централизованно в секции `signals` файла `director-config.json` (старые конфиги без секции `signals` продолжают работать через фолбэк):
```json
"signals": {
  "bass":      { "enabled": true,  "sourceFile": "bass.json",    "decay": 0.32 },
  "drums":     { "enabled": true,  "sourceFile": "drums.json",   "decay": 0.18 },
  "melody":    { "enabled": true,  "sourceFile": "melody.json",  "decay": 0.35 },
  "vocal":     { "enabled": false, "sourceFile": "vocal.json",   "decay": 0.20 },
  "beat":      { "enabled": true,  "sourceFile": "beats.json",   "decay": 0.15 },
  "accent":    { "enabled": false, "sourceFile": "accents.json", "decay": 0.85 },
  "sine-slow": { "enabled": false, "type": "sine", "period": 12 },
  "sine-med":  { "enabled": false, "type": "sine", "period": 4 }
}
```
- `signals.<имя>.enabled: false` — жёстко отключает сигнал (`0` в CSS + предупреждение, если узел на него ссылается).
- `beatsConfig.enabled` — управляет **только** встроенными вспышками `beats.js`.
- `accents.enabled` — управляет **только** встроенной тряской `shakes` и видео-глитчами `videoGlitches` (`accents.js`).
- Поддерживаются произвольные пользовательские каналы (`type: "envelope" | "events" | "sine"`, `sourceFile`, `decay`, `period`, `phase`).
- **Живые пики стема (`peakThreshold`):** для любого стема (`drums.json`, `bass.json`, `vocal.json`) можно задать `peakThreshold` (например `0.74`), `minGap` (по умолч. `0.25` с) и `leadSec` (по умолч. `0.02` с) — движок сам извлечёт реальные пики (включая синкопы!) и превратит их в импульсы с `decay` без ручных скриптов и отдельных файлов.

---

## 4. `audioReactors` (Универсальный CSS-композитор)
Компилируется в `compositions/reactors.css`. Формула всегда разбивается на массив `formulaParts: [{ "code": "...", "note": "..." }]` с пробелом в конце `code`, если CSS-функции идут подряд. **Запрещено дублировать пару `target + cssProperty` в двух узлах.**

Три типа узлов:
1. **Статические CSS-правки** (без переменных звука): цветокоррекция `[id^='wrap-vfx-Leafs-splash']` (`filter`), сдвиг `#host-subs` (`translateY(12vh)`), ось вращения `#host-vfx-bg1, #host-vfx-bg2` (`transform-origin: 50% 100%`), градиент `#screen-flash-overlay` (`background`).
2. **Time-Gated (Катарсис):** на `#universe` с полями `activeFrom` и `activeDuration`, используя `var(--gate, 0)` / `var(--gate-0, 0)` (напр. `sin`/`cos` джиттер и взрыв насыщенности).
3. **Постоянные аудио-реакции:** на `#root` (`scale(1.01 + ...)` — запас 1% обязателен, чтобы при сдвиге не вылезли чёрные края), `#host-vfx-Sheer-veil` (`translateY` от `--melody`, `brightness` от `--vocal`), `.video-layer` (пороговая вспышка `max(0, var(--vocal) - 0.7)`), `#shadow-crush-overlay` (`opacity` от `--beat`).

### Куда вешать узел: обёртка, а не медиа

У медиа-элемента часто стоит инлайновый `style` (цвет пула, `opacity: 1`). **Инлайн-стиль перебивает
правило из `reactors.css`**, поэтому узел на `[data-pool="specks"]` или на сам `<video>` не сработает.

Правильные цели:

| что регулируем | селектор |
|---|---|
| прозрачность всего слоя | `.pool-<имя_пула>` (класс на обёртке) |
| тряска кадра | `.fx-shake` (внутренняя обёртка) |
| рывки кадра | `.fx-accent-shake` (внешняя обёртка) |

**Вторая ловушка:** если на обёртке уже есть инлайновая `animation` (плавный вход кадра),
она перебивает `animation` из класса — акцентная тряска не сыграет. Анимации нужно складывать
в один инлайн-список: `animation: wrapper_fade_in 0.25s …, masterAccentShake 107s …;`.

### Группы, огибающие и производительность реакторов
- **Списки целей через запятую:** `target` вида `"[data-depth=\"1\"], .layer-hero, [data-depth=\"-1\"]"` работает и проверяется линтером по каждому подселектору — синхронные группы (например, земля + тень + герой + реквизит) описываются одним узлом.
- **Несколько `envelope`-узлов и секунды `t`:** каждый узел с `envelope` получает свой уникальный `--env_N` / `env_anim_N`. Точки огибающей можно задавать как в долях `x` (`0..1`), так и напрямую в секундах **`t`** (движок сам пересчитывает `t / totalDuration` и корректно режет под короткий `testMode`).
- **Авто-гейт по типам секций (`sectionTypes`):** вместо ручного 14-точечного `envelope` ради «эффекта только в припевах» достаточно указать `"sectionTypes": ["chorus", "chorus_climax"]` (и опционально `"sectionRamp": 0.35`) на узле `audioReactors` — движок сам соберёт плавную огибающую из `songStructure` и подставит её в `--env` (либо автоматически умножит сигналы в формуле).
- **Каскад оверлеев:** `reactors.css` подключается в `visuals.html` **после** базового `<style>`, поэтому и `[data-overlay="accentGlow"]`, и `#accent-glow` перекрывают базовые значения по умолчанию.
- **Цена `drop-shadow`:** `drop-shadow(x y blur color)` с ненулевым размытием на полноэкранных слоях (звёзды, фоны) может удваивать время рендера (сборка выведет мягкую подсказку `ℹ️`). Тонкий RGB-сдвиг с `blur = 0` (`drop-shadow(2px 0 0 rgba(...))`) стоит дёшево.
- **Честный Glow / Halation (threshold bloom):** CSS в Chromium не умеет подсвечивать только яркие блики внутри картинки, не затрагивая тени (`drop-shadow` даёт ореол за контуром, а `brightness` высветляет весь силуэт). Если режиссёру нужен избирательный оптический glow/halation — сразу честно предложи делать его внешней пост-обработкой (шейдер/утилита).

---

## 4.1. Единый виртуальный риг 2.5D-камеры (`director.cameraRig`, v2.16)
Аналог Camera Layer из After Effects: одна общая виртуальная камера (`--cam-x`, `--cam-y`, `--cam-zoom`, `--cam-rot` на `:root`) двигает все слои параллакса и субтитры с автоматическим коэффициентом глубины `--cam-factor` через отдельные CSS-свойства `translate` / `scale` / `rotate` (не конфликтует с `transform` собственных анимаций!).

```json
"cameraRig": {
  "enabled": true,
  "preset": "handheld",
  "overscan": 1.08,
  "layerFactor": {
    "robo-prlx-b1-11.png": 1.0,
    "robo-prlx-b91-shadow.webm": 1.0
  },
  "motion": {
    "x": "calc((var(--sine-slow) - 0.5) * 44px)",
    "y": "calc((var(--sine-med) - 0.5) * 18px)",
    "zoom": "calc(var(--bass) * 0.04)",
    "rot": "calc((var(--sine-slow) - 0.5) * 0.7deg)"
  }
}
```
- **Встроенные пресеты (`preset`):** `"handheld"` (живой стедикам от `--sine-slow`/`--sine-med`), `"bass_depth"` (объёмный удар баса/акцента вглубь), `"cinematic_drift"` (медленное киношное парение). Любую ось в `motion` можно переопределить формулой с любым сигналом из `director.signals` (сигналы подхватываются автоматически).
- **Коэффициент глубины (`--cam-factor`):** считается автоматически от глубины `n` (`0` → `1.0`; `b-1` → `1.35`; `b1` → `0.69`; `b2` → `0.53`; `b3` → `0.43`), либо задаётся вручную через `assetPools.<pool>.layerCamFactor` / `cameraRig.layerFactor` (например, чтобы прибить героя, его тень и холм к одной плоскости `1.0`).
- **`overscan`** (по умолч. `1.06`) — авто-запас масштаба пропорционально `--cam-factor`, чтобы при панорамировании не вылезали чёрные края.
- **Псевдо-объём для субтитров:** задай `"camDepth": 1.35` в `subtitlesConfig` (или в `overrideBySectionType[sec].camDepth` для разных секций) — субтитры получат `.cam-layer.cam-no-overscan` и поедут в едином 2.5D-пространстве вместе со сценой (без лишнего overscan-зума).

---

## 5. `accents` (Ручной триггерный канал / VJ-секвенсор)
Резервный режиссёрский инструмент для точечных «ручных» воздействий. В отличие от `audioReactors`, срабатывает строго в заданные таймкоды из кастомного файла `accents.json` (ручная разметка или уникальный выделенный стем).

**Когда использовать:**
- Для постоянной тряски и вспышек **всегда предпочитай `audioReactors`**.
- Включай `accents` только по прямому запросу режиссёра, когда есть кастомный `accents.json` и нужно:
  1. Сделать точечный удар/тряску камеры (`shakes`) в нестандартных местах трека.
  2. Нарезать **любой указанный `.mp4` файл** (глитч, футаж, крупные планы, «25-й кадр») на `slices` фрагментов и выстреливать их по паттерну `sequence` на `z-index: 9999` (`#host-accents`).

```json
"accents": {
  "enabled": false,
  "sourceFile": "accents.json",
  "shakes": {
    "enabled": false,
    "duration": 0.2,
    "pool": ["ключ_из_library.effectsPool.accent_movements"]
  },
  "videoGlitches": {
    "enabled": false,
    "file": "media/sfx/glitch.mp4",
    "duration": 0.15,
    "blendMode": "screen",
    "style": "ключ_из_library.effectsPool.accentStyles",
    "slices": 8,
    "sequence": [0, "none", 3, 5]
  }
}

- enabled — главный рубильник. При false скрипт accents.js пропускается и не создаёт accents_scene.html / accents_camera.css.

- sourceFile — JSON-файл с массивом таймкодов { "accents": [1.2, 4.5, ...] }.

- shakes — генерирует @keyframes masterAccentShake и вешает .global-shake-active на слои bg, images, fg, dust (шаги из library.effectsPool.accent_movements).

- videoGlitches — степ-секвенсор видео-вставок в #host-accents (z: 9999): file (путь к .mp4), duration (длина выстрела в сек.), slices (число равных кусков), sequence (порядок индексов от 0 до slices - 1, "none"/null — пропуск; пустой массив = по кругу), blendMode ("screen" для чёрного фона, "normal" для непрозрачных врезок), style (ключ CSS из library.effectsPool.accentStyles или "none").