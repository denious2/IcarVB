/**
 * Файл: core/build/layer_z.js
 * Описание: единственное место, откуда берётся номер слоя (z-index) при сборке.
 *
 * Зачем: раньше номера жили в трёх местах — в генераторе кадров (камень 10050 + i*20),
 * в flat_host (базы каналов) и в пасах битов/акцентов (база + 1). Из-за этого порядок
 * слоёв нельзя было поменять из конфига: менялось число в коде, а не решение режиссёра.
 *
 * Теперь номер задаётся в director-config → layers.<ключ>.layerIndex, а код только читает.
 */

export function layerZ(director, key, fallback) {
    const value = director?.layers?.[key]?.layerIndex;
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
}

/** Сообщает, если слой есть в реестре, но номер у него не задан. */
export function reportMissingZ(director, keys, log = console.log) {
    const missing = keys.filter(k => director?.layers?.[k] && !Number.isFinite(Number(director.layers[k].layerIndex)));
    if (missing.length) log(`⚠️ Слои без номера в реестре: ${missing.join(', ')} — использую значения из кода`);
}
