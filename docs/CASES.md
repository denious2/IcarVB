# Каталог кейсов Icar. Video builder (`Icar-VB`)

Практическая база проверенных режиссёрских и технических приёмов для движка **Icar-VB**.
Все кейсы реализованы строго через конфиги и библиотеку эффектов (без правок ядра `core/`), проверены в реальных сборках и содержат разбор типовых «грабель».

**Содержание:**
1. [Кейс 1. Комикс-полиэкран (тройные панели с рамками `gutter` в ритм риффа)](#кейс-1-комикс-полиэкран-тройные-панели-с-рамками-gutter-в-ритм-риффа)
2. [Кейс 2. Естественное эхо (реверб-хвост) на концовке трека поверх финального логотипа](#кейс-2-естественное-эхо-реверб-хвост-на-концовке-трека-поверх-финального-логотипа)

---

## Кейс 1. Комикс-полиэкран (тройные панели с рамками `gutter` в ритм риффа)

**Где применялось:** `projects/NOMOEX-32` (*The School Of Life* — Comic Edition), таймкоды `1:28`, `2:45`, `3:25`, `3:58`.

### Задача и художественный эффект
На быстрых инструментальных риффах, барабанных сбивках или сюжетных прорывах разбить полноэкранный кадр на **2–3 вертикальные комикс-панели** с чёткими рамками (`gutter`) и лёгким смещением по вертикали. Панели влетают поочерёдно строго в такт ударам (`удар 1 → левая`, `удар 2 → центральная`, `удар 3 → правая`), держатся вместе как разворот графического романа и жёстко срезаются на следующей сильной доле.

### Как устроено в движке
Используется штатный механизм `director.frontOverlays` (пас `core/build/visuals.js` + шаблонизатор `core/utils/images/html_generator.js`) в паре с ключевыми кадрами в `configs/library-config.json → effectsPool.appearances`.
- Каждая запись `frontOverlays` создаёт пару DOM-элементов: внешнюю обёртку `.anim-wrapper` (получает `style`) и внутренний слой `.visual-layer.clip` (получает `data-start`, `data-duration`, `background-image` и анимацию `animIn`).
- Выбор `z: 2501..2503` (при `blend: "normal"`) кладёт панели **выше** сюжета (`images`, база `1000`) и атмосферных слоёв (`fg`, база `2000`), но **ниже** гранжа/перекрытий (`screen`, база `4000`), виньетки (`10110`), зерна (`10120`) и субтитров (отдельный хост). Благодаря этому панели автоматически наследуют общую плёночную фактуру и грейд клипа.

### Шаг 1. Ключевые кадры в `configs/library-config.json`
Добавить в `effectsPool.appearances` (без служебных `_note` внутри `appearances`!):

```json
"comic_panel_slam_l": "0% { opacity: 0; transform: translateX(-10%); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); } 4% { opacity: 1; transform: translateX(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); } 96% { opacity: 1; transform: translateX(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); } 100% { opacity: 0; transform: translateX(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); }",
"comic_panel_slam_c": "0% { opacity: 0; transform: translateY(-8%); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); } 4% { opacity: 1; transform: translateY(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); } 96% { opacity: 1; transform: translateY(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); } 100% { opacity: 0; transform: translateY(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); }",
"comic_panel_slam_r": "0% { opacity: 0; transform: translateX(10%); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); } 4% { opacity: 1; transform: translateX(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); } 96% { opacity: 1; transform: translateX(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); } 100% { opacity: 0; transform: translateX(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(242,242,242,0.88); }",
"comic_panel_slam_l_red": "0% { opacity: 0; transform: translateX(-10%); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(229,9,20,0.88); } 4% { opacity: 1; transform: translateX(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(229,9,20,0.88); } 96% { opacity: 1; transform: translateX(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(229,9,20,0.88); } 100% { opacity: 0; transform: translateX(0); box-shadow: inset 0 0 0 6px #060608, inset 0 0 0 9px rgba(229,9,20,0.88); }"
```

*Пояснение:* двойной `inset box-shadow` (`6px #060608` снаружи + `3px` светлой или красной линии внутри) даёт чёткую комикс-рамку, которая появляется и исчезает **вместе с клипом**.

### Шаг 2. Подключение в `projects/<клип>/configs/director-config.json`
Пример одного триптиха в `frontOverlays` (шаг старта между панелями = 1 четверть трека, для `100 BPM` это `0.60 с`; конец `absEnd` у всех трёх общий):

```json
"frontOverlays": [
  {
    "_desc": "Триптих 1 (левая панель)",
    "file": "media/Scenes/nm2-0051.jpg",
    "absStart": 87.23,
    "absEnd": 90.8,
    "z": 2501,
    "blend": "normal",
    "opacity": 1.0,
    "motion": "none",
    "animIn": "comic_panel_slam_l",
    "style": "left: 2.2%; top: 5.5%; width: 30.6%; height: 87%; overflow: hidden;"
  },
  {
    "_desc": "Триптих 1 (центральная панель)",
    "file": "media/Scenes/nm2-0061.jpg",
    "absStart": 87.83,
    "absEnd": 90.8,
    "z": 2502,
    "blend": "normal",
    "opacity": 1.0,
    "motion": "none",
    "animIn": "comic_panel_slam_c",
    "style": "left: 34.7%; top: 8.5%; width: 30.6%; height: 84%; overflow: hidden;"
  },
  {
    "_desc": "Триптих 1 (правая панель)",
    "file": "media/Scenes/Дрон/010-dr.jpg",
    "absStart": 88.43,
    "absEnd": 90.8,
    "z": 2503,
    "blend": "normal",
    "opacity": 1.0,
    "motion": "none",
    "animIn": "comic_panel_slam_r",
    "style": "left: 67.2%; top: 6.0%; width: 30.6%; height: 87%; overflow: hidden;"
  }
]
```

### Критические грабли (проверено на практике)
1. **Никаких `border`, `outline`, `box-shadow` или `background` в `frontOverlays[].style`!**
   Поле `style` попадает на внешнюю обёртку `.anim-wrapper`, у которой **нет `data-start` и `data-duration`**. Любая рамка на обёртке будет висеть поверх всего клипа от `00:00` до финала, а при нескольких триптихах с разной высотой даст «лишние» двойные/тройные горизонтальные линии. В `style` допускается **только** геометрия (`left`, `top`, `width`, `height`, `overflow: hidden;`).
2. **Всегда ставить `"motion": "none"`.**
   Если одновременно задать `motion` и `animIn`, и оба меняют `transform`, вторая CSS-анимация перебьёт первую.
3. **Не использовать `scale > 1.0` в фазе удержания (`4%..96%`).**
   Так как рамка нарисована через `inset box-shadow` на самом `.visual-layer.clip`, увеличение масштаба вытолкнет внутреннюю рамку за пределы `overflow: hidden` и обрежет её края.
4. **Лёгкий разнобой по вертикали (`top: 5.5% / 8.5% / 6.0%`)** делает сетку живой, как настоящую комикс-страницу, а не «таблицу из трёх одинаковых столбцов».

---

## Кейс 2. Естественное эхо (реверб-хвост) на концовке трека поверх финального логотипа

**Где применялось:** `projects/NOMOEX-32` (*The School Of Life*), финал `04:13–04:19` (`253.0–258.8 с`, логотип `nomoex-11.jpeg`).

### Задача и художественный эффект
У многих треков последняя гитара или удар обрывается резко (например, на `253.75 с`), а финальный логотип клипа держится ещё `3–5 секунд` (`totalDuration: 259.0 с`). Без обработки зритель получает несколько секунд глухой «мёртвой» тишины — возникает ощущение, что видео зависло.
Решение: вырезать **последнюю секунду реального трека**, пропустить её через тёмный низкочастотный реверб (эхо) и подложить отдельной звуковой дорожкой в `director.audioTracks`. Основной трек при этом остаётся полностью нетронутым, а финальный аккорд органично «растворяется» в пространстве до последнего кадра логотипа.

### Как устроено в движке
Пас `core/build/audio.js` штатно поддерживает многодорожечный звук:
- Основная песня живёт **только** в `config.json → project.audioFile` (никогда не дублируется и не перекодируется).
- Все дополнительные дорожки описываются массивом `director.audioTracks` с полями `file`, `role`, `start`, `duration`, `volume`, `fadeIn`, `fadeOut`, `enabled`.
- Каждая запись компилируется в отдельный тег `<audio class="clip" data-start="..." data-duration="..." data-volume="...">` в `compositions/audio_scene.html`.

### Шаг 1. Получить реальный реверб-хвост через FFmpeg (или `tools/sfx-gen/gen_sfx.py`)
Вырезаем последние `~1.15 с` трека (до момента обрыва), дописываем тишину (`apad`), срезаем резкий верх (`lowpass=f=1750`, чтобы хвост был тёмным и глубоким, а не «звенящим»), прогоняем через двухступенчатый многоотводный `aecho` и плавно гасим `afade=out`:

```cmd
ffmpeg -y -ss 252.60 -t 1.15 -i "projects\NOMOEX-32\media\The school of life 11.mp3" ^
  -af "afade=t=in:st=0:d=0.08,apad=pad_dur=4.9,highpass=f=55,lowpass=f=1750,aecho=0.82:0.86:63|128|215|340:0.52|0.44|0.34|0.24,aecho=0.78:0.84:160|310:0.36|0.24,afade=t=out:st=2.4:d=3.1,alimiter=limit=0.90" ^
  -ar 44100 -ac 2 -t 5.80 -c:a libmp3lame -b:a 256k ^
  "projects\NOMOEX-32\media\sfx_outro_echo.mp3"
```

*(В проекте `NOMOEX-32` этот же приём встроен в утилиту `tools/sfx-gen/gen_sfx.py` → функция `sfx_06_crt_shutdown`, генерирующая `media/sfx_06_crt_shutdown.mp3`.)*

### Шаг 2. Подключить дорожку в `projects/<клип>/configs/director-config.json`
Добавить запись в `audioTracks` со стартом за `0.6–0.8 с` до фактического конца песни (чтобы атака финального аккорда перекрылась с оригиналом бесшовно):

```json
"audioTracks": [
  {
    "file": "media/sfx_outro_echo.mp3",
    "role": "sfx_outro_echo",
    "start": 253.0,
    "duration": 5.8,
    "volume": 0.42,
    "enabled": true
  }
]
```

### Критические грабли (проверено на практике)
1. **Файл обязан лежать строго в корне `projects/<клип>/media/`!**
   `core/build/audio.js` проверяет `path.posix.dirname(rel) === 'media'` и молча пропускает (с предупреждением в консоли) любые файлы из подпапок вроде `media/sfx/` или `media/sfx-sound/`.
2. **Никогда не трогать `project.audioFile` ради добавления эха или SFX.**
   Не склеивайте эффекты с основным MP3: независимая дорожка в `audioTracks` позволяет за секунду подкрутить `start`, `volume` или выключить хвост (`"enabled": false`) без потери качества мастера.
3. **Настройка `lowpass` обязательна.**
   Без среза верха (`lowpass=f=1600..2000`) многократный `aecho` на искажённых гитарах и тарелках начинает «шипеть» и звучит дёшево. Срез верха даёт эффект большого тёмного зала.
4. **Синхронизация с `project.totalDuration`:**
   `start + duration` хвоста не должно выходить за `config.json → project.totalDuration`, а `afade=t=out` должен заканчиваться на `0.2–0.3 с` раньше конца клипа, чтобы избежать щелчка на последнем кадре.
