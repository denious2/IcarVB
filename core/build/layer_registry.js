/**
 * Реестр слоёв.
 *
 * `director-config.json → layers` — единственное место, где перечислены все слои проекта:
 * ключ (имя пула или системного объекта), человеческое описание (`title`) и класс (`class`).
 *
 * Что даёт:
 * 1. Логи и отчёты говорят по-русски: «Огонь, падающий сверху», а не `down_fire`.
 * 2. Пул без записи в реестре или запись без пула — ошибка сборки, а не тихая забывчивость.
 * 3. Класс объявлен рядом с описанием: видно, что для чего.
 *
 * Положение слоя реестр НЕ задаёт: порядок — это номер у объекта (см. CHANNELS_PLAN.md, Ш10).
 */

/** Проверяет реестр против фактических пулов. Возвращает { ok, missing, orphans, byClass }. */
export function validateLayerRegistry(director, log = console.log) {
    const registry = director?.layers || {};
    const pools = director?.assetPools || {};
    const missing = [];
    const orphans = [];
    const byClass = {};

    for (const [poolName, pool] of Object.entries(pools)) {
        if (!registry[poolName]) missing.push(poolName);
    }
    for (const [key, entry] of Object.entries(registry)) {
        const isPool = entry && entry.pool === true;
        if (isPool && !pools[key]) orphans.push(key);
        if (!entry || !entry.title) log(`⚠️ Реестр слоёв: у «${key}» нет человеческого описания (title)`);
        if (!entry || !entry.class) log(`⚠️ Реестр слоёв: у «${key}» не указан класс (class)`);
        const cls = (entry && entry.class) || 'без класса';
        byClass[cls] = (byClass[cls] || 0) + 1;
    }

    for (const name of missing) {
        log(`⚠️ Реестр слоёв: пул «${name}» не объявлен в director-config.json → layers`);
    }
    for (const name of orphans) {
        log(`⚠️ Реестр слоёв: запись «${name}» помечена как пул, но такого пула нет`);
    }

    log(`🗂️ Слои объявлены: ${Object.keys(registry).length} → ${Object.entries(byClass).map(([c, n]) => `${c}=${n}`).join(', ')}`);

    return { ok: missing.length === 0 && orphans.length === 0, missing, orphans, byClass };
}

/** Человеческое имя слоя для логов и отчётов. */
export function layerTitle(director, key, fallback = '') {
    const entry = director?.layers?.[key];
    return entry?.title || fallback || key;
}

/** Класс слоя по ключу. */
export function layerClass(director, key, fallback = '') {
    const entry = director?.layers?.[key];
    return entry?.class || fallback;
}
