/**
 * Каналы слоёв: единый порядок, из которого выводятся все z-index.
 *
 * Идея: порядок слоёв задаётся списком `layerOrder` в director-config.
 * Число z нигде не пишется руками — оно вычисляется из позиции канала
 * и локального смещения внутри канала. Слой без канала не рендерится,
 * и это проверяет линтер.
 *
 * Подробности модели — CHANNELS_PLAN.md.
 *
 * ВАЖНО: здесь не должно быть ни одного имени канала. Имена — это сценарий клипа
 * (stone, words, frame), а не архитектура движка: они живут только в конфиге.
 */

/**
 * Раздаёт диапазоны каналам по порядку.
 * @param {string[]} order   список каналов из конфига (обязателен)
 * @param {Object} sizes     { канал: сколько чисел ему нужно }
 * @param {number} start     первое число (маленькое: абсолютное значение не важно)
 * @returns {{bases: Object, table: Array<{channel, base, size}>, total: number}}
 */
export function allocateChannels(order, sizes = {}, start = 10) {
    if (!Array.isArray(order) || !order.length) {
        throw new Error('layerOrder пуст: порядок слоёв обязан быть в конфиге (director-config.json)');
    }
    const bases = {};
    const table = [];
    let cursor = start;
    for (const name of order) {
        const size = Math.max(1, Math.floor(sizes[name] ?? 1));
        bases[name] = cursor;
        table.push({ channel: name, base: cursor, size });
        cursor += size + 1;
    }
    return { bases, table, total: cursor };
}

/** Зазор между кадрами: считается из фактических глубин слоёв пула, а не задаётся числом. */
export function sceneSpacing(layers = []) {
    const maxDepth = layers.reduce(
        (m, l) => Math.max(m, Math.abs(Number(l.depth) || 0)),
        0
    );
    return maxDepth * 2 + 1;
}

/** Канал слоя по глубине из имени файла (таблица depthChannel в пуле). */
export function channelForDepth(pool, depth) {
    const map = pool?.depthChannel || {};
    const key = String(depth ?? 0);
    if (map[key]) return map[key];
    return pool?.channel || '';
}

/** z внутри покадрового канала: глубина из имени файла сдвигает слой вокруг номера кадра. */
export function zInFrame({ channelBase, frameIndex, spacing, depth }) {
    return channelBase + frameIndex * spacing - (Number(depth) || 0);
}

/** Сколько записей карты попало в каждый канал — для лога и линтера. */
export function countByChannel(records = [], order = []) {
    const counts = {};
    for (const name of order) counts[name] = 0;
    for (const r of records) {
        if (!r || !r.channel) continue;
        counts[r.channel] = (counts[r.channel] || 0) + 1;
    }
    return counts;
}
