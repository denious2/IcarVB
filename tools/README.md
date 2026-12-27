# Инструменты ядра

Вспомогательные скрипты. Каждый запускается из **корня репозитория (`Icar-VB`)**,
клип указывается флагом `--project <имя>`.

| Инструмент | Что делает | Команда |
|---|---|---|
| `new-clip.js` | создаёт папку нового клипа: `configs/`, `media/`, `data/`, бриф, версию | `npm run new-clip -- My-Clip` |
| `stems.js` | прогоняет анализаторы звука (биты, бас, мелодия, вокал, барабаны, акценты) | `npm run analyze -- --project SG-511` |
| `stem_report.js` | печатает компактный отчёт по огибающим — чтобы расставлять части песни по данным | `npm run stems -- --project SG-511` |
| `transcribe/` | точные пословные субтитры (`Demucs` + фонемный `CTC MMS_FA` по `--lyrics` без якорей и без Gemini, либо по `--anchors` → `data/words.json` и `media/subtitles.srt`; см. [transcribe/README.md](transcribe/README.md)) | `npm run transcribe -- --project Zond-121 --lyrics media/lyrics.txt` |
| `snap.js` | сборка и снимок кадров без полного рендера | `npm run snap -- --project SG-511 --build --at 2,8,90` |
| `preview.js` | короткий видео-превью вокруг стыка (`[at - span/2 .. at + span/2]`, сохраняет отдельный MP4 с таймкодом) | `npm run preview -- --project Robo-130 --at 24 --span 4 --fps 15` |
| `publish.js` | копирует готовый рендер в папку публикации (Drive/rclone); вызывается автоматически после рендера | `npm run publish -- --project SG-511` |
| `make_boil_frames.js` | печёт из PNG несколько версий с деформированной кромкой и светлым градиентом — для «кипящих» титров | `npm run boil-frames -- --project SG-511 --file media/Titles/Intro-21.png --strength 4.5 --grad 0.45` |
| `make_boil_video.js` | склеивает 2+ PNG с прозрачностью в «кипящее» WebM VP9 с альфой (живые тени/контуры, авто-fps и размер из `config.json`) | `npm run boil-video -- --project Robo-130 --files media/b91.png,media/b92.png,media/b93.png --out media/scenes/prlx/robo-prlx-b91-shadow.webm --duration 17 --step 2-3` |
| `backup.js` | git-снимок с именем версии; `--push` дополнительно отправляет в origin | `npm run backup -- v1.2_что-то` / `npm run backup:push` |
| `chroma_key.js` | вырезает хромакей в WebM с альфой (`--auto-color` пипетка углов, `--check-loop` проверка стыка, `--pingpong` бесшовный цикл) | `npm run chroma-key -- --project Robo-130 media/no-use/robo-31.mp4 --out media/scenes_anim_2/robo-31.webm --auto-color --check-loop --pingpong --similarity 0.16 --blend 0.03` |
| `convert-media-to-jpg.js` | перегоняет PNG-кадры в JPEG (q90), оригиналы — в `media/_png_originals/` | `node tools/convert-media-to-jpg.js` |
| `serve.js` | локальный сервер для превью (нужен для шрифтов по http) | `npm run tune` / `npm run tune -- 8080` |
| `presentation/crossfade/crossfade.html` | автономный браузерный симулятор переходов (`crossfade`/`wipe`/`blur`/`blend`/`zoom_fade`/`cutTransition` + экспорт JSON) | открыть в браузере (каталог: [presentation/README.md](presentation/README.md)) |
| `presentation/word-tuner/word-tuner.html` | автономный браузерный тюнер пословных субтитров поверх волны (`vocals.wav` + `words.json` + `beats.json`, точность до 1 кадра, экспорт `words.json` + `.srt`) | открыть в браузере ([README.md](presentation/word-tuner/README.md)) |
| `reencode-media.cmd` | перекодирует видео с частыми ключевыми кадрами (ускоряет рендер) | `npm run reencode` |
| `pull-renders.cmd` | на ноутбуке: забирает новые рендеры из Drive через rclone и пишет лог | двойной клик или `pull-renders.cmd --auto` |
| `check-rclone.cmd` | на ноутбуке: проверка rclone, конфига и доступа к папке | двойной клик, результат в `C:\rclone\check.log` |
| `migrate-to-projects.cmd` | разовый перенос старого клипа в `projects/` (историческая утилита) | запускать вручную, если понадобится |

## Частые сочетания

**Новый клип с нуля:**
```
npm run new-clip -- SG-512
npm run scan-media -- --project SG-512
npm run analyze -- --project SG-512
npm run snap -- --project SG-512 --build --at 5
```

**Проверка вида после правок:**
```
npm run snap -- --project SG-511 --build --at 2,8,90
```
Сборка плюс три кадра одной командой; кадры ложатся в
`projects/SG-511/.hyperframes/artifacts/snapshots/<id>/`.

**Итоговый прогон:**
```
npm start -- v1.0_имя --project SG-511
```
Собирает, рендерит и публикует файл в облако.

**Усилить/ослабить деформацию титра:**
```
npm run boil-frames -- --project SG-511 --file media/Titles/Intro-21.png --strength 3 --brightness 1.3 --grad 0.5
```

**Вырезать хромакей AI-видео в бесшовный WebM с альфой:**
```
npm run chroma-key -- --project Robo-130 media/no-use/robo-31.mp4 --out media/scenes_anim_2/robo-31.webm --auto-color --check-loop --pingpong --key colorkey --similarity 0.16 --blend 0.03
```
`--auto-color` снимает реальный RGB по углам 1-го кадра (H.264 смещает заданный hex), `--check-loop` предупреждает о рывке на стыке, `--pingpong` собирает бесшовный цикл `0..T/2` вперёд + назад.

**Собрать «кипящее» WebM с альфой из 2–5 рисованных PNG:**
```
npm run boil-video -- --project Robo-130 --files media/robo-prlx-b91-11.png,media/robo-prlx-b92-11.png,media/robo-prlx-b93-11.png --out media/scenes/prlx/robo-prlx-b91-shadow.webm --duration 17 --step 2-3
```
Частоту кадров (`--fps`) и разрешение (`--size`) скрипт подтягивает из `config.json` клипа.

## Параметры `make_boil_frames.js`

| Флаг | По умолчанию | Смысл |
|---|---|---|
| `--frames` | 3 | сколько версий кромки сделать |
| `--strength` | 4.5 | максимальный сдвиг пикселя, px (больше — сильнее изгиб) |
| `--brightness` | 1.25 | общее осветление надписи |
| `--grad` | 0.45 | доля белого сверху (0 — без градиента) |

## Параметры `snap.js`

| Флаг | Смысл |
|---|---|
| `--at 2,8,90` | моменты съёмки; можно через запятую или несколькими `--at` |
| `--build` | сначала пересобрать пасы, потом снимать |
| `--project` | имя клипа |
