/**
 * Файл: core/build/images.js
 * Версия: 3.2.0 (Semantic Roles + Data-Driven Pool SVG Filters)
 * Описание: Оркестратор таймлайна нарративных сцен (сюжетных видео и фото).
 * Поддерживает подключение SVG-фильтров из library.json на уровне пулов.
 */

import path from 'path';
import fs from 'fs';

// Импорт наших модулей
import { createLogger, loadConfigs, loadBeats, loadSubtitlesStarts } from '../config_loader.js';
import { scanPools } from '../utils/images/media_scanner.js';
import { resolveTimeline } from '../utils/timeline_resolver.js';
import { buildLayersStack, generateGroupHTML, generatePersistentParallaxHTML, saveComposition } from '../utils/images/html_generator.js';
import { applyClipTransitions, adjustTransitionForTestCut } from '../utils/images/transitions.js';
import { makeRecord, writeLayerMapPart } from './layer_map.js';
import { getRenderResolution, isTestMode } from '../utils/render_resolution.js';

const rootDir = process.cwd();
const log = createLogger(rootDir);

(async () => {
    try {
        log("=== СТАРТ СБОРКИ НАРРАТИВА (SEMANTIC ROLES) ===");
        
        // 1. Загрузка конфигураций
        const { config, director, library } = loadConfigs(rootDir);
        const beats = loadBeats(rootDir, log);
        
        let subtitleStarts = [];
        try {
            const subPath = config.media?.subtitlesFile;
            if (subPath && subPath.trim() !== '') subtitleStarts = loadSubtitlesStarts(rootDir, log);
        } catch (subErr) {
            log(`ℹ️ Магнит ритма: Файл субтитров не найден. Опираемся только на биты.`);
        }
        
        const isTest = isTestMode(config);
        const totalDuration = isTest ? config.testMode.duration : config.project.totalDuration;
        const testStart = isTest ? config.testMode.start : 0;
        // Размер кадра из общей точки: в тестовом режиме может быть меньше полного.
        const renderRes = getRenderResolution(config);
        
        // 2. Генерация базовых CSS стилей и сбор SVG-фильтров из library.json
        let cssLibrary = "";
        let svgFiltersHTML = "";
        if (library.effectsPool) {
            if (library.effectsPool.movements) {
                for (const [name, keyframes] of Object.entries(library.effectsPool.movements)) cssLibrary += `@keyframes ${name} { ${keyframes} }\n`;
            }
            if (library.effectsPool.appearances) {
                for (const [name, keyframes] of Object.entries(library.effectsPool.appearances)) cssLibrary += `@keyframes ${name} { ${keyframes} }\n`;
            }
            if (library.effectsPool.svgFilters) {
                Object.values(library.effectsPool.svgFilters).forEach(svg => svgFiltersHTML += `${svg}\n`);
            }
        }

        const styleBlock = `
            <style>
                body { margin: 0; background: transparent; overflow: hidden; }
                #root { position: absolute; width: 100vw; height: 100vh; pointer-events: none; }
                .anim-wrapper { position: absolute; width: 100%; height: 100%; pointer-events: none; transform-origin: center; }
                @keyframes wrapper_fade_in { 0% { opacity: 0.2; } 100% { opacity: 1; } }
                .image-layer { position: absolute; top: 0; left: 0; width: 100vw; height: 100vh; background-size: cover; background-position: var(--bg-position, center); transform-origin: center center; }
                /* object-position можно задать для любого кадра через layerStyle:
                   "layerStyle": { "файл.mp4": "--object-position: 30% 50%;" }
                   Это лечит обрезку горизонтального видео, когда действие смещено вбок. */
                .video-layer { position: absolute; top: 0; left: 0; width: 100vw; height: 100vh; object-fit: cover; object-position: var(--object-position, 50% 50%); transform-origin: center center; }
                ${cssLibrary}
            </style>
        `;

        // 3. Сканирование пулов (асинхронно через ffprobe)
        // Разделяем пулы на нарратив и VFX, опираясь на возвращенные семантические роли
        const allPools = await scanPools(config, director, rootDir, log);
        const narrativePools = {};
        const vfxPools = {};
        
        for (const [pName, pData] of Object.entries(allPools)) {
            if (pData.role === 'narrative' || pData.class === 'narrative') {
                narrativePools[pName] = pData;
            } else {
                vfxPools[pName] = pData;
            }
        }

        if (Object.keys(narrativePools).length === 0) {
            log(`⚠️ Ни один пул сюжетов не найден. Генерирую пустую сцену.`);
            process.exit(0);
        }

        let mediaManifest = null;
        try { mediaManifest = loadConfigs(rootDir).mediaManifest; } catch(e) {} // Заглушка, если манифеста еще нет

        // 4. ВЫЗОВ ЦЕНТРАЛЬНОГО РЕЗОЛВЕРА (Магия новой архитектуры)
        const { narrativeTimeline } = resolveTimeline({
            config, director, mediaManifest, 
            narrativePools, allVfxPools: vfxPools, 
            beats, subtitleStarts, 
            totalDuration: config.project.totalDuration, testMode: config.testMode
        });

        // 5. Рендеринг HTML из плоского таймлайна
        let imagesHTML = "";
        // Наложение при плавном входе кадра. 0.25 — значение по умолчанию;
        // клип задаёт своё для конкретного кадра в directorOverrides.files[...].media.overlap.
        const OVERLAP = 0.25;

        // Файлы, которые не должны попадать в стек сцены: они рендерятся отдельным
        // хостом выше субтитров (frontOverlays) либо отключены режиссёром (layerStackExclude).
        const stackExcludedPaths = [
            ...(director.frontOverlays || []).map(o => o && o.file),
            ...(director.layerStackExclude || [])
        ].filter(Boolean);

        // Сюда собираются слои, которым место выше субтитров (камень, рамка).
        // Они привязаны к окну показа конкретного клипа, поэтому у каждого кадра свой комплект.
        const frontFromScenes = [];
        const cutPoints = [];
        let frameHudIndex = 0;
        const layerRecords = [];

        // Секция для отчёта: та, что действует на момент старта клипа
        const structureSorted = (director.songStructure || config.songStructure || []).slice().sort((a, b) => a.time - b.time);
        const sectionIdAt = (t) => {
            let id = '';
            for (const s of structureSorted) if (t + 0.001 >= s.time) id = s.type;
            return id;
        };

        const recordLayer = (clip, layerPath, zone, z, blend, motion, motionCycle, transformOrigin, className, animIn) => {
            const isBase = layerPath === clip.path;
            const match = path.basename(layerPath).match(/prlx-b(-?\d+)/i);
            const depth = match ? parseInt(match[1], 10) : 0;
            const role = isBase ? 'base' : (match ? `b${match[1]}` : path.basename(layerPath, path.extname(layerPath)));
            const baseId = path.basename(clip.path, path.extname(clip.path));
            layerRecords.push(makeRecord({
                // Один и тот же файл может стоять в монтаже несколько раз, поэтому
                // к id добавляется время появления: иначе линтер видит дубль.
                id: `${baseId}.${role}@${Number(clip.start).toFixed(2)}`,
                kind: isBase ? 'scene' : 'parallax',
                file: layerPath,
                zone,
                z,
                depth,
                start: clip.start,
                end: clip.start + clip.duration,
                blend: blend || 'normal',
                opacity: clip.opacity,
                motion: motion || 'none',
                motionCycle: motionCycle || 0,
                origin: transformOrigin || '',
                animIn: animIn || clip.transitionInMeta?.type || '',
                transitionDuration: clip.transitionInMeta?.duration || 0,
                className: className || '',
                sectionId: clip.sectionId || sectionIdAt(clip.start),
                pool: clip.poolName,
                layerClass: (narrativePools[clip.poolName] || {}).class || 'narrative'
            }));
        };
        
        // Предварительный проход: собираем стеки всех клипов по АБСОЛЮТНЫМ таймкодам
        // и склеиваем смежные `layerPersistent`-слои поверх секций/пулов в единые непрерывные окна.
        const preparedClips = [];
        const persistentSegments = [];
        const openPersistBySig = new Map();
        let collapsedPersistCount = 0;

        for (const clip of narrativeTimeline) {
            const absStart = clip.start;
            const absEnd = clip.start + clip.duration;
            const stack = buildLayersStack(clip.fileObj, clip.path, narrativePools[clip.poolName], clip.isVideo, rootDir, stackExcludedPaths, director.layers || {}, director);
            const frontPaths = new Set((stack.front || []).map((f) => f.path));

            let hasPersistentBg = false;
            const regularLayers = [];
            for (const l of stack.layers) {
                if (l.persistent && l.id !== 'fg' && !frontPaths.has(l.path)) {
                    hasPersistentBg = true;
                    collapsedPersistCount++;
                    const sig = [
                        path.basename(l.path).toLowerCase(),
                        l.zIndex,
                        l.blend || clip.blend || 'normal',
                        l.motion || 'none',
                        l.motionCycle || 0,
                        l.motionSeconds || 0,
                        l.opacity !== null && l.opacity !== undefined ? l.opacity : '',
                        l.loop ? 1 : 0,
                        l.styleCss || '',
                        l.filter || '',
                        l.transformOrigin || '',
                        l.camFactor !== null && l.camFactor !== undefined ? l.camFactor : '',
                        clip.shakeClass || '',
                        clip.accentShakeClass || ''
                    ].join('|');

                    const prev = openPersistBySig.get(sig);
                    if (prev && Math.abs(absStart - prev.absEnd) <= 0.08) {
                        prev.absEnd = Math.max(prev.absEnd, absEnd);
                    } else {
                        const seg = {
                            sig,
                            layer: l,
                            absStart,
                            absEnd,
                            zBase: (clip.z || 20) * 1000,
                            poolName: clip.poolName,
                            sectionId: sectionIdAt(absStart),
                            clipId: path.basename(clip.path, path.extname(clip.path)),
                            opacity: clip.opacity,
                            blend: clip.blend,
                            shakeClass: clip.shakeClass || '',
                            accentShakeClass: clip.accentShakeClass || ''
                        };
                        persistentSegments.push(seg);
                        openPersistBySig.set(sig, seg);
                    }
                } else {
                    regularLayers.push(l);
                }
            }

            stack.layers = regularLayers;
            preparedClips.push({ clip, stack, absStart, absEnd, frontPaths, hasPersistentBg });
        }

        // Реальные переходы на стыках (T3: crossfade / wipe / blur / blend / zoom_fade).
        // Расширяют окна перекрытия A и B строго от точки стыка T ДО сдвига testMode
        // и синхронизируют границы `persistentSegments`, если сквозной слой заканчивается на стыке.
        const transitionsApplied = applyClipTransitions(preparedClips, {
            persistentSegments,
            narrativePools,
            structureSorted,
            totalDuration: config.project.totalDuration,
            log
        });
        if (transitionsApplied > 0) {
            log(`🔀 Реальных переходов на стыках применено: ${transitionsApplied}`);
        }
        const transitionKeyframes = [];

        // Рендерим сквозные параллакс-слои (с учётом тестового окна)
        let persistRendered = 0;
        persistentSegments.forEach((seg, idx) => {
            let start = seg.absStart;
            let duration = seg.absEnd - seg.absStart;
            if (isTest) {
                if (seg.absEnd <= testStart || seg.absStart >= testStart + totalDuration) return;
                start = Math.max(0, seg.absStart - testStart);
                duration = Math.min(totalDuration, seg.absEnd - testStart) - start;
            }
            if (duration <= 0.001) return;

            imagesHTML += generatePersistentParallaxHTML({ ...seg, start, duration, index: idx });
            persistRendered++;

            const match = path.basename(seg.layer.path).match(/prlx-b(-?\d+)/i);
            const depth = match ? parseInt(match[1], 10) : 0;
            const role = match ? `b${match[1]}` : path.basename(seg.layer.path, path.extname(seg.layer.path));
            layerRecords.push(makeRecord({
                id: `persist.${role}@${Number(start).toFixed(2)}`,
                kind: 'parallax',
                file: seg.layer.path,
                zone: 'images',
                z: seg.layer.zIndex,
                depth,
                start,
                end: start + duration,
                blend: seg.layer.blend || seg.blend || 'normal',
                opacity: seg.layer.opacity !== null && seg.layer.opacity !== undefined ? seg.layer.opacity : seg.opacity,
                motion: seg.layer.motion || 'none',
                motionCycle: seg.layer.motionCycle || 0,
                origin: seg.layer.transformOrigin || '',
                animIn: '',
                className: '',
                sectionId: seg.sectionId,
                pool: seg.poolName,
                layerClass: (narrativePools[seg.poolName] || {}).class || 'narrative'
            }));
        });
        if (persistRendered > 0) {
            log(`🌊 Сквозных параллакс-слоёв (layerPersistent): ${persistRendered} (схлопнуто ${collapsedPersistCount} копий)`);
        }

        for (const { clip, stack, absStart: absStartOfClip, frontPaths } of preparedClips) {
            // Защита тестового режима: клипы вне окна теста отбрасываем,
            // остальные смещаем к нулю (как это уже делает visuals.js).
            // Секцию берём по АБСОЛЮТНОМУ времени: в тестовом окне со start > 0
            // clip.start после сдвига становится относительным, и sectionIdAt
            // давал бы не ту часть песни (окно 25–31 целиком попадало в intro).
            if (isTest) {
                const clipAbsStart = clip.start;
                const clipAbsEnd = clip.start + clip.duration;
                if (clipAbsEnd <= testStart || clipAbsStart >= testStart + totalDuration) continue;
                clip.start = Math.max(0, clipAbsStart - testStart);
                clip.duration = Math.min(totalDuration, clipAbsEnd - testStart) - clip.start;
                const cutFront = Math.max(0, testStart - clipAbsStart);
                const cutBack = Math.max(0, clipAbsEnd - (testStart + totalDuration));
                if (cutFront > 0) {
                    clip.mediaStartOffsetSeconds = (Number(clip.mediaStartOffsetSeconds) || 0) + cutFront;
                }
                if (cutFront > 0 || cutBack > 0) {
                    adjustTransitionForTestCut(clip, cutFront, cutBack);
                }
            }
            clip.sectionId = sectionIdAt(absStartOfClip);
            
            const poolCfg = director.assetPools?.[clip.poolName] || narrativePools[clip.poolName];
            let poolSvgFilter = poolCfg?.svgFilter || "";
            if (poolSvgFilter && !svgFiltersHTML.includes(`id="${poolSvgFilter}"`)) {
                log(`⚠️ SVG-фильтр #${poolSvgFilter} указан в пуле "${clip.poolName}", но не найден в library.json. Пропущен.`);
                poolSvgFilter = "";
            }

            // Карта слоёв: что реально попало в кадр и куда.
            // Фронт-слои лежат в stack.layers и одновременно в stack.front — их пишем
            // только один раз, иначе в отчёте появляется два id на один файл.
            // Якорь для реакторов (layer-depth-*) движок выводит из глубины слоя в имени файла.
            // Секция нужна и записям карты, и атрибутам разметки (data-section).
            // Уже посчитана по абсолютному старту выше (clip.sectionId).
            const clipZBoost = Number(clip.zBoost) || 0;
            for (const l of stack.layers) {
                if (frontPaths.has(l.path)) continue;
                // Движение слоя: сначала своё (по имени файла), иначе общее движение клипа.
                // В отчёт должно попадать именно то, что реально поедет в кадре.
                recordLayer(clip, l.path, 'images', l.zIndex + clipZBoost, l.blend, l.motion || clip.motion, l.motionCycle, l.transformOrigin, '', '');
            }
            for (const f of (stack.front || [])) {
                recordLayer(clip, f.path, 'front', f.z, f.blend, 'none', 0, '',
                    f.depthClass || '', 'hold_visible');
            }

            // Переход на стыке: запоминаем точный конец клипа, помеченного cutOn
            if (clip.cutOn) cutPoints.push(Number((clip.start + clip.duration).toFixed(3)));

            imagesHTML += generateGroupHTML({
                clip, 
                layersToRender: stack.layers, 
                OVERLAP,
                svgFilter: poolSvgFilter,
                totalDuration,
                extraKeyframes: transitionKeyframes
            });

            // ТЕСТ: строка с именем кадра и его таймером. Кадры не пересекаются,
            // поэтому слот один. Тики по 0.1 с: видно и позицию внутри кадра,
            // и общую длину кадра — без JS-часов, только timed-элементы.
            if (isTest && config.testMode.hud !== false) {
                const hudRow = "position: absolute; left: 2%; top: 104px; z-index: 10002; pointer-events: none; font-family: sans-serif; font-size: 18px; letter-spacing: 0.4px; color: #cfcfcf; background: rgba(0, 0, 0, 0.6); padding: 5px 9px; border-radius: 4px;";
                const frameName = path.basename(clip.file || clip.path || "");
                const clipDur = Number(clip.duration) || 0;
                // Шаг 0.5 с: 0.1 с давало ~1250 клипов в документе, и растеризатор
                // начинал показывать соседние окна одновременно (текст наложением).
                const stepSec = 0.5;
                for (let t = 0; t < clipDur; t += stepSec) {
                    const step = Math.min(stepSec, clipDur - t);
                    imagesHTML += `\n<div id="test-hud-frame-${frameHudIndex++}" class="clip" style="${hudRow}" data-start="${(clip.start + t).toFixed(3)}" data-duration="${step.toFixed(3)}">${frameName} <span style="color:#e0e0e0;">· ${t.toFixed(1)} / ${clipDur.toFixed(2)}s</span></div>`;
                }
            }

            // Фронт-слои клипа получают ровно его окно показа (в тестовом режиме clip.start уже сдвинут)
            (stack.front || []).forEach((frontLayer) => {
                frontFromScenes.push({
                    file: frontLayer.path,
                    absStart: clip.start,
                    absEnd: clip.start + clip.duration,
                    z: frontLayer.z,
                    blend: frontLayer.blend || "normal",
                    // Часть трека, в которой живёт этот слой: нужна для data-section
                    sectionId: clip.sectionId || "",
                    // Якорь для реакторов выводится из глубины слоя, а не из таблицы ролей
                    extraClass: frontLayer.depthClass || "",
                    opacity: 1,
                    animIn: "hold_visible",
                    animOut: "",
                    motion: "none",
                    preShifted: true
                });
            });
        }

        // Передаём фронт-слои визуальному пасу через файл: он собирает общий фронт-хост
        const compDirPath = path.join(rootDir, 'compositions');
        if (!fs.existsSync(compDirPath)) fs.mkdirSync(compDirPath, { recursive: true });
        const frontSidecarPath = path.join(compDirPath, 'front_from_scenes.json');
        fs.writeFileSync(frontSidecarPath, JSON.stringify(frontFromScenes, null, 2), 'utf8');
        log(`🪨 Фронт-слои из сцен: ${frontFromScenes.length} (камень/рамка каждого кадра)`);

        // Точки чёрных вспышек на стыках — index.js поставит по ним оверлеи
        const cutPointsPath = path.join(compDirPath, 'cut_points.json');
        fs.writeFileSync(cutPointsPath, JSON.stringify(cutPoints, null, 2), 'utf8');
        if (cutPoints.length) log(`⚫ Переходы на стыках: ${cutPoints.map(t => t.toFixed(2) + 's').join(', ')}`);

        // Окна всех кадров монтажа: по ним оверлеи и реакторы умеют исключать
        // отдельные файлы (не показывать эффект на конкретном кадре).
        const sceneWindowsPath = path.join(compDirPath, 'scene_windows.json');
        const sceneWindows = narrativeTimeline.map(c => ({
            file: path.basename(c.path),
            start: Number(c.start.toFixed(3)),
            end: Number((c.start + c.duration).toFixed(3)),
        }));
        fs.writeFileSync(sceneWindowsPath, JSON.stringify(sceneWindows, null, 2), 'utf8');

        writeLayerMapPart(compDirPath, 'scene', layerRecords, log);

        // 6. Финальное сохранение (подмешиваем сгенерированные @keyframes переходов tr_in_*)
        const finalStyleBlock = transitionKeyframes.length > 0
            ? styleBlock.replace('</style>', `\n                ${transitionKeyframes.join('\n                ')}\n            </style>`)
            : styleBlock;
        saveComposition(path.join(rootDir, 'compositions'), finalStyleBlock, imagesHTML, 'images_scene', renderRes, totalDuration, config, svgFiltersHTML);

        // Чанк для единого визуального хоста (см. flat_host.js): CSS + разметка + SVG.
        // Лежит в compositions/_chunks — это транспорт между пасами, а не композиция.
        const chunksDir = path.join(rootDir, 'compositions', '_chunks');
        if (!fs.existsSync(chunksDir)) fs.mkdirSync(chunksDir, { recursive: true });
        fs.writeFileSync(
            path.join(chunksDir, '_chunk_images.json'),
            JSON.stringify({ css: finalStyleBlock, body: imagesHTML, svg: svgFiltersHTML || '' }),
            'utf8'
        );
        log(`✅ УСПЕХ! Нарратив собран (Semantic Roles). Клипов: ${narrativeTimeline.length}`);

    } catch (e) { 
        console.error("❌ Ошибка:", e.message); 
        process.exit(1); 
    }
})();