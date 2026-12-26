# `tools/transcribe` — точные пословные субтитры (`T7`)

Инструмент получает **пословные миллисекундные таймкоды** (`data/words.json`) и уточнённый `media/subtitles.srt` для музыкальных клипов (включая тяжёлый вокал, гроул, скрим и реверберацию).

## Почему именно такой пайплайн (итоги экспериментов)

Проверяли на двух разных жанрах (*Tequilajazzz — Мы во вселенную* и *Палласит*):
- **Чистый `faster-whisper` с нуля** на музыке ненадёжен даже после отделения вокала: с Silero VAD он вырезает протяжное пение и скрим, без VAD галлюцинирует на проигрышах (*«Субтитры создавал DimaTorzok»*) и ошибается в редких словах/гроуле.
- **Forced Alignment на всём треке целиком** ломается на длинных инструментальных вступлениях/проигрышах (укладывает первый куплет в тишину интро).
- **Рабочая гибридная схема** даёт **100% точный авторский текст** и **медианную точность 30–120 мс (1–3 кадра)**:
  1. **Demucs** (`htdemucs --two-stems=vocals`) выделяет чистую акапеллу `data/vocals.wav` (кэшируется, повторно не пересчитывается).
  2. **Построчный Forced Alignment** (`stable-ts` поверх `faster-whisper large-v3-turbo`) выравнивает каждую строку в узком окне (`±0.7 с`) вокруг грубого якоря строки. Числа вроде `0,01`, `-170`, `300` автоматически разворачиваются в пропеваемые русские слова, а их таймкоды схлопываются обратно в авторский токен.
  3. **Условный RMS onset/offset snap** по энергии `vocals.wav` дожимает одиночные слова и неуверенные начала (`prob < 0.25` или прилипание к краю окна), не ломая уверенные попадания при гитарном bleed.

---

## Разовая установка окружения

Выполняется один раз из корня `Icar-VB` (Python 3.10+, CPU PyTorch уже достаточно; все веса моделей кэшируются на диск репозитория в `.models_cache/` и в git не попадают):

```powershell
python -m venv --system-site-packages .venv_audio
.venv_audio\Scripts\python.exe -m pip install --upgrade pip
.venv_audio\Scripts\python.exe -m pip install --default-timeout=120 --retries 10 --resume-retries 10 demucs faster-whisper stable-ts
```

---

## Рабочий цикл на новом клипе

### Шаг 1. Нарезать трек на 60-сек части (если ещё нет черновых таймкодов)
```powershell
npm run transcribe -- --project My-Clip --slice-only
```
Создаст `projects/My-Clip/data/subs_slices/p01_000_060.mp3`, `p02_055_115.mp3` и т.д. (моно 16 кГц, перекрытие 5 с).  
ИИ-агент слушает их вместе с авторским текстом (если есть) и сохраняет черновой файл якорей `media/subtitles_draft.srt` (или `.json` вида `{ "segments": [{ "start": 13.4, "end": 15.1, "text": "Высота: ноль." }] }`).

> Совет: грубым якорям достаточно точности **±0.5 с** — точные миллисекунды каждого слова посчитает шаг 2.

### Шаг 2. Выделить вокал и выровнять слова
```powershell
npm run transcribe -- --project My-Clip --anchors media/subtitles_draft.srt
```
Скрипт автоматически:
1. Создаст (или возьмёт из кэша) `projects/My-Clip/data/vocals.wav`.
2. Выровняет все строки и слова.
3. Сохранит:
   - `projects/My-Clip/data/words.json` — точные `start`/`end` каждого слова;
   - `projects/My-Clip/media/subtitles.srt` — уточнённые строчные субтитры.

### Шаг 3. Сборка субтитров в движке
Ничего дополнительно включать не нужно: `core/build/subs.js` **автоматически** находит `data/words.json` и использует точные пословные миллисекунды для `wordHighlight` вместо равномерного деления строки `.srt`.
- Отключить в конкретном клипе: `"useWordTimings": false` внутри `director.subtitlesConfig`.
- Указать другой путь: `"wordsFile": "data/words.json"`.

---

## Флаги CLI

| Флаг | По умолчанию | Назначение |
|---|---|---|
| `--project <имя>` | *(обязательно)* | Папка клипа в `projects/` |
| `--slice-only` | — | Нарезать аудио на 60 с фрагменты (5 с перекрытия) в `data/subs_slices/` |
| `--demucs-only` | — | Только выделить `data/vocals.wav` |
| `--anchors <путь>` | `media/subtitles_draft.srt` → `media/subtitles.srt` | Файл с грубыми якорями и авторским текстом (`.srt` или `.json`) |
| `--out-words <путь>` | `data/words.json` | Выходной JSON пословных таймкодов |
| `--out-srt <путь>` | из `config.media.subtitlesFile` или `media/subtitles.srt` | Выходной SRT |
| `--model <имя>` | `turbo` | Модель `faster-whisper` (`turbo`, `medium`, `large-v3`) |
| `--language <код>` | `ru` | Язык текста (`ru`, `en`, …) |
| `--pad <сек>` | `0.7` | Запас окна вокруг якоря строки |
| `--force-demucs` | — | Пересчитать `data/vocals.wav` заново |
| `--no-rms-snap` | — | Выключить условную RMS-подтяжку по `vocals.wav` |

---

## Формат `data/words.json`

```json
{
  "version": 1,
  "sourceAudio": "Палласит.mp3",
  "model": "turbo",
  "language": "ru",
  "rmsSnap": true,
  "segments": [
    {
      "id": 1,
      "start": 12.84,
      "end": 14.95,
      "text": "Высота: ноль.",
      "words": [
        { "word": "Высота:", "start": 12.84, "end": 13.85, "prob": 0.91 },
        { "word": "ноль.", "start": 13.85, "end": 14.95, "prob": 0.88 }
      ]
    }
  ]
}
```
