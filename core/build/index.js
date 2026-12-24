/**
 * Файл: core/build/index.js
 * Версия: 4.3.1 (Clean Root Orchestrator: Reactors & Gates delegated to reactors.js)
 * Описание: Главный оркестратор HTML-каркаса. #root находится на верхнем уровне
 * под <body> по стандарту HyperFrames, #universe внутри него изолирует трансформации.
 * Вся генерация аудио-реакторов и Time-Gates выполняется в core/build/reactors.js.
 */

import fs from 'fs';
import path from 'path';
import { loadConfigs, createLogger } from '../config_loader.js';
import { mergeLayerMaps, makeRecord, writeLayerMapPart } from './layer_map.js';
import { validateLayerRegistry } from './layer_registry.js';
import { checkReactorTargets } from './reactor_targets.js';
import { expandOverlayNodes } from './overlay_reactors.js';
import { runLint } from './lint.js';
import { buildFlatHost } from './flat_host.js';
import { layerZ } from './layer_z.js';
import { buildHudGraph } from './hud_graph.js';
import { getRenderResolution, isTestMode } from '../utils/render_resolution.js';

try {
    const rootDir = process.cwd();
    // Пишем в тот же debug_log.txt, что и остальные пасы: иначе карта слоёв и
    // результаты линта видны только в консоли и теряются после рендера.
    const log = createLogger(rootDir);
    log("=== СТАРТ ГЕНЕРАЦИИ INDEX.HTML (СБОРКА NODE ENGINE) ===");
    const { config, director, library } = loadConfigs(rootDir);
    
    // Размер кадра решается в одном месте (utils/render_resolution.js):
    // в тестовом режиме с заданным testMode.resolution кадр мельче — рендер быстрее.
    const { width: resW, height: resH } = getRenderResolution(config);
    const isTest = isTestMode(config);
    const duration = isTest ? config.testMode.duration : config.project.totalDuration;    const testStart = isTest ? config.testMode.start : 0;
    
    const renderOffset = testStart;
    const renderEnd = renderOffset + duration;
    const testEnd = renderEnd;
    
    const compDir = path.join(rootDir, 'compositions');

    // ЭТАП 0 объектной модели: сводим карту слоёв из пасов в один отчёт.
    // На кадр не влияет — только фиксирует, что и куда собралось.
    // Полноэкранные оверлеи живут в index.html, мимо пасов, поэтому раньше не попадали
    // ни в карту слоёв, ни в отчёт по классам. Регистрируем их как обычные записи.
    if (director.overlays) {
        const ovRecords = [];
        // Номер и класс берутся из реестра слоёв: у каждой записи есть document и layerIndex.
        // Если в самой настройке номер задан явно — он главнее (частный случай).
        const ovPush = (registryKey, cfg, extra = {}) => {
            const entry = director.layers?.[registryKey] || {};
            const enabled = cfg ? cfg.enabled !== false : false;
            if (!enabled) return;
            ovRecords.push(makeRecord({
                id: registryKey,
                kind: 'overlay',
                file: registryKey,
                zone: 'index',
                z: cfg?.z ?? entry.layerIndex ?? extra.z ?? 0,
                start: 0,
                end: duration,
                blend: extra.blend || 'normal',
                opacity: cfg?.opacity ?? extra.opacity ?? 1,
                layerClass: entry.class || 'grade',
                pool: registryKey
            }));
        };
        ovPush('vignette', director.overlays.vignette);
        ovPush('grain_layer', director.overlays.grain_overlay);
        ovPush('lamp', director.overlays.lamp);
        ovPush('shadow_crush', director.overlays.shadowCrush, { blend: 'multiply' });
        ovPush('screen_flash', director.overlays.accentGlow, { blend: 'screen', opacity: 0 });
        ovPush('color', director.overlays.colorGrade);
        writeLayerMapPart(compDir, 'overlays', ovRecords, log);
    }

    mergeLayerMaps(compDir, log);

    // Реестр слоёв: каждый пул должен быть объявлен с человеческим описанием и классом.
    validateLayerRegistry(director, log);

    // Проверки (карта + разметка) запускаются НИЖЕ, после сборки единого хоста:
    // иначе линтер читает файлы от предыдущей сборки и ругается на уже исправленное.

    // --- 1. ИМПОРТ ВСЕХ АНИМАЦИЙ (@KEYFRAMES) ИЗ БИБЛИОТЕКИ ---
    let cssLibrary = "/* --- LIBRARY KEYFRAMES --- */\n";
    if (library.effectsPool) {
        if (library.effectsPool.movements) {
            Object.entries(library.effectsPool.movements).forEach(([name, keyframes]) => {
                cssLibrary += `        @keyframes ${name} { ${keyframes} }\n`;
            });
        }
        if (library.effectsPool.appearances) {
            Object.entries(library.effectsPool.appearances).forEach(([name, keyframes]) => {
                cssLibrary += `        @keyframes ${name} { ${keyframes} }\n`;
            });
        }
    }

    // --- 2. СБОРКА СТИЛЕЙ СЛОЕВ И ОВЕРЛЕЕВ ---
    // Пыль удалена как механизм: виньетка, шум, лампа и цветокор — отдельные слои.
    // Отдельный colorGrade удалён: цвет задаётся одним механизмом colorFilters
    // (scope: all | section | frame | range), см. ниже.

    const flashBlendMode = director.beatsConfig?.blendMode || "normal";

    const accentsCssPath = path.join(compDir, 'accents_camera.css');
    const accentsHtmlPath = path.join(compDir, 'accents_scene.html');
    const cameraShakeCss = fs.existsSync(accentsCssPath) ? fs.readFileSync(accentsCssPath, 'utf8') : '';
    // Тряска от акцентов теперь живёт НА КАДРАХ (класс fx-accent-shake), а не на хосте:
    // иначе её нельзя выключить для отдельного файла через director.fxExclude.
    const shakeClass = '';
    const subsShakeClass = fs.existsSync(accentsCssPath) ? 'global-subs-counter' : '';
    const accentsBlendMode = director.accents?.videoGlitches?.blendMode || "screen";

    // Монтируем акценты только если в композиции есть хоть один временной элемент.
    // Пустая композиция не рисуется, но занимает хост и создаёт ложное впечатление,
    // что глитч-вставки работают.
    let accentsHasClips = false;
    try {
        accentsHasClips = /data-start\s*=\s*"/i.test(fs.readFileSync(accentsHtmlPath, 'utf8'));
    } catch { accentsHasClips = false; }

    // Акценты переехали в общий визуальный документ (чанк accents).
    // Вернуть отдельный хост: director.flat.keepAccentsHost = true
    const accentsHtmlLayer = (accentsHasClips && director.flat?.keepAccentsHost === true)
        ? `\n            <!-- 4.6 АКЦЕНТЫ -->\n            <div id="host-accents" data-composition-id="accents_scene" class="composition-layer clip" style="z-index: 9999; pointer-events: none; mix-blend-mode: ${accentsBlendMode};" data-start="0" data-duration="${duration}" data-track-index="46" data-composition-src="compositions/accents_scene.html"></div>` 
        : (accentsHasClips ? '<!-- акценты перенесены в общий визуальный документ -->' : '<!-- акценты: глитч-вставок нет (в конфиге не заданы видео), хост не монтируется -->');

    // Оверлей «придавливания теней»: строка или объект с настройками.
    // Настройки (источник, сила, затухание) читает reactors.js, здесь нужен только стиль.
    const shadowCrushCfg = director.overlays?.shadowCrush;
    const shadowKey = (typeof shadowCrushCfg === 'string' ? shadowCrushCfg : shadowCrushCfg?.style) || "shadow_crush_default";
    // Оверлеи объявлены объектами: style + z + enabled. Строку тоже принимаем (старый формат).
    // ЗАСВЕТКА-АКЦЕНТ (не переход!): один слой, яркость ведёт огибающая из реакторов.
    const flashCfg = director.overlays?.accentGlow || director.overlays?.screenFlash;
    const flashKey = (typeof flashCfg === 'string' ? flashCfg : flashCfg?.style) || "screen_flash_white";
    const shadowCrushEnabled = !!shadowCrushCfg && shadowCrushCfg !== 'none' && shadowCrushCfg?.enabled !== false;
    const accentGlowEnabled = !!flashCfg && flashCfg !== 'none' && flashCfg?.enabled !== false;
    const shadowCss = library.effectsPool?.overlayStyles?.[shadowKey] || "background: #000000; mix-blend-mode: multiply;";
    const flashCss = library.effectsPool?.overlayStyles?.[flashKey] || "background: #ffffff; mix-blend-mode: screen;";

    // Виньетка и зерно — обычные полноэкранные слои. Плотность виньетки задаёт реактор
    // (см. director.overlays.vignette: base + strength), поэтому inline-opacity здесь нет.
    const vignetteCfg = director.overlays?.vignette || null;
    const grainCfg = director.overlays?.grain_overlay || null;
    const vignetteCss = library.effectsPool?.overlayStyles?.[vignetteCfg?.style] || "";
    const grainCss = library.effectsPool?.overlayStyles?.[grainCfg?.style] || "";

    // Движение оверлея задаётся настройкой, а не кодом:
    //   "motion": { "keyframes": "grain_drift", "duration": 6, "timing": "steps(24)", "iterations": "infinite" }
    // Ключевые кадры берутся из library.effectsPool.movements и уже присутствуют в документе.
    const overlayMotionCss = (cfg) => {
        const m = cfg?.motion;
        if (!m || !m.keyframes) return '';
        const dur = m.duration ?? 6;
        const timing = m.timing || 'linear';
        const iter = m.iterations ?? 'infinite';
        return `animation: ${m.keyframes} ${dur}s ${timing} ${iter}; `;
    };

    // Области действия оверлеев: та же модель, что у цвета.
    //   "scope": "all" | "section" (value) | "frame" (value) | "range" (from/to)
    // Возвращает список окон; на каждое окно создаётся отдельный элемент с data-overlay.
    // Окна кадров: нужны, чтобы исключать отдельные файлы из оверлеев и реакторов.
    let sceneWindows = [];
    try {
        sceneWindows = JSON.parse(fs.readFileSync(path.join(compDir, 'scene_windows.json'), 'utf8')) || [];
    } catch { /* расписания нет — исключения просто не сработают */ }

    const overlayWindows = (cfg) => {
        const scope = cfg?.scope || 'all';
        let base;
        if (scope === 'section') {
            const w = sectionWindow(cfg.value);
            if (!w) { log(`⚠️ Оверлей: часть «${cfg.value}» не найдена`); return []; }
            base = [{ ...w, label: `часть ${cfg.value}` }];
        } else if (scope === 'frame') {
            base = frameWindows.filter(w => w.base === cfg.value).map(w => ({ start: w.start, end: w.end, label: `кадр ${cfg.value}` }));
            if (!base.length) log(`⚠️ Оверлей: кадр «${cfg.value}» не найден в расписании`);
        } else if (scope === 'range') {
            base = [{ start: Number(cfg.from ?? 0), end: Number(cfg.to ?? config.project.totalDuration), label: `интервал ${cfg.from}–${cfg.to}` }];
        } else {
            base = [{ start: 0, end: config.project.totalDuration, label: 'весь клип' }];
        }

        // Исключения по файлам: вырезаем из окон те отрезки, где играет указанный кадр.
        const excluded = (Array.isArray(cfg?.excludeFiles) ? cfg.excludeFiles : []).map(f => String(f).toLowerCase());
        if (!excluded.length) return base;
        const cut = sceneWindows
            .filter(w => excluded.includes(String(w.file).toLowerCase()))
            .map(w => ({ start: Math.max(0, Number(w.start) - 0.12), end: Number(w.end) }));
        if (!cut.length) {
            log(`⚠️ Оверлей ${cfg?.style || ''}: файлы из excludeFiles не найдены в монтаже`);
            return base;
        }

        const result = [];
        for (const w of base) {
            let pieces = [{ start: w.start, end: w.end }];
            for (const c of cut) {
                const next = [];
                for (const p of pieces) {
                    if (c.end <= p.start || c.start >= p.end) { next.push(p); continue; }
                    if (c.start > p.start) next.push({ start: p.start, end: Math.min(c.start, p.end) });
                    if (c.end < p.end) next.push({ start: Math.max(c.end, p.start), end: p.end });
                }
                pieces = next;
            }
            for (const p of pieces) result.push({ ...p, label: w.label });
        }
        return result;
    };

    // Собирает элементы оверлея по его окнам. innerStyle — то, что относится к слою.
    const overlayMarkup = (key, cfg, css, extraStyle = '') => {
        if (!cfg || cfg.enabled === false) return '';
        return overlayWindows(cfg).map((w, i) => {
            const start = isTest ? Math.max(w.start, testStart) : w.start;
            const end = isTest ? Math.min(w.end, testEnd) : w.end;
            const dur = end - start;
            if (dur <= 0.05) return '';
            const renderStart = isTest ? (start - testStart) : start;
            const id = i === 0 ? `${key}-layer` : `${key}-layer-${i}`;
            return `<div id="${id}" data-overlay="${key}" class="fullscreen-overlay clip" style="z-index: ${cfg.z ?? 97}; ${extraStyle}${css}" data-start="${renderStart.toFixed(3)}" data-duration="${dur.toFixed(3)}"></div>`;
        }).filter(Boolean).join('\n            ');
    };


    // Стиль берётся из lighting (там градиент и анимация качания) либо из overlayStyles.
    const lampCfg = director.overlays?.lamp || null;    const lampCss = library.effectsPool?.lighting?.[lampCfg?.style]
        || library.effectsPool?.overlayStyles?.[lampCfg?.style]
        || "";

    // ПЕРЕХОДЫ НА СТЫКАХ. Один механизм, разные пресеты (чёрный, белый, жёлтый…).
    // Точки бывают двух родов:
    //   auto  — стыки, помеченные в пуле (cutOn) → их пишет images.js в cut_points.json;
    //   cuts  — заданные руками: число или объект { at, style, duration, animation, z }.
    // Переход на стыке: по умолчанию центрируется 50/50 вокруг `at` (dur/2 до и dur/2 после).
    // Если заданы `leadIn` и/или `leadOut` (в секундах до и после стыка), окно строится асимметрично:
    // start = at - leadIn, dur = leadIn + leadOut — удобно для быстрого входа и долгого остывания.
    let cutTransitionHtml = "";
    const flashCutsPath = path.join(compDir, 'cut_points.json');
    const cutTransitionCfgs = director.overlays?.cutTransition || null;

    const buildCutElements = (cuts, baseCfg, prefix) => cuts.map((cut, i) => {
        const isObj = cut && typeof cut === 'object';
        const at = Number(isObj ? (cut.at ?? cut.time) : cut);
        if (!Number.isFinite(at)) return '';
        const rawLeadIn = isObj && cut.leadIn !== undefined ? Number(cut.leadIn) : Number(baseCfg.leadIn);
        const rawLeadOut = isObj && cut.leadOut !== undefined ? Number(cut.leadOut) : Number(baseCfg.leadOut);
        const hasAsym = Number.isFinite(rawLeadIn) || Number.isFinite(rawLeadOut);
        const baseDur = Number(isObj && cut.duration > 0 ? cut.duration : baseCfg.duration) || 0.3;
        const leadIn = hasAsym ? Math.max(0, Number.isFinite(rawLeadIn) ? rawLeadIn : baseDur / 2) : baseDur / 2;
        const leadOut = hasAsym ? Math.max(0, Number.isFinite(rawLeadOut) ? rawLeadOut : baseDur / 2) : baseDur / 2;
        const dur = Math.max(0.05, leadIn + leadOut);
        const styleKey = (isObj && cut.style) || baseCfg.style || "screen_flash_white";
        const libStyles = library.effectsPool?.overlayStyles || {};
        // Если пресета нет, нельзя подставлять имя как CSS: получится невидимый переход.
        if (!libStyles[styleKey]) log(`⚠️ Переход на ${at}с: пресет «${styleKey}» не найден в library.overlayStyles — использую белый`);
        const styleCss = libStyles[styleKey] || libStyles.screen_flash_white || "background: #ffffff; mix-blend-mode: screen;";
        const anim = (isObj && cut.animation) || baseCfg.animation || "black_flash_cut";
        const z = isObj && cut.z !== undefined ? cut.z : (baseCfg.z ?? 10200);
        const rawOpacity = (isObj && cut.opacity !== undefined) ? Number(cut.opacity) : Number(baseCfg.opacity);
        const cutMaxCss = Number.isFinite(rawOpacity) ? `--cut-max: ${Math.max(0, Math.min(1, rawOpacity))}; ` : '';
        const start = Math.max(0, at - leadIn);
        if (isTest && (at < testStart || at > testEnd)) return '';
        // Окно элемента задаём напрямую, а анимацию запускаем без задержки:
        // отложенные анимации растеризатор не проигрывает, и переход не появлялся.
        const localStart = isTest ? start - testStart : start;
        return `\n            <div id="${prefix}-${i}" class="fullscreen-overlay clip" style="z-index: ${z}; ${cutMaxCss}${styleCss} animation: ${anim} ${dur}s linear forwards;" data-start="${localStart.toFixed(3)}" data-duration="${dur.toFixed(3)}"></div>`;
    }).filter(Boolean).join('');

    if (cutTransitionCfgs) {
        if (cutTransitionCfgs.auto && cutTransitionCfgs.auto.enabled !== false) {
            const autoCfg = cutTransitionCfgs.auto;
            if (fs.existsSync(flashCutsPath)) {
                try {
                    const cuts = JSON.parse(fs.readFileSync(flashCutsPath, 'utf8')) || [];
                    cutTransitionHtml += buildCutElements(cuts, autoCfg, 'auto-transition');
                    if (cuts.length) log(`⚫ Переходов на стыках (авто): ${cuts.length}`);
                } catch (e) { log(`⚠️ Не удалось прочитать cut_points.json: ${e.message}`); }
            }
        }
        if (Array.isArray(cutTransitionCfgs.cuts) && cutTransitionCfgs.cuts.length) {
            cutTransitionHtml += buildCutElements(cutTransitionCfgs.cuts, cutTransitionCfgs, 'cut-transition');
            log(`⚪ Переходов на стыках (заданных): ${cutTransitionCfgs.cuts.length}`);
        }
    }

    // Старые форматы whiteFlash/blackFlash удалены: их заменяет cutTransition.


    // Единый визуальный хост: все слои сцены и эффектов в одном документе, бленд ставится
    // на каждый слой. Host-слот с z-index сам создаёт группу, поэтому блендинг между
    // разными хостами невозможен — только внутри одного. Прежняя разводка на четыре хоста
    // удалена (v5.67), флаг singleVisualHost больше не нужен.
    // ЦВЕТ: единый механизм с четырьмя областями. Один слой = один пресет + одно окно.
    //   "colorFilters": [
    //     { "scope": "all",     "preset": "grade_soft" },
    //     { "scope": "section", "value": "drop",     "preset": "grade_cold" },
    //     { "scope": "frame",   "value": "bar-31",   "preset": "grade_mono" },
    //     { "scope": "range",   "from": 20, "to": 21.5, "preset": "vintage_fade" }
    //   ]
    // Прежний sectionTypeRules[часть].globalFilter поддерживается как сокращённая запись.
    const structure = (director.songStructure || config.songStructure).sort((a, b) => a.time - b.time);
    const sectionRulesMap = director.sectionTypeRules || config.sectionTypeRules || {};
    const colorZ = director.layers?.color?.layerIndex ?? director.overlays?.globalFilter?.z ?? 10080;
    let globalFilterLayers = "";
    let filterIndex = 0;

    const sectionWindow = (type) => {
        const i = structure.findIndex(s => s.type === type);
        if (i < 0) return null;
        return { start: structure[i].time, end: i < structure.length - 1 ? structure[i + 1].time : config.project.totalDuration };
    };

    // Расписание кадров для области "frame"
    let frameWindows = [];
    try {
        const raw = JSON.parse(fs.readFileSync(path.join(compDir, 'front_from_scenes.json'), 'utf8'));
        frameWindows = raw.map(e => ({
            base: path.basename(e.file).replace(/-prlx-b-?\d+/i, '').replace(/\.[^.]+$/, ''),
            start: e.absStart,
            end: e.absEnd
        }));
    } catch { /* расписания нет — область frame просто не сработает */ }

    const baseColorEntries = Array.isArray(director.colorFilters) && director.colorFilters.length
        ? director.colorFilters
        : Object.entries(sectionRulesMap)
            .filter(([, r]) => r && r.globalFilter && r.globalFilter !== 'none')
            .map(([type, r]) => ({ scope: 'section', value: type, preset: r.globalFilter }));
    const extraColorEntries = Array.isArray(director.extraColorFilters) ? director.extraColorFilters : [];
    const colorEntries = [...baseColorEntries, ...extraColorEntries];

    for (const entry of colorEntries) {
        if (entry && entry.enabled === false) continue;
        const preset = entry.preset || entry.filter;
        if (!preset || preset === 'none') continue;
        const presetCss = library.effectsPool?.globalFilters?.[preset] || preset;

        const windows = [];
        if (entry.scope === 'all') {
            windows.push({ start: 0, end: config.project.totalDuration, label: 'весь клип' });
        } else if (entry.scope === 'section') {
            const w = sectionWindow(entry.value);
            if (w) windows.push({ ...w, label: `часть ${entry.value}` });
            else log(`⚠️ Цвет: часть «${entry.value}» не найдена в структуре`);
        } else if (entry.scope === 'frame') {
            for (const w of frameWindows) if (w.base === entry.value) windows.push({ start: w.start, end: w.end, label: `кадр ${entry.value}` });
            if (!windows.length) log(`⚠️ Цвет: кадр «${entry.value}» не найден в расписании`);
        } else if (entry.scope === 'range') {
            windows.push({ start: Number(entry.from ?? 0), end: Number(entry.to ?? config.project.totalDuration), label: `интервал ${entry.from}–${entry.to}` });
        }

        for (const w of windows) {
            const absStart = w.start;
            const absEnd = w.end;
            if (isTest && (absEnd <= testStart || absStart >= testEnd)) continue;
            const start = isTest ? Math.max(absStart, testStart) : absStart;
            const end = isTest ? Math.min(absEnd, testEnd) : absEnd;
            const blockDur = end - start;
            if (blockDur <= 0.05) continue;
            const renderStart = isTest ? (start - testStart) : start;
            globalFilterLayers += `\n            <!-- ЦВЕТ: ${w.label} ← ${preset} -->\n            <div id="color-filter-${filterIndex}" class="clip" style="position: absolute; inset: 0; z-index: ${colorZ + filterIndex}; pointer-events: none; ${presetCss}" data-start="${renderStart.toFixed(3)}" data-duration="${blockDur.toFixed(3)}"></div>\n`;
            filterIndex += 1;
        }
    }
    if (filterIndex) log(`🎨 Цветовых слоёв: ${filterIndex}`);

    {
        const chunkDir = path.join(compDir, '_chunks');
        if (!fs.existsSync(chunkDir)) fs.mkdirSync(chunkDir, { recursive: true });
        fs.writeFileSync(
            path.join(chunkDir, '_chunk_filter.json'),
            JSON.stringify({ css: '', body: globalFilterLayers, svg: '' }),
            'utf8'
        );
    }

    // НАКЛАДКИ — в общий документ. Один документ, один порядок, номера из реестра слоёв.
    {
        const ovZ = {
            vignette: layerZ(director, 'vignette', 10110),
            grain: layerZ(director, 'grain_layer', 10120),
            lamp: layerZ(director, 'lamp', 10130),
            shadow: layerZ(director, 'shadow_crush', 10140),
            glow: layerZ(director, 'screen_flash', 10150)
        };
        const ovCss = `
        /* reactors.css подключён к документу ради правил накладок (прозрачность по --drums).
           Его правило #root гасим: общая тряска кадра живёт в index.html, иначе она
           применилась бы дважды — к index и к этому документу. */
        #root { animation: none !important; transform: none !important; filter: none !important; }
        .fullscreen-overlay { position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; }
        /* Базовая видимость лампы: если реактор не сработает, накладка всё равно видна.
           Виньетка сюда НЕ входит: её сила приходит инлайном из конфига (как у зерна),
           иначе получалось два источника силы — правило и инлайн-стиль пресета.
           Побеждал инлайн, и оба поля конфига становились мёртвыми. */
        [data-overlay="lamp"] { opacity: ${lampCfg?.opacity ?? lampCfg?.base ?? 1}; }
        [data-overlay="accentGlow"] { opacity: 0; }
        #shadow-crush-overlay { z-index: ${ovZ.shadow}; ${shadowCss} }
        #accent-glow { z-index: ${ovZ.glow}; ${flashCss} }`;

        const ovBody = [
            // Сила виньетки — инлайном из конфига (overlays.vignette.opacity ?? base).
            // Пресет в библиотеке теперь чистый градиент без opacity, поэтому поле живое.
            vignetteCfg?.enabled
                ? overlayMarkup('vignette', { ...vignetteCfg, z: ovZ.vignette }, vignetteCss,
                    `opacity: ${vignetteCfg?.opacity ?? vignetteCfg?.base ?? 0.55}; `)
                : '',
            lampCfg?.enabled ? overlayMarkup('lamp', { ...lampCfg, z: ovZ.lamp }, lampCss, lampCfg?.source ? '' : `opacity: ${lampCfg?.opacity ?? 1}; `) : '',
            grainCfg?.enabled ? overlayMarkup('grain', { ...grainCfg, z: ovZ.grain }, grainCss, `opacity: ${grainCfg?.opacity ?? 0.07}; ${grainCfg?.blend ? `mix-blend-mode: ${grainCfg.blend}; ` : ''}${overlayMotionCss(grainCfg)}`) : '',
            shadowCrushEnabled ? `<div id="shadow-crush-overlay" data-overlay="shadow_crush" class="fullscreen-overlay clip" data-start="0" data-duration="${duration}"></div>` : '',
            accentGlowEnabled ? `<div id="accent-glow" data-overlay="accentGlow" class="fullscreen-overlay clip" data-start="0" data-duration="${duration}"></div>` : '',
            cutTransitionHtml
        ].filter(Boolean).join('\n            ');

        const chunkDir = path.join(compDir, '_chunks');
        if (!fs.existsSync(chunkDir)) fs.mkdirSync(chunkDir, { recursive: true });
        fs.writeFileSync(
            path.join(chunkDir, '_chunk_overlays.json'),
            JSON.stringify({ css: ovCss, body: ovBody, svg: '' }),
            'utf8'
        );
        const ovCount = [vignetteCfg?.enabled, lampCfg?.enabled, grainCfg?.enabled, shadowCrushEnabled, accentGlowEnabled].filter(Boolean).length;
        log(`🧱 Накладок в общем документе: ${ovCount} (+ переходы)`);
    }

    const flatHostPath = buildFlatHost({ compDir, config, log });
    if (!flatHostPath || !fs.existsSync(flatHostPath)) {
        throw new Error('Единый визуальный хост не собран: нет compositions/visuals.html');
    }

    // Проверки запускаются ПОСЛЕ записи index.html: линтеру нужно знать,
    // какие композиции реально смонтированы, а какие лежат как промежуточные файлы пасов.
    // Имя без «flat»: «плоский» потеряло смысл, когда последний слой переехал внутрь.
    const visualHostsHtml = `<div id="host-visuals" data-composition-id="visuals" class="composition-layer clip ${shakeClass}" style="mix-blend-mode: normal; z-index: 10;" data-start="0" data-duration="${duration}" data-track-index="1" data-composition-src="compositions/visuals.html"></div>`;

    let subsHtmlLayer = "";
    const subPathConfig = config.media?.subtitlesFile;
    const subsCompositionPath = path.join(compDir, 'subs_scene.html');
    
    if (director.subtitlesConfig?.enabled !== false && subPathConfig && subPathConfig.trim() !== '' && fs.existsSync(path.join(rootDir, subPathConfig)) && fs.existsSync(subsCompositionPath)) {
        subsHtmlLayer = `\n            <div id="host-subs" data-composition-id="subs_scene" class="composition-layer clip ${subsShakeClass}" style="z-index: 10000;" data-start="0" data-duration="${duration}" data-track-index="5" data-composition-src="compositions/subs_scene.html"></div>`;
        log("📝 Слой субтитров успешно подключен.");
    }

    // Фронт-слой ВЫШЕ субтитров: камень и финальный титр должны перекрывать текст.
    const frontCompositionPath = path.join(compDir, 'visuals_front_scene.html');
    // Верхний слой (камень, рамка, слова, титр) перенесён в общий документ.
    // Вернуть отдельный хост: director.flat.keepFrontHost = true
    const frontHtmlLayer = (fs.existsSync(frontCompositionPath) && director.flat?.keepFrontHost === true)
        ? `\n            <div id="host-visuals-front" data-composition-id="visuals_front_scene" class="composition-layer clip" style="z-index: 10050; pointer-events: none;" data-start="0" data-duration="${duration}" data-track-index="47" data-composition-src="compositions/visuals_front_scene.html"></div>`
        : '<!-- верхний слой перенесён в общий визуальный документ -->';

    // (фильтр по частям считается выше, до сборки хоста)
    let globalFilterLayersLegacy = "";

    // ТЕСТОВЫЙ РЕЖИМ: рамка на входе секции + её название в углу
    let testOverlay = "";
    if (isTest) {
        const hudOn = config.testMode.hud !== false;
        const labelParts = [];
        let labelIndex = 0;
        structure.forEach((blk, i) => {
            const absStart = blk.time;
            const absEnd = (i < structure.length - 1) ? structure[i + 1].time : config.project.totalDuration;
            if (absEnd <= testStart || absStart >= testEnd) return;
            const start = Math.max(0, absStart - testStart);
            // Подпись части висит ровно свой отрезок: от начала части до её конца
            // (или до конца тестового окна, если часть длиннее).
            const labelDur = Math.min(absEnd, testEnd) - Math.max(absStart, testStart);
            if (labelDur <= 0.1) return;
            const boxStyle = "position: absolute; inset: 0; z-index: 10001; pointer-events: none; border: 6px solid rgba(255, 255, 255, 0.55); box-sizing: border-box;";
            // Подпись части ниже таймкода, чтобы они не спорили за угол.
            const textStyle = "position: absolute; left: 2%; top: 64px; z-index: 10002; pointer-events: none; font-family: sans-serif; font-size: 18px; letter-spacing: 0.5px; color: #cfcfcf; background: rgba(0, 0, 0, 0.6); padding: 5px 9px; border-radius: 4px;";
            const n = i;
            // Рамка — индикатор ВХОДА в часть, а не постоянная окантовка.
            // CSS-анимацию сюда вешать нельзя: она считается от нуля документа
            // и к моменту 23-й секунды уже закончится. Поэтому рамка — серия
            // коротких окон с убывающей прозрачностью: 1.2 с на вспышку и угасание.
            const flashSteps = [
                { dur: 0.15, alpha: 1.0 },
                { dur: 0.15, alpha: 0.85 },
                { dur: 0.2, alpha: 0.6 },
                { dur: 0.2, alpha: 0.38 },
                { dur: 0.25, alpha: 0.2 },
                { dur: 0.25, alpha: 0.1 }
            ];
            let stepOffset = 0;
            let stepIndex = 0;
            for (const st of flashSteps) {
                const visible = Math.min(st.dur, labelDur - stepOffset);
                if (visible <= 0.02) break;
                const alpha = st.alpha;
                const stepStyle = boxStyle.replace('0.55', alpha.toFixed(2));
                labelParts.push(`\n            <div id="test-section-box-${n}-${stepIndex++}" class="clip" style="${stepStyle}" data-start="${(start + stepOffset).toFixed(3)}" data-duration="${visible.toFixed(3)}"></div>`);
                stepOffset += st.dur;
            }
            if (hudOn) {
                labelParts.push(`\n            <div id="test-section-name-${n}" class="clip" style="${textStyle}" data-start="${start.toFixed(3)}" data-duration="${labelDur.toFixed(3)}">${blk.name}</div>`);
            }
        });

        // ТАЙМКОД: не JS-часами, а тиками по 0.2 с (5 раз в секунду). Рендер идёт seek'ом,
        // живые часы показали бы время машины, а timed-элементы точны на каждом кадре.
        if (hudOn) {
            const hudStyle = "position: absolute; left: 2%; top: 20px; z-index: 10005; pointer-events: none; font-family: monospace; font-size: 26px; line-height: 1; color: #f2f2f2; text-shadow: 0 0 6px rgba(0,0,0,0.95);";
            const total = Number(config.project.totalDuration) || duration;
            const totalMm = String(Math.floor(total / 60)).padStart(2, '0');
            const totalSs = (total % 60).toFixed(1).padStart(4, '0');
            const hudTimeStep = 0.2;
            for (let t = 0; t < duration; t += hudTimeStep) {
                const absT = testStart + t;
                const mm = String(Math.floor(absT / 60)).padStart(2, '0');
                const ss = String(Math.floor(absT % 60)).padStart(2, '0');
                const ds = Math.floor((absT % 1) * 10);
                const stepDur = Math.min(hudTimeStep, duration - t);
                labelParts.push(`\n            <div id="test-hud-time-${Math.round(t * 10)}" class="clip" style="${hudStyle}" data-start="${t.toFixed(3)}" data-duration="${stepDur.toFixed(3)}">${mm}:${ss}.${ds} <span style="font-size:16px; color:#9a9a9a;">/ ${totalMm}:${totalSs}</span></div>`);
            }

            // ШКАЛА КЛИПА: тонкая полоса внизу с заливкой и бегунком.
            // Нужна, чтобы на глаз определять, где мы внутри клипа и где резать.
            const totalDur = total > 0 ? total : duration;
            const startPct = Math.max(0, Math.min(100, (testStart / totalDur) * 100));
            const endPct = Math.max(0, Math.min(100, ((testStart + duration) / totalDur) * 100));
            const trackStyle = "position: absolute; left: 2%; width: 96%; bottom: 42px; height: 2px; background: rgba(255,255,255,0.28); z-index: 10006; pointer-events: none;";
            const fillStyle = "position: absolute; left: 0; top: 0; height: 2px; background: rgba(255,255,255,0.85); z-index: 10007; pointer-events: none;";
            const dotStyle = "position: absolute; right: -6px; top: -5px; width: 12px; height: 12px; border-radius: 50%; background: #ffffff; box-shadow: 0 0 8px rgba(0,0,0,0.8); z-index: 10008;";
            const hudBarId = 'hud_progress';
            // Заливка живёт ВНУТРИ дорожки: тогда её ширину и позицию считать от неё,
            // а не от всего кадра. Иначе бегунок уезжает в верхний край экрана.
            labelParts.push(`\n            <style>@keyframes ${hudBarId} { 0% { width: ${startPct.toFixed(3)}%; } 100% { width: ${endPct.toFixed(3)}%; } }</style>`);
            labelParts.push(`\n            <div id="test-hud-track" class="clip" style="${trackStyle}" data-start="0" data-duration="${duration.toFixed(3)}"><div id="test-hud-fill" style="${fillStyle} animation: ${hudBarId} ${duration.toFixed(3)}s linear forwards;"><div id="test-hud-dot" style="${dotStyle}"></div></div></div>`);

            // Статические элементы HUD (засечки частей, засечки кадров, график баса)
            // складываются в ОДИН timed-контейнер: ~1400 отдельных clip-элементов на полном клипе
            // вешают линтер HyperFrames.
            const staticHudChildren = [];

            // Отметки границ частей и кадров выровнены по той же сетке left:2% / width:96%,
            // что и шкала прогресса (#test-hud-track) и SVG-график (#test-hud-env),
            // чтобы бегунок проходил ровно через засечки и пики кривой.
            const tickChildren = [];
            structure.forEach((blk) => {
                if (blk.time <= testStart || blk.time >= testStart + duration) return;
                const pct = ((blk.time - testStart) / duration) * 100;
                const tickStyle = `position: absolute; left: ${pct.toFixed(3)}%; bottom: 12px; width: 1px; height: 32px; background: rgba(255,255,255,0.5); pointer-events: none;`;
                tickChildren.push(`<div style="${tickStyle}"></div>`);
            });

            frameWindows.forEach((w) => {
                const rel = isTest ? w.start : w.start - testStart;
                if (rel <= 0 || rel >= duration) return;
                const pct = (rel / duration) * 100;
                const tickStyle = `position: absolute; left: ${pct.toFixed(3)}%; bottom: 12px; width: 1px; height: 12px; background: rgba(255,255,255,0.35); pointer-events: none;`;
                tickChildren.push(`<div style="${tickStyle}"></div>`);
            });

            if (tickChildren.length > 0) {
                staticHudChildren.push(`<div style="position: absolute; left: 2%; width: 96%; top: 0; bottom: 0; pointer-events: none;">${tickChildren.join('')}</div>`);
            }

            // ГРАФИК ОГИБАЮЩЕЙ над шкалой: одна векторная <svg id="test-hud-env" class="clip">
            // вместо сотен div-столбиков (см. docs/HUD_SVG_TASK.md и core/build/hud_graph.js).
            const { svgHtml, legendHtml } = buildHudGraph({
                rootDir,
                config,
                director,
                testStart,
                duration,
                log
            });
            if (svgHtml) {
                labelParts.push(svgHtml);
            }
            if (legendHtml) {
                staticHudChildren.push(legendHtml);
            }

            if (staticHudChildren.length > 0) {
                labelParts.push(`\n            <div id="test-hud-static" class="clip" style="position: absolute; inset: 0; z-index: 10005; pointer-events: none;" data-start="0" data-duration="${duration.toFixed(3)}">${staticHudChildren.join('')}</div>`);
            }
        }
        testOverlay = labelParts.join('');
    }

    const html = `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>${config.project.name}</title>
    <link rel="stylesheet" href="compositions/reactors.css">
    <style>
        body { margin: 0; background: #000; overflow: hidden; }
        
        /* Корневая композиция HyperFrames (строго первый элемент в body) */
        #root { position: absolute; width: ${resW}px; height: ${resH}px; overflow: hidden; transform-origin: center center; }
        
        /* Внутренний контейнер для сложения трансформаций (Катарсис поверх барабанов на #root) */
        #universe { position: absolute; top: 0; left: 0; width: 100%; height: 100%; transform-origin: center center; will-change: transform, filter; }
        
        .composition-layer { position: absolute; top: 0; left: 0; width: 100%; height: 100%; }
        
        .fullscreen-overlay {
            position: absolute; top: 0; left: 0; width: 100%; height: 100%;
            pointer-events: none; opacity: 0;
        }
        
        #host-subs { text-align: center; }

${cssLibrary}
${cameraShakeCss}
    </style>
</head>
<body>
    <div id="root" data-composition-id="root_scene" data-width="${resW}" data-height="${resH}" data-duration="${duration}">
        <div id="universe">
            <div id="host-audio" data-composition-id="audio_scene" class="composition-layer clip" data-start="0" data-duration="${duration}" data-track-index="-1" data-composition-src="compositions/audio_scene.html"></div>
            
            ${visualHostsHtml}
            
            <!-- Пыль удалена: виньетка, шум, лампа и цветокор стали отдельными слоями -->
            
            <!-- Вспышки по битам переехали в общий визуальный документ (чанк beats),
                 отдельный хост больше не нужен. Вернуть: director.flat.keepBeatsHost = true -->
            ${director.flat?.keepBeatsHost === true ? `<div id="host-beats" data-composition-id="beats_scene" class="composition-layer clip" style="mix-blend-mode: ${flashBlendMode}; z-index: 95; pointer-events: none;" data-start="0" data-duration="${duration}" data-track-index="45" data-composition-src="compositions/beats_scene.html"></div>` : ''}
            
            ${subsHtmlLayer}
            ${frontHtmlLayer}
            <!-- Цвет задаётся слоями color-filter-* внутри общего документа -->
            <!-- Накладки (виньетка, зерно, лампа, затемнение, засветка, переходы) тоже внутри
                 общего документа — чанк overlays. Здесь их больше нет. -->

            ${testOverlay}
            ${accentsHtmlLayer}
            ${globalFilterLayersLegacy}
        </div>
    </div>
    <script>
        window.__timelines = window.__timelines || {};
        window.__timelines["root_scene"] = document.querySelector('[data-composition-id="root_scene"]');
    </script>
</body>
</html>`;

    const indexPath = path.join(rootDir, 'index.html');
    fs.writeFileSync(indexPath, html, 'utf8');
    log(`✅ ${indexPath} успешно сгенерирован (Clean Root Orchestrator).`);

    // ЛИНТ ЗДЕСЬ НЕ ЗАПУСКАЕТСЯ, ЕСЛИ ВКЛЮЧЕНЫ ПЛАГИНЫ.
    // Плагины правят окна сюжета ПОСЛЕ этого паса (иначе visuals.html перезапишется),
    // поэтому проверка сейчас видит промежуточное состояние паса images и выдаёт
    // предупреждения про кадры, которые плагин через секунду удалит. Итоговую
    // разметку проверяет core/build/lint_after_plugins.js — после плагинов.
    const pluginsEnabled = Object.values(config.plugins || {})
        .some(p => p && p.enabled === true);
    if (pluginsEnabled) {
        log('🧹 ЛИНТ: сборку проверят после плагинов (они правят окна кадров).');
    } else {
        runLint({
            rootDir,
            compDir,
            library,
            totalDuration: duration,
            strict: director.lint?.strict === true,
            log
        });
    }

    // Проверка целей реакторов: селектор, который ничего не нашёл, молчит —
    // сборка проходит, а слой не реагирует на звук. Ловим это здесь.
    // Автоматические узлы оверлеев добавляем тем же модулем, что и reactors.js,
    // иначе проверка видела бы только ручные узлы.
    expandOverlayNodes(director, log);
    checkReactorTargets({ director, rootDir, log });
} catch (e) {
    console.error("❌ Ошибка в build_index.js:", e.message);
    process.exit(1);
}