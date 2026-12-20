/**
 * Файл: core/build/reactors.js
 * Версия: 4.7.0 (Strict Gate Edge Detection + Universal Gate Regex)
 * Описание: Полный компилятор аудио-реактивности (bass, melody, vocal, beat, drums) 
 * и стабильных тайм-гейтов в compositions/reactors.css. Все сигналы и гейты компилируются 
 * в единый таймлайн :root (global-audio-reactors) с жесткой фиксацией фронтов вкл/выкл.
 */

import fs from 'fs';
import path from 'path';
import { loadConfigs, createLogger, dataPath } from '../config_loader.js';
import { compileSubtitlesStyles } from './subtitles_compiler.js';
import { expandOverlayNodes } from './overlay_reactors.js';
import { isTestMode } from '../utils/render_resolution.js';

const rootDir = process.cwd();
const log = createLogger(rootDir);

try {
    log("=== СТАРТ СБОРКИ АУДИО-РЕАКТОРОВ (NODE COMPILER) ===");
    
    const { config, director, library } = loadConfigs(rootDir);
    const compDir = path.join(rootDir, 'compositions');

    const FPS = 30;
    const isTest = isTestMode(config);
    const testStart = isTest ? (config.testMode.start || 0) : 0;
    const duration = isTest ? config.testMode.duration : config.project.totalDuration;
    const totalFrames = Math.max(1, Math.ceil(duration * FPS));
    const frameOffset = Math.floor(testStart * FPS);

    function loadSignal(filename, defaultKey) {
        // dataPath() уже вернул абсолютный путь. path.join с абсолютным вторым
        // аргументом склеивает его с rootDir и даёт несуществующий файл —
        // именно из-за этого все сигналы оставались нулевыми.
        const filePath = path.isAbsolute(filename) ? filename : path.join(rootDir, filename);
        if (!fs.existsSync(filePath)) return null;        try { 
            const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (Array.isArray(data)) return data;
            if (data[defaultKey] && Array.isArray(data[defaultKey])) return data[defaultKey];
            if (data.frames && Array.isArray(data.frames)) return data.frames;
            for (let key in data) if (Array.isArray(data[key])) return data[key];
            return null;
        }
        catch (e) { return null; }
    }

    // Определяем источники из режиссерского конфига
    const beatSrc = director.beatsConfig?.sourceFile || 'beats.json';
    const bassSrc = director.bass?.sourceFile || 'bass.json';
    const melodySrc = director.melody?.sourceFile || 'melody.json';
    const vocalSrc = director.vocal?.sourceFile || 'vocal.json';
    const drumsSrc = director.drums?.sourceFile || 'drums.json';

    const beatsData = loadSignal(dataPath(rootDir, beatSrc), 'beats');
    const bassData = loadSignal(dataPath(rootDir, bassSrc), 'bass');
    const melodyData = loadSignal(dataPath(rootDir, melodySrc), 'melody');
    const vocalData = loadSignal(dataPath(rootDir, vocalSrc), 'vocal');
    const drumsData = loadSignal(dataPath(rootDir, drumsSrc), 'drums');

    // Читаем ЗАТУХАНИЕ (Decay) из режиссерского конфига
    const beatDecay = director.beatsConfig?.decay !== undefined ? director.beatsConfig.decay : 0.82;
    const bassDecay = director.bass?.decay !== undefined ? director.bass.decay : 0.90;
    const melodyDecay = director.melody?.decay !== undefined ? director.melody.decay : 0.90;
    const vocalDecay = director.vocal?.decay !== undefined ? director.vocal.decay : 0.90;
    const drumsDecay = director.drums?.decay !== undefined ? director.drums.decay : 0.90;

    const frames = {
        bass: new Array(totalFrames).fill(0),
        melody: new Array(totalFrames).fill(0),
        vocal: new Array(totalFrames).fill(0),
        beat: new Array(totalFrames).fill(0),
        drums: new Array(totalFrames).fill(0)
    };

    const fillFrames = (data, targetArray, decayFactor) => {
        if (!data) return;
        if (data.length > 0 && typeof data[0] === 'number' && data[data.length-1] > 1.0) {
            data.forEach(time => {
                const frameIdx = Math.floor(time * FPS) - frameOffset;
                if (frameIdx >= 0 && frameIdx < totalFrames) targetArray[frameIdx] = 1.0;
            });
            for (let i = 1; i < totalFrames; i++) {
                targetArray[i] = Math.max(targetArray[i], targetArray[i - 1] * decayFactor);
                if (targetArray[i] < 0.02) targetArray[i] = 0; 
            }
        } 
        else {
            for(let i = 0; i < totalFrames; i++) targetArray[i] = data[frameOffset + i] || 0;
        }
    };

    // Применяем Data-Driven затухание для всех каналов
    if (bassData) { fillFrames(bassData, frames.bass, bassDecay); log(`🔊 Сигнал подключен: [audio.bass] (Decay: ${bassDecay})`); }
    if (melodyData) { fillFrames(melodyData, frames.melody, melodyDecay); log(`🎹 Сигнал подключен: [audio.melody] (Decay: ${melodyDecay})`); }
    if (vocalData) { fillFrames(vocalData, frames.vocal, vocalDecay); log(`🎤 Сигнал подключен: [audio.vocal] (Decay: ${vocalDecay})`); }
    if (beatsData) { fillFrames(beatsData, frames.beat, beatDecay); log(`🥁 Сигнал подключен: [audio.beat] (Decay: ${beatDecay})`); }
    if (drumsData) { fillFrames(drumsData, frames.drums, drumsDecay); log(`🥁 Сигнал подключен: [audio.drums] (Decay: ${drumsDecay})`); }

    // Оверлеи объявляют свою реакцию сами: источник сигнала, сила, затухание.
    // Общий модуль — чтобы те же узлы видела и проверка целей в index.js.
    const autoNodes = expandOverlayNodes(director, log);
    if (autoNodes) log(`🎚️ Автоматических узлов от оверлеев: ${autoNodes}`);

    // СТРОГИЙ СБОР ТАЙМ-ГЕЙТОВ (сквозная индексация только для активных гейтов)
    const activeGates = [];
    if (director.audioReactors && director.audioReactors.enabled && director.audioReactors.nodes) {
        let gateCounter = 0;
        director.audioReactors.nodes.forEach((node) => {
            // Выключенный узел не компилируем: его слоя может не быть в этом клипе.
            if (node.enabled === false) return;
            if (node.activeFrom !== undefined && node.activeDuration !== undefined) {
                node.__gateIndex = gateCounter++;
                const gateName = `--gate-${node.__gateIndex}`;
                let startFrame = Math.floor(node.activeFrom * FPS) - frameOffset;
                let endFrame = Math.ceil((node.activeFrom + node.activeDuration) * FPS) - frameOffset;
                if (endFrame < 0 || startFrame >= totalFrames) { startFrame = -1; endFrame = -2; }
                activeGates.push({ name: gateName, startFrame, endFrame, nodeName: node.name });
                log(`🕒 Тайм-гейт зарегистрирован: [${node.name}] ➔ ${gateName} (${node.activeFrom}s – ${(node.activeFrom + node.activeDuration).toFixed(2)}s)`);
            }
        });
    }

    // 1. Генерация глобального CSS @keyframes для аудио-сигналов и тайм-гейтов
    let css = `/* === ДИНАМИЧЕСКИЕ СИГНАЛЫ (AUDIO ENVELOPES & TIME GATES) === */\n`;
    css += `@property --bass { syntax: '<number>'; inherits: true; initial-value: 0; }\n`;
    css += `@property --melody { syntax: '<number>'; inherits: true; initial-value: 0; }\n`;
    css += `@property --vocal { syntax: '<number>'; inherits: true; initial-value: 0; }\n`;
    css += `@property --beat { syntax: '<number>'; inherits: true; initial-value: 0; }\n`;
    css += `@property --drums { syntax: '<number>'; inherits: true; initial-value: 0; }\n`;
    activeGates.forEach(g => {
        css += `@property ${g.name} { syntax: '<number>'; inherits: true; initial-value: 0; }\n`;
    });
    css += `\n`;

    // Определяем, какие аудио-сигналы реально используются в активных узлах реакторов.
    // Неиспользуемые каналы не раздувают @keyframes в reactors.css.
    const usedSignals = new Set();
    if (director.audioReactors && director.audioReactors.enabled && director.audioReactors.nodes) {
        for (const node of director.audioReactors.nodes) {
            if (node.enabled === false) continue;
            const expr = node.formulaParts
                ? node.formulaParts.map(p => p.code || '').join(' ')
                : String(node.formula || '');
            for (const sig of ['--bass', '--melody', '--vocal', '--beat', '--drums']) {
                if (expr.includes(sig)) usedSignals.add(sig);
            }
        }
    }

    // Ограничение плотности ключевых кадров аудио-огибающих:
    // Парсер линтера HyperFrames имеет квадратичную сложность по числу блоков в @keyframes:
    // при ~1600 строках линт идёт ~17 с, при ~5500 — >2 мин, при ~9800 — >6 мин (а с 13 гейтами >40 мин).
    // Поэтому для длинных клипов огибающие сводятся на общую сетку (~1500–1700 кадров,
    // с сохранением пиков в окне, чтобы ни один удар бита/баса не пропал),
    // а все тайм-гейты (--gate-*) по-прежнему пишутся с точностью 1/30 с.
    // Потолок можно переопределить в director.audioReactors.maxKeyframes.
    const maxKeyframes = Number(director.audioReactors?.maxKeyframes) > 0
        ? Number(director.audioReactors.maxKeyframes)
        : 1600;
    const sampleStep = Math.max(1, Math.ceil(totalFrames / maxKeyframes));

    const fmtVal = (v) => v.toFixed(3);
    const gateVal = (g, idx) => (idx >= g.startFrame && idx <= g.endFrame);
    const gateChanged = (g, idx) => {
        if (idx === 0 || idx === totalFrames - 1) return true;
        const cur = gateVal(g, idx);
        return cur !== gateVal(g, idx - 1) || cur !== gateVal(g, idx + 1);
    };

    const allSignalEntries = [
        ['--bass', frames.bass],
        ['--melody', frames.melody],
        ['--vocal', frames.vocal],
        ['--beat', frames.beat],
        ['--drums', frames.drums]
    ];
    const activeSignalEntries = allSignalEntries
        .filter(([cssVar]) => usedSignals.size === 0 || usedSignals.has(cssVar));

    // Значение сигнала в опорной точке сетки: берём пик в центрированном окне вокруг idx,
    // чтобы короткие импульсы (--beat, удары баса) не терялись и не опережали звук.
    const halfStep = Math.floor(sampleStep / 2);
    const sampleAt = (arr, idx) => {
        if (sampleStep <= 1) return arr[idx];
        const from = Math.max(0, idx - halfStep);
        const to = Math.min(totalFrames, idx + (sampleStep - halfStep));
        let peak = arr[from];
        for (let k = from + 1; k < to; k++) {
            if (arr[k] > peak) peak = arr[k];
        }
        return peak;
    };

    let emittedKeyframes = 0;
    const prevSigOut = {};
    css += `@keyframes global-audio-reactors {\n`;
    for (let i = 0; i < totalFrames; i++) {
        const isGrid = (i === 0 || i === totalFrames - 1 || (i % sampleStep === 0));
        const parts = [];

        if (isGrid) {
            for (const [cssVar, arr] of activeSignalEntries) {
                const vStr = fmtVal(sampleAt(arr, i));
                const nextIdx = Math.min(totalFrames - 1, i + sampleStep);
                const nextStr = fmtVal(sampleAt(arr, nextIdx));
                // Пишем сигнал на краях плато и при изменении (или на 0%/100%)
                if (i === 0 || i === totalFrames - 1 || vStr !== prevSigOut[cssVar] || vStr !== nextStr) {
                    parts.push(`${cssVar}: ${vStr};`);
                    prevSigOut[cssVar] = vStr;
                }
            }
        }
        for (const g of activeGates) {
            if (gateChanged(g, i)) {
                parts.push(`${g.name}: ${gateVal(g, i) ? '1.000' : '0.000'};`);
            }
        }
        if (parts.length > 0) {
            const percent = (i / (totalFrames - 1) * 100).toFixed(3);
            css += `  ${percent}% { ${parts.join(' ')} }\n`;
            emittedKeyframes++;
        }
    }
    css += `}\n\n`;
    log(`📉 Огибающие реакторов: ${emittedKeyframes} ключевых кадров из ${totalFrames} (шаг ${sampleStep}, каналы: ${activeSignalEntries.map(e => e[0]).join(', ') || 'нет'})`);
    css += `:root { animation: global-audio-reactors ${duration}s linear forwards; }\n\n`;

    // 2. Генерация правил из director-config.json (Ноды + Огибающие + Гейты)
    if (director.audioReactors && director.audioReactors.enabled && director.audioReactors.nodes) {
        css += `/* === РЕЖИССЕРСКИЕ УЗЛЫ (AUDIO REACTORS NODES) === */\n`;
        
        const compiledMap = {}; 
        const gateRegex = /var\(--gate(?:-\d+)?(?:\s*,\s*[^)]+)?\)/g;
        
        director.audioReactors.nodes.forEach((node) => {
            if (node.enabled === false) return;
            if (!node.target || !node.cssProperty) return;
            
            if (!compiledMap[node.target]) {
                compiledMap[node.target] = { formulas: [], transitions: [], animations: [] };
            }

            let finalFormula = "";
            if (node.formulaParts && Array.isArray(node.formulaParts)) {
                finalFormula = node.formulaParts.map(part => part.code).join(' ');
            } else if (node.formula) {
                finalFormula = node.formula;
            }

            // ТОЧНАЯ ПОДСТАНОВКА СТАБИЛЬНОГО ИНДЕКСА ГЕЙТА (включая записи с фолбэком вроде var(--gate-0, 0))
            // Если у узла заданы activeFrom/activeDuration, но в формуле не написан var(--gate),
            // автоматически ограничиваем аудио-сигналы этим гейтом — иначе узел молча «протекает»
            // на весь клип вопреки конфигу.
            const signalVarRegex = /var\(--(bass|melody|vocal|beat|drums)\b([^)]*)\)/g;
            if (node.activeFrom !== undefined && node.activeDuration !== undefined && node.__gateIndex !== undefined) {
                const gateRef = `var(--gate-${node.__gateIndex}, 0)`;
                if (gateRegex.test(finalFormula)) {
                    gateRegex.lastIndex = 0;
                    finalFormula = finalFormula.replace(gateRegex, gateRef);
                } else if (signalVarRegex.test(finalFormula)) {
                    signalVarRegex.lastIndex = 0;
                    finalFormula = finalFormula.replace(signalVarRegex, (match) => `calc(${match} * ${gateRef})`);
                    log(`🔒 Гейт --gate-${node.__gateIndex} автоматически применён к сигналам узла «${node.name || node.target}» (${node.activeFrom}s–${(node.activeFrom + node.activeDuration).toFixed(1)}s).`);
                } else {
                    log(`⚠️ Узел «${node.name || node.target}» имеет activeFrom/activeDuration, но его формула статична (нет --gate и аудио-сигналов) — окно не ограничивает эффект.`);
                }
            } else {
                finalFormula = finalFormula.replace(gateRegex, `1`);
            }

            // ОБРАБОТКА ОГИБАЮЩИХ (ENVELOPES)
            if (node.envelope) {
                const envVar = `--env_${node.__gateIndex !== undefined ? node.__gateIndex : '0'}`; 
                finalFormula = finalFormula.replace(/--env/g, envVar); 

                let envData = typeof node.envelope === 'string' ? library?.effectsPool?.envelopes?.[node.envelope] : node.envelope;
                if (envData && envData.points) {
                    const kfName = `env_anim_${node.__gateIndex !== undefined ? node.__gateIndex : '0'}`;
                    css += `@property ${envVar} { syntax: '<number>'; inherits: true; initial-value: 1; }\n`;
                    css += `@keyframes ${kfName} {\n`;
                    envData.points.forEach(pt => {
                        css += `  ${(pt.x * 100).toFixed(2)}% { ${envVar}: ${pt.y}; }\n`;
                    });
                    css += `}\n\n`;
                    compiledMap[node.target].animations.push(`${kfName} ${duration}s linear forwards`);
                }
            }

            if (finalFormula) {
                compiledMap[node.target].formulas.push({ prop: node.cssProperty, val: finalFormula });
            }
            if (node.transition) {
                compiledMap[node.target].transitions.push(node.transition);
            }
        });

        // Склейка свойств
        for (const target in compiledMap) {
            css += `${target} {\n`;
            const targetData = compiledMap[target];
            
            const propsMap = {};
            targetData.formulas.forEach(f => {
                if (!propsMap[f.prop]) propsMap[f.prop] = [];
                propsMap[f.prop].push(f.val);
            });
            
            for (const prop in propsMap) {
                css += `    ${prop}: ${propsMap[prop].join(' ')};\n`;
            }

            if (targetData.transitions.length > 0) {
                 css += `    transition: ${[...new Set(targetData.transitions)].join(', ')};\n`;
            }
            if (targetData.animations.length > 0) {
                 css += `    animation: ${[...new Set(targetData.animations)].join(', ')};\n`;
            }
            css += `}\n\n`;
        }
        log(`🎛️ Скомпилировано нод (Audio Reactors): ${director.audioReactors.nodes.length}`);
    }

    // 3. Компилируем типографику и стили субтитров из библиотеки
    let subsCss = "";
    if (library) {
        log("🎨 Сборка стилей типографики и субтитров...");
        subsCss = compileSubtitlesStyles(library, director);
    }

    // Объединяем с реакторами и записываем в reactors.css
    const finalCss = subsCss + "\n" + css;

    if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });
    fs.writeFileSync(path.join(compDir, 'reactors.css'), finalCss, 'utf8');

    log(`✅ УСПЕХ! Матрица реакторов собрана: compositions/reactors.css`);
} catch (e) {
    log(`❌ Ошибка в reactors.js: ${e.message}`);
    process.exit(1);
}