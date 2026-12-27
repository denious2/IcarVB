# `tools/transcribe` — точные пословные субтитры (`T7`)

Инструмент получает **пословные миллисекундные таймкоды** (`data/words.json`) и уточнённый `media/subtitles.srt` для музыкальных клипов (включая тяжёлый вокал, гроул, скрим и реверберацию) — **100% локально на CPU**, без облачных API и без зависимости от Gemini.

---

## Движок по умолчанию: фонемный CTC (`Meta MMS_FA` в `torchaudio`)

Почему `CTC MMS_FA` (по умолчанию) сильнее Whisper DTW (который использует и Remotion):
- Whisper DTW обучался предсказывать текст, а не точные границы фонем — внутри строки границы между словами гуляют на 80–250 мс и склеивают внутренние паузы (например, паузу 1.9 с между *«Спектр:»* и *«железо,»* Whisper съел целиком).
- **CTC `MMS_FA`** каждые **20 мс** предсказывает конкретные фонемы/буквы на чистом вокале от **Demucs**, давая **точность ~15–40 мс внутри строки**, не обманываясь вдохами, реверб-хвостами и ударами гитар.
- **Работает вообще БЕЗ якорей и БЕЗ аудио-LLM:** достаточно положить текст песни в `media/lyrics.txt` (удобно запускать напрямую или из текстового агента вроде **DeepSeek Harness**!).
- Автоматически разворачивает русские числа (`0,01`, `-170`, `300`) в пропеваемые слова при выравнивании и схлопывает таймкод обратно в авторский токен (цифры и пунктуация в титрах сохраняются).

---

## Разовая установка окружения

Выполняется один раз из корня `Icar-VB` (Python 3.10+, CPU PyTorch; все веса кэшируются локально на диске в `.models_cache/` и в git не попадают):

```powershell
python -m venv --system-site-packages .venv_audio
.venv_audio\Scripts\python.exe -m pip install --upgrade pip
.venv_audio\Scripts\python.exe -m pip install --default-timeout=120 --retries 10 --resume-retries 10 demucs faster-whisper stable-ts
```

*(Веса `htdemucs` ~80 МБ и `MMS_FA` ~1.17 ГБ скачиваются автоматически при первом запуске в `.models_cache/` и дальше работают полностью офлайн.)*

---

## Два рабочих сценария

### Сценарий 1 — У тебя есть текст песни (работает 100% офлайн / с DeepSeek Harness!)
1. Положи текст песни в `projects/<Клип>/media/lyrics.txt` (важно: если припев или слово поётся 3 раза, например `Палласит!`, запиши все 3 повтора).
2. Запусти одну команду:
```powershell
npm run transcribe -- --project Zond-121 --lyrics media/lyrics.txt
```
Скрипт сам выделит `data/vocals.wav` через Demucs (кэшируется), вырежет инструментальные проигрыши по RMS, выровняет все слова через фонемный `MMS_FA` (~25–35 с на CPU) и запишет:
- `projects/<Клип>/data/words.json` — точные пословные миллисекунды;
- `projects/<Клип>/media/subtitles.srt` — готовые строчные субтитры.

### Сценарий 2 — С черновыми якорями (если нужны жёсткие рамки строк или нет `lyrics.txt`)
1. Если текста/якорей нет — нарежь трек на 60-сек части:
```powershell
npm run transcribe -- --project My-Clip --slice-only
```
2. Подготовь черновые якоря `media/subtitles_draft.json` (или `.srt`) и запусти:
```powershell
npm run transcribe -- --project My-Clip --anchors media/subtitles_draft.json
```
В режиме с `--anchors` фонемный `CTC MMS_FA` выравнивает каждую строку строго внутри её окна (`±0.7 с`) — ноль риска сдвига между куплетами + фонемная точность внутри строки.

### Сборка субтитров в движке
`core/build/subs.js` **автоматически** находит `data/words.json` и использует точные миллисекунды каждого слова для `wordHighlight`.
- Отключить в конкретном клипе: `"useWordTimings": false` в `director.subtitlesConfig`.
- Другой путь: `"wordsFile": "data/words.json"`.
- **Ручная доводка до 1 кадра (опционально):** открой [tools/presentation/word-tuner/word-tuner.html](../presentation/word-tuner/word-tuner.html), перетащи туда `data/vocals.wav` и `data/words.json`, подвигай границы нужных слов на волне (с замедлением `0.5×` и `LOOP LINE`) и экспортируй обратно `words.json` + `subtitles.srt`.

---

## Флаги CLI

| Флаг | По умолчанию | Назначение |
|---|---|---|
| `--project <имя>` | *(обязательно)* | Папка клипа в `projects/` |
| `--engine <тип>` | `ctc` | `ctc` (фонемный Meta `MMS_FA`, 15–40 мс) или `whisper` (`stable-ts` DTW + RMS snap) |
| `--lyrics <путь>` | `media/lyrics.txt` (для `ctc`) | Чистый текст песни `.txt` — выравнивание **без якорей и без Gemini** |
| `--anchors <путь>` | `media/subtitles_draft.json/srt` | Черновые якоря строк (`.srt` / `.json`) |
| `--audio <путь>` | `config.project.audioFile` | Переопределить путь к аудиофайлу |
| `--slice-only` | — | Нарезать аудио на 60 с фрагменты (5 с перекрытия) в `data/subs_slices/` |
| `--demucs-only` | — | Только выделить `data/vocals.wav` |
| `--out-words <путь>` | `data/words.json` | Выходной JSON пословных таймкодов |
| `--out-srt <путь>` | `config.media.subtitlesFile` или `media/subtitles.srt` | Выходной SRT |
| `--language <код>` | `ru` | Язык текста (`ru`, `en`, …) |
| `--pad <сек>` | `0.7` | Запас окна вокруг якоря (при `--anchors`) |
| `--force-demucs` | — | Пересчитать `data/vocals.wav` заново |
| `--model <имя>` | `turbo` | Модель `faster-whisper` (только для `--engine whisper`) |
| `--no-rms-snap` | — | Отключить условный RMS snap (только для `--engine whisper`) |
