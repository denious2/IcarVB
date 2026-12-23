/**
 * Файл: core/build/visuals.js
 * Версия: 3.2.4 (Semantic Roles Architecture + Audio Reactors Debug Fix)
 * Описание: Оркестратор визуальных эффектов (VFX).
 * ИСПРАВЛЕНИЕ: Прямая передача directorOverrides и audioReactors в mergedConfig.
 */

import path from 'path';
import fs from 'fs';
import { getVideoDurationInSeconds } from 'get-video-duration';
import ffprobe from 'ffprobe-static';

import { createLogger, loadConfigs, loadBeats, loadSubtitlesStarts } from '../config_loader.js';
import { scanPools } from '../utils/images/media_scanner.js';
import { resolveTimeline } from '../utils/timeline_resolver.js';
import { generateVisualGroupHTML, saveComposition } from '../utils/images/html_generator.js';
import { expandVfxLoopCrossfade, applyVfxTransitions, adjustTransitionForTestCut } from '../utils/images/transitions.js';
import { makeRecord, writeLayerMapPart } from './layer_map.js';
import { getRenderResolution, isTestMode } from '../utils/render_resolution.js';
import { SOURCE_Z_BASE } from './flat_host.js';

const rootDir = process.cwd();
const log = createLogger(rootDir);

(async () => {
    try {
        log("=== СТАРТ СБОРКИ ЭФФЕКТОВ (SEMANTIC ROLES) ===");
        
        const { config, director, library, mediaManifest } = loadConfigs(rootDir);
        const beats = loadBeats(rootDir, log);

        // Страховка для инспектора, чтобы флаг дебага 100% долетел в ядро
        if (director.debugMode) {
            config.debugMode = director.debugMode;
        }
        
        let subtitleStarts = [];
        try {
            const subPath = config.media?.subtitlesFile;
            if (subPath && subPath.trim() !== '') subtitleStarts = loadSubtitlesStarts(rootDir, log);
        } catch (e) {}
        
        const isTest = isTestMode(config);
        const totalDuration = isTest ? config.testMode.duration : config.project.totalDuration;
        const testStart = isTest ? config.testMode.start : 0;
        // Размер кадра из общей точки: в тестовом режиме может быть меньше полного.
        const renderRes = getRenderResolution(config);

        let cssLibrary = "";
        if (library.effectsPool) {
            if (library.effectsPool.movements) {
                for (const [name, keyframes] of Object.entries(library.effectsPool.movements)) cssLibrary += `@keyframes ${name} { ${keyframes} }\n`;
            }
            if (library.effectsPool.appearances) {
                for (const [name, keyframes] of Object.entries(library.effectsPool.appearances)) cssLibrary += `@keyframes ${name} { ${keyframes} }\n`;
            }
        }

        const styleBlock = `
            <style>
                body { margin: 0; background: transparent; overflow: hidden; }
                #root { position: absolute; width: 100vw; height: 100vh; pointer-events: none; }
                .anim-wrapper { position: absolute; width: 100%; height: 100%; pointer-events: none; transform-origin: center; }
                .visual-layer { position: absolute; width: 100%; height: 100%; background-size: cover; background-position: center; opacity: 0; transform-origin: center center; }
                .video-asset-layer { position: absolute; width: 100vw; height: 100vh; object-fit: cover; opacity: 0; transform-origin: center center; }
                ${cssLibrary}
            </style>
        `;

        const allPools = await scanPools(config, director, rootDir, log);
        const narrativePools = {};
        for (const [pName, pData] of Object.entries(allPools)) {
            if (pData.enabled === false) continue;
            if (pData.class === 'narrative' || pData.role === 'narrative') {
                narrativePools[pName] = pData;
            }
        }

        const vfxPools = {};
        const vfxVideoExts = ['.mp4', '.mov', '.webm', '.m4v'];
        const vfxDurationCache = new Map();
        const activeAssetPools = director.assetPools || config.assetPools || {};
        for (const [poolName, pool] of Object.entries(activeAssetPools)) {
            if (pool.enabled === false) continue;
            if (pool.class === 'narrative' || pool.role === 'narrative') continue;
            
            let paths = Array.isArray(pool.path) ? pool.path : [pool.path];
            let files = [];
            for (const p of paths) {
                const fullPath = path.join(rootDir, p);
                if (fs.existsSync(fullPath)) {
                    const folderContents = fs.readdirSync(fullPath);
                    const validFiles = folderContents
                        // Служебные превью (например, g-bdts-11.mp4_snapshot.jpg) — не эффекты.
                        .filter(f => !/_snapshot/i.test(f))
                        .filter(f => ['.jpg', '.jpeg', '.png', '.webp', '.mp4', '.mov', '.webm', '.m4v'].includes(path.extname(f).toLowerCase()));
                    for (const f of validFiles) {
                        let realDuration = null;
                        if (vfxVideoExts.includes(path.extname(f).toLowerCase())) {
                            const fullFilePath = path.join(fullPath, f);
                            if (vfxDurationCache.has(fullFilePath)) {
                                realDuration = vfxDurationCache.get(fullFilePath);
                            } else {
                                try {
                                    realDuration = await getVideoDurationInSeconds(fullFilePath, ffprobe.path);
                                } catch (err) {
                                    log(`⚠️ VFX Пул '${poolName}': ошибка чтения длины видео ${f}: ${err.message}`);
                                }
                                vfxDurationCache.set(fullFilePath, realDuration);
                            }
                        }
                        files.push({ path: `${p}/${f}`, file: f, realDuration });
                    }
                }
            }
            
            vfxPools[poolName] = { ...pool, files, currentIndex: 0 };
            log(`📂 VFX Пул '${poolName}': найдено ${files.length} файлов.`);
        }

        // Вызов центрального резолвера
        const { vfxTimeline } = resolveTimeline({
            config, director, mediaManifest, 
            narrativePools, allVfxPools: vfxPools, 
            beats, subtitleStarts, 
            totalDuration: config.project.totalDuration, testMode: config.testMode
        });

        let visualBgHTML = "";
        let visualFgHTML = "";
        let visualMulHTML = "";
        let visualScreenHTML = "";
        const visualRecords = [];

        // Окна кадров: нужны, чтобы эффект можно было исключить на конкретном клипе.
        let sceneWindows = [];
        try {
            sceneWindows = JSON.parse(fs.readFileSync(path.join(rootDir, 'compositions', 'scene_windows.json'), 'utf8')) || [];
        } catch { /* расписания нет — исключения не работают */ }

        // Делит окно эффекта на части, вырезая отрезки исключённых кадров.
        const subtractWindows = (start, end, excludeFiles) => {
            const files = (excludeFiles || []).map(f => String(f).toLowerCase());
            if (!files.length) return [{ start, end }];
            const cuts = sceneWindows
                .filter(w => files.includes(String(w.file).toLowerCase()))
                .map(w => ({ start: Number(w.start), end: Number(w.end) }));
            if (!cuts.length) {
                log(`⚠️ Эффект: файлы (${excludeFiles.join(', ')}) не найдены в монтаже`);
                return [{ start, end }];
            }
            let pieces = [{ start, end }];
            for (const c of cuts) {
                const next = [];
                for (const p of pieces) {
                    if (c.end <= p.start || c.start >= p.end) { next.push(p); continue; }
                    if (c.start > p.start) next.push({ start: p.start, end: Math.min(c.start, p.end) });
                    if (c.end < p.end) next.push({ start: Math.max(c.end, p.start), end: p.end });
                }
                pieces = next;
            }
            return pieces.filter(p => p.end - p.start > 0.05);
        };

        // Разрезаем эффекты с excludeFiles и включаем уход, если он задан у пула.
        const vfxExpanded = [];
        for (const clip of vfxTimeline) {
            const pool = activeAssetPools[clip.poolName] || {};
            if (pool.fadeOut && !clip.animOut) clip.animOut = "fade_out_tail";
            // Стиль пула (яркость/контраст точек) — на каждый его слой.
            if (pool.style && !clip.style) clip.style = pool.style;
            // Параллакс для глобальных эффектов: генератор оверлеев не знает про пул,
            // поэтому три карты по имени файла передаются вместе с клипом. Дальше
            // html_generator рядом с базой положит слои из <папка пула>/prlx.
            if (pool.layerDepth || pool.layerBlend || pool.layerStyle || pool.layerMotion) {
                clip.poolParallax = {
                    dirAbs: path.resolve(rootDir, pool.path || ""),
                    relDir: String(pool.path || ""),
                    layerDepth: pool.layerDepth || {},
                    layerBlend: pool.layerBlend || {},
                    layerStyle: pool.layerStyle || {},
                    layerMotion: pool.layerMotion || {},
                    layerPresetBase: pool.layerPresetBase || ""
                };
            }
            const pieces = pool.excludeFiles
                ? subtractWindows(clip.start, clip.start + clip.duration, pool.excludeFiles)
                : [{ start: clip.start, end: clip.start + clip.duration }];
            pieces.forEach((p, pieceIdx) => {
                vfxExpanded.push({
                    ...clip,
                    id: pieces.length > 1 ? `${clip.id}_p${pieceIdx}` : clip.id,
                    start: p.start,
                    duration: p.end - p.start
                });
            });
        }

        // 1) Разворачиваем атмосферные loopCrossfade-петли в перекрывающиеся копии с бесшовным кроссфейдом;
        // 2) Применяем переходы на стыках дискретных VFX-отрезков и плавный вход/выход (в любую секунду клипа!).
        const vfxWithLoops = expandVfxLoopCrossfade(vfxExpanded, activeAssetPools, vfxPools, { log });
        const vfxTransitionsCount = applyVfxTransitions(vfxWithLoops, activeAssetPools, vfxPools, {
            totalDuration: config.project.totalDuration,
            log
        });
        if (vfxTransitionsCount > 0) {
            log(`🔀 VFX-переходов и плавных входов/выходов применено: ${vfxTransitionsCount}`);
        }
        const vfxTransitionKeyframes = [];

        // Фактический z-index каждого эффекта в общем документе (база зоны + номер слоя).
        // Ключ — сам объект клипа из vfxWithLoops: плашки HUD берут из него номер.
        const finalZByClip = new Map();

        for (const clip of vfxWithLoops) {
            if (isTest) {
                const clipAbsStart = clip.start;
                const clipAbsEnd = clip.start + clip.duration;
                if (clipAbsEnd <= testStart || clipAbsStart >= testStart + totalDuration) continue;
                
                clip.start = Math.max(0, clipAbsStart - testStart);
                clip.duration = Math.min(totalDuration, clipAbsEnd - testStart) - clip.start;
                const cutFront = Math.max(0, testStart - clipAbsStart);
                const cutBack = Math.max(0, clipAbsEnd - (testStart + totalDuration));
                if (cutFront > 0 || cutBack > 0) {
                    adjustTransitionForTestCut(clip, cutFront, cutBack);
                }
            }

            const htmlChunk = generateVisualGroupHTML(clip, vfxTransitionKeyframes);

            // Смешивание работает только на уровне отдельного host-слоя:
            // внутри суб-композиции mix-blend-mode не видит кадр под собой.
            // Явный хост из пула главнее бленда: так слой можно увести в самый низ кадра
            let resolvedHost;
            if (clip.host === 'bg') {
                resolvedHost = 'bg'; visualBgHTML += htmlChunk;
            } else if (clip.blend === 'multiply') {
                resolvedHost = 'mul'; visualMulHTML += htmlChunk;
            } else if (clip.blend === 'screen') {
                resolvedHost = 'screen'; visualScreenHTML += htmlChunk;
            } else if (clip.z < 20) {
                resolvedHost = 'bg'; visualBgHTML += htmlChunk;
            } else {
                resolvedHost = 'fg'; visualFgHTML += htmlChunk;
            }

            visualRecords.push(makeRecord({
                // Персистентный пул разрезается на клип на каждую секцию — окно в id,
                // иначе отчёт считает их дублями одного слоя
                id: `vfx.${clip.poolName}@${Number(clip.start).toFixed(2)}`,
                kind: 'vfx',
                file: clip.path,
                zone: resolvedHost,
                z: clip.z,
                start: clip.start,
                end: clip.start + clip.duration,
                blend: clip.blend,
                opacity: clip.opacity,
                motion: clip.motion,
                animIn: clip.animIn || '',
                pool: clip.poolName,
                layerClass: (activeAssetPools[clip.poolName] || {}).class || 'atmosphere'
            }));

            // Фактический z-index в общем документе: он равен базе зоны плюс номер слоя.
            // Нужен для HUD: по одному «-20» нельзя понять, что слой выше всех, если его
            // зона — screen (база 4000). Так гранж и оказался поверх атмосферы и кадров.
            finalZByClip.set(clip, (SOURCE_Z_BASE[resolvedHost] || 0) + Number(clip.z || 0));
        }

        // ВАЖНО: Объединяем конфиги надежно, чтобы шаблонизатор гарантированно увидел audioReactors
        const mergedConfig = { 
            ...config, 
            director, 
            audioReactors: director.audioReactors || config.audioReactors 
        };

        const finalStyleBlock = vfxTransitionKeyframes.length > 0
            ? styleBlock.replace('</style>', `\n                ${vfxTransitionKeyframes.join('\n                ')}\n            </style>`)
            : styleBlock;

        saveComposition(path.join(rootDir, 'compositions'), finalStyleBlock, visualBgHTML, 'visuals_bg_scene', renderRes, totalDuration, mergedConfig);
        saveComposition(path.join(rootDir, 'compositions'), finalStyleBlock, visualFgHTML, 'visuals_fg_scene', renderRes, totalDuration, mergedConfig);
        saveComposition(path.join(rootDir, 'compositions'), finalStyleBlock, visualMulHTML, 'visuals_mul_scene', renderRes, totalDuration, mergedConfig);
        saveComposition(path.join(rootDir, 'compositions'), finalStyleBlock, visualScreenHTML, 'visuals_screen_scene', renderRes, totalDuration, mergedConfig);

        // --- ФРОНТ-ОВЕРЛЕИ: адресуются конкретным файлом, а не папкой ---
        // blend: normal   -> отдельный хост ВЫШЕ субтитров (#host-visuals-front, z 10050);
        // blend: multiply -> в существующий хост #host-visuals-mul, иначе текстура закроет кадр;
        // blend: screen   -> в хост #host-visuals-screen.
        // Смешивание работает только на самом host-слое, внутри суб-композиции оно не видит кадр.
        let visualFrontHTML = "";
        let visualMulOverlayHTML = "";
        let visualScreenOverlayHTML = "";

        // Фронт-слои, привязанные к сценам (камень и рамка каждого кадра) — их подготовил images.js
        // вместе с окнами показа клипов. Глобальные оверлеи из director-config добавляются сверху.
        let sceneFrontOverlays = [];
        const frontSidecar = path.join(rootDir, 'compositions', 'front_from_scenes.json');
        if (fs.existsSync(frontSidecar)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(frontSidecar, 'utf8'));
                if (Array.isArray(parsed)) sceneFrontOverlays = parsed;
            } catch (e) {
                log(`⚠️ front_from_scenes.json не читается (${e.message}) — фронт-слои сцен пропущены.`);
            }
        }

        const frontOverlays = [
            ...sceneFrontOverlays,
            ...(Array.isArray(director.frontOverlays) ? director.frontOverlays : [])
        ];

        for (let i = 0; i < frontOverlays.length; i++) {
            const ov = frontOverlays[i] || {};
            if (!ov.file) continue;

            const absStart = ov.absStart !== undefined ? parseFloat(ov.absStart) : 0;
            const absEnd = ov.absEnd !== undefined ? parseFloat(ov.absEnd) : totalDuration;

            let clipStart;
            let clipDur;

            if (ov.preShifted) {
                // Окно уже в координатах рендера (images.js сдвинул его в тестовом режиме)
                clipStart = absStart;
                clipDur = Math.min(absEnd, totalDuration) - absStart;
            } else {
                const absDur = Math.min(absEnd, totalDuration) - absStart;
                if (!(absDur > 0) || absStart >= totalDuration) continue;
                if (isTest && (absStart + absDur <= testStart || absStart >= testStart + totalDuration)) continue;

                clipStart = isTest ? Math.max(0, absStart - testStart) : absStart;
                const clipEnd = isTest ? Math.min(totalDuration, absStart + absDur - testStart) : absStart + absDur;
                clipDur = clipEnd - clipStart;
            }
            if (!(clipDur > 0)) continue;

            const overlayBlend = ov.blend || "normal";

            const overlayChunk = generateVisualGroupHTML({
                id: `front_${i}`,
                path: String(ov.file).replace(/\\/g, "/"),
                z: ov.z !== undefined ? ov.z : 10050,
                blend: overlayBlend,
                extraClass: ov.extraClass || "",
                jitter: ov.jitter === true,
                jitterAnimation: ov.jitterAnimation || director.jitterAnimation || "",
                style: ov.style || "",
                zone: ov.preShifted ? "front" : "overlay",
                sectionId: ov.sectionId || "",
                opacity: ov.opacity !== undefined ? ov.opacity : 1,
                start: clipStart,
                duration: clipDur,
                animIn: ov.animIn || "pop_in_out",
                animOut: ov.animOut || "",
                svgFilter: ov.svgFilter || "",
                motion: ov.motion || "none",
                mediaStartOffsetRatio: null,
                poolLoop: false
            });

            if (overlayBlend === "multiply") visualMulOverlayHTML += overlayChunk;
            else if (overlayBlend === "screen") visualScreenOverlayHTML += overlayChunk;
            else visualFrontHTML += overlayChunk;

            // Оверлеи, пришедшие из сцен (камень, рамка), уже записаны images.js —
            // там у них есть глубина и все остальные поля. Второй раз не пишем,
            // иначе карта удваивает эти слои.
            if (!ov.preShifted) visualRecords.push(makeRecord({
                // Один и тот же файл может стоять в наложениях несколько раз (например,
                // две копии титра с разными фильтрами кромки) — индекс делает id уникальным.
                id: `${String(ov.file).replace(/\\/g, '/').split('/').pop().replace(/\.(png|webp|jpe?g|webm|mp4|mov)$/i, '')}@${i}`,
                kind: 'frontOverlay',
                file: ov.file,
                zone: overlayBlend === "multiply" ? 'mul' : (overlayBlend === "screen" ? 'screen' : 'front'),
                z: ov.z !== undefined ? ov.z : 10050,
                start: clipStart,
                end: clipStart + clipDur,
                blend: overlayBlend,
                opacity: ov.opacity !== undefined ? ov.opacity : 1,
                motion: ov.motion || 'none',
                animIn: ov.animIn || '',
                className: ov.extraClass || '',
                layerClass: 'text'
            }));
        }

        // ТЕСТ: имя текущего медиафайла слева. Сюжетная подпись приходит из images.js,
        // а атмосферные кадры и эффекты строятся здесь, поэтому слева для них было пусто —
        // и по кадру нельзя было сказать, какой файл сейчас играет.
        let testLeftFrameLabels = "";
        if (isTest && config.testMode.hud !== false) {
            let leftIndex = 0;
            const leftRows = [];
            const sortedLeft = [...vfxWithLoops].sort((a, b) => a.start - b.start);
            for (const clip of sortedLeft) {
                const end = clip.start + clip.duration;
                if (end <= testStart || clip.start >= testStart + totalDuration) continue;
                const s = Math.max(0, clip.start - testStart);
                const d = Math.min(testStart + totalDuration, end - testStart) - s;
                if (d <= 0.05) continue;
                let row = leftRows.findIndex(e => e <= s + 0.01);
                if (row === -1) { row = leftRows.length; leftRows.push(0); }
                leftRows[row] = s + d;
                // 148px — ниже сюжетной строки (она на 104px), чтобы подписи не спорили.
                const top = 148 + row * 28;
                testLeftFrameLabels += `\n            <div id="test-hud-media-${leftIndex++}" class="clip" style="position: absolute; left: 2%; top: ${top}px; z-index: 10002; pointer-events: none; font-family: sans-serif; font-size: 16px; letter-spacing: 0.4px; color: #cfcfcf; background: rgba(0, 0, 0, 0.6); padding: 4px 8px; border-radius: 4px;" data-start="${s.toFixed(3)}" data-duration="${d.toFixed(3)}">${path.basename(clip.path)}</div>`;
            }
        }

        // ТЕСТ: подписи эффектов. В тестовом режиме в кадре должно быть видно,
        // какой пул когда работает — иначе непонятно, что именно смотреть.
        let testEffectLabels = "";
        if (isTest && config.testMode.hud !== false) {
            let labelIndex = 0;
            // Плашки не должны наезжать друг на друга: каждой назначается своя
            // строка — первая, где предыдущая плашка уже закончилась.
            const rowEnds = [];
            const sorted = [...vfxWithLoops].sort((a, b) => a.start - b.start);
            for (const clip of sorted) {
                const end = clip.start + clip.duration;
                if (end <= testStart || clip.start >= testStart + totalDuration) continue;
                const s = Math.max(0, clip.start - testStart);
                const d = Math.min(testStart + totalDuration, end - testStart) - s;
                if (d <= 0.05) continue;
                let row = rowEnds.findIndex(e => e <= s + 0.01);
                if (row === -1) { row = rowEnds.length; rowEnds.push(0); }
                rowEnds[row] = s + d;
                // Отступ в пикселях: плашка 20px шрифта + padding ≈ 34px, берём 46px.
                // Анимация запускается в момент старта эффекта (delay = абсолютное начало),
                // поэтому появление плашки совпадает с включением слоя.
                // 46px: высота строки плашки с номером слоя (шрифт 20px + подпись z 13px).
                const top = 24 + row * 52;
                // Метка старта: отдельный короткий блик на 0.35 с. CSS-анимация с задержкой
                // в растеризаторе не запускалась, а отдельный слой с data-start работает всегда.
                testEffectLabels += `\n            <div id="test-fx-mark-${labelIndex}" class="clip" style="position: absolute; right: 1.4%; top: ${top - 6}px; z-index: 10003; pointer-events: none; width: 96px; height: 40px; background: rgba(255, 255, 255, 0.45); border-radius: 6px;" data-start="${s.toFixed(3)}" data-duration="0.35"></div>`;
                testEffectLabels += `\n            <div id="test-fx-label-${labelIndex}" class="clip" style="position: absolute; right: 2%; top: ${top}px; z-index: 10002; pointer-events: none; font-family: sans-serif; font-size: 20px; letter-spacing: 0.5px; color: #cfcfcf; background: rgba(0, 0, 0, 0.6); padding: 6px 10px; border-radius: 4px;" data-start="${s.toFixed(3)}" data-duration="${d.toFixed(3)}"><span style="font-size: 11px;">▶</span> ${clip.poolName} <span style="opacity: 0.75; font-size: 14px; color: #e0e0e0;">${path.basename(clip.path)}</span> <span style="opacity: 0.6; font-size: 15px;">${Math.round((clip.opacity ?? 1) * 100)}%</span> <span style="opacity: 0.75; font-size: 13px; color: #9fd0ff;">z${Number(clip.z)}&nbsp;→&nbsp;${finalZByClip.get(clip) ?? '?'}</span></div>`;
                labelIndex++;
            }
        }

        saveComposition(path.join(rootDir, 'compositions'), finalStyleBlock, visualMulHTML + visualMulOverlayHTML, 'visuals_mul_scene', renderRes, totalDuration, mergedConfig);
        saveComposition(path.join(rootDir, 'compositions'), finalStyleBlock, visualScreenHTML + visualScreenOverlayHTML, 'visuals_screen_scene', renderRes, totalDuration, mergedConfig);
        saveComposition(path.join(rootDir, 'compositions'), finalStyleBlock, visualFrontHTML, 'visuals_front_scene', renderRes, totalDuration, mergedConfig);
        writeLayerMapPart(path.join(rootDir, 'compositions'), 'visuals', visualRecords, log);

        // Чанки по источникам для единого визуального хоста (см. flat_host.js).
        // Лежат в compositions/_chunks — транспорт между пасами, не композиции.
        {
            const chunkDir = path.join(rootDir, 'compositions', '_chunks');
            if (!fs.existsSync(chunkDir)) fs.mkdirSync(chunkDir, { recursive: true });
            const writeChunk = (name, body) => fs.writeFileSync(
                path.join(chunkDir, name),
                JSON.stringify({ css: finalStyleBlock, body, svg: '' }),
                'utf8'
            );
            writeChunk('_chunk_bg.json', visualBgHTML);
            writeChunk('_chunk_fg.json', visualFgHTML);
            writeChunk('_chunk_mul.json', visualMulHTML + visualMulOverlayHTML);
            writeChunk('_chunk_screen.json', visualScreenHTML + visualScreenOverlayHTML);
            // Верхний слой (камень, рамка, слова, титр) — теперь тоже чанк общего документа.
            writeChunk('_chunk_front.json', visualFrontHTML + testEffectLabels + testLeftFrameLabels);
        }
        log(`🪨 Фронт-слой: ${sceneFrontOverlays.length} из сцен + ${(frontOverlays.length - sceneFrontOverlays.length)} глобальных`);
        
        log(`✅ УСПЕХ! Визуальные эффекты собраны (Semantic Roles). Клипов: ${vfxTimeline.length}`);

    } catch (e) {
        console.error("❌ Ошибка в visuals.js:", e.message);
        process.exit(1);
    }
})();