/**
 * Файл: core/utils/images/transitions.js
 * Версия: 1.0.0 (T3: Унифицированные переходы на стыках кадров)
 * Описание: Расчёт окон перекрытия и генерация точных CSS @keyframes для реальных переходов
 * между сюжетными кадрами строго по принятой модели (`transitions.md`):
 *   - crossfade / dissolve — мягкий наплыв B поверх непрозрачного A (без просадки яркости!)
 *   - wipe                 — шторка по clip-path (left / right / up / down / circle)
 *   - blur / blur_fade     — киношный расфокус-наплыв (blur + opacity)
 *   - blend                — оптическое смешение (screen / overlay / difference / lighten / hard-light)
 *   - zoom_fade            — зум-наплыв (отдельное свойство scale + opacity, без конфликта с transform)
 *
 * Все таймкоды считаются строго от времени стыка T (никаких ручных чисел в конфиге).
 */

const VALID_TYPES = new Set([
    'crossfade',
    'dissolve',
    'wipe',
    'blur',
    'blur_fade',
    'blend',
    'zoom_fade'
]);

const DEFAULT_DURATION = 0.6;
const DEFAULT_A_SHARE = 0.5;
const DEFAULT_EASING = 'linear';

/** Нормализует описание перехода из конфига (строка или объект) в единую структуру. */
export function normalizeTransition(raw) {
    if (!raw || raw === 'none' || raw === 'hard_cut') return null;
    const obj = typeof raw === 'string' ? { type: raw } : raw;
    if (typeof obj !== 'object') return null;

    const rawType = String(obj.type || '').trim().toLowerCase();
    if (!rawType || rawType === 'none' || rawType === 'hard_cut') return null;
    if (!VALID_TYPES.has(rawType)) return null;

    const type = rawType === 'dissolve' ? 'crossfade'
        : (rawType === 'blur_fade' ? 'blur' : rawType);

    const duration = Number(obj.duration) > 0 ? Number(obj.duration) : DEFAULT_DURATION;
    const rawShare = obj.aShare !== undefined ? Number(obj.aShare) : DEFAULT_A_SHARE;
    const aShare = Number.isFinite(rawShare) ? Math.max(0, Math.min(1, rawShare)) : DEFAULT_A_SHARE;
    const easing = typeof obj.easing === 'string' && obj.easing.trim() ? obj.easing.trim() : DEFAULT_EASING;

    return {
        type,
        duration,
        aShare,
        easing,
        direction: String(obj.direction || 'left').toLowerCase(),
        blurPx: Number(obj.blurPx) > 0 ? Number(obj.blurPx) : 18,
        blendMode: String(obj.blendMode || obj.blend || 'screen').toLowerCase(),
        scaleFrom: Number(obj.scaleFrom) > 0 ? Number(obj.scaleFrom) : 1.08
    };
}

/**
 * Определяет конфигурацию перехода на стыке между кадром A и кадром B.
 * Приоритет:
 *   1. B.transitionIn (из directorOverrides.files)
 *   2. section.transitionIn (если B открывает новую секцию songStructure с заданным transitionIn)
 *   3. A.transitionOut (из directorOverrides.files)
 *   4. poolA.transitionOut (из assetPools)
 *   5. poolB.transitionIn (из assetPools)
 */
export function resolveTransitionForCut(clipA, clipB, poolA, poolB, structureSorted = []) {
    const tCut = clipB.start;
    const sectionMatch = structureSorted.find(s => Math.abs((Number(s.time) || 0) - tCut) <= 0.08);

    const candidates = [
        clipB.transitionIn,
        sectionMatch?.transitionIn,
        clipA.transitionOut,
        poolA?.transitionOut,
        poolB?.transitionIn
    ];

    for (const cand of candidates) {
        const norm = normalizeTransition(cand);
        if (norm) return norm;
    }
    return null;
}

/** Доступный запас длительности у видео-клипа (для фото — Infinity). */
function videoMaxDuration(clip) {
    const isVid = /\.(mp4|mov|webm|m4v)$/i.test(String(clip.path || ''));
    if (!isVid) return Infinity;
    const real = Number(clip.fileObj?.realDuration) || Number(clip.fileObj?.duration) || 0;
    if (real <= 0) return Infinity;
    return Math.max(0.1, real - 0.05);
}

/**
 * Применяет переходы ко всем смежным парам (A, B) в preparedClips (ДО обрезки testMode).
 * Расширяет окна перекрытия по формулам transitions.md §2:
 *   A: [startA, T + D * aShare]
 *   B: [T - D * (1 - aShare), endB]
 * Проверяет реальную длину видеофайлов (не допускает заморозки последнего кадра)
 * и гарантирует, что входящий кадр B лежит строго выше уходящего кадра A.
 */
export function applyClipTransitions(preparedClips, { narrativePools = {}, structureSorted = [], totalDuration = 0, log = () => {} } = {}) {
    if (!Array.isArray(preparedClips) || preparedClips.length < 2) return 0;

    let applied = 0;

    for (let i = 0; i < preparedClips.length - 1; i++) {
        const entryA = preparedClips[i];
        const entryB = preparedClips[i + 1];
        const clipA = entryA.clip;
        const clipB = entryB.clip;

        // Только для действительно смежных кадров (стык в точке T)
        const T = entryA.absEnd;
        if (Math.abs(entryB.absStart - T) > 0.08) continue;

        const poolA = narrativePools[clipA.poolName] || {};
        const poolB = narrativePools[clipB.poolName] || {};
        const tr = resolveTransitionForCut(clipA, clipB, poolA, poolB, structureSorted);
        if (!tr) continue;

        // Запасы для перекрытия с учётом длительности кадров, границ клипа и длины видеофайлов
        const durA = entryA.absEnd - entryA.absStart;
        const durB = entryB.absEnd - entryB.absStart;
        const maxDurA = videoMaxDuration(clipA);
        const maxDurB = videoMaxDuration(clipB);

        const headroomA = Math.max(0, Math.min(
            durB * 0.45,
            totalDuration > 0 ? (totalDuration - T) : Infinity,
            Number.isFinite(maxDurA) ? Math.max(0, maxDurA - durA) : Infinity
        ));
        const headroomB = Math.max(0, Math.min(
            durA * 0.45,
            T,
            Number.isFinite(maxDurB) ? Math.max(0, maxDurB - durB) : Infinity
        ));

        let tailA = tr.duration * tr.aShare;
        let leadB = tr.duration * (1 - tr.aShare);

        // Если видео A не хватает хвоста — переносим недостающее в leadB (и наоборот)
        if (tailA > headroomA) {
            const deficit = tailA - headroomA;
            tailA = headroomA;
            leadB = Math.min(headroomB, leadB + deficit);
        }
        if (leadB > headroomB) {
            const deficit = leadB - headroomB;
            leadB = headroomB;
            tailA = Math.min(headroomA, tailA + deficit);
        }

        const actualD = Number((leadB + tailA).toFixed(3));
        if (actualD < 0.05) {
            log(`⚠️ Переход ${tr.type} на стыке ${T.toFixed(2)}s пропущен: не хватает запаса длины видеофайлов.`);
            continue;
        }

        if (actualD + 0.02 < tr.duration) {
            log(`ℹ️ Переход ${tr.type} на стыке ${T.toFixed(2)}s сжат с ${tr.duration.toFixed(2)}s до ${actualD.toFixed(2)}s (ограничение длины кадра/видео).`);
        }

        // Расширяем абсолютные окна A и B
        entryA.absEnd = Number((entryA.absEnd + tailA).toFixed(3));
        clipA.duration = Number((entryA.absEnd - entryA.absStart).toFixed(3));

        entryB.absStart = Number((entryB.absStart - leadB).toFixed(3));
        clipB.start = entryB.absStart;
        clipB.duration = Number((entryB.absEnd - entryB.absStart).toFixed(3));

        // Гарантируем, что входящий кадр B лежит строго выше уходящего кадра A в окне перекрытия
        const localLayersA = (entryA.stack?.layers || []).filter(l => !entryA.frontPaths?.has(l.path));
        const localLayersB = (entryB.stack?.layers || []).filter(l => !entryB.frontPaths?.has(l.path));
        const maxZA = localLayersA.reduce((m, l) => Math.max(m, (l.zIndex || 0) + (clipA.zBoost || 0)), 0);
        const minZB = localLayersB.reduce((m, l) => Math.min(m, l.zIndex || 0), Infinity);
        if (Number.isFinite(minZB) && maxZA > 0 && minZB < maxZA) {
            // Если локальный z у B ниже локального z у A — поднимаем B строго выше A (в рамках полосы images 1000..1999)
            clipB.zBoost = Math.min(800, maxZA - minZB + 1);
        } else if ((clipA.zBoost || 0) > 0 && Number.isFinite(minZB) && minZB <= maxZA) {
            // Если у A был поднят zBoost с предыдущего стыка, B нужно оказаться не ниже A (DOM-порядок положит B сверху)
            clipB.zBoost = Math.min(800, maxZA - minZB);
        }

        clipB.transitionInMeta = {
            ...tr,
            duration: actualD,
            cutAt: Number(T.toFixed(3)),
            leadB: Number(leadB.toFixed(3)),
            tailA: Number(tailA.toFixed(3)),
            progressOffset: 0
        };
        clipA.transitionOutMeta = {
            type: tr.type,
            duration: actualD,
            cutAt: Number(T.toFixed(3)),
            tailA: Number(tailA.toFixed(3))
        };

        applied++;
        log(`🔀 Переход [${tr.type}] на стыке ${T.toFixed(2)}s (${actualD.toFixed(2)}s: A +${tailA.toFixed(2)}s, B −${leadB.toFixed(2)}s)`);
    }

    return applied;
}

/**
 * Корректирует метаданные перехода кадра B при обрезке начала кадра в testMode.
 * Вызывается после сдвига clip.start / clip.duration к testStart.
 */
export function adjustTransitionForTestCut(clip, cutFrontSec) {
    const tr = clip?.transitionInMeta;
    if (!tr || cutFrontSec <= 0) return;
    if (cutFrontSec >= tr.duration - 0.005) {
        clip.transitionInMeta = null;
        return;
    }
    const origD = tr.duration;
    const prevOffset = tr.progressOffset || 0;
    const remaining = origD - cutFrontSec;
    clip.transitionInMeta = {
        ...tr,
        duration: Number(remaining.toFixed(3)),
        progressOffset: Math.min(0.99, prevOffset + (1 - prevOffset) * (cutFrontSec / origD))
    };
}

function lerp(a, b, t) {
    return a + (b - a) * t;
}

/**
 * Генерирует CSS @keyframes для перехода входящего кадра B на его фактической длительности renderDur.
 * Возвращает { name, css, initialStyle } или null.
 */
export function buildTransitionKeyframe(clip, renderDur) {
    const tr = clip?.transitionInMeta;
    if (!tr || !renderDur || renderDur <= 0.01) return null;

    const safeId = String(clip.id || 'clip').replace(/[^a-zA-Z0-9_-]/g, '_');
    const name = `tr_in_${safeId}`;
    const pEnd = Math.min(99.9, Math.max(0.1, (tr.duration / renderDur) * 100));
    const pEndStr = pEnd.toFixed(3);
    const t0 = Math.max(0, Math.min(0.99, tr.progressOffset || 0));
    const timingCss = tr.easing && tr.easing !== 'linear'
        ? ` animation-timing-function: ${tr.easing};`
        : '';

    let keyframesBody = '';
    let initialStyle = '';

    switch (tr.type) {
        case 'crossfade': {
            const startOp = t0 > 0 ? `calc(var(--base-opacity, 1) * ${t0.toFixed(3)})` : '0';
            keyframesBody =
                `0% { opacity: ${startOp};${timingCss} } ` +
                `${pEndStr}% { opacity: var(--base-opacity, 1); } ` +
                `100% { opacity: var(--base-opacity, 1); }`;
            initialStyle = `opacity: ${startOp};`;
            break;
        }
        case 'wipe': {
            const pct = (100 * (1 - t0)).toFixed(2);
            let startClip = `inset(0 ${pct}% 0 0)`;
            let endClip = 'inset(0 0% 0 0)';
            if (tr.direction === 'right') {
                startClip = `inset(0 0 0 ${pct}%)`;
                endClip = 'inset(0 0 0 0%)';
            } else if (tr.direction === 'up') {
                startClip = `inset(${pct}% 0 0 0)`;
                endClip = 'inset(0% 0 0 0)';
            } else if (tr.direction === 'down') {
                startClip = `inset(0 0 ${pct}% 0)`;
                endClip = 'inset(0 0 0% 0)';
            } else if (tr.direction === 'circle') {
                const startR = (100 * t0).toFixed(2);
                startClip = `circle(${startR}% at 50% 50%)`;
                endClip = 'circle(100% at 50% 50%)';
            }
            keyframesBody =
                `0% { clip-path: ${startClip};${timingCss} } ` +
                `${pEndStr}% { clip-path: ${endClip}; } ` +
                `100% { clip-path: ${endClip}; }`;
            initialStyle = `clip-path: ${startClip};`;
            break;
        }
        case 'blur': {
            const startOp = t0 > 0 ? `calc(var(--base-opacity, 1) * ${t0.toFixed(3)})` : '0';
            const startBlur = lerp(tr.blurPx, 0, t0).toFixed(2);
            keyframesBody =
                `0% { opacity: ${startOp}; filter: blur(${startBlur}px);${timingCss} } ` +
                `${pEndStr}% { opacity: var(--base-opacity, 1); filter: blur(0px); } ` +
                `100% { opacity: var(--base-opacity, 1); filter: blur(0px); }`;
            initialStyle = `opacity: ${startOp};`;
            break;
        }
        case 'blend': {
            const startOp = t0 > 0 ? `calc(var(--base-opacity, 1) * ${t0.toFixed(3)})` : '0';
            const pHold = Math.max(0.05, pEnd - 0.01).toFixed(3);
            const finalBlend = clip.blend || 'normal';
            keyframesBody =
                `0% { opacity: ${startOp}; mix-blend-mode: ${tr.blendMode};${timingCss} } ` +
                `${pHold}% { opacity: var(--base-opacity, 1); mix-blend-mode: ${tr.blendMode}; } ` +
                `${pEndStr}% { opacity: var(--base-opacity, 1); mix-blend-mode: ${finalBlend}; } ` +
                `100% { opacity: var(--base-opacity, 1); mix-blend-mode: ${finalBlend}; }`;
            initialStyle = `opacity: ${startOp};`;
            break;
        }
        case 'zoom_fade': {
            const startOp = t0 > 0 ? `calc(var(--base-opacity, 1) * ${t0.toFixed(3)})` : '0';
            const startScale = lerp(tr.scaleFrom, 1, t0).toFixed(4);
            keyframesBody =
                `0% { opacity: ${startOp}; scale: ${startScale};${timingCss} } ` +
                `${pEndStr}% { opacity: var(--base-opacity, 1); scale: 1; } ` +
                `100% { opacity: var(--base-opacity, 1); scale: 1; }`;
            initialStyle = `opacity: ${startOp};`;
            break;
        }
        default:
            return null;
    }

    return {
        name,
        css: `@keyframes ${name} { ${keyframesBody} }`,
        initialStyle
    };
}
