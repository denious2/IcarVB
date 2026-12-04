/**
 * Файл: core/utils/resolver/motion_for_file.js
 * Описание: выбор движения слоя с учётом имени файла.
 *
 * Зачем: у кадров сцены давно работает `layerMotion` (движение по имени файла),
 * а у эффектов движение задавалось только на весь пул. Теперь правило одно для всех:
 *
 *   1) если в пуле есть `layerMotion["<имя файла>"]` — берём его;
 *   2) иначе `motion` пула (строка или массив — берём первый элемент);
 *   3) иначе запасное «none».
 *
 * Имя сверяется без регистра и без пути, чтобы в конфиге можно было писать
 * `"dwn-fr-11.mp4"` или `dwn-fr-11.mp4` одинаково.
 */

export function motionForFile(pool, filePath, fallback = "none") {
    const name = String(filePath || "").split(/[\\/]/).pop().toLowerCase();
    const perFile = pool?.layerMotion || pool?.motionByFile || {};

    if (name && perFile && typeof perFile === "object") {
        const hit = Object.keys(perFile).find(k => String(k).toLowerCase() === name);
        if (hit) return perFile[hit];
    }

    const poolMotion = pool?.motion;
    if (Array.isArray(poolMotion)) return poolMotion.length ? poolMotion[0] : fallback;
    if (typeof poolMotion === "string" && poolMotion.trim() !== "") return poolMotion;
    return fallback;
}
