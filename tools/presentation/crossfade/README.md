# `crossfade.html` — Симулятор переходов на стыках кадров

Автономный браузерный стенд для визуального подбора переходов **Icar. Video builder**, один-в-один повторяющий формулы реального движка ([transitions.js](../../../core/utils/images/transitions.js), [index.js](../../../core/build/index.js) и [library-config.json](../../../configs/library-config.json)).

Открывается двойным кликом в браузере — локальный сервер и интернет не требуются.

---

## Что можно проверять

- **5 реальных переходов между кадрами (`transitionOut` / `transitionIn`):**
  - `crossfade` — мягкий наплыв `B` поверх непрозрачного `A` (без просадки яркости);
  - `wipe` — шторка по `clip-path` (`left`, `right`, `up`, `down`, `circle`);
  - `blur` — расфокус-наплыв (`blurPx`);
  - `blend` — оптическое смешение (`screen`, `overlay`, `difference`, `lighten`, `hard-light`);
  - `zoom_fade` — зум-наплыв (`scaleFrom`, работает через отдельное CSS-свойство `scale`).
- **Стыковые вспышки-завесы (`cutTransition`):**
  - все пресеты библиотеки (`cut_white`, `cut_black`, `cut_warm`, `cut_orange`, `cut_beige`, `cut_yellow`, `cut_red`, `cut_cyan_soft`, `cut_cyan_robo`);
  - кривые (`cut_fade`, `cut_fade_sharp`, `cut_cooldown_tail`);
  - пиковая сила **`opacity`** (`--cut-max`) и асимметричное окно **`leadIn` / `leadOut`**.
- **Режим прозрачных PNG / WebM (`fadeOutA` / `dual-alpha`):**
  - кнопка **«✨ Демо прозрачных PNG»** загружает два прозрачных объекта поверх звёздного неба (включая встречную стирающую шторку на `wipe`);
  - поддерживается загрузка своих фото (вкл. прозрачные PNG), видео (`.mp4`, `.webm` с альфа-каналом) и общего фона.
- **Тайминг, пинг-понг и пропорции:**
  - `duration`, `easing` (`linear`, `ease-in`, `ease-out`, `ease-in-out`), `aShare` с живой схемой таймлайна вокруг стыка `T`;
  - **▶ Play** проигрывает переход пинг-понгом (`0% → 100% → 0%`) с короткой паузой на чистых кадрах A и B;
  - пропорции окна превью автоматически подстраиваются под загруженное фото или видео (`16:9`, `9:16`, `1:1` и др.).
- **Экспорт в конфиг:**
  - кнопка **«📋 Копировать JSON»** выдаёт готовый блок для вставки в `projects/<Клип>/configs/director-config.json`.
