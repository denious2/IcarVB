/**
 * Файл: core/utils/resolver/pass_narrative.js
 * Версия: 5.1.0 (Titanium Magnet & Debug Inspector)
 * ИСПРАВЛЕНИЯ: Внедрена диагностика для прозрачности сборки.
 */

import path from 'path';
import fs from 'fs';
import { calculateMagnetDuration } from '../images/rhythm_magnet.js';
import { logDebugReport } from './debug_inspector.js';

export function buildNarrativePass(ctx) {
    const { structure, sectionRulesMap, limits, totalDuration, testMode, beats, subtitleStarts, directorOverrides, narrativePools, config, director } = ctx;
    // Какие эффекты запрещены конкретным кадрам: { "file.mp4": ["shake"] }
    const fxExclude = director?.fxExclude || {};
    const narrativeTimeline = [];
    const frameLog = [];
    let currentTime = 0;

    const isDebugEnabled = config?.debugMode?.enabled && config?.debugMode?.logPasses;

    if (!structure || structure.length === 0) return narrativeTimeline;

    const safeLimits = {
        MAX_IMG_DURATION: limits?.MAX_IMG_DURATION || 6.0,
        MAX_VIDEO_DURATION: limits?.MAX_VIDEO_DURATION || limits?.MAX_IMG_DURATION || 6.0,
        MIN_IMG_DURATION: limits?.MIN_IMG_DURATION || 2.5
    };

    while (currentTime < totalDuration) {
        let absStart = currentTime;
        const EPSILON = 0.01;

        let currentBlock = structure[0];
        let currentBlockEnd = totalDuration;

        let currentBlockIdx = 0;
        for (let i = 0; i < structure.length; i++) {
            if (absStart + EPSILON >= structure[i].time) {
                currentBlockIdx = i;
                currentBlock = structure[i];
                currentBlockEnd = (i < structure.length - 1) ? structure[i + 1].time : totalDuration;
            }
        }

        const rules = sectionRulesMap[currentBlock.type] || {};
        if (rules.blackout) { 
            currentTime += safeLimits.MAX_IMG_DURATION; 
            continue; 
        }

        const allowedLayers = rules.allowedLayers || [];
        const timeRangeStr = `${absStart.toFixed(1)}s`;
        
        let activeNarPoolName = null;
        let activeNarPool = null;
        let activePoolZ = 20;

        for (const [pName, pData] of Object.entries(narrativePools || {})) {
            if (pData.currentIndex === undefined) pData.currentIndex = 0;
            
            const rawZ = pData.z !== undefined ? pData.z : pData.layerIndex;
            const poolZ = typeof rawZ === 'string' ? parseInt(rawZ, 10) : (rawZ !== undefined ? rawZ : 20);
            
            if (allowedLayers.includes(poolZ)) {
                activeNarPoolName = pName;
                activeNarPool = pData;
                activePoolZ = poolZ; 
                break;
            }
        }

        if (!activeNarPool || !activeNarPool.files || activeNarPool.files.length === 0) {
            if (isDebugEnabled && activeNarPoolName) logDebugReport(currentBlock.type, timeRangeStr, allowedLayers, activeNarPoolName, activePoolZ, "WARNING", "Пул сюжетов пуст");
            currentTime += safeLimits.MAX_IMG_DURATION;
            continue;
        }

        // Режим continuous: единый длинный видеоклип идёт непрерывно поверх всех смежных секций,
        // где разрешён этот пул (секции songStructure при этом продолжают управлять цветокором,
        // субтитрами, оверлеями и HUD без сброса видео в 0:00 на стыках).
        if (activeNarPool.continuous === true) {
            for (let j = currentBlockIdx + 1; j < structure.length; j++) {
                const nextRules = sectionRulesMap[structure[j].type] || {};
                const nextAllowed = nextRules.allowedLayers || [];
                if (nextRules.blackout || !nextAllowed.includes(activePoolZ)) break;
                currentBlockEnd = (j < structure.length - 1) ? structure[j + 1].time : totalDuration;
            }
        }

        const imageIndex = activeNarPool.currentIndex;
        const fileObj = activeNarPool.files[imageIndex % activeNarPool.files.length] || "";
        
        const safeFilePath = typeof fileObj === 'string' ? fileObj : (fileObj.path || fileObj.file || "");
        if (!safeFilePath) {
            currentTime += safeLimits.MAX_IMG_DURATION;
            activeNarPool.currentIndex++;
            continue;
        }

        const baseFileName = path.basename(safeFilePath);
        const baseFileNameNoExt = path.basename(safeFilePath, path.extname(safeFilePath));

        if (isDebugEnabled) logDebugReport(currentBlock.type, timeRangeStr, allowedLayers, activeNarPoolName, activePoolZ, "ACTIVE", `Файл: ${baseFileName}`);

        let fileOverride = null;
        if (directorOverrides && directorOverrides.files) {
            const overrideKey = Object.keys(directorOverrides.files).find(k => {
                const kLower = k.toLowerCase();
                return kLower === baseFileName.toLowerCase() || kLower === baseFileNameNoExt.toLowerCase();
            });
            if (overrideKey) fileOverride = directorOverrides.files[overrideKey];
        }

        const mediaOverride = (fileOverride && fileOverride.media) ? fileOverride.media : {};

        // Переход на стыке: список файлов задаётся в пуле (cutOn). Старое имя flashOutOn
        // читается как запасное, чтобы конфиги прошлых клипов не падали.
        const cutOnList = activeNarPool.cutOn || activeNarPool.flashOutOn || [];
        const cutOn = cutOnList.some(n => {
            const k = String(n).toLowerCase();
            return k === baseFileName.toLowerCase() || k === baseFileNameNoExt.toLowerCase();
        });
        
        let slotDuration = safeLimits.MAX_IMG_DURATION;
        if (activeNarPool.continuous === true) {
            slotDuration = Math.max(0.1, currentBlockEnd - absStart);
        } else {
            try {
                slotDuration = calculateMagnetDuration({
                    absStart, 
                    currentBlockEnd, 
                    MAX_IMG_DURATION: safeLimits.MAX_IMG_DURATION, 
                    MAX_VIDEO_DURATION: safeLimits.MAX_VIDEO_DURATION,
                    MIN_IMG_DURATION: safeLimits.MIN_IMG_DURATION, 
                    subtitleStarts: subtitleStarts || [], 
                    beats: beats || [], 
                    fileObj, 
                    fileOverride: { media: mediaOverride }
                });
            } catch (e) {
                console.warn(`⚠️ Ошибка в магнитах для '${baseFileName}': ${e.message}. Используем дефолтную длительность.`);
                slotDuration = safeLimits.MAX_IMG_DURATION;
            }
        }

        if (!slotDuration || isNaN(slotDuration) || slotDuration <= 0) {
            slotDuration = safeLimits.MIN_IMG_DURATION;
        }

        // ДЛИНА СЛОТА ОГРАНИЧЕНА РЕАЛЬНОЙ ДЛИНОЙ ФАЙЛА.
        // У видео есть конец: если слот длиннее клипа, кадр замрёт на последнем
        // кадре. Статичная картинка запаса не имеет вовсе, но её можно тянуть.
        const mediaDuration = Number(fileObj?.realDuration) || Number(fileObj?.duration) || 0;
        const isVideoFile = /\.(mp4|mov|webm|m4v)$/i.test(safeFilePath);
        const mediaLimit = (isVideoFile && mediaDuration > 0) ? Math.max(0.1, mediaDuration - 0.05) : Infinity;
        if (Number.isFinite(mediaLimit) && slotDuration > mediaLimit) slotDuration = mediaLimit;

        // ХВОСТ СЕКЦИИ: следующему кадру либо ничего, либо не меньше минимума.
        // Ограничение длиной файла применяется ВНУТРИ, иначе подрезка под файл
        // снова оставляла огрызок (было: слот 5.86 при остатке 6.65 → хвост 0.79).
        const minDur = Number(safeLimits.MIN_IMG_DURATION) || 0;
        let rem = currentBlockEnd - absStart;
        // Явный оверрайд длительности — решение режиссёра: ни заимствование времени
        // у предыдущего кадра, ни подрезка хвоста к нему не применяются.
        const hasExplicitDuration = Number(mediaOverride?.duration) > 0 || activeNarPool.continuous === true;

        // Если остаток физически не делится на два кадра (файл короче остатка,
        // а огрызок меньше минимума) — время даёт предыдущий кадр, а не хвост.
        if (!hasExplicitDuration && rem > minDur && Number.isFinite(mediaLimit)) {
            const leftover = rem - mediaLimit; // сколько останется, если кадр возьмёт максимум файла
            if (leftover > 0 && leftover < minDur) {
                const prev = narrativeTimeline[narrativeTimeline.length - 1];
                const need = Math.max(0, (mediaLimit + minDur) - rem);
                if (prev && need > 0 && prev.duration - need >= minDur) {
                    prev.duration -= need;
                    currentTime -= need;
                    absStart -= need;
                    rem += need;
                }
            }
        }

        if (rem > 0 && minDur > 0) {
            const fits = (v) => v <= mediaLimit + 1e-6;
            let target = Math.min(slotDuration, mediaLimit);

            // Явный оверрайд длительности — это решение режиссёра, а не подгонка:
            // хвостовое правило не имеет права его укорачивать. Кадр забирает
            // остаток секции целиком, иначе появляется повтор предыдущего кадра.
            if (hasExplicitDuration) {
                // Заданную длину берём как есть, если она влезает в остаток;
                // если не влезает — забираем остаток целиком, без повтора.
                target = (slotDuration <= rem + 1e-6)
                    ? Math.min(slotDuration, mediaLimit)
                    : Math.min(rem, mediaLimit);
            } else if (rem <= minDur * 2) {
                // Остаток мал: забираем его целиком, если файл позволяет.
                target = Math.min(rem, mediaLimit);
            } else if (rem - target < minDur) {
                // Иначе оставляем следующему ровно минимум — если это возможно.
                const shrink = rem - minDur;
                target = (shrink >= minDur && fits(shrink)) ? shrink : Math.min(rem, mediaLimit);
            }

            // Финальная страховка: если после слота всё равно остался огрызок,
            // растягиваем слот на весь остаток (в пределах длины файла).
            // Для явного оверрайда она вредна: растянутый кадр съедает время
            // у следующего и оставляет ему 0.08 с вместо минимума.
            const left = rem - target;
            if (!hasExplicitDuration && left > 0.01 && left < minDur) {
                const fill = Math.min(rem, mediaLimit);
                if (fill >= minDur) target = fill;
            }

            slotDuration = target;
        }

        // Диагностика кадра: остаток секции, минимум, лимит файла и итоговый слот.
        // Пишем в файл, а не только в консоль: console.log не попадает в debug_log.txt,
        // поэтому проверять монтаж по длинам было нечем.
        frameLog.push(
            `[КАДР] ${baseFileName} | секция до ${currentBlockEnd.toFixed(2)}s | ` +
            `остаток ${rem.toFixed(2)}s | мин ${minDur} | файл ${Number.isFinite(mediaLimit) ? mediaLimit.toFixed(2) + 's' : '∞'} | ` +
            `слот ${slotDuration.toFixed(2)}s`
        );

        // Если материал короче нужного — честно говорим об этом в лог.
        const absEnd = Math.min(currentTime + slotDuration, totalDuration);
        const actualDuration = absEnd - absStart;
        if (actualDuration <= 0) break;

        // Короткий кадр из-за длины файла: движок не может растянуть видео.
        // Говорим прямо, какой файл виноват и сколько он живёт.
        if (isVideoFile && mediaLimit < Infinity && actualDuration < minDur - 0.01 && actualDuration > 0) {
            console.log(`⚠️ Короткий кадр: «${baseFileName}» живёт ${mediaDuration.toFixed(2)}s, ` +
                `а минимум ${minDur.toFixed(2)}s. Либо заменить файл длиннее, либо снизить minImageDuration.`);
        }

        const isTest = testMode && testMode.enabled;
        const testStart = testMode?.start || 0;
        const testEnd = testStart + totalDuration;
        
        if (!(isTest && (absEnd <= testStart || absStart >= testEnd))) {
            const allowedMoves = activeNarPool.motion || activeNarPool.allowedMovements || ["none"];
            const localShift = parseInt(mediaOverride.movementShift, 10) || 0;
            
            const movesLen = allowedMoves.length;
            const moveIndex = ((imageIndex + localShift) % movesLen + movesLen) % movesLen;
            const baseMove = mediaOverride.motion || mediaOverride.movement || allowedMoves[moveIndex];

            narrativeTimeline.push({
                id: `${activeNarPoolName}_${imageIndex}`,
                poolName: activeNarPoolName,
                path: safeFilePath,
                baseFileName: baseFileName,
                z: activePoolZ,
                blend: activeNarPool.blend || activeNarPool.blendMode || 'normal',
                opacity: activeNarPool.opacity !== undefined ? activeNarPool.opacity : (activeNarPool.baseOpacity !== undefined ? activeNarPool.baseOpacity : 1.0),
                start: absStart,
                duration: actualDuration,
                animIn: mediaOverride.animIn || mediaOverride.entrance || activeNarPool.animIn || activeNarPool.defaultAppearance || "soft_fade",
                animOut: mediaOverride.animOut || mediaOverride.exit || activeNarPool.animOut || activeNarPool.defaultExit || null,
                // Длительность наложения с предыдущим кадром (crossfade), если задана.
                overlap: Number(mediaOverride.overlap) > 0 ? Number(mediaOverride.overlap) : null,
                // Унифицированные переходы на стыках (transitions.md / T3): на клипе или внутри media.
                transitionIn: fileOverride?.transitionIn || mediaOverride.transitionIn || null,
                transitionOut: fileOverride?.transitionOut || mediaOverride.transitionOut || null,
                // Классы реакций: кадр получает их, если эффект не запрещён в fxExclude.
                shakeClass: (fxExclude[baseFileName] || []).includes('shake') ? '' : 'fx-shake',
                accentShakeClass: (fxExclude[baseFileName] || []).includes('accentShake') ? '' : 'fx-accent-shake',
                motion: baseMove,
                isFirst: absStart === 0,
                isVideo: safeFilePath.toLowerCase().endsWith('.mp4'),
                cutOn,
                fileObj: typeof fileObj === 'string' ? { path: fileObj } : fileObj,
                rawOverride: fileOverride || null,
                allowedLayers: allowedLayers || []
            });
        }

        currentTime += actualDuration;
        activeNarPool.currentIndex++;
    }
    
    // Пишем отчёт по кадрам в файл клипа: tools/логи читают именно его.
    try {
        const outPath = path.join(process.cwd(), 'compositions', 'frames_log.txt');
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, frameLog.join('\n') + '\n', 'utf8');
    } catch { /* отчёт не критичен для рендера */ }

    return narrativeTimeline;
}