# Инструменты ядра

Вспомогательные скрипты. Каждый запускается из **корня репозитория** (`D:\WorkArea\Dense-BQ`),
клип указывается флагом `--project <имя>`.

| Инструмент | Что делает | Команда |
|---|---|---|
| `new-clip.js` | создаёт папку нового клипа: `configs/`, `media/`, `data/`, бриф, версию | `npm run new-clip -- My-Clip` |
| `stems.js` | прогоняет анализаторы звука (биты, бас, мелодия, вокал, барабаны, акценты) | `npm run analyze -- --project SG-511` |
| `stem_report.js` | печатает компактный отчёт по огибающим — чтобы расставлять части песни по данным | `npm run stems -- --project SG-511` |
| `snap.js` | сборка и снимок кадров без полного рендера | `npm run snap -- --project SG-511 --build --at 2,8,90` |
| `publish.js` | копирует готовый рендер в папку публикации (Drive/rclone); вызывается автоматически после рендера | `npm run publish -- --project SG-511` |
| `make_boil_frames.js` | печёт из PNG несколько версий с деформированной кромкой и светлым градиентом — для «кипящих» титров | `npm run boil-frames -- --project SG-511 --file media/Titles/Intro-21.png --strength 4.5 --grad 0.45` |
| `backup.js` | git-снимок с именем версии; `--push` дополнительно отправляет в origin | `npm run backup -- v1.2_что-то` / `npm run backup:push` |
| `chroma_key.js` | вырезает хромакей и собирает WebM с альфой | `npm run chroma-key -- media/Scenes/raw clip.webm 0x1cd434 0.15` |
| `convert-media-to-jpg.js` | перегоняет PNG-кадры в JPEG (q90), оригиналы — в `media/_png_originals/` | `node tools/convert-media-to-jpg.js` |
| `serve.js` | локальный сервер для превью (нужен для шрифтов по http) | `npm run tune` / `npm run tune -- 8080` |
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
