/**
 * Файл: core/utils/render_resolution.js
 * Описание: единственная точка, где решается РАЗМЕР КАДРА.
 *
 * Зачем: раньше разрешение бралось только из project.resolution, и тестовый прогон
 * всё равно рендерился в полный размер. Тест на 1080p — это минуты рендера ради
 * проверки одного участка; на 720p пикселей в 2.25 раза меньше.
 *
 * Правило:
 *   1. тестовый режим включён и задан testMode.resolution → берём его;
 *   2. иначе project.resolution.
 *
 * Тест-размер работает только потому, что разметка слоёв не зависит от разрешения:
 * кадры и эффекты в процентах, фон/обложка на весь кадр, текст субтитров в px.
 * Ставить vw/vh в стилях слоёв нельзя — при смене размера поедет геометрия.
 */

function sane({ width, height }) {
    const w = Number(width);
    const h = Number(height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
    return { width: Math.round(w), height: Math.round(h) };
}

/** Включён ли тестовый режим (единственная проверка на все пассы). */
export function isTestMode(config) {
    return config?.testMode?.enabled === true;
}

/**
 * Размер кадра для текущего режима.
 * @returns {{ width: number, height: number }}
 */
export function getRenderResolution(config) {
    const projectRes = sane(config?.project?.resolution || {}) || { width: 1920, height: 1080 };
    if (!isTestMode(config)) return projectRes;
    const testRes = sane(config?.testMode?.resolution || {});
    return testRes || projectRes;
}

/** Помечает размер как тестовый, чтобы имя файла не соврало о 1920x1080. */
export function resolutionLabel(config) {
    const res = getRenderResolution(config);
    const isTest = isTestMode(config) && Boolean(sane(config?.testMode?.resolution || {}));
    return { ...res, isTest };
}
