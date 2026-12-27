# `tools/transcribe` — точные пословные и послоговые субтитры (`T7`)

Опциональный плагин движка: получает **миллисекундные таймкоды слов и слогов** (`data/words.json`) и готовый `media/subtitles.srt` для музыкальных клипов (включая тяжёлый вокал, гроул, скрим и реверберацию) — **100% локально на CPU**.

> **Важно:** `data/words.json` — **необязательный** файл. Если клипу достаточно обычных строчных субтитров, движок спокойно работает по одному `media/subtitles.srt`. Если же `data/words.json` присутствует в папке клипа, `core/build/subs.js` подхватывает его автоматически.

---

## Какой режим выбрать? (С агентом и БЕЗ агента)

| Ситуация | Кто запускает | Команда / действия | Что получится |
|---|---|---|---|
| **1. Есть текст песни** (из Suno или свой) | **Сам в терминале** или **любой агент** (Antigravity / DeepSeek Harness) — **100% офлайн** | Положи текст в `projects/<Клип>/media/lyrics.txt` и запусти:<br>`npm run transcribe -- --project <Клип>` | `data/vocals.wav` + точный `media/subtitles.srt` + `data/words.json` (слова и слоги, ~25–35 с после Demucs) |
| **2. Текста нет, работаешь С мультимодальным агентом** (Antigravity / Gemini) | **Агент** (достаточно написать в `PROJECT_BRIEF.md` или в чате: *«подготовь субтитры»*) | 1) Агент режет трек: `npm run transcribe -- --project <Клип> --slice-only`<br>2) Слушает фрагменты и записывает текст в `media/lyrics.txt` (или черновые якоря в `media/subtitles_draft.json`)<br>3) Запускает: `npm run transcribe -- --project <Клип>` | Точный текст + миллисекундные `media/subtitles.srt` и `data/words.json` (внешняя утилита не нужна) |
| **3. Текста нет, работаешь БЕЗ агента** (сам в терминале или с текстовым DeepSeek Harness) | **Сам** или **DeepSeek Harness** — **100% офлайн** | 1) Черновик с нуля: `npm run transcribe -- --project <Клип> --draft`<br>2) Проверь/поправь опечатки в созданном `media/lyrics.txt`<br>3) Точное выравнивание: `npm run transcribe -- --project <Клип>` | Шаг 1 создаст черновые `lyrics.txt` + `subtitles.srt` + `words.json`; шаг 3 за ~25 с выровняет правленый текст с фонемной точностью (Demucs повторно не запускается) |
| **4. Нужна точечная правка до 1 кадра** (эхо, повтор слов, акценты) | **Вручную в браузере** | Открой [word-tuner.html](../presentation/word-tuner/word-tuner.html), перетащи `data/vocals.wav` и `data/words.json`, поправь нужные слова/слоги и экспортируй обратно | Обновлённые `data/words.json` и `media/subtitles.srt` |

---

## Когда сообщать агенту про субтитры?

Достаточно указать это **в `PROJECT_BRIEF.md` на старте клипа** (или прямо в чате перед сборкой):
- Если есть текст — вставь его в `PROJECT_BRIEF.md` или сохрани в `projects/<Клип>/media/lyrics.txt` и напиши: *«субтитры нужны, прогони transcribe»*.
- Если текста нет — просто напиши: *«подготовь субтитры для клипа»* (мультимодальный агент снимет текст сам и выровняет его через `transcribe`; текстовый агент сделает черновик через `--draft` и покажет тебе на проверку).
- Если пословная точность не нужна — ничего про `words.json` не делай, обычный `media/subtitles.srt` работает как и раньше.

---

## Как устроен движок внутри

По умолчанию используется фонемный **CTC (`Meta MMS_FA` в `torchaudio`)** по чистому вокалу от **Demucs**:
- В отличие от Whisper DTW (который использует и Remotion), CTC каждые **20 мс** предсказывает конкретные фонемы/буквы — точность **~15–40 мс** внутри строки, не съедает паузы внутри фразы и не обманывается реверберацией/гитарами.
- Работает **без якорей** по одному `media/lyrics.txt` (а при наличии `--anchors media/subtitles_draft.json` дополнительно держит каждую строку в своём окне `±0.7 с`).
- Автоматически разворачивает русские числа (`0,01`, `-170`, `300`) при выравнивании и возвращает авторское написание в титры.
- Сохраняет реальные акустические таймкоды каждого **слога** (`words[i].syllables`) для визуальной доводки в `word-tuner.html`.

---

## Разовая установка окружения

Выполняется один раз из корня `Icar-VB` (Python 3.10+, CPU PyTorch; все веса кэшируются локально в `.models_cache/` и в git не попадают):

```powershell
python -m venv --system-site-packages .venv_audio
.venv_audio\Scripts\python.exe -m pip install --upgrade pip
.venv_audio\Scripts\python.exe -m pip install --default-timeout=120 --retries 10 --resume-retries 10 demucs faster-whisper stable-ts
```

*(Веса `htdemucs` ~80 МБ и `MMS_FA` ~1.17 ГБ скачиваются автоматически при первом запуске в `.models_cache/` и дальше работают полностью офлайн.)*

---

## Подключение в движке

`core/build/subs.js` **автоматически** читает `data/words.json`, если файл есть в папке клипа, и строит по нему точные таймкоды слов для `wordHighlight`.
- Отключить в конкретном клипе: `"useWordTimings": false` в `director.subtitlesConfig`.
- Другой путь к JSON: `"wordsFile": "data/words.json"`.

---

## Флаги CLI

| Флаг | По умолчанию | Назначение |
|---|---|---|
| `--project <имя>` | *(обязательно)* | Папка клипа в `projects/` |
| `--engine <тип>` | `ctc` | `ctc` (фонемный Meta `MMS_FA`, 15–40 мс) или `whisper` (`stable-ts` DTW + RMS snap) |
| `--lyrics <путь>` | `media/lyrics.txt` (авто) | Чистый текст песни `.txt` — выравнивание **без якорей и без LLM** |
| `--anchors <путь>` | `media/subtitles_draft.json/srt` (авто) | Черновые якоря строк (`.srt` / `.json`) |
| `--draft` | — | Автономный черновик с нуля (Demucs + Whisper): создаёт `media/lyrics.txt`, `subtitles.srt` и `words.json` |
| `--slice-only` | — | Нарезать аудио на 60 с фрагменты (5 с перекрытия) в `data/subs_slices/` для мультимодального агента |
| `--demucs-only` | — | Только выделить `data/vocals.wav` |
| `--audio <путь>` | `config.project.audioFile` | Переопределить путь к аудиофайлу |
| `--out-lyrics <путь>` | `media/lyrics.txt` | Куда писать черновик текста (с `--draft`) |
| `--out-words <путь>` | `data/words.json` | Выходной JSON пословных и послоговых таймкодов |
| `--out-srt <путь>` | `config.media.subtitlesFile` или `media/subtitles.srt` | Выходной SRT |
| `--language <код>` | `ru` | Язык текста (`ru`, `en`, …) |
| `--pad <сек>` | `0.7` | Запас окна вокруг якоря (при `--anchors`) |
| `--force-demucs` | — | Пересчитать `data/vocals.wav` заново |
| `--model <имя>` | `turbo` | Модель `faster-whisper` (для `--draft` и `--engine whisper`) |
| `--no-rms-snap` | — | Отключить условный RMS snap (только для `--engine whisper`) |
