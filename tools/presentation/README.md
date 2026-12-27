# Интерактивные визуальные симуляторы (`tools/presentation`)

Папка с автономными браузерными презентациями и симуляторами для наглядного подбора эффектов **Icar. Video builder** без запуска сборки и рендера. Каждый инструмент живёт в своей подпапке и открывается двойным кликом в браузере (сервер не нужен).

| Симулятор | Что показывает | Файлы |
|---|---|---|
| **Переходы на стыках (`crossfade`)** | `crossfade`, `wipe`, `blur`, `blend`, `zoom_fade`, `cutTransition`, режим прозрачных PNG/WebM (`fadeOutA`), схема `aShare` и экспорт JSON в `director-config.json` | [crossfade.html](crossfade/crossfade.html) · [README.md](crossfade/README.md) |
| **2.5D-камера и параллакс (`camera-rig`)** | 5-слойный 2.5D-параллакс (`b3..b-1`), 2.5D-субтитр за героем, схема Z-плоскостей, режим `X-Ray Overscan` с детектором утечки краёв, `Mouse Look`, пресеты `handheld / bass_depth / cinematic / dolly_zoom` и экспорт в `director.cameraRig` / CSS | [camera-rig.html](camera-rig/camera-rig.html) · [README.md](camera-rig/README.md) |
| **Тюнер пословных субтитров (`word-tuner`)** | Редактор `data/words.json` и `.srt` поверх волны `vocals.wav`/`.mp3`: перетаскивание границ слов, `LOOP LINE`, замедление `0.35×–1.0×`, `FRAME SNAP` (`24/25/30 fps`), сетка `beats.json` + `BEAT SNAP`, переключение `VOCALS / MIX`, правка текста, `Undo/Redo` и экспорт `words.json` + `subtitles.srt` | [word-tuner.html](word-tuner/word-tuner.html) · [README.md](word-tuner/README.md) |

---

План и идеи следующих симуляторов линейки **ICAR Tools** (`BLEND_LAB`, `SAFE_ZONES`, `CAMERA_RIG_25D`, `RHYTHM_BPM`, `SHAKE_LAB`, `TYPE_KINETIC`, `CHROMA_INSPECTOR`): [IDEAS.md](IDEAS.md).
