/**
 * Оверлеи, объявляющие свою реакцию.
 *
 * Полноэкранный оверлей (затемнение, виньетка, что угодно) задаёт в конфиге
 * источник сигнала, силу и затухание. Здесь это превращается в обычный узел реакции,
 * чтобы формула не жила руками в `audioReactors`.
 *
 * Модуль общий: его вызывают и `reactors.js` (когда компилирует CSS),
 * и `index.js` (когда проверяет, что цели реакций существуют в разметке).
 * Иначе проверка видела бы только ручные узлы и пропускала автоматические.
 */

/** Имя сигнала → CSS-переменная. Источники: стемы, события (beat, accent) и генераторы волн. */
export const SIGNAL_VARS = {
    bass: '--bass',
    melody: '--melody',
    vocal: '--vocal',
    beat: '--beat',
    drums: '--drums',
    accent: '--accent',
    'sine-slow': '--sine-slow',
    'sine-med': '--sine-med'
};

/**
 * Добавляет в director.audioReactors.nodes узлы, объявленные самими оверлеями.
 * Мутирует переданный director (он всё равно живёт внутри одного процесса сборки).
 * @returns {number} сколько узлов добавлено
 */
export function expandOverlayNodes(director, log = () => {}) {
    if (!director || !director.overlays) return 0;
    director.audioReactors = director.audioReactors || {};
    director.audioReactors.nodes = director.audioReactors.nodes || [];

    let added = 0;
    for (const [key, ov] of Object.entries(director.overlays)) {
        if (!ov || typeof ov !== 'object' || !ov.target || !ov.source) continue;
        if (ov.enabled === false) continue;

        const keyName = String(ov.source).trim();
        // В настройке объекта пишется ИМЯ сигнала (beat, drums…), без CSS-префикса.
        if (keyName.startsWith('--')) {
            log(`⚠️ Оверлей «${key}»: source "${keyName}" написан как CSS-переменная — нужно имя сигнала. Префикс убран.`);
        }
        const signalName = keyName.replace(/^--/, '');
        const cssVar = SIGNAL_VARS[signalName];
        if (!cssVar) {
            log(`⚠️ Оверлей «${key}»: неизвестный источник ${ov.source}. Доступны: ${Object.keys(SIGNAL_VARS).join(', ')}`);
            continue;
        }

        const strength = Number(ov.strength ?? 0.2);
        const decay = Number(ov.decay ?? 0.2);
        const base = Number.isFinite(Number(ov.base)) ? Number(ov.base) : null;
        const formula = base === null
            ? `calc(var(${cssVar}) * ${strength})`
            : `calc(${base} + var(${cssVar}) * ${strength})`;

        director.audioReactors.nodes.push({
            name: `Оверлей ${key} ← ${ov.source} (${strength}, затухание ${decay}s)`,
            target: ov.target,
            cssProperty: 'opacity',
            formulaParts: [{ code: formula, note: 'Значение из настройки объекта' }],
            transition: `opacity ${decay}s ease-out`,
            __auto: true
        });
        added += 1;
    }
    return added;
}
