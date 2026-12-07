# Тестовый режим Ikar: как устроен и как переносить в новое ядро

Документ для портирования. Описывает механику тестового режима по фактическому коду
(актуально на версию `v2.69`). При обновлении ядра проходить по разделам сверху вниз.

---

## 0. Зачем это существует

Полный рендер клипа — 326 секунд в 1920×1080, около 23 минут машинного времени.
Проверять правку в таком цикле невозможно. Тестовый режим собирает и рендерит только
заданное окно (обычно 10–120 секунд) на пониженном разрешении.

Ключевая особенность: сборка идёт **не «обрезанием» готовой композиции**, а пересчётом всех
таймлайнов на новое нулевое время. Поэтому любая точка, где время считается, обязана
знать про `testStart`.

---

## 1. Конфиг

`configs/config.json`:

```json
"testMode": {
  "enabled": true,
  "start": 170,
  "duration": 104,
  "hud": true
}
```

| Поле | Смысл |
|---|---|
| `enabled` | включает режим |
| `start` | начало окна в **абсолютных** секундах клипа |
| `duration` | длина окна в секундах |
| `hud` | **наше добавление:** `false` убирает таймкод и подписи, оставляя рамку секций |

Разрешение в тесте задаётся отдельно, в `project.resolution` (обычно 1280×720).

---

## 2. Базовый шаблон во всех билдерах

В каждом `core/build/*.js`, которому нужно время:

```js
const isTest = config.testMode && config.testMode.enabled;
const totalDuration = isTest ? config.testMode.duration : config.project.totalDuration;
const testStart = isTest ? config.testMode.start : 0;
const testEnd = testStart + totalDuration;
```

Два приёма, которые дальше применяются:

**Фильтрация** — события вне окна выбрасываются:

```js
const active = list.filter(t => isTest ? (t >= testStart && t <= testEnd) : (t <= totalDuration));
```

**Сдвиг к нулю** — всё внутри окна пересчитывается от его начала:

```js
const renderStart = isTest ? (absStart - testStart) : absStart;
```

---

## 3. Карта изменений по файлам

| Файл | Что делает в тестовом режиме |
|---|---|
| `core/build/audio.js` | режет звук через ffmpeg в `media/_test_<start>_<dur>.m4a`; `dataIn = testStart`, чтобы медиа стартовало с нужного места. При ошибке ffmpeg откатывается на исходный файл |
| `core/build/beats.js` | фильтр битов по окну, затем сдвиг времени |
| `core/build/accents.js` | фильтр акцентов + сдвиг (строки 37, 122) |
| `core/build/reactors.js` | `frameOffset = Math.floor(testStart * FPS)`, `totalFrames` по `duration` — реакторы строятся на окно |
| `core/utils/gated_reactors.js` | гейты нод: `relativeStart = isTest ? activeFrom - testStart : activeFrom` |
| `core/build/images.js` | клипы вне окна отбрасываются, остальные сдвигаются (строки 103–108) |
| `core/build/visuals.js` | то же для оверлеев и пулов (строки 118–124) |
| `core/build/subs.js` | субтитры фильтруются и сдвигаются (строки 286–289) |
| `core/build/dust.js` | длительность атмосферной сцены = длительность окна |
| `core/build/index.js` | секции обрезаются по окну, хосты получают `data-in = renderOffset = testStart` |
| `core/build/info.js` | cue sheet помечается «ТЕСТОВЫЙ РЕЖИМ» |
| `core/utils/resolver/pass_narrative.js` | клипы вне окна не создаются |
| `core/utils/resolver/pass_free_vfx.js` | то же для свободных эффектов |
| `core/utils/resolver/pass_global_vfx.js` | то же, с учётом цикла по слотам |
| `core/utils/resolver/pass_local_vfx.js` | то же для локальных эффектов |
| `core/utils/timeline_resolver.js` | прокидывает `testMode` в контекст пассов |

**Важно:** фильтр стоит в двух местах — в резолверах (до создания клипа) и в билдерах
(по готовому таймлайну). Оба нужны: пассы могут породить клип на самой границе окна.

---

## 4. HUD (наше добавление)

### 4.1. Принцип

Таймкод рисуется **не JS-часами**, а последовательностью timed-элементов по 0.1 с.
Рендер идёт детерминированным seek'ом: живые часы показали бы время машины, а не клипа,
и в кадре был бы мусор. Timed-элементы показывает сам движок — они точны на каждом кадре.

### 4.2. `core/build/index.js`

Блок после расчёта секций:

```js
if (isTest && config.testMode.hud !== false) {
    // 1) панель таймкода: 10 тиков в секунду
    for (let t = 0; t < duration; t += 0.1) {
        const absT = testStart + t;
        ticks.push(`<div class="clip" style="${hudTime}" data-in="0" data-out="0.1"
                     data-start="${t.toFixed(3)}" data-duration="0.1">${mm}:${ss}.${ds}</div>`);
    }
    // 2) подпись секции на входе (3.5 с) + рамка по краю кадра
}
```

Позиции: панель таймкода — 1.2 % / 1.2 % (кегль 40 px), подпись секции — 7.5 % (28 px).

### 4.3. `core/build/images.js`

Внутри цикла по клипам — строка с именем файла:

```js
if (isTest && config.testMode.hud !== false) {
    rows += `<div class="clip" style="${rowStyle}" data-in="0"
              data-out="${clip.duration.toFixed(3)}" data-start="${clip.start.toFixed(3)}"
              data-duration="${clip.duration.toFixed(3)}">КАДР · ${fileName}</div>`;
}
```

Позиция 14.5 %, кегль 22 px. Кадры не пересекаются, поэтому слот один.

### 4.4. `core/build/visuals.js`

Строки эффектов с раскладкой по слотам, чтобы два одновременных эффекта не наезжали:

```js
const slotEnds = [];
const pickSlot = (start, end) => {
    for (let i = 0; i < slotEnds.length; i++) {
        if (slotEnds[i] <= start + 0.001) { slotEnds[i] = end; return Math.min(i, 4); }
    }
    slotEnds.push(end);
    return Math.min(slotEnds.length - 1, 4);
};
```

Строки дописываются в `visuals_screen_scene` (она монтируется всегда), позиция 21 % + слот × 4.6 %.

### 4.5. `core/build/subs.js`

```html
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Oswald:wght@400;700&display=swap">
```

Формально не HUD, но относится к проверке: без этого шрифт не попадает в отдельный документ
субтитров, и тест показывает не тот вид.

---

## 5. `core/run.js`

```js
const isTest = config.testMode && config.testMode.enabled;
const outputFileName = isTest
    ? `${name}_TEST_${w}x${h}.mp4`
    : `${name}_${w}x${h}.mp4`;
```

Дополнительно:

- лог `🧪 ТЕСТОВЫЙ РЕЖИМ: Старт с Xs, Длительность Ys`;
- бэкап в git выполняется **только** при явно указанном имени версии (наше изменение):
  тестовые прогоны не попадают в историю;
- в финальной строке `[TRT …]` — полное время прогона от запуска до готового файла.

---

## 6. Порядок переноса в новое ядро

1. **Конфиг** — добавить `hud` в `testMode`.
2. **Базовый шаблон** (`isTest / totalDuration / testStart / testEnd`) в каждый билдер.
3. **Звук** — нарезка ffmpeg и `dataIn`. Без неё тест играет с начала трека.
4. **Реакторы** — `frameOffset` и `totalFrames` по окну. Пропустить — и тряска поедет
   относительно картинки.
5. **Резолверы** — фильтр по окну до создания клипов.
6. **Билдеры** — фильтр и сдвиг по готовому таймлайну.
7. **HUD** — в самом конце, он ни на что не влияет.
8. **run.js** — имя файла, лог, бэкап по ключу, TRT.

---

## 7. Чек-лист проверки после переноса

- в логе есть `🧪 ТЕСТОВЫЙ РЕЖИМ`;
- в `media/` появился `_test_<start>_<dur>.m4a`, его длительность равна окну;
- в `compositions/*.html` первый клип имеет `data-start` ≈ 0, а не `testStart`;
- в `reactors.css` процентные ключи не превышают 100 и отсчитываются от начала окна;
- время рендера ≈ длительности окна, а не полного клипа;
- HUD показывает абсолютное время, совпадающее с `testMode.start`.

---

## 8. Типовые поломки

| Симптом | Причина |
|---|---|
| Клипы уехали вправо, кадр пустой | пропущен сдвиг `- testStart` в одном из билдеров |
| Звук играет с начала трека | не сделана нарезка в `audio.js` или не выставлен `dataIn` |
| Тряска/пульс не совпадают с картинкой | не пересчитаны `frameOffset` и `totalFrames` в `reactors.js` |
| Эффект «не работает» | окно теста не включает секцию, либо слой не открыт в `allowedLayers` |
| HUD врёт на секунду | таймкод собран через `Date.now()` вместо timed-элементов |
| Тест длится как полный клип | `duration` не прокинут в `totalDuration` билдеров |
