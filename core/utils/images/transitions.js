/**
 * Файл: core/utils/images/transitions.js
 * Версия: 2.0.0 (T3 Full Matrix: img/video/prlx/transparent-PNG/layerPersistent)
 * Описание: Унифицированный расчёт перекрытий и генерация точных CSS @keyframes для реальных переходов
 * между любыми комбинациями сюжетных кадров:
 *   - img2img, video2video, img2video, video2img
 *   - prlx-img2prlx-img, prlx-video2prlx-video, prlx-img2prlx-video, prlx-video2prlx-img
 *   - prlx-img/video ↔ img/video
 *   - прозрачные PNG/WebM (автоматический или явный dual-выход `fadeOutA` для A без резкого щелчка)
 *
 * Типы переходов:
 *   - crossfade / dissolve — мягкий наплыв B поверх A (0% просадки яркости для непрозрачных;
 *                            симметричный dual fade A→0 / B→1 для прозрачных PNG/WebM)
 *   - wipe                 — шторка по clip-path (left / right / up / down / circle;
 *                            для прозрачных A — встречная стирающая шторка A)
 *   - blur / blur_fade     — киношный расфокус-наплыв (blur + opacity)
 *   - blend                — оптическое смешение (screen / overlay / difference / lighten / hard-light)
 *   - zoom_fade            — зум-наплыв (отдельное свойство scale + opacity, без конфликта с transform)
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

    // fadeOutA: true → уходящий кадр A тоже плавно исчезает в окне стыка (обязательно для прозрачных PNG/WebM).
    // undefined → автодетект (включается, если A/B прозрачные поверх общего фона или webm с альфой).
    const fadeOutA = obj.fadeOutA === true || obj.mode === 'dual' || obj.mode === 'alpha'
        ? true
        : (obj.fadeOutA === false || obj.mode === 'opaque' ? false : null);

    return {
        type,
        duration,
        aShare,
        easing,
        fadeOutA,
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
 * Проверяет, может ли кадр иметь прозрачный фон (и значит НЕ закрывать полностью кадр под ним).
 * Если у кадра есть свой локальный фоновый слой параллакса (b1, b2…), вся сцена целиком
 * непрозрачна — даже если верхний герой в ней `.webm`/`.png` с альфой!
 * Прозрачным считается кадр без локального фона, если:
 *   - у пула явно указано `hasAlpha: true` / `transparent: true`;
 *   - базовый файл — `.webm` (видео с альфа-каналом);
 *   - кадр живёт поверх сквозного `layerPersistent` фона (`hasPersistentBg`).
 */
function mayBeTransparent(entry, pool = {}) {
    if (pool.hasAlpha === true || pool.transparent === true) return true;
    const localLayers = (entry?.stack?.layers || []).filter(l => !entry?.frontPaths?.has(l.path));
    const hasLocalBg = localLayers.some(l => {
        if (l.id === 'fg') return false;
        const n = parseInt(String(l.id || '').replace('b', ''), 10);
        return Number.isFinite(n) && n > 0;
    });
    if (hasLocalBg) return false;
    const basePath = String(entry?.clip?.path || '').toLowerCase();
    if (basePath.endsWith('.webm')) return true;
    if (entry?.hasPersistentBg) return true;
    return false;
}

/**
 * Применяет переходы ко всем смежным парам (A, B) в preparedClips (ДО обрезки testMode).
 * Также синхронизирует границы `persistentSegments`, если сквозной параллакс-слой заканчивается
 * или начинается ровно на стыке T с переходом.
 */
export function applyClipTransitions(preparedClips, {
    persistentSegments = [],
    narrativePools = {},
    structureSorted = [],
    totalDuration = 0,
    log = () => {}
} = {}) {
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

        const prevEndA = entryA.absEnd;
        const prevStartB = entryB.absStart;

        // Расширяем абсолютные окна A и B
        entryA.absEnd = Number((entryA.absEnd + tailA).toFixed(3));
        clipA.duration = Number((entryA.absEnd - entryA.absStart).toFixed(3));

        entryB.absStart = Number((entryB.absStart - leadB).toFixed(3));
        clipB.start = entryB.absStart;
        clipB.duration = Number((entryB.absEnd - entryB.absStart).toFixed(3));

        // Синхронизируем сквозные `layerPersistent`-слои, которые заканчивались на стыке T
        // (например, prlx с layerPersistent переходит в обычное видео B — фон A должен дожить до конца стыка!)
        for (const seg of persistentSegments) {
            if (Math.abs(seg.absEnd - prevEndA) <= 0.08 && tailA > 0) {
                seg.absEnd = Number(Math.max(seg.absEnd, entryA.absEnd).toFixed(3));
            }
            if (Math.abs(seg.absStart - prevStartB) <= 0.08 && leadB > 0) {
                seg.absStart = Number(Math.min(seg.absStart, entryB.absStart).toFixed(3));
            }
        }

        const localLayersA = (entryA.stack?.layers || []).filter(l => !entryA.frontPaths?.has(l.path));
        const localLayersB = (entryB.stack?.layers || []).filter(l => !entryB.frontPaths?.has(l.path));

        // Многослойная локальная параллакс-сцена (без сквозных persistent-слоёв между слоями):
        // анимируем единой группой (#wrap-B), чтобы слои B не просвечивали друг сквозь друга!
        const isGroupB = localLayersB.length > 1 && !entryB.hasPersistentBg;
        const isGroupA = localLayersA.length > 1 && !entryA.hasPersistentBg;

        // Нужен ли плавный выход кадра A (dual alpha fade / встречная шторка)?
        // Включается, когда ВХОДЯЩИЙ кадр B прозрачный (не закроет A под собой!)
        // или когда режиссёр явно указал `fadeOutA: true`.
        // Если B полностью непрозрачный, A обязан остаться opacity:1 до конца стыка (0% просадки яркости).
        const needFadeOutA = tr.fadeOutA !== null
            ? tr.fadeOutA
            : mayBeTransparent(entryB, poolB);

        // Гарантируем, что входящий кадр B лежит строго выше уходящего кадра A в окне перекрытия
        // (учитываем как локальный maxLocalZA, так и groupZ у A). При равном z-index элемент B
        // идёт позже A в DOM, поэтому браузер гарантированно рисует B поверх A — и z не растёт на длинных клипах!
        const maxLocalZA = localLayersA.reduce((m, l) => Math.max(m, (l.zIndex || 0) + (clipA.zBoost || 0)), 0);
        const effectiveMaxZA = Math.max(maxLocalZA, Number(clipA.groupZ) || 0);
        const minZB = localLayersB.reduce((m, l) => Math.min(m, l.zIndex || 0), Infinity);
        if (isGroupB) {
            clipB.groupZ = Math.min(900, Math.max(effectiveMaxZA, 20));
        } else if (Number.isFinite(minZB) && effectiveMaxZA > 0 && minZB < effectiveMaxZA) {
            clipB.zBoost = Math.min(800, effectiveMaxZA - minZB);
        }

        clipB.transitionInMeta = {
            ...tr,
            duration: actualD,
            cutAt: Number(T.toFixed(3)),
            leadB: Number(leadB.toFixed(3)),
            tailA: Number(tailA.toFixed(3)),
            progressOffset: 0,
            useGroupWrapper: isGroupB
        };
        clipA.transitionOutMeta = {
            ...tr,
            duration: actualD,
            cutAt: Number(T.toFixed(3)),
            tailA: Number(tailA.toFixed(3)),
            fadeOutA: needFadeOutA,
            useGroupWrapper: isGroupA
        };

        applied++;
        const modeTag = needFadeOutA ? ', dual-alpha' : '';
        const grpTag = isGroupB ? ', group-prlx' : '';
        log(`🔀 Переход [${tr.type}${modeTag}${grpTag}] на стыке ${T.toFixed(2)}s (${actualD.toFixed(2)}s: A +${tailA.toFixed(2)}s, B −${leadB.toFixed(2)}s)`);
    }

    return applied;
}

/**
 * Корректирует метаданные перехода кадра B (вход) и кадра A (выход) при обрезке в testMode.
 */
export function adjustTransitionForTestCut(clip, cutFrontSec, cutBackSec = 0) {
    const trIn = clip?.transitionInMeta;
    if (trIn && cutFrontSec > 0) {
        if (cutFrontSec >= trIn.duration - 0.005) {
            clip.transitionInMeta = null;
        } else {
            const origD = trIn.duration;
            const prevOffset = trIn.progressOffset || 0;
            const remaining = origD - cutFrontSec;
            clip.transitionInMeta = {
                ...trIn,
                duration: Number(remaining.toFixed(3)),
                progressOffset: Math.min(0.99, prevOffset + (1 - prevOffset) * (cutFrontSec / origD))
            };
        }
    }

    const trOut = clip?.transitionOutMeta;
    if (trOut && trOut.fadeOutA && cutBackSec > 0) {
        if (cutBackSec >= trOut.duration - 0.005) {
            clip.transitionOutMeta = { ...trOut, fadeOutA: false };
        } else {
            const origD = trOut.duration;
            clip.transitionOutMeta = {
                ...trOut,
                duration: Number((origD - cutBackSec).toFixed(3)),
                endProgress: Math.max(0.01, 1 - cutBackSec / origD)
            };
        }
    }
}

/**
 * Строит ЕДИНЫЙ комбинированный CSS @keyframes (`tr_clip_<id>`), объединяющий вход B (`transitionInMeta`)
 * и выход A (`transitionOutMeta.fadeOutA`) на одном элементе.
 *
 * КРИТИЧНО: две отдельные параллельные анимации `tr_in` и `tr_out`, меняющие одно и то же CSS-свойство
 * (`opacity` / `clip-path`), перебивают друг друга по правилам CSS Animations (последняя побеждает).
 * Склейка в один @keyframes гарантирует точный вход [0%..pIn%], удержание [pIn%..pOut%] и выход [pOut%..100%].
 */
export function buildCombinedTransitionKeyframe(clip, renderDur) {
    const trIn = clip?.transitionInMeta || null;
    const trOut = clip?.transitionOutMeta?.fadeOutA ? clip.transitionOutMeta : null;
    if (!trIn && !trOut) return null;
    if (!renderDur || renderDur <= 0.01) return null;

    if (trIn && !trOut) return buildTransitionKeyframe(clip, renderDur);
    if (!trIn && trOut) return buildTransitionOutKeyframe(clip, renderDur);

    const safeId = String(clip.id || 'clip').replace(/[^a-zA-Z0-9_-]/g, '_');
    const name = `tr_clip_${safeId}`;
    const useGroupWrapper = Boolean(trIn.useGroupWrapper || trOut.useGroupWrapper);
    const targetOp = useGroupWrapper ? '1' : 'var(--base-opacity, 1)';

    const pIn = Math.min(49.5, Math.max(0.1, (trIn.duration / renderDur) * 100));
    const pOut = Math.max(pIn + 0.1, Math.min(99.9, ((renderDur - trOut.duration) / renderDur) * 100));
    const t0 = Math.max(0, Math.min(0.99, trIn.progressOffset || 0));
    const endP = trOut.endProgress !== undefined ? trOut.endProgress : 1;

    const easeIn = trIn.easing && trIn.easing !== 'linear' ? ` animation-timing-function: ${trIn.easing};` : '';
    const easeOut = trOut.easing && trOut.easing !== 'linear' ? ` animation-timing-function: ${trOut.easing};` : '';

    // Начальные и установившиеся свойства входа
    let startProps = '';
    let midProps = '';
    let initialStyle = '';
    const startOp = t0 > 0 ? `calc(${targetOp} * ${t0.toFixed(3)})` : '0';

    if (trIn.type === 'wipe') {
        const pct = (100 * (1 - t0)).toFixed(2);
        let sc = `inset(0 ${pct}% 0 0)`;
        let ec = 'inset(0 0% 0 0)';
        if (trIn.direction === 'right') { sc = `inset(0 0 0 ${pct}%)`; ec = 'inset(0 0 0 0%)'; }
        else if (trIn.direction === 'up') { sc = `inset(${pct}% 0 0 0)`; ec = 'inset(0% 0 0 0)'; }
        else if (trIn.direction === 'down') { sc = `inset(0 0 ${pct}% 0)`; ec = 'inset(0 0 0% 0)'; }
        else if (trIn.direction === 'circle') { sc = `circle(${(100 * t0).toFixed(2)}% at 50% 50%)`; ec = 'circle(100% at 50% 50%)'; }
        startProps = `clip-path: ${sc}; opacity: ${targetOp};`;
        midProps = `clip-path: ${ec}; opacity: ${targetOp};`;
        initialStyle = `clip-path: ${sc};`;
    } else if (trIn.type === 'blur') {
        startProps = `opacity: ${startOp}; filter: blur(${lerp(trIn.blurPx, 0, t0).toFixed(2)}px);`;
        midProps = `opacity: ${targetOp}; filter: blur(0px);`;
        initialStyle = `opacity: ${startOp};`;
    } else if (trIn.type === 'zoom_fade') {
        startProps = `opacity: ${startOp}; scale: ${lerp(trIn.scaleFrom, 1, t0).toFixed(4)};`;
        midProps = `opacity: ${targetOp}; scale: 1;`;
        initialStyle = `opacity: ${startOp};`;
    } else {
        startProps = `opacity: ${startOp};`;
        midProps = `opacity: ${targetOp};`;
        initialStyle = `opacity: ${startOp};`;
    }

    // Конечные свойства выхода
    let endProps = '';
    if (trOut.type === 'wipe' && trOut.direction !== 'circle') {
        const endPct = (100 * endP).toFixed(2);
        let ec = `inset(0 0 0 ${endPct}%)`;
        if (trOut.direction === 'right') ec = `inset(0 ${endPct}% 0 0)`;
        else if (trOut.direction === 'up') ec = `inset(0 0 ${endPct}% 0)`;
        else if (trOut.direction === 'down') ec = `inset(${endPct}% 0 0 0)`;
        endProps = `clip-path: ${ec}; opacity: ${targetOp};`;
    } else {
        const endOp = endP < 1 ? `calc(${targetOp} * ${(1 - endP).toFixed(3)})` : '0';
        endProps = `opacity: ${endOp};`;
    }

    const keyframesBody =
        `0% { ${startProps}${easeIn} } ` +
        `${pIn.toFixed(3)}% { ${midProps} } ` +
        `${pOut.toFixed(3)}% { ${midProps}${easeOut} } ` +
        `100% { ${endProps} }`;

    return {
        name,
        css: `@keyframes ${name} { ${keyframesBody} }`,
        initialStyle,
        useGroupWrapper
    };
}

/**
 * Разворачивает `persistent: true` видео-атмосферу с `loopCrossfade` (в секундах или объект перехода)
 * в серию перекрывающихся копий того же файла с бесшовным dual-alpha кроссфейдом прямо в движке
 * (альтернатива офлайн-утилите `npm run make-loop`).
 */
export function expandVfxLoopCrossfade(vfxClips, activeAssetPools = {}, vfxPools = {}, { log = () => {} } = {}) {
    const result = [];

    for (const clip of vfxClips) {
        const pool = activeAssetPools[clip.poolName] || {};
        const rawLc = pool.loopCrossfade;
        if (!rawLc || !clip.isPersistent) {
            result.push(clip);
            continue;
        }

        const lcCfg = typeof rawLc === 'number'
            ? { type: 'crossfade', duration: rawLc, easing: 'linear' }
            : normalizeTransition(typeof rawLc === 'object' ? { type: 'crossfade', ...rawLc } : null);
        if (!lcCfg || !(lcCfg.duration > 0)) {
            result.push(clip);
            continue;
        }

        // Узнаём реальную длительность видео из отсканированного vfxPools
        const poolFiles = vfxPools[clip.poolName]?.files || [];
        const fileMeta = poolFiles.find(f =>
            String(f.path || '').replace(/\\/g, '/').toLowerCase() === String(clip.path || '').replace(/\\/g, '/').toLowerCase()
        ) || poolFiles[0];
        const realDur = Number(fileMeta?.realDuration) || Number(pool.loopSeconds) || 0;
        const usableDur = realDur > 0 ? Math.max(0.2, realDur - 0.05) : 0;

        if (!(usableDur > lcCfg.duration * 2 + 0.1) || clip.duration <= usableDur + 0.05) {
            // Файл короче двойного кроссфейда или окно короче файла — разворачивать нечего
            result.push(clip);
            continue;
        }

        const D = lcCfg.duration;
        const step = usableDur - D;
        const winStart = clip.start;
        const winEnd = clip.start + clip.duration;
        let cur = winStart;
        let partIdx = 0;

        while (cur < winEnd - 0.05) {
            const isFirstPart = partIdx === 0;
            const partEnd = Math.min(winEnd, cur + usableDur);
            const isLastPart = partEnd >= winEnd - 0.05;
            const partDur = Number((partEnd - cur).toFixed(3));
            if (partDur <= 0.05) break;

            const partClip = {
                ...clip,
                id: `${clip.id}_lp${partIdx}`,
                start: Number(cur.toFixed(3)),
                duration: partDur,
                // Копии уже перекрываются вручную — браузерный loop не нужен
                loop: false,
                poolLoop: false,
                isPersistent: true,
                __loopCrossfadePart: true,
                __isFirstLoopPart: isFirstPart,
                __isLastLoopPart: isLastPart,
                realDuration: realDur
            };

            if (!isFirstPart) {
                partClip.transitionInMeta = {
                    ...lcCfg,
                    duration: Math.min(D, partDur * 0.48),
                    progressOffset: 0,
                    useGroupWrapper: false
                };
            }
            if (!isLastPart) {
                partClip.transitionOutMeta = {
                    ...lcCfg,
                    duration: Math.min(D, partDur * 0.48),
                    fadeOutA: true,
                    useGroupWrapper: false
                };
            }

            result.push(partClip);
            if (isLastPart) break;
            cur += step;
            partIdx++;
        }

        log(`🔁 Атмосферный кроссфейд-луп [${clip.poolName}]: ${partIdx + 1} отрезков (файл ${realDur.toFixed(2)}s, стык ${D.toFixed(2)}s)`);
    }

    return result;
}

/**
 * Применяет переходы и плавные входы/выходы к атмосферным / VFX клипам (`visuals.js`):
 *   1. Между смежными клипами одного пула (`persistent: false` с `transitionOut` / `transitionIn`) —
 *      перекрытие на D секунд с dual-alpha (без провала и без щелчка).
 *   2. Вход/выход любого атмосферного окна (`fadeIn`, `fadeOut`, `fadeSeconds`, `transitionIn`, `transitionOut`) —
 *      работает в ЛЮБУЮ секунду клипа (не только с 0.00 с!).
 */
export function applyVfxTransitions(vfxClips, activeAssetPools = {}, vfxPools = {}, { totalDuration = 0, log = () => {} } = {}) {
    if (!Array.isArray(vfxClips) || !vfxClips.length) return 0;

    let applied = 0;

    const getRealDur = (clip) => {
        if (Number(clip.realDuration) > 0) return Number(clip.realDuration);
        const poolFiles = vfxPools[clip.poolName]?.files || [];
        const hit = poolFiles.find(f =>
            String(f.path || '').replace(/\\/g, '/').toLowerCase() === String(clip.path || '').replace(/\\/g, '/').toLowerCase()
        );
        return Number(hit?.realDuration) || 0;
    };

    // Группируем по пулу, чтобы найти смежные отрезки внутри одного пула
    const byPool = new Map();
    for (const clip of vfxClips) {
        if (!clip.poolName) continue;
        if (!byPool.has(clip.poolName)) byPool.set(clip.poolName, []);
        byPool.get(clip.poolName).push(clip);
    }

    for (const [poolName, list] of byPool) {
        const pool = activeAssetPools[poolName] || {};
        list.sort((a, b) => a.start - b.start);

        const poolTr = normalizeTransition(pool.transitionOut || pool.transitionIn);
        const fadeInSec = Number(pool.fadeIn) > 0 ? Number(pool.fadeIn) : (Number(pool.fadeSeconds) > 0 ? Number(pool.fadeSeconds) : 0);
        const fadeOutSec = Number(pool.fadeOut) > 0 ? Number(pool.fadeOut) : (Number(pool.fadeSeconds) > 0 ? Number(pool.fadeSeconds) : 0);

        // 1. Стыки между смежными дискретными отрезками одного пула (не loopCrossfade — те уже разведены)
        if (poolTr && !pool.persistent) {
            for (let i = 0; i < list.length - 1; i++) {
                const clipA = list[i];
                const clipB = list[i + 1];
                if (clipA.__loopCrossfadePart || clipB.__loopCrossfadePart) continue;
                const T = clipA.start + clipA.duration;
                if (Math.abs(clipB.start - T) > 0.08) continue;

                const isVidA = /\.(mp4|mov|webm|m4v)$/i.test(String(clipA.path || ''));
                const isVidB = /\.(mp4|mov|webm|m4v)$/i.test(String(clipB.path || ''));
                const realA = getRealDur(clipA);
                const realB = getRealDur(clipB);
                const maxA = (isVidA && !clipA.poolLoop && !clipA.loop && realA > 0) ? Math.max(0.1, realA - 0.05) : Infinity;
                const maxB = (isVidB && !clipB.poolLoop && !clipB.loop && realB > 0) ? Math.max(0.1, realB - 0.05) : Infinity;

                const headroomA = Math.max(0, Math.min(
                    clipB.duration * 0.45,
                    totalDuration > 0 ? (totalDuration - T) : Infinity,
                    Number.isFinite(maxA) ? Math.max(0, maxA - clipA.duration) : Infinity
                ));
                const headroomB = Math.max(0, Math.min(
                    clipA.duration * 0.45,
                    T,
                    Number.isFinite(maxB) ? Math.max(0, maxB - clipB.duration) : Infinity
                ));

                let tailA = poolTr.duration * poolTr.aShare;
                let leadB = poolTr.duration * (1 - poolTr.aShare);
                if (tailA > headroomA) { const d = tailA - headroomA; tailA = headroomA; leadB = Math.min(headroomB, leadB + d); }
                if (leadB > headroomB) { const d = leadB - headroomB; leadB = headroomB; tailA = Math.min(headroomA, tailA + d); }

                const actualD = Number((leadB + tailA).toFixed(3));
                if (actualD < 0.05) continue;

                clipA.duration = Number((clipA.duration + tailA).toFixed(3));
                clipB.start = Number((clipB.start - leadB).toFixed(3));
                clipB.duration = Number((clipB.duration + leadB).toFixed(3));

                clipA.transitionOutMeta = { ...poolTr, duration: actualD, fadeOutA: true, useGroupWrapper: false };
                clipB.transitionInMeta = { ...poolTr, duration: actualD, progressOffset: 0, useGroupWrapper: false };
                applied++;
                log(`🔀 VFX-переход [${poolName}: ${poolTr.type}] на стыке ${T.toFixed(2)}s (${actualD.toFixed(2)}s)`);
            }
        }

        // 2. Внешние границы окон (плавный вход/выход секции в любую секунду клипа!)
        const inCfg = normalizeTransition(pool.transitionIn) || (fadeInSec > 0 ? { type: 'crossfade', duration: fadeInSec, easing: 'linear' } : null);
        const outCfg = normalizeTransition(pool.transitionOut) || (fadeOutSec > 0 ? { type: 'crossfade', duration: fadeOutSec, easing: 'linear' } : null);

        for (let i = 0; i < list.length; i++) {
            const clip = list[i];
            const isStartOfWindow = clip.__loopCrossfadePart ? clip.__isFirstLoopPart : !clip.transitionInMeta;
            const isEndOfWindow = clip.__loopCrossfadePart ? clip.__isLastLoopPart : !clip.transitionOutMeta;

            // Для persistent-пула без явного fadeIn/fadeOut/fadeSeconds/transitionIn/transitionOut ничего не трогаем
            if (isStartOfWindow && inCfg && !clip.transitionInMeta) {
                const allowIn = pool.fadeIn !== undefined || pool.fadeSeconds !== undefined || pool.transitionIn !== undefined;
                if (allowIn) {
                    clip.transitionInMeta = {
                        ...inCfg,
                        duration: Math.min(inCfg.duration, clip.duration * 0.48),
                        progressOffset: 0,
                        useGroupWrapper: false
                    };
                    applied++;
                }
            }
            if (isEndOfWindow && outCfg && !clip.transitionOutMeta) {
                const allowOut = pool.fadeOut !== undefined || pool.fadeSeconds !== undefined || pool.transitionOut !== undefined;
                if (allowOut) {
                    clip.transitionOutMeta = {
                        ...outCfg,
                        duration: Math.min(outCfg.duration, clip.duration * 0.48),
                        fadeOutA: true,
                        useGroupWrapper: false
                    };
                    applied++;
                }
            }
        }
    }

    return applied;
}

function lerp(a, b, t) {
    return a + (b - a) * t;
}

/**
 * Генерирует CSS @keyframes для ВХОДА кадра B (`tr_in_*`) на его длительности renderDur.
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
    // Для групповой обёртки базовая прозрачность всегда 1 (локальная прозрачность слоёв внутри неё)
    const targetOp = tr.useGroupWrapper ? '1' : 'var(--base-opacity, 1)';

    let keyframesBody = '';
    let initialStyle = '';

    switch (tr.type) {
        case 'crossfade': {
            const startOp = t0 > 0 ? `calc(${targetOp} * ${t0.toFixed(3)})` : '0';
            keyframesBody =
                `0% { opacity: ${startOp};${timingCss} } ` +
                `${pEndStr}% { opacity: ${targetOp}; } ` +
                `100% { opacity: ${targetOp}; }`;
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
            const startOp = t0 > 0 ? `calc(${targetOp} * ${t0.toFixed(3)})` : '0';
            const startBlur = lerp(tr.blurPx, 0, t0).toFixed(2);
            keyframesBody =
                `0% { opacity: ${startOp}; filter: blur(${startBlur}px);${timingCss} } ` +
                `${pEndStr}% { opacity: ${targetOp}; filter: blur(0px); } ` +
                `100% { opacity: ${targetOp}; filter: blur(0px); }`;
            initialStyle = `opacity: ${startOp};`;
            break;
        }
        case 'blend': {
            const startOp = t0 > 0 ? `calc(${targetOp} * ${t0.toFixed(3)})` : '0';
            const pHold = Math.max(0.05, pEnd - 0.01).toFixed(3);
            const finalBlend = tr.useGroupWrapper ? 'normal' : (clip.blend || 'normal');
            keyframesBody =
                `0% { opacity: ${startOp}; mix-blend-mode: ${tr.blendMode};${timingCss} } ` +
                `${pHold}% { opacity: ${targetOp}; mix-blend-mode: ${tr.blendMode}; } ` +
                `${pEndStr}% { opacity: ${targetOp}; mix-blend-mode: ${finalBlend}; } ` +
                `100% { opacity: ${targetOp}; mix-blend-mode: ${finalBlend}; }`;
            initialStyle = `opacity: ${startOp};`;
            break;
        }
        case 'zoom_fade': {
            const startOp = t0 > 0 ? `calc(${targetOp} * ${t0.toFixed(3)})` : '0';
            const startScale = lerp(tr.scaleFrom, 1, t0).toFixed(4);
            keyframesBody =
                `0% { opacity: ${startOp}; scale: ${startScale};${timingCss} } ` +
                `${pEndStr}% { opacity: ${targetOp}; scale: 1; } ` +
                `100% { opacity: ${targetOp}; scale: 1; }`;
            initialStyle = `opacity: ${startOp};`;
            break;
        }
        default:
            return null;
    }

    return {
        name,
        css: `@keyframes ${name} { ${keyframesBody} }`,
        initialStyle,
        useGroupWrapper: Boolean(tr.useGroupWrapper)
    };
}

/**
 * Генерирует CSS @keyframes для плавного ВЫХОДА уходящего кадра A (`tr_out_*`),
 * когда входящий кадр B (или сам A) имеет альфа-канал (прозрачный PNG/WebM).
 * Устраняет резкое «исчезновение щелчком» старого прозрачного объекта в конце стыка.
 */
export function buildTransitionOutKeyframe(clip, renderDur) {
    const tr = clip?.transitionOutMeta;
    if (!tr || !tr.fadeOutA || !renderDur || renderDur <= 0.01) return null;

    const safeId = String(clip.id || 'clip').replace(/[^a-zA-Z0-9_-]/g, '_');
    const name = `tr_out_${safeId}`;
    const pStart = Math.max(0.1, Math.min(99.9, ((renderDur - tr.duration) / renderDur) * 100));
    const pStartStr = pStart.toFixed(3);
    const endP = tr.endProgress !== undefined ? tr.endProgress : 1;
    const timingCss = tr.easing && tr.easing !== 'linear'
        ? ` animation-timing-function: ${tr.easing};`
        : '';
    const baseOp = tr.useGroupWrapper ? '1' : 'var(--base-opacity, 1)';

    let keyframesBody = '';

    if (tr.type === 'wipe' && tr.direction !== 'circle') {
        // Встречная шторка: стирает A ровно по той же линии, по которой открывается B!
        const endPct = (100 * endP).toFixed(2);
        let startClip = 'inset(0 0 0 0%)';
        let endClip = `inset(0 0 0 ${endPct}%)`;
        if (tr.direction === 'right') {
            startClip = 'inset(0 0% 0 0)';
            endClip = `inset(0 ${endPct}% 0 0)`;
        } else if (tr.direction === 'up') {
            startClip = 'inset(0 0 0% 0)';
            endClip = `inset(0 0 ${endPct}% 0)`;
        } else if (tr.direction === 'down') {
            startClip = 'inset(0% 0 0 0)';
            endClip = `inset(${endPct}% 0 0 0)`;
        }
        keyframesBody =
            `0% { clip-path: ${startClip}; } ` +
            `${pStartStr}% { clip-path: ${startClip};${timingCss} } ` +
            `100% { clip-path: ${endClip}; }`;
    } else {
        const endOp = endP < 1 ? `calc(${baseOp} * ${(1 - endP).toFixed(3)})` : '0';
        keyframesBody =
            `0% { opacity: ${baseOp}; } ` +
            `${pStartStr}% { opacity: ${baseOp};${timingCss} } ` +
            `100% { opacity: ${endOp}; }`;
    }

    return {
        name,
        css: `@keyframes ${name} { ${keyframesBody} }`,
        useGroupWrapper: Boolean(tr.useGroupWrapper)
    };
}
