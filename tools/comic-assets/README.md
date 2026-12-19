# `tools/comic-assets` — Генератор комикс-оверлеев и *Sin City* акцентов для Icar-VB

**Применялось в проекте:** `NOMOEX-32` (*The School Of Life* — Lyric Video / Comic Edition)

## Назначение
Утилита [gen_comic_overlays.py](gen_comic_overlays.py) на чистом Python 3 (без внешних зависимостей) детерминированно генерирует 7 прозрачных RGBA-оверлеев `1920x1080` в папку `projects/<клип>/media/comic-overlays/` для подключения через `director-config.json → frontOverlays`:

| Файл | Назначение в `NOMOEX-32` |
|---|---|
| `sincity_cctv_rec.png` | Красный диод `● REC` и прицельные уголки камеры на вспышках `CCTV_SEC` (приём *Sin City*, `z: 10135`) |
| `sincity_scanner_beam.png` | Горизонтальный красный лазерный луч оптического сканера `CORPOL` на кадрах дрона (`00:00`, `01:31`, `03:53`) |
| `flipclock_1200_red.png` | Перекидное табло **`12:00`** с красными цифрами и шарниром для кульминационного переключения часов на `03:17.6` |
| `kbd_boil_1..3.png` | 3-кадровый «кипящий» слой (`~9.5 fps`) разлетающихся клавиш и ударных комикс-линий поверх `nm2-0043.webm` (`00:12–00:15`) |
| `kbd_ghost_trail.png` | Призрачный шлейф удара кибер-руки (`ghost trail`) с убывающей прозрачностью поверх `nm2-0043.webm` |

## Запуск (`cmd`, из корня `D:\Antigravity\Icar-VB`)
```cmd
python tools/comic-assets/gen_comic_overlays.py --project NOMOEX-32
```

После запуска пересоберите клип:
```cmd
npm run build -- --project NOMOEX-32
```
