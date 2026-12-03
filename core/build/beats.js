import fs from 'fs';
import path from 'path';
import { createLogger, loadConfigs, loadBeats } from '../config_loader.js';
import { makeRecord, writeLayerMapPart } from './layer_map.js';
import { SOURCE_Z_BASE } from './flat_host.js';

const rootDir = process.cwd();
const log = createLogger(rootDir);

try {
    log("=== СТАРТ СБОРКИ БИТОВ (МОДУЛЬНАЯ ВЕРСИЯ: DIRECTOR CONFIG INTEGRATION) ===");

    // Используем наш ЕДИНЫЙ загрузчик конфигураций
    const { config, director } = loadConfigs(rootDir);
    const isTest = config.testMode && config.testMode.enabled;
    const totalDuration = isTest ? config.testMode.duration : config.project.totalDuration;
    const testStart = isTest ? config.testMode.start : 0;
    const testEnd = testStart + totalDuration;
    const compDir = path.join(rootDir, 'compositions');

    // Берем настройки вспышек из режиссерского пульта (director-config -> beatsConfig), с фолбэком на config.json
    const flashConfig = director.beatsConfig || config.effects?.flashes || {};
    // Бленд вспышки: раньше его задавал хост в index.html, теперь — сам элемент.
    const flashBlendMode = flashConfig.blendMode || "multiply";

    // === ПРОВЕРКА ФЛАГА ENABLED (Исправляет проблему с выключением) ===
    if (flashConfig.enabled === false) {
        log("⚠️ Модуль вспышек (beats.js) отключен в конфиге (enabled: false). Очищаем сцену.");
        let emptyHtml = `<!DOCTYPE html><html><body><div id="root" data-composition-id="beats_scene" data-width="${config.project.resolution.width}" data-height="${config.project.resolution.height}" data-duration="${totalDuration}"></div><script>window.__timelines = window.__timelines || {}; window.__timelines["beats_scene"] = document.querySelector('#root');</script></body></html>`;
        if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });
        fs.writeFileSync(path.join(compDir, 'beats_scene.html'), emptyHtml, 'utf8');
        process.exit(0);
    }

    // Загружаем биты через утилиту
    let beats = loadBeats(rootDir, log);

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

    let beatsHTML = '';
	const flashDuration = flashConfig.duration || 0.08; 

    activeBeats.forEach((time, index) => {
        const renderStart = isTest ? (time - testStart) : time;
        if (renderStart < 0 || renderStart > totalDuration) return;

        beatsHTML += `
        <div id="flash-clip-${index}" class="clip" 
            data-start="${renderStart.toFixed(3)}" 
            data-duration="${flashDuration.toFixed(3)}">
            <div class="beat-flash"></div>
        </div>\n`;
    });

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
        .clip { position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: ${SOURCE_Z_BASE.beats + 1}; }

        .beat-flash {
            width: 100%; height: 100%;
            ${backgroundStyle}
            mix-blend-mode: ${flashBlendMode};
            opacity: 0; pointer-events: none;
            animation: pulseVignette ${flashDuration}s ease-out forwards;
        }

        @keyframes pulseVignette {
            0% { opacity: 0; }
            ${peakPercent} { opacity: ${flashIntensity}; }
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
    <div id="root" data-composition-id="beats_scene" data-width="${config.project.resolution.width}" data-height="${config.project.resolution.height}" data-duration="${totalDuration}">
${beatsHTML}    </div>
    <script>
        window.__timelines = window.__timelines || {};
        window.__timelines["beats_scene"] = document.querySelector('[data-composition-id="beats_scene"]');
    </script>
</body>
</html>`;

    if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });
    fs.writeFileSync(path.join(compDir, 'beats_scene.html'), html, 'utf8');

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
    // z = база источника beats в flat_host (5000) + 1 из .clip.
    const beatRecords = activeBeats.map((t, i) => makeRecord({
        id: `flash-clip-${i}`,
        kind: 'accent',
        file: 'beats',
        zone: 'beats',
        z: SOURCE_Z_BASE.beats + 1,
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