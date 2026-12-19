# `tools/sfx-gen` — Генератор тёмных индустриальных микро-SFX (v2) для Icar-VB

**Применялось в проекте:** `NOMOEX-32` (*The School Of Life* — Lyric Video / Comic Edition)

## Назначение и принцип работы
Утилита [gen_sfx.py](gen_sfx.py) детерминированно синтезирует **7 отдельных** микро-SFX в эстетике тёмного индустриального альт-метала (`B♭ minor` / `58.27 Гц`, ритм по `data/beats.json`), без синусоидальных «аркадных» писков:
- Механика, щелчки и осколки строятся из фильтрованного шума (2-полюсные биквадратные фильтры) и коротких физических гребенчатых резонаторов (`waveguide comb`) с тёмным мастерингом через FFmpeg.
- **Основной трек `project.audioFile` не изменяется и не склеивается с SFX.** Все `.mp3` пишутся напрямую в корень `projects/<клип>/media/` (требование `core/build/audio.js`) и подключаются по отдельности через `director-config.json → audioTracks` со своими `start`, `duration` и `volume`. Архивные `.wav` дублируются в `projects/<клип>/media/sfx-sound/`.

## Генерируемые файлы
| Файл в `media/` | Таймкод в `NOMOEX-32` | Характер звука |
|---|---|---|
| `sfx_01_corpol_scanner.mp3` | `0.00 с` | Тёмный трансформаторный гул в `B♭` (`58.27 / 29.14 Гц`) + приглушённый треск данных на пиксельном распаде |
| `sfx_02_cyber_typing.mp3` | `12.14 с` | Сухие тяжёлые механические удары клавиш/реле по сетке `beats.json` |
| `sfx_03_flipclock_click.mp3` | `77.17`, `157.12`, `196.37 с` | Сухой foley-щелчок перекидного табло `11:59` (срыв фиксатора + хлопок пластины) |
| `sfx_04_wire_snap.mp3` | `106.00 с` | Металлический разрыв стальной сетки (3 шумовых срыва через comb-резонатор) |
| `sfx_05_helmet_shatter.mp3` | `192.37 с` | Саб-удар в `B♭` + плотный хруст + стерео-россыпь 36 шумовых осколков |
| `sfx_06_crt_shutdown.mp3` | `253.00 с` | Реальный тёмный реверб-хвост финального аккорда трека + глухой щелчок реле ЭЛТ (без писка) |
| `sfx_07_radio_static.mp3` | `84.00`, `160.83`, `240.20 с` | Сдержанная радио-статика / squelch наблюдения `CORPOL` поверх 3 голых брейков `PROPER THOUGHT` |

## Запуск (`cmd`, из корня `D:\Antigravity\Icar-VB`)
```cmd
python tools/sfx-gen/gen_sfx.py --project NOMOEX-32
```

## Подключение в `director-config.json`
Каждый эффект подключается отдельной записью в `audioTracks` — можно независимо менять `start`, `volume` или отключать конкретный звук (`"enabled": false`):

```json
"audioTracks": [
  { "file": "media/sfx_01_corpol_scanner.mp3", "role": "sfx_scanner", "start": 0.0, "duration": 4.6, "volume": 0.22, "enabled": true },
  { "file": "media/sfx_02_cyber_typing.mp3", "role": "sfx_typing", "start": 12.14, "duration": 2.9, "volume": 0.24, "enabled": true },
  { "file": "media/sfx_03_flipclock_click.mp3", "role": "sfx_clock_1", "start": 77.17, "duration": 0.36, "volume": 0.26, "enabled": true },
  { "file": "media/sfx_07_radio_static.mp3", "role": "sfx_radio_1", "start": 84.0, "duration": 2.6, "volume": 0.16, "enabled": true },
  { "file": "media/sfx_04_wire_snap.mp3", "role": "sfx_wire", "start": 106.0, "duration": 0.85, "volume": 0.22, "enabled": true },
  { "file": "media/sfx_03_flipclock_click.mp3", "role": "sfx_clock_2", "start": 157.12, "duration": 0.36, "volume": 0.20, "enabled": true },
  { "file": "media/sfx_07_radio_static.mp3", "role": "sfx_radio_2", "start": 160.83, "duration": 2.0, "volume": 0.16, "enabled": true },
  { "file": "media/sfx_05_helmet_shatter.mp3", "role": "sfx_helmet", "start": 192.37, "duration": 2.05, "volume": 0.28, "enabled": true },
  { "file": "media/sfx_03_flipclock_click.mp3", "role": "sfx_clock_3", "start": 196.37, "duration": 0.36, "volume": 0.28, "enabled": true },
  { "file": "media/sfx_07_radio_static.mp3", "role": "sfx_radio_3", "start": 240.2, "duration": 2.0, "volume": 0.16, "enabled": true },
  { "file": "media/sfx_06_crt_shutdown.mp3", "role": "sfx_outro_crt", "start": 253.0, "duration": 5.8, "volume": 0.42, "enabled": true }
]
```
