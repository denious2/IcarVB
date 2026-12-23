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

import { resolveSignalsRegistry, DEFAULT_SIGNALS } from './signals_registry.js';

/** Базовый словарь стандартных сигналов (для обратной совместимости импортов). */
export const SIGNAL_VARS = Object.fromEntries(
    Object.keys(DEFAULT_SIGNALS).map(name => [name, `--${name}`])
);

/**
 * Добавляет в director.audioReactors.nodes узлы, объявленные самими оверлеями.
 * Мутирует переданный director (он всё равно живёт внутри одного процесса сборки).
 * @returns {number} сколько узлов добавлено
 */
export function expandOverlayNodes(director, log = () => {}) {
    if (!director || !director.overlays) return 0;
    director.audioReactors = director.audioReactors || {};
    director.audioReactors.nodes = director.audioReactors.nodes || [];

    const signalsRegistry = resolveSignalsRegistry(director);

    let added = 0;
    for (const [key, ov] of Object.entries(director.overlays)) {
        if (!ov || typeof ov !== 'object' || !ov.target || !ov.source) continue;
        if (ov.enabled === false) continue;

        const keyName = String(ov.source).trim();
        // В настройке объекта пишется ИМЯ сигнала (beat, drums, accent…), без CSS-префикса.
        if (keyName.startsWith('--')) {
            log(`⚠️ Оверлей «${key}»: source "${keyName}" написан как CSS-переменная — нужно имя сигнала. Префикс убран.`);
        }
        const signalName = keyName.replace(/^--/, '');
        const sig = signalsRegistry[signalName];
        if (!sig) {
            log(`⚠️ Оверлей «${key}»: неизвестный источник ${ov.source}. Доступны: ${Object.keys(signalsRegistry).join(', ')}`);
            continue;
        }
        if (sig.enabled === false) {
            log(`⚠️ Оверлей «${key}»: сигнал "${signalName}" выключен в signals.${signalName} — авто-реакция пропущена.`);
            continue;
        }
        const cssVar = sig.cssVar;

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
