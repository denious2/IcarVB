/**
 * Файл: core/utils/resolver/pass_free_vfx.js
 * Версия: 1.0.2 (Strict Class Free-running VFX + Debug Inspector)
 * Описание: ПАС 5. Обрабатывает независимые оверлеи (freeOverlays), 
 * которые играют по абсолютным таймкодам, игнорируя границы секций и allowedLayers.
 */

import path from 'path';
import { logDebugReport } from './debug_inspector.js';
import { motionForFile } from './motion_for_file.js';

export function buildFreeVfxPass(ctx) {
    const { directorOverrides, totalDuration, testMode, mediaManifest, initializedVfxPools, config } = ctx;
    const vfxTimeline = [];
    let vfxCounter = 0;

    const freeOverlays = directorOverrides?.freeOverlays || [];
    if (!freeOverlays || freeOverlays.length === 0) return vfxTimeline;

    const isTest = testMode && testMode.enabled;
    const testStart = testMode?.start || 0;
    const testEnd = testStart + totalDuration;
    const isDebugEnabled = config?.debugMode?.enabled && config?.debugMode?.logPasses;

    for (const overlay of freeOverlays) {
        // Ищем целевой пул
        const targetEffectName = overlay.pool || overlay.name;
        if (!targetEffectName) continue;

        let targetPool = null;
        let targetPoolName = "";

        for (const [pName, pObj] of Object.entries(initializedVfxPools || {})) {
            if (pName.toLowerCase().includes(targetEffectName.toLowerCase())) {
                targetPool = pObj;
                targetPoolName = pName;
                break;
            }
        }

        if (!targetPool || !targetPool.files || targetPool.files.length === 0) {
            if (isDebugEnabled) logDebugReport("FreeVFX", "N/A", ["ANY"], targetEffectName, "N/A", "WARNING", "Пул пуст или не найден");
            continue;
        }

        // Расчет абсолютного времени (поддержка absStart и алиаса start)
        const rawStart = overlay.absStart !== undefined ? overlay.absStart : overlay.start;
        const absStart = rawStart !== undefined ? parseFloat(rawStart) : 0;
        if (absStart >= totalDuration) continue;

        const candidateFile = targetPool.files[targetPool.currentIndex % targetPool.files.length];
        const rawMediaDur = Number(candidateFile?.realDuration);
        const safeMediaDur = (Number.isFinite(rawMediaDur) && rawMediaDur > 0.1)
            ? Math.max(0.1, rawMediaDur - 0.05)
            : null;

        // Проверка по строгому классу atmosphere для дефолтного лупа
        const isAtmosphere = targetPool.class === 'atmosphere';
        const defaultLoop = isAtmosphere || targetPool.loop === true;
        const isLoop = overlay.loop !== undefined ? overlay.loop : defaultLoop;

        // Длительность: если не задана или "auto" — берём полную длину видеофайла (без зависания в конце)
        const isAutoDur = overlay.duration === 'auto' || (overlay.duration === undefined && overlay.absEnd === undefined);
        let effectDur;
        if (isAutoDur) {
            effectDur = safeMediaDur !== null ? safeMediaDur : 10.0;
        } else if (overlay.duration !== undefined) {
            effectDur = parseFloat(overlay.duration);
        } else {
            effectDur = parseFloat(overlay.absEnd) - absStart;
        }

        if (!Number.isFinite(effectDur) || effectDur <= 0) continue;

        // Для разовых видео-оверлеев (loop: false) ограничиваем слот реальной длиной файла,
        // чтобы в конце не возникало зависания на последнем стоп-кадре.
        if (!isLoop && safeMediaDur !== null && effectDur > safeMediaDur) {
            effectDur = safeMediaDur;
        }

        // Ограничиваем концом клипа
        effectDur = Math.min(effectDur, totalDuration - absStart);
        if (effectDur <= 0) continue;

        if (!(isTest && (absStart + effectDur <= testStart || absStart >= testEnd))) {
            const vfxFileObj = candidateFile;
            targetPool.currentIndex++;
            
            const safeVfxPath = vfxFileObj.path || vfxFileObj.file || "";
            const safeVfxFileName = path.basename(safeVfxPath);

            let smartBlend = overlay.blend || overlay.blendMode || targetPool.blend || 'screen';
            if (mediaManifest?.sfx && (!overlay.blend && !overlay.blendMode)) {
                const manifestEntry = mediaManifest.sfx.find(s => s.file === safeVfxFileName);
                if (manifestEntry?.recommendedBlendMode) smartBlend = manifestEntry.recommendedBlendMode;
            }

            const rawZ = overlay.z !== undefined ? overlay.z : overlay.layerIndex;
            const finalZ = typeof rawZ === 'string' ? parseInt(rawZ, 10) : (rawZ !== undefined ? rawZ : 99);

            const timeRangeStr = `${absStart.toFixed(1)}s - ${(absStart + effectDur).toFixed(1)}s`;
            if (isDebugEnabled) logDebugReport("FreeVFX", timeRangeStr, ["ANY"], targetPoolName, finalZ, "ACTIVE", "Свободный оверлей запущен");

            const resolvedAnimIn = overlay.animIn !== undefined ? overlay.animIn
                : (targetPool.animIn !== undefined ? targetPool.animIn : "fade_in_base");
            // Если animIn сам управляет входом и выходом (*_in_out, напр. blend_in_out / pop_in_out),
            // не подставляем дефолтный hard_cut — иначе он перебивает opacity и ломает плавный fade-out.
            const hasBuiltInOut = /_in_out$/i.test(String(resolvedAnimIn || ""));
            const resolvedAnimOut = overlay.animOut !== undefined ? overlay.animOut
                : (targetPool.animOut !== undefined ? targetPool.animOut : (hasBuiltInOut ? "" : "hard_cut"));

            vfxCounter++;
            vfxTimeline.push({
                id: `${targetPoolName}_free_${vfxCounter}`,
                poolName: targetPoolName,
                path: safeVfxPath,
                z: finalZ,
                blend: smartBlend,
                blendScope: overlay.blendScope || targetPool.blendScope || null,
                opacity: overlay.opacity !== undefined ? overlay.opacity : (targetPool.opacity !== undefined ? targetPool.opacity : 0.5),
                start: absStart,
                duration: effectDur,
                animIn: resolvedAnimIn,
                animOut: resolvedAnimOut,
                style: overlay.style !== undefined ? overlay.style : (targetPool.style || ''),
                transitionIn: overlay.transitionIn || targetPool.transitionIn || null,
                transitionOut: overlay.transitionOut || targetPool.transitionOut || null,
                fadeIn: overlay.fadeIn !== undefined ? overlay.fadeIn : targetPool.fadeIn,
                fadeOut: overlay.fadeOut !== undefined ? overlay.fadeOut : targetPool.fadeOut,
                motion: overlay.motion || motionForFile(targetPool, safeVfxPath, "none"),
                mediaStartOffsetRatio: null,
                poolLoop: isLoop
            });
        }
    }

    return vfxTimeline;
}