import fs from 'fs';
import path from 'path';
import { createLogger, loadConfigs } from '../config_loader.js';

const rootDir = process.cwd();
const log = createLogger(rootDir);

try {
    log("=== СТАРТ СБОРКИ АТМОСФЕРЫ (DUST & NOISE ENGINE) ===");
    
    const { config, director, library } = loadConfigs(rootDir);
    
    const isTest = config.testMode && config.testMode.enabled;
    const totalDuration = isTest ? config.testMode.duration : config.project.totalDuration;
    
    const compDir = path.join(rootDir, 'compositions');

    // Вытягиваем дизайн из библиотеки
    // Вид кадра настраивает режиссёр: director.dust. В config.effects этих полей больше нет.
    const dustCfg = director.dust || {};
    const activeLighting = dustCfg.lightingStyle || "none";
    const activeColorGrade = dustCfg.colorGrade || "none";
    const activeNoise = dustCfg.noiseStyle || "none";
    const activeVignette = dustCfg.vignette || "none";
    const vignetteCSS = activeVignette === "none" ? "box-shadow: none;" : "box-shadow: inset 0 0 150px rgba(0,0,0,0.85);";

    const lightingCSS = library.effectsPool?.lighting?.[activeLighting] || "";
    const colorGradingCSS = library.effectsPool?.colorGrading?.[activeColorGrade] || "";
    const noiseCSS = library.effectsPool?.noiseStyles?.[activeNoise] || "";
    const swingingLampKeyframes = library.effectsPool?.movements?.swingingLamp || "";
    const lampSwayKeyframes = library.effectsPool?.movements?.lamp_sway || "";

    // Подтягиваем SVG-фильтры
    let svgFiltersHTML = `<svg style="position: absolute; width: 0; height: 0;" xmlns="http://www.w3.org/2000/svg">
    <filter id="boil">
        <feTurbulence type="fractalNoise" baseFrequency="0.015" numOctaves="3" result="noise" />
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="3" xChannelSelector="R" yChannelSelector="G" />
    </filter>
</svg>`;
    if (library.effectsPool?.svgFilters) {
        Object.values(library.effectsPool.svgFilters).forEach(svg => svgFiltersHTML += `\n${svg}`);
    }

    let html = `<!DOCTYPE html>
<html>
<head>
    <style>
        body { margin: 0; background: transparent; overflow: hidden; }
        #root { position: absolute; width: 100vw; height: 100vh; overflow: hidden; pointer-events: none; }
        
        /* Обертка теперь управляется нодами из reactors.css (переменная --beat) */
        .texture-wrapper { position: absolute; width: 100%; height: 100%; }

        .vignette-layer {
            position: absolute; top: 0; left: 0; width: 100%; height: 100%;
            ${vignetteCSS}
            z-index: 10;
        }

        .table-lamp-light {
            position: absolute; top: -50%; left: -50%; width: 200%; height: 200%;
            z-index: 11;
            ${lightingCSS}
        }

        @keyframes swingingLamp {
            ${swingingLampKeyframes}
        }

        @keyframes lamp_sway {
            ${lampSwayKeyframes}
        }

        .noise-layer {
            position: absolute; top: -10%; left: -10%; width: 120%; height: 120%;
            z-index: 12;
            ${noiseCSS}
        }

        .color-grading-layer {
            position: absolute; top: 0; left: 0; width: 100%; height: 100%;
            z-index: 15;
            pointer-events: none;
            ${colorGradingCSS}
        }

    </style>
</head>
<body>
    ${svgFiltersHTML}
    <div id="root" data-composition-id="dust_scene" data-width="${config.project.resolution.width}" data-height="${config.project.resolution.height}" data-duration="${totalDuration}">
        <!-- Каждый слой — временной клип: HyperFrames показывает содержимое по data-start.
             Без этого документ считается пустым и не рисуется вовсе. -->
        <div id="dust-vignette" class="vignette-layer clip" data-start="0" data-duration="${totalDuration}"></div>
        <div id="dust-lamp" class="table-lamp-light clip" data-start="0" data-duration="${totalDuration}" style="--total-dur: ${totalDuration}s;"></div>
        <div id="dust-noise" class="noise-layer clip" data-start="0" data-duration="${totalDuration}"></div>
        <div id="dust-grade" class="color-grading-layer clip" data-start="0" data-duration="${totalDuration}"></div>
        <div class="texture-wrapper">
`;

    html += `       </div></div>
    <script>
        window.__timelines = window.__timelines || {};
        window.__timelines["dust_scene"] = document.querySelector('[data-composition-id="dust_scene"]');
    </script>
</body></html>`;

    if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });
    fs.writeFileSync(path.join(compDir, 'dust_scene.html'), html, 'utf8');
    
    log(`✅ УСПЕХ! Атмосфера очищена от захардкоженных битов. Цвет: ${activeColorGrade}`);
} catch (e) { 
    log(`❌ Ошибка в dust.js: ${e.message}`); 
}
