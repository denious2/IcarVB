# История версий — SG-531

Автоматически пополняется `tools/backup.js` при каждом коммите.

## v0.4_first — 2026-12-08 08:32

_Описание не передано._

Файлов изменено: 2
- `rojects/SG-531/configs/desktop.ini`
- `projects/SG-531/configs/configs/`

## v0.5_first — 2026-12-08 08:41

_Описание не передано._

Файлов изменено: 2
- `rojects/SG-531/VERSION.txt`
- `projects/SG-531/configs/configs/director-config.json`

## v0.7_sg531-sound-test — 2026-12-08 09:02

**Что сделано:**
- включены вспышки, акценты и тряска от барабанов
- эффекты отключены
- добавлена публикация в облако

Файлов изменено: 4
- `rojects/SG-521/configs/director-config.json`
- `projects/SG-531/VERSION.txt`
- `projects/SG-531/configs/config.json`
- `projects/SG-531/configs/director-config.json`

## v0.10_sg531-sound — 2026-12-08 09:12

**Что сделано:**
- исправлено чтение сигналов реакторов
- включены вспышки, акценты и тряска кадра
- эффекты отключены
- добавлена публикация

Файлов изменено: 3
- `ore/build/reactors.js`
- `projects/SG-531/VERSION.txt`
- `projects/SG-531/configs/director-config.json`

## v0.12_sg531-sound — 2026-12-08 09:17

**Что сделано:**
- акцентная тряска больше не перебивается инлайн-анимацией
- сигналы реакторов читаются
- повторы кадров убраны

Файлов изменено: 3
- `ore/build/images.js`
- `core/utils/images/html_generator.js`
- `projects/SG-531/VERSION.txt`

## v0.15_sg531-shake — 2026-12-08 09:31

**Что сделано:**
- усилена тряска по барабанам
- 013-Мама 6.0с
- белая вспышка на 018
- повторы убраны

Файлов изменено: 2
- `rojects/SG-531/VERSION.txt`
- `projects/SG-531/configs/director-config.json`

## v0.23_sg531-montage — 2026-12-08 09:54

**Что сделано:**
- убраны повторы в припеве и аутро
- оверрайд главнее потолка и хвоста
- усилена тряска по барабанам
- hard cut в chorus1 и outro

Файлов изменено: 4
- `ore/utils/images/rhythm_magnet.js`
- `core/utils/resolver/pass_narrative.js`
- `projects/SG-531/VERSION.txt`
- `projects/SG-531/configs/director-config.json`

## v0.28_sg531-newsong — 2026-12-08 10:34

**Что сделано:**
- новая структура трека Vespasianus
- монтаж пересобран без повторов
- сканер не затирает totalDuration
- тряска усилена

Файлов изменено: 6
- `ore/utils/media_scanner.js`
- `core/utils/resolver/pass_narrative.js`
- `projects/SG-531/VERSION.txt`
- `projects/SG-531/configs/config.json`
- `projects/SG-531/configs/director-config.json`
- `projects/SG-531/configs/media_manifest.json`

## v0.29_sg531-audio-fix — 2026-12-08 10:38

**Что сделано:**
- исправлен путь второго аудиотрека при смене песни
- новая структура
- монтаж без повторов

Файлов изменено: 2
- `rojects/SG-531/VERSION.txt`
- `projects/SG-531/configs/config.json`

## v0.30_sg531-audio-fix — 2026-12-08 10:44

**Что сделано:**
- удален трек мешающий запуску
- новая структура
- монтаж без повторов

Файлов изменено: 2
- `rojects/SG-531/VERSION.txt`
- `projects/SG-531/configs/media_manifest.json`

## v0.30_sg531-audio-final — 2026-12-08 10:50

**Что сделано:**
- убраны все ссылки на прежнюю песню (project, media, audioTracks)
- монтаж без повторов
- новая структура

Файлов изменено: 2
- `rojects/SG-531/VERSION.txt`
- `projects/SG-531/configs/director-config.json`

## v0.37_sg531-check — 2026-12-08 11:10

**Что сделано:**
- монтаж на 120с без повторов
- длины частей подогнаны под окна

Файлов изменено: 7
- `ore/build/audio.js`
- `core/config_loader.js`
- `core/utils/images/media_scanner.js`
- `projects/SG-531/VERSION.txt`
- `projects/SG-531/configs/config.json`
- `projects/SG-531/configs/configs/config.json`
- `projects/SG-531/configs/director-config.json`

## v0.38_sg531-check — 2026-12-08 11:29

**Что сделано:**
- другая сортировка в куплете

Файлов изменено: 2
- `rojects/SG-531/VERSION.txt`
- `projects/SG-531/configs/media_manifest.json`

## v0.40_sg531-full — 2026-12-08 14:33

**Что сделано:**
- интро и первый припев пересобраны под новые файлы и стык 17.5
- все секции без повторов

Файлов изменено: 4
- `rojects/SG-531/PROJECT_BRIEF.md`
- `projects/SG-531/VERSION.txt`
- `projects/SG-531/configs/director-config.json`
- `projects/SG-531/configs/media_manifest.json`

## v0.43_sg531-test — 2026-12-08 14:51

**Что сделано:**
- включён тестовый режим 720p с HUD на всю длину

Файлов изменено: 4
- `rojects/SG-531/VERSION.txt`
- `projects/SG-531/configs/config.json`
- `projects/SG-531/configs/director-config.json`
- `projects/SG-521/Subtitles.srt`

## v0.48_sg531-test — 2026-12-08 15:38

**Что сделано:**
- сокращён 430 до 3.5с
- куплет 26с
- статичный грейд
- хард-кат 013→015

Файлов изменено: 5
- `onfigs/library-config.json`
- `core/build/images.js`
- `core/build/index.js`
- `projects/SG-531/VERSION.txt`
- `projects/SG-531/configs/director-config.json`

## v1.0_sg531-release — 2026-12-08 16:13

**Что сделано:**
- чистовой рендер 1920x1080/30fps
- монтаж 120с без повторов
- статичный грейд
- хард-каты в chorus1 и outro
- сокращён 430 до 3.5с

Файлов изменено: 3
- `rojects/SG-531/VERSION.txt`
- `projects/SG-531/configs/config.json`
- `projects/SG-531/configs/media_manifest.json`

