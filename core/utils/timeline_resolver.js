/**
 * Файл: core/utils/timeline_resolver.js
 * Версия: 3.5.0 (Strict AllowedLayers Filtering for Persistent Layers)
 * Описание: Центральный координатор сборки таймлайна. Persistent-слои физически фильтруются по allowedLayers секций.
 */

import path from 'path';
import { buildNarrativePass } from './resolver/pass_narrative.js';
import { buildGlobalVfxPass } from './resolver/pass_global_vfx.js';
import { buildLocalVfxPass } from './resolver/pass_local_vfx.js';
import { buildFreeVfxPass } from './resolver/pass_free_vfx.js';
import { motionForFile } from './resolver/motion_for_file.js';

export function resolveTimeline(params) {
    const {
        config = {}, director = {}, mediaManifest = {}, narrativePools = {}, allVfxPools = {},
        beats, subtitleStarts, totalDuration, testMode
    } = params;

    const structure = (director.songStructure || config.songStructure || []).sort((a, b) => a.time - b.time);
    const sectionRulesMap = director.sectionTypeRules || config.sectionTypeRules || {};
    
    const limits = {
        MAX_IMG_DURATION: config.effects?.imageDuration || 6.0,
        MAX_VIDEO_DURATION: config.effects?.videoDuration || (config.effects?.imageDuration || 6.0),
        // Пол длительности слота — из конфига (раньше был зашит как 2.5 и не давал резать чаще)
        MIN_IMG_DURATION: config.effects?.minImageDuration || 2.5
    };

    const initializedVfxPools = {};
    for (const [pName, pObj] of Object.entries(allVfxPools || {})) {
        initializedVfxPools[pName] = { ...pObj, currentIndex: 0 };
        
        if (!initializedVfxPools[pName].files || initializedVfxPools[pName].files.length === 0) {
            if (initializedVfxPools[pName].path) {
                initializedVfxPools[pName].files = [{ path: initializedVfxPools[pName].path, file: path.basename(initializedVfxPools[pName].path) }];
            }
        }
    }

    const context = {
        structure, 
        sectionRulesMap, 
        limits, 
        totalDuration, 
        testMode,
        beats, 
        subtitleStarts, 
        mediaManifest, 
        directorOverrides: director.directorOverrides || {},
        initializedVfxPools,
        narrativePools,
        config: { 
            ...config, 
            debugMode: director.debugMode || config.debugMode 
        },
        director
    };

    const narrativeTimeline = buildNarrativePass(context);
    const globalVfxTimeline = buildGlobalVfxPass(context);
    const localVfxTimeline = buildLocalVfxPass(context, narrativeTimeline);
    const freeVfxTimeline = buildFreeVfxPass(context);

    // ПАС 6: Непрерывные (Persistent) слои с физическим пропуском запрещенных секций
    const persistentTimeline = [];
    for (const [poolName, vfxState] of Object.entries(initializedVfxPools)) {
        if (vfxState.persistent) {
            const rawZ = vfxState.z !== undefined ? vfxState.z : vfxState.layerIndex;
            const poolZ = typeof rawZ === 'string' ? parseInt(rawZ, 10) : (rawZ !== undefined ? rawZ : -1);
            
            const safePath = (vfxState.files && vfxState.files.length > 0) 
                ? (vfxState.files[0].path || vfxState.files[0].file) 
                : (vfxState.path || "");

            // Движение: сначала по имени файла (layerMotion), затем общее для пула.
            const resolvedMotion = motionForFile(vfxState, safePath, "none");

            // Пробегаем по секциям и создаем клипы только там, где слой разрешен
            for (let i = 0; i < structure.length; i++) {
                const currentBlock = structure[i];
                const blockStart = currentBlock.time;
                const blockEnd = (i < structure.length - 1) ? structure[i + 1].time : totalDuration;
                if (blockEnd <= blockStart) continue;

                const rules = sectionRulesMap[currentBlock.type] || {};
                const secAllowedLayers = rules.allowedLayers || [];
                const isVisible = secAllowedLayers.includes(poolZ);
                
                if (isVisible) {
                    // Зацикленный эффект режем на отрезки по длине файла: тогда на каждом
                    // обороте петли срабатывают те же animIn/animOut, что и у обычных слоёв.
                    // Один длинный клип такой возможности не даёт — CSS-анимация одноразовая.
                    const segLen = vfxState.loop === true && Number(vfxState.loopSeconds) > 0
                        ? Number(vfxState.loopSeconds)
                        : (blockEnd - blockStart);
                    for (let segStart = blockStart; segStart < blockEnd - 0.001; segStart += segLen) {
                        const segEnd = Math.min(blockEnd, segStart + segLen);
                        persistentTimeline.push({
                            id: `persistent_${poolName}_sec_${i}_${Math.round(segStart * 1000)}`,
                            poolName: poolName,
                            path: safePath,
                            z: poolZ,
                            blend: vfxState.blend || vfxState.blendMode || 'screen',
                            opacity: vfxState.opacity !== undefined ? vfxState.opacity : 1,
                            start: segStart,
                            duration: segEnd - segStart,
                            motion: resolvedMotion,
                            // Появление/уход: у persistent-слоёв они тоже обязательны,
                            // иначе слой обрывается по времени окна (стык видно).
                            animIn: vfxState.animIn || "fade_in_base",
                            animOut: vfxState.animOut || "section_fade_out",
                            // Длина затухания задаётся на эффекте, а не в движке.
                            fadeSeconds: Number(vfxState.fadeSeconds) > 0 ? Number(vfxState.fadeSeconds) : 0,
                            // Цикл видео задаётся пулом (loop); по умолчанию выключен
                            loop: vfxState.loop === true,
                            loopSeconds: segLen,
                            host: vfxState.host || "",
                            isPersistent: true,
                            visibilityMap: null
                        });
                    }
                }
            }
        }
    }

    // Склейка соседних окон одного persistent-слоя.
    // Без неё слой, разрешённый в двух частях подряд, собирается из двух клипов:
    // на стыке первый гаснет, второй зажигается — и эффект мигает провалом.
    const mergedPersistent = [];
    const byPool = new Map();
    for (const clip of persistentTimeline) {
        if (!byPool.has(clip.poolName)) byPool.set(clip.poolName, []);
        byPool.get(clip.poolName).push(clip);
    }
    for (const [poolName, clips] of byPool) {
        clips.sort((a, b) => a.start - b.start);
        let current = null;
        for (const clip of clips) {
            // Отрезки зацикленных эффектов склеивать нельзя: на каждом из них
            // должен сработать свой уход в прозрачность.
            if (clip.loopSeconds > 0 && clip.loop) {
                if (current) { mergedPersistent.push(current); current = null; }
                mergedPersistent.push(clip);
                continue;
            }
            if (current && Math.abs((current.start + current.duration) - clip.start) < 0.001) {
                current.duration = clip.start + clip.duration - current.start;
            } else {
                if (current) mergedPersistent.push(current);
                current = { ...clip };
            }
        }
        if (current) mergedPersistent.push(current);
    }

    const vfxTimeline = [...mergedPersistent, ...globalVfxTimeline, ...localVfxTimeline, ...freeVfxTimeline];
    return { narrativeTimeline, vfxTimeline };
}