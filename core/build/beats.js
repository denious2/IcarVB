import fs from 'fs';
import path from 'path';
import { createLogger, loadConfigs, loadBeats } from '../config_loader.js';
import { resolveSignalSourceFile } from './signals_registry.js';
import { makeRecord, writeLayerMapPart } from './layer_map.js';
import { layerZ } from './layer_z.js';
import { getRenderResolution, isTestMode } from '../utils/render_resolution.js';

const rootDir = process.cwd();
const log = createLogger(rootDir);

try {
    log("=== СТАРТ СБОРКИ БИТОВ (МОДУЛЬНАЯ ВЕРСИЯ: DIRECTOR CONFIG INTEGRATION) ===");

    // Используем наш ЕДИНЫЙ загрузчик конфигураций
    const { config, director } = loadConfigs(rootDir);
    const isTest = isTestMode(config);
    const totalDuration = isTest ? config.testMode.duration : config.project.totalDuration;
    const testStart = isTest ? config.testMode.start : 0;
    const testEnd = testStart + totalDuration;
    const compDir = path.join(rootDir, 'compositions');

    // Берем настройки вспышек из режиссерского пульта (director-config -> beatsConfig), с фолбэком на config.json
    const flashConfig = director.beatsConfig || config.effects?.flashes || {};
    // Бленд вспышки: раньше его задавал хост в index.html, теперь — сам элемент.
    const flashBlendMode = flashConfig.blendMode || "multiply";
    const flashDuration = flashConfig.duration || 0.08;

    // === ПРОВЕРКА ФЛАГА ENABLED (Исправляет проблему с выключением) ===
    if (flashConfig.enabled === false) {
        log("⚠️ Модуль вспышек (beats.js) отключен в конфиге (enabled: false). Очищаем сцену.");
        let emptyHtml = `<!DOCTYPE html><html><body><div id="root" data-composition-id="beats_scene" data-width="${getRenderResolution(config).width}" data-height="${getRenderResolution(config).height}" data-duration="${totalDuration}"></div><script>window.__timelines = window.__timelines || {}; window.__timelines["beats_scene"] = document.querySelector('#root');</script></body></html>`;
        if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });
        fs.writeFileSync(path.join(compDir, 'beats_scene.html'), emptyHtml, 'utf8');
        process.exit(0);
    }

    // Загружаем биты через утилиту (приоритет: локальный beatsConfig.sourceFile → signals.beat.sourceFile → beats.json)
    const beatsFile = flashConfig.sourceFile || resolveSignalSourceFile(director, 'beat');
    let beats = loadBeats(rootDir, log, beatsFile);

    const baseBeats = beats.filter(time => isTest ? (time >= testStart && time <= testEnd) : (time <= totalDuration));
    
    const flashMultiplier = flashConfig.multiplier || 1;
    const flashType = flashConfig.type || "solid"; 
    const flashDynamics = flashConfig.dynamics || "sharp";
    const flashColor = flashConfig.color || "#ffffff";
    const flashIntensity = flashConfig.intensity || 0.4;

    let activeBeats = [];

    if (flashMultiplier > 1 && baseBeats.length > 1) {
        for (let i = 0; i < baseBeats.length - 1; i++) {
            const currentBeat = baseBeats[i];
            const nextBeat = baseBeats[i + 1];
            const step = (nextBeat - currentBeat) / flashMultiplier;
            for (let m = 0; m < flashMultiplier; m++) {
                activeBeats.push(currentBeat + (step * m));
            }
        }
        activeBeats.push(baseBeats[baseBeats.length - 1]);
    } else if (flashMultiplier > 0 && flashMultiplier < 1 && baseBeats.length > 1) {
        const skipStep = Math.round(1 / flashMultiplier);
        for (let i = 0; i < baseBeats.length; i += skipStep) {
            activeBeats.push(baseBeats[i]);
        }
    } else {
        activeBeats = baseBeats;
    }

    // Области действия: биты могут звучать/показываться по-разному в разных местах.
    //   "scopes": [
    //     { "scope": "all" },
    //     { "scope": "section", "value": "drop", "intensity": 0.7, "color": "#ffffff" },
    //     { "scope": "frame",   "value": "bar-51", "intensity": 0.2 },
    //     { "scope": "range",   "from": 29, "to": 34, "intensity": 0.6 }
    //   ]
    // Первая подходящая запись задаёт параметры вспышки. Нет совпадений — бит не показывается.
    const structureB = (director.songStructure || config.songStructure || []).slice().sort((a, b) => a.time - b.time);
    const sectionOf = (t) => {
        let id = '';
        for (const s of structureB) if (t + 0.001 >= s.time) id = s.type;
        return id;
    };
    let frameWins = [];
    try {
        const raw = JSON.parse(fs.readFileSync(path.join(compDir, 'front_from_scenes.json'), 'utf8'));
        frameWins = raw.map(e => ({
            base: path.basename(e.file).replace(/-prlx-b-?\d+/i, '').replace(/\.[^.]+$/, ''),
            start: e.absStart,
            end: e.absEnd
        }));
    } catch { /* расписания нет — область frame не сработает */ }

    const scopes = Array.isArray(flashConfig.scopes) && flashConfig.scopes.length
        ? flashConfig.scopes
        : [{ scope: 'all' }];

    const matchScope = (t) => {
        for (const s of scopes) {
            if (s.enabled === false) continue;
            const kind = s.scope || 'all';
            if (kind === 'all') return s;
            if (kind === 'section' && sectionOf(t) === s.value) return s;
            if (kind === 'frame' && frameWins.some(w => w.base === s.value && t >= w.start - 0.001 && t <= w.end + 0.001)) return s;
            if (kind === 'range' && t >= Number(s.from ?? 0) - 0.001 && t <= Number(s.to ?? totalDuration) + 0.001) return s;
        }
        return null;
    };

    const defaults = { intensity: flashIntensity, color: flashColor, duration: flashDuration, blend: flashBlendMode };
    // Номер слоя — из реестра режиссёра, не из кода.
    const beatZ = layerZ(director, 'beats', 5000);
    let beatsHTML = '';
    let placed = 0;

    // Кадры, которым вспышки запрещены: { "file.mp4": ["flash"] } в director.fxExclude.
    // Окна берём из scene_windows.json — его пишет images.js, который идёт раньше битов.
    const flashExcludedWindows = [];
    try {
        const wins = JSON.parse(fs.readFileSync(path.join(compDir, 'scene_windows.json'), 'utf8')) || [];
        const ex = director.fxExclude || {};
        const files = Object.entries(ex)
            .filter(([, list]) => Array.isArray(list) && list.includes('flash'))
            .map(([f]) => String(f).toLowerCase());
        if (files.length) {
            for (const w of wins) {
                if (files.includes(String(w.file).toLowerCase())) {
                    flashExcludedWindows.push([Number(w.start), Number(w.end)]);
                }
            }
            if (!flashExcludedWindows.length) log(`⚠️ Вспышки: файлы (${files.join(', ')}) не найдены в монтаже`);
            else log(`🚫 Вспышки отключены на кадрах: ${files.join(', ')}`);
        }
    } catch { /* расписания нет — вспышки работают везде */ }

    const isFlashExcluded = (t) => flashExcludedWindows.some(([a, b]) => t >= a - 0.001 && t <= b);

    activeBeats.forEach((time, index) => {
        if (isFlashExcluded(time)) return;
        const renderStart = isTest ? (time - testStart) : time;
        if (renderStart < 0 || renderStart > totalDuration) return;

        const sc = matchScope(time);
        if (!sc) return;

        const intensity = sc.intensity ?? defaults.intensity;
        const color = sc.color ?? defaults.color;
        const dur = sc.duration ?? defaults.duration;
        const blend = sc.blend ?? defaults.blend;
        const bg = flashType === 'vignette'
            ? `background: radial-gradient(circle, transparent 20%, ${color} 120%);`
            : `background-color: ${color};`;

        beatsHTML += `
        <div id="flash-clip-${index}" class="clip beat-clip" 
            data-start="${renderStart.toFixed(3)}" 
            data-duration="${dur.toFixed(3)}">
            <div class="beat-flash" style="--beat-peak: ${intensity}; ${bg} mix-blend-mode: ${blend}; animation-duration: ${dur}s;"></div>
        </div>\n`;
        placed += 1;
    });

    log(`⚡ Вспышек по областям: ${placed} из ${activeBeats.length}`);

    let backgroundStyle = `background-color: ${flashColor};`;
    if (flashType === 'vignette') {
        backgroundStyle = `background: radial-gradient(circle, transparent 20%, ${flashColor} 120%);`;
    }

    let peakPercent = '10%';
    if (flashDynamics === 'soft') {
        peakPercent = '50%';
    }

    // CSS вспышек вынесен в строку: он нужен и самой композиции, и чанку для единого хоста.
    // Бленд ставится на САМ элемент: в едином документе нет хоста, который его задавал.
    const beatsCss = `
        body { margin: 0; background: transparent; overflow: hidden; }
        #root { position: absolute; width: 100vw; height: 100vh; }

        /* z-index обязателен: в общем документе элементы без него рисуются под
           слоями кадров (у тех z 1000+). База берётся из flat_host, чтобы число
           не расходилось между модулями. */
        .beat-clip { position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: ${beatZ}; }

        .beat-flash {
            width: 100%; height: 100%;
            opacity: 0; pointer-events: none;
            animation: pulseVignette ${flashDuration}s ease-out forwards;
        }

        @keyframes pulseVignette {
            0% { opacity: 0; }
            ${peakPercent} { opacity: var(--beat-peak, ${flashIntensity}); }
            100% { opacity: 0; }
        }
    `;

    let html = `<!DOCTYPE html>
<html>
<head>
    <style>
        ${beatsCss}
    </style>
</head>
<body>
    <div id="root" data-composition-id="beats_scene" data-width="${getRenderResolution(config).width}" data-height="${getRenderResolution(config).height}" data-duration="${totalDuration}">
${beatsHTML}    </div>
    <script>
        window.__timelines = window.__timelines || {};
        window.__timelines["beats_scene"] = document.querySelector('[data-composition-id="beats_scene"]');
    </script>
</body>
</html>`;

    if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });
    // Отдельная композиция битов больше не монтируется: вспышки живут слоями в общем
    // документе. Файл пишем только если режиссёр явно вернул старый хост, иначе
    // он оставался на диске и линтер HyperFrames справедливо ругался на его размер.
    if (director.flat?.keepBeatsHost === true || config.flat?.keepBeatsHost === true) {
        fs.writeFileSync(path.join(compDir, 'beats_scene.html'), html, 'utf8');
    }

    // Чанк для единого визуального хоста: вспышки становятся обычными слоями
    // внутри visuals_flat, а не отдельной композицией.
    const chunkDir = path.join(compDir, '_chunks');
    if (!fs.existsSync(chunkDir)) fs.mkdirSync(chunkDir, { recursive: true });
    fs.writeFileSync(
        path.join(chunkDir, '_chunk_beats.json'),
        JSON.stringify({ css: beatsCss, body: beatsHTML, svg: '' }),
        'utf8'
    );

    log(`✅ УСПЕХ! Вспышки скомпилированы. Множитель: ${flashMultiplier}, Цвет: ${flashColor}`);

    // Записи в карту слоёв: без них линтер не видит вспышки и не может проверить их порядок.
    // z берётся из реестра слоёв (director.layers.beats.layerIndex) — как и в разметке.
    const beatRecords = activeBeats.map((t, i) => makeRecord({
        id: `flash-clip-${i}`,
        kind: 'accent',
        file: 'beats',
        zone: 'beats',
        z: beatZ,
        start: t,
        end: t + flashDuration,
        depth: 0,
        blend: flashBlendMode,
        opacity: flashIntensity,
        layerClass: 'accent',
        pool: 'beats'
    }));
    writeLayerMapPart(compDir, 'beats', beatRecords, log);
} catch (e) { 
    log(`❌ Ошибка в beats.js: ${e.message}`); 
}