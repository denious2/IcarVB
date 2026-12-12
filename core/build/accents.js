import fs from 'fs';
import path from 'path';
import { getVideoDurationInSeconds } from 'get-video-duration';
import ffprobe from 'ffprobe-static';
import { createLogger, loadConfigs, dataPath } from '../config_loader.js';
import { makeRecord, writeLayerMapPart } from './layer_map.js';
import { layerZ } from './layer_z.js';
import { getRenderResolution, isTestMode } from '../utils/render_resolution.js';

const rootDir = process.cwd();
const log = createLogger(rootDir);

(async () => {
    try {
        log("=== СТАРТ СБОРКИ АКЦЕНТОВ (МОДУЛЬНАЯ ВЕРСИЯ: VJ СТЕП-СЕКВЕНСОР) ===");

        // Используем нашу утилиту для загрузки конфигов
        const { config, director, library } = loadConfigs(rootDir);
        const accentsCfg = director.accents || { enabled: false };

        if (!accentsCfg.enabled) {
            log("⚠️ Акценты выключены в director-config.json. Пропускаем.");
            process.exit(0);
        }

        const isTest = isTestMode(config);
        const totalDuration = isTest ? config.testMode.duration : config.project.totalDuration;
        const testStart = isTest ? config.testMode.start : 0;
        const testEnd = testStart + totalDuration;
        const compDir = path.join(rootDir, 'compositions');

        let accentsData = [];

        // «События» — это либо акценты, либо биты: оба файла содержат список моментов.
        // Раньше акцентная тряска умела работать только с accents.json — теперь
        // источник задаётся полем shakes.eventsFile, поэтому её можно навесить и на биты.
        const eventsFile = (accentsCfg.shakes && accentsCfg.shakes.eventsFile) || 'accents.json';
        const sourceFile = dataPath(rootDir, eventsFile);
        if (fs.existsSync(sourceFile)) {
            const parsed = JSON.parse(fs.readFileSync(sourceFile, 'utf8'));
            accentsData = parsed.accents || parsed.beats || [];
            if (!accentsData.length) log(`⚠️ ${eventsFile}: список событий пуст`);
        } else {
            log(`⚠️ Файл событий не найден по пути: ${sourceFile}`);
        }

        const activeAccents = accentsData.filter(time => isTest ? (time >= testStart && time <= testEnd) : (time <= totalDuration));

        // Какая часть песни идёт в момент t — нужно, чтобы включать вставки не везде,
        // а только там, где их просил режиссёр (videoGlitches.sections).
        const structureSorted = (director.songStructure || config.songStructure || []).slice().sort((a, b) => a.time - b.time);
        const sectionIdAt = (t) => {
            let id = '';
            for (const s of structureSorted) if (t + 0.001 >= s.time) id = s.type;
            return id;
        };

        // --- НАСТРОЙКИ САБ-МОДУЛЕЙ ---
        const shakesCfg = accentsCfg.shakes || { enabled: false };
        const useShakes = shakesCfg.enabled && Array.isArray(shakesCfg.pool) && shakesCfg.pool.length > 0;
        const shkDuration = shakesCfg.duration || 0.2;
        const libShakes = library.effectsPool?.accent_movements || {};

        const vidCfg = accentsCfg.videoGlitches || { enabled: false };
        const useVideo = vidCfg.enabled && !!vidCfg.file;
        const vidDuration = vidCfg.duration || 0.15;

        // Чтение стиля
        const styleKey = vidCfg.style || "none";
        const customCss = library.effectsPool?.accentStyles?.[styleKey] || "";
        if (customCss) log(`🎨 Применен стиль акцентов: [${styleKey}]`);

        let sourceDuration = 10.0;

        if (useVideo) {
            const fullVidPath = path.join(rootDir, vidCfg.file);
            if (fs.existsSync(fullVidPath)) {
                try {
                    sourceDuration = await getVideoDurationInSeconds(fullVidPath, ffprobe.path);
                } catch (err) {
                    log(`⚠️ Ошибка чтения длины видео для акцентов: ${err.message}`);
                }
            } else {
                log(`⚠️ Видео для акцентов не найдено: ${fullVidPath}`);
            }
        }

        // --- ЛОГИКА НАРЕЗКИ (SLICES) ---
        let gridStep = 0;
        const slices = vidCfg.slices || 8;
        const sequence = vidCfg.sequence || vidCfg.allowedChunks || [];

        if (useVideo) {
            const maxStart = Math.max(0, sourceDuration - vidDuration);
            gridStep = maxStart / (slices > 1 ? slices - 1 : 1);

            log(`🎯 Видео разделено на ${slices} частей (шаг ${gridStep.toFixed(2)}s).`);
            if (sequence.length > 0) {
                log(`📜 Заряжена секвенция: [${sequence.join(', ')}]`);
            } else {
                log(`📜 Секвенция пуста, играем все ${slices} частей по кругу.`);
            }
        }

        let htmlClips = '';
        let keyframesCSS = `@keyframes masterAccentShake {\n  0% { transform: translate(0px, 0px) scale(1); }\n`;

        // ПРОТИВОФАЗА ДЛЯ ПЛАШКИ СУБТИТРОВ.
        // Та же сетка времён, что у тряски кадра, но движение обратное:
        // плашка уходит против толчка и слегка ужимается, когда кадр наезжает.
        let counterCSS = useShakes ? `@keyframes masterSubsCounter {\n  0% { transform: translate(0px, 0px) scale(1); }\n` : '';

        function invertShakeCss(css) {
            let out = String(css);
            out = out.replace(/translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px\s*\)/g,
                (m, x, y) => `translate(${(-parseFloat(x)).toFixed(2)}px, ${(-parseFloat(y)).toFixed(2)}px)`);
            out = out.replace(/translateX\(\s*(-?[\d.]+)px\s*\)/g,
                (m, x) => `translateX(${(-parseFloat(x)).toFixed(2)}px)`);
            out = out.replace(/translateY\(\s*(-?[\d.]+)px\s*\)/g,
                (m, y) => `translateY(${(-parseFloat(y)).toFixed(2)}px)`);
            out = out.replace(/rotate\(\s*(-?[\d.]+)deg\s*\)/g,
                (m, d) => `rotate(${(-parseFloat(d)).toFixed(3)}deg)`);
            out = out.replace(/scale\(\s*([\d.]+)\s*\)/g, (m, s) => {
                const sv = parseFloat(s);
                return `scale(${(1 - (sv - 1) * 0.7).toFixed(4)})`;
            });
            return out;
        }

        // Номер слоя — из реестра режиссёра (director.layers.accents.layerIndex).
        const accentsZ = layerZ(director, 'accents', 6000);

        if (useVideo) {
            // z обязателен: в общем документе без номера элемент рисуется под кадром.
            htmlClips += `<div id="host-video-accents" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; mix-blend-mode: ${vidCfg.blendMode || 'screen'}; z-index: ${accentsZ};">\n`;
        }

        let chunkIndex = 0;
        let lastVideoStart = null;
        const accentRecords = [];
        const skipTolerance = Number(vidCfg.skipTolerance) > 0 ? Number(vidCfg.skipTolerance) : 0;
        const sectionFilter = Array.isArray(vidCfg.sections) && vidCfg.sections.length ? vidCfg.sections : null;
        if (sectionFilter) log(`🎯 Видео-вставки только в частях: ${sectionFilter.join(', ')}`);

        // Фильтр по конкретным кадрам. Расписание кадров берём из front_from_scenes.json —
        // его пишет пас кадров, поэтому имена и окна совпадают с фактическим монтажом.
        const frameFilter = Array.isArray(vidCfg.frames) && vidCfg.frames.length ? vidCfg.frames : null;
        let frameSchedule = [];
        if (frameFilter) {
            try {
                const schedulePath = path.join(compDir, 'front_from_scenes.json');
                const raw = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));
                frameSchedule = raw
                    .map(entry => {
                        const base = path.basename(entry.file).replace(/-prlx-b-?\d+/i, '').replace(/\.[^.]+$/, '');
                        return { base, start: entry.absStart, end: entry.absEnd };
                    })
                    .filter(w => Number.isFinite(w.start) && Number.isFinite(w.end));
            } catch (e) {
                log(`⚠️ Не удалось прочитать расписание кадров: ${e.message} — фильтр по кадрам отключён`);
            }
            log(`🎯 Видео-вставки только на кадрах: ${frameFilter.join(', ')} (окон в расписании: ${frameSchedule.length})`);
        }

        // Произвольные интервалы: [{ "from": 13.6, "to": 15.0 }]
        const rangeFilter = Array.isArray(vidCfg.ranges) && vidCfg.ranges.length ? vidCfg.ranges : null;
        if (rangeFilter) log(`🎯 Видео-вставки только в интервалах: ${rangeFilter.map(r => `${r.from}–${r.to}`).join(', ')}`);

        const inFrame = (t) => frameSchedule.some(w => frameFilter.includes(w.base) && t >= w.start - 0.001 && t <= w.end + 0.001);
        const inRange = (t) => rangeFilter.some(r => t >= (r.from ?? 0) - 0.001 && t <= (r.to ?? Infinity) + 0.001);

        activeAccents.forEach((time, index) => {
            const renderStart = isTest ? (time - testStart) : time;
            if (renderStart < 0 || renderStart > totalDuration) return;

            // 1. ТРЯСКА
            if (useShakes) {
                const shkKey = shakesCfg.pool[index % shakesCfg.pool.length];
                const shakeSteps = libShakes[shkKey] || [];

                if (shakeSteps.length > 0) {
                    const beforeP = ((renderStart - 0.01) / totalDuration * 100).toFixed(4);
                    if (beforeP > 0) keyframesCSS += `  ${beforeP}% { transform: translate(0px, 0px) scale(1); }\n`;

                    shakeSteps.forEach(step => {
                        const stepTime = renderStart + (step.t * shkDuration);
                        const stepP = (stepTime / totalDuration * 100).toFixed(4);
                        keyframesCSS += `  ${stepP}% { transform: ${step.css}; }\n`;
                    });

                    if (counterCSS && beforeP > 0) {
                        counterCSS += `  ${beforeP}% { transform: translate(0px, 0px) scale(1); }\n`;
                        shakeSteps.forEach(step => {
                            const stepTime = renderStart + (step.t * shkDuration);
                            const stepP = (stepTime / totalDuration * 100).toFixed(4);
                            counterCSS += `  ${stepP}% { transform: ${invertShakeCss(step.css)}; }\n`;
                        });
                    }
                }
            }

            // 2. ВИДЕО-АКЦЕНТЫ
            if (useVideo) {
                let sliceIdx = 0;
                let skip = false;

                // Сначала фильтры: часть песни, кадр, интервал.
                if (sectionFilter && !sectionFilter.includes(sectionIdAt(time))) skip = true;
                if (frameFilter && !inFrame(time)) skip = true;
                if (rangeFilter && !inRange(time)) skip = true;

                // Секвенция считается ТОЛЬКО по прошедшим фильтр кандидатам.
                // Раньше она прокручивалась по всем акцентам, включая отфильтрованные,
                // и «none» съедал вставку там, где она была разрешена.
                if (!skip) {
                    if (sequence.length > 0) {
                        const seqItem = sequence[chunkIndex % sequence.length];
                        if (seqItem === "none" || seqItem === null || seqItem === "null") {
                            skip = true;
                        } else {
                            sliceIdx = parseInt(seqItem, 10);
                            if (isNaN(sliceIdx)) skip = true;
                        }
                    } else {
                        sliceIdx = chunkIndex % slices;
                    }
                    chunkIndex++;
                }

                // Минимальный интервал между вставками, чтобы не сыпались подряд.
                if (!skip && skipTolerance > 0 && lastVideoStart !== null && (renderStart - lastVideoStart) < skipTolerance) {
                    skip = true;
                }

                if (!skip) {
                    lastVideoStart = renderStart;
                    const safeSliceIdx = sliceIdx % slices;
                    const chunkStart = safeSliceIdx * gridStep;
                    const chunkEnd = chunkStart + vidDuration;
                    const vidId = `glitch-vid-${index}`;
                    const opacityCss = vidCfg.opacity !== undefined ? `opacity: ${vidCfg.opacity};` : '';

                    htmlClips += `  <video id="${vidId}" class="clip" src="../${vidCfg.file}#t=${chunkStart.toFixed(3)},${chunkEnd.toFixed(3)}" data-start="${renderStart.toFixed(3)}" data-hf-media-start-basis="global" data-duration="${vidDuration.toFixed(3)}" muted playsinline style="position: absolute; width: 100%; height: 100%; object-fit: cover; mix-blend-mode: ${vidCfg.blendMode || 'screen'}; ${opacityCss} ${customCss}"></video>\n`;

                    // Карта слоёв: без записи линтер не видит вставки (та же дыра, что была у битов)
                    accentRecords.push(makeRecord({
                        id: vidId,
                        kind: 'accent',
                        file: vidCfg.file,
                        zone: 'accents',
                        z: accentsZ,
                        start: renderStart,
                        end: renderStart + vidDuration,
                        depth: 0,
                        blend: vidCfg.blendMode || 'screen',
                        opacity: vidCfg.opacity ?? 1,
                        layerClass: 'transition',
                        pool: vidCfg.name || 'videoGlitches'
                    }));
                }
            }
        });

        // ВСТАВКИ ПО ВРЕМЕНИ — без привязки к звуку. Нужны, когда полосы должны идти
        // ритмично в заданном окне, а акцентов там нет или их мало.
        //   "timed": [{ "from": 13.6, "to": 18.6, "every": 1.8, "slice": 3 }]
        // Добавляются ВНУТРЬ того же контейнера, что и звуковые вставки (тот же бленд и z).
        if (useVideo && Array.isArray(vidCfg.timed)) {
            let timedIndex = 0;
            for (const block of vidCfg.timed) {
                const from = Number(block.from ?? 0);
                const to = Number(block.to ?? totalDuration);
                const every = Number(block.every) > 0 ? Number(block.every) : 2;
                // Старт должен попадать в окно; сам клип может чуть выйти за `to`.
                for (let t = from; t < to - 0.001; t += every) {
                    const renderStart = isTest ? (t - testStart) : t;
                    if (renderStart < 0 || renderStart > totalDuration) continue;
                    const sliceIdx = Number.isFinite(Number(block.slice)) ? Number(block.slice) : timedIndex;
                    const safeSliceIdx = ((sliceIdx % slices) + slices) % slices;
                    const chunkStart = safeSliceIdx * gridStep;
                    const chunkEnd = chunkStart + vidDuration;
                    const vidId = `glitch-vid-timed-${timedIndex}`;
                    const opacityCss = vidCfg.opacity !== undefined ? `opacity: ${vidCfg.opacity};` : "";

                    htmlClips += `  <video id="${vidId}" class="clip" src="../${vidCfg.file}#t=${chunkStart.toFixed(3)},${chunkEnd.toFixed(3)}" data-start="${renderStart.toFixed(3)}" data-hf-media-start-basis="global" data-duration="${vidDuration.toFixed(3)}" muted playsinline style="position: absolute; width: 100%; height: 100%; object-fit: cover; mix-blend-mode: ${vidCfg.blendMode || 'screen'}; ${opacityCss} ${customCss}"></video>\n`;

                    accentRecords.push(makeRecord({
                        id: vidId,
                        kind: 'accent',
                        file: vidCfg.file,
                        zone: 'accents',
                        z: accentsZ,
                        start: renderStart,
                        end: renderStart + vidDuration,
                        depth: 0,
                        blend: vidCfg.blendMode || 'screen',
                        opacity: vidCfg.opacity ?? 1,
                        layerClass: 'transition',
                        pool: `${vidCfg.name || 'videoGlitches'}:timed`
                    }));
                    timedIndex += 1;
                }
            }
            if (timedIndex) log(`⏱️ Вставок по времени (без звука): ${timedIndex}`);
        }

        // Контейнер закрываем один раз: внутри и звуковые вставки, и те, что по времени.
        if (useVideo) htmlClips += `</div>\n`;

        keyframesCSS += `  100% { transform: translate(0px, 0px) scale(1); }\n}\n`;
        if (useShakes) keyframesCSS += `.fx-accent-shake { animation: masterAccentShake ${totalDuration}s linear forwards; }\n`;

        if (counterCSS) {
            counterCSS += `  100% { transform: translate(0px, 0px) scale(1); }\n}\n`;
            counterCSS += `.global-subs-counter { animation: masterSubsCounter ${totalDuration}s linear forwards; }\n`;
        }

        let html = `<!DOCTYPE html>
<html>
<head>
    <style>
        body { margin: 0; background: transparent; overflow: hidden; }
        #root { position: absolute; width: 100vw; height: 100vh; }
        .clip { display: block; }
    </style>
</head>
<body>
    <div id="root" data-composition-id="accents_scene" data-width="${getRenderResolution(config).width}" data-height="${getRenderResolution(config).height}" data-duration="${totalDuration}">
${htmlClips}    </div>
    <script>
        window.__timelines = window.__timelines || {};
        window.__timelines["accents_scene"] = document.querySelector('[data-composition-id="accents_scene"]');
    </script>
</body>
</html>`;

        if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });
        // Отдельная композиция акцентов больше не монтируется: вставки живут слоями
        // в общем документе. Пишем файл только если режиссёр вернул старый хост.
        if (director.flat?.keepAccentsHost === true || config.flat?.keepAccentsHost === true) {
            fs.writeFileSync(path.join(compDir, 'accents_scene.html'), html, 'utf8');
        }
        fs.writeFileSync(path.join(compDir, 'accents_camera.css'), keyframesCSS + counterCSS, 'utf8');

        // Чанк для единого визуального хоста: вставки становятся слоями visuals_flat.
        // CSS без обёртки <style> — flat_host сам заворачивает всё в один блок.
        {
            const chunkDir = path.join(compDir, '_chunks');
            if (!fs.existsSync(chunkDir)) fs.mkdirSync(chunkDir, { recursive: true });
            fs.writeFileSync(
                path.join(chunkDir, '_chunk_accents.json'),
                JSON.stringify({ css: 'body { margin: 0; background: transparent; } #root { position: absolute; width: 100vw; height: 100vh; }', body: htmlClips, svg: '' }),
                'utf8'
            );
        }
        if (accentRecords.length) writeLayerMapPart(compDir, 'accents', accentRecords, log);

        log(`✅ УСПЕХ! Акценты собраны (Степ-секвенсор заряжен + видео жестко клипается).`);
    } catch (e) { 
        log(`❌ Ошибка: ${e.message}`); 
    }
})();