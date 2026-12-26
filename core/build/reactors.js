/**
 * Файл: core/build/reactors.js
 * Версия: 5.0.0 (Open Signals Registry: director.signals decoupled from effect modules)
 * Описание: Полный компилятор аудио-реактивности, процедурных волн и стабильных тайм-гейтов
 * в compositions/reactors.css. Источники сигналов читаются из открытого реестра `director.signals`
 * (с обратной совместимостью для старых конфигов без секции `signals`).
 */

import fs from 'fs';
import path from 'path';
import { loadConfigs, createLogger, dataPath } from '../config_loader.js';
import { compileSubtitlesStyles } from './subtitles_compiler.js';
import { expandOverlayNodes } from './overlay_reactors.js';
import { resolveSignalsRegistry, LEGACY_DEFAULT_CSS_VARS } from './signals_registry.js';
import { compileCameraRigCss, getCameraRigExpressionText } from './camera_rig.js';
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
    const fullTotalFrames = Math.max(totalFrames, Math.ceil((config.project?.totalDuration || duration) * FPS));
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

    // Открытый реестр сигналов (разделён с модулями эффектов beatsConfig / accents)
    const signalsRegistry = resolveSignalsRegistry(director);
    const signalEntriesList = Object.values(signalsRegistry);
    const allCssSignals = signalEntriesList.map(s => s.cssVar);

    const fillFrames = (data, targetArray, decayFactor, isEventList = false) => {
        if (!data || !data.length) return;
        const looksLikeTimestamps = isEventList
            ? (typeof data[0] === 'number' && data.length < Math.max(20, fullTotalFrames * 0.5))
            : (typeof data[0] === 'number' && data[data.length - 1] > 1.0);
        if (looksLikeTimestamps) {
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

    const fillSineWave = (targetArray, periodSec, phaseSec = 0) => {
        const twoPiOverP = (2 * Math.PI) / periodSec;
        for (let i = 0; i < totalFrames; i++) {
            const t = (frameOffset + i) / FPS + phaseSec;
            targetArray[i] = 0.5 + 0.5 * Math.sin(twoPiOverP * t);
        }
    };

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

    // 1. Генерация глобального CSS @keyframes для аудио-сигналов, генераторов и тайм-гейтов
    let css = `/* === ДИНАМИЧЕСКИЕ СИГНАЛЫ (AUDIO ENVELOPES, GENERATORS & TIME GATES) === */\n`;
    for (const cssVar of allCssSignals) {
        css += `@property ${cssVar} { syntax: '<number>'; inherits: true; initial-value: 0; }\n`;
    }
    activeGates.forEach(g => {
        css += `@property ${g.name} { syntax: '<number>'; inherits: true; initial-value: 0; }\n`;
    });
    css += `\n`;

    // Определяем, какие сигналы реально используются в активных узлах реакторов и в риге 2.5D-камеры.
    // Выключенные в `director.signals` каналы не загружаются и дают явное предупреждение, если на них есть ссылка.
    const usedSignals = new Set();
    const sigTokenRegex = new RegExp(`--(${Object.keys(signalsRegistry).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![a-zA-Z0-9_-])`, 'g');
    const collectSignalsFromExpr = (expr, ownerLabel) => {
        let m;
        sigTokenRegex.lastIndex = 0;
        while ((m = sigTokenRegex.exec(expr)) !== null) {
            const sigName = m[1];
            const sig = signalsRegistry[sigName];
            if (!sig) continue;
            if (sig.enabled === false) {
                log(`⚠️ Сигнал ${sig.cssVar} выключен в signals.${sig.name}, но используется в ${ownerLabel} (значение будет 0).`);
                continue;
            }
            usedSignals.add(sig.cssVar);
        }
    };
    if (director.audioReactors && director.audioReactors.enabled && director.audioReactors.nodes) {
        for (const node of director.audioReactors.nodes) {
            if (node.enabled === false) continue;
            const expr = node.formulaParts
                ? node.formulaParts.map(p => p.code || '').join(' ')
                : String(node.formula || '');
            collectSignalsFromExpr(expr, `узле «${node.name || node.target}»`);
        }
    }
    const camRigExpr = getCameraRigExpressionText(director);
    if (camRigExpr) {
        collectSignalsFromExpr(camRigExpr, 'cameraRig');
    }

    // Загружаем/генерируем только включённые сигналы, которые реально нужны в этой сборке
    const activeSignalEntries = [];
    const shouldEmit = (sig) => {
        if (sig.enabled === false) return false;
        return usedSignals.size > 0
            ? usedSignals.has(sig.cssVar)
            : LEGACY_DEFAULT_CSS_VARS.has(sig.cssVar);
    };

    const extractPeaksFromEnvelope = (envArr, threshold, minGapSec = 0.25, leadSec = 0.02) => {
        const peaks = [];
        for (let i = 1; i < envArr.length - 1; i++) {
            const v = Number(envArr[i]) || 0;
            if (v >= threshold && v >= (Number(envArr[i - 1]) || 0) && v >= (Number(envArr[i + 1]) || 0)) {
                const t = Math.max(0, i / FPS - leadSec);
                if (!peaks.length || t - peaks[peaks.length - 1] >= minGapSec) {
                    peaks.push(Number(t.toFixed(3)));
                }
            }
        }
        return peaks;
    };

    const buildSectionEnvelope = (sectionTypesRaw, songStructure, fullDur, rampSec = 0.35) => {
        const wanted = new Set(
            (Array.isArray(sectionTypesRaw) ? sectionTypesRaw : [sectionTypesRaw])
                .map(s => String(s || '').trim())
                .filter(Boolean)
        );
        if (!wanted.size || !Array.isArray(songStructure) || !songStructure.length || fullDur <= 0) return null;
        const sorted = [...songStructure].sort((a, b) => Number(a.time) - Number(b.time));
        const windows = [];
        for (let i = 0; i < sorted.length; i++) {
            const sec = sorted[i];
            if (!wanted.has(String(sec.type || '').trim())) continue;
            const s0 = Math.max(0, Number(sec.time) || 0);
            const s1 = (i + 1 < sorted.length) ? Math.min(fullDur, Number(sorted[i + 1].time) || fullDur) : fullDur;
            if (s1 <= s0) continue;
            if (windows.length && Math.abs(windows[windows.length - 1][1] - s0) < 0.05) {
                windows[windows.length - 1][1] = s1;
            } else {
                windows.push([s0, s1]);
            }
        }
        if (!windows.length) return null;
        const ramp = Math.max(0.02, Number.isFinite(Number(rampSec)) ? Number(rampSec) : 0.35);
        const pts = [];
        if (windows[0][0] > 0.01) pts.push({ t: 0, y: 0 });
        for (const [w0, w1] of windows) {
            const pre = Math.max(0, w0 - ramp);
            if (w0 > 0.01) {
                if (!pts.length || pre > pts[pts.length - 1].t + 1e-4) pts.push({ t: pre, y: 0 });
                pts.push({ t: w0, y: 1 });
            } else {
                pts.push({ t: 0, y: 1 });
            }
            if (w1 < fullDur - 0.01) {
                pts.push({ t: w1, y: 1 });
                pts.push({ t: Math.min(fullDur, w1 + ramp), y: 0 });
            } else {
                pts.push({ t: fullDur, y: 1 });
            }
        }
        if (pts[pts.length - 1].t < fullDur - 1e-4) pts.push({ t: fullDur, y: 0 });
        return { points: pts };
    };

    for (const sig of signalEntriesList) {
        if (!shouldEmit(sig)) continue;
        const arr = new Array(totalFrames).fill(0);
        if (sig.type === 'sine') {
            fillSineWave(arr, sig.period, sig.phase || 0);
            log(`🌊 Генератор подключен: [gen.${sig.name}] (период: ${sig.period}s)`);
            activeSignalEntries.push([sig.cssVar, arr, 'point']);
        } else {
            const rawData = loadSignal(dataPath(rootDir, sig.sourceFile), sig.defaultKey || sig.name);
            if (rawData) {
                if (Number(sig.peakThreshold) > 0) {
                    const minGap = Number(sig.minGap) > 0 ? Number(sig.minGap) : 0.25;
                    const leadSec = Number.isFinite(Number(sig.leadSec)) ? Number(sig.leadSec) : 0.02;
                    const peaks = extractPeaksFromEnvelope(rawData, Number(sig.peakThreshold), minGap, leadSec);
                    fillFrames(peaks, arr, sig.decay, true);
                    log(`📡 Сигнал подключен (живые пики): [signals.${sig.name}] (${sig.sourceFile}, ≥${sig.peakThreshold} → ${peaks.length} ударов, Decay: ${sig.decay})`);
                } else {
                    const isEv = sig.type === 'events';
                    fillFrames(rawData, arr, sig.decay, isEv);
                    const extra = isEv ? `${rawData.length} событий, ` : '';
                    log(`📡 Сигнал подключен: [signals.${sig.name}] (${sig.sourceFile}, ${extra}Decay: ${sig.decay})`);
                }
            } else {
                log(`⚠️ Сигнал [signals.${sig.name}]: файл данных не найден (${sig.sourceFile}) — останется 0.`);
            }
            activeSignalEntries.push([sig.cssVar, arr, sig.mode || 'peak']);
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

    // Значение сигнала в опорной точке сетки: для импульсов/стемов берём пик в центрированном окне вокруг idx,
    // чтобы короткие удары (--beat, --accent, бас) не терялись; для гладких волн (--sine-*) берём точное значение в точке.
    const halfStep = Math.floor(sampleStep / 2);
    const sampleAt = (arr, idx, mode = 'peak') => {
        if (sampleStep <= 1 || mode === 'point') return arr[idx];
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
            for (const [cssVar, arr, mode] of activeSignalEntries) {
                const vStr = fmtVal(sampleAt(arr, i, mode));
                const nextIdx = Math.min(totalFrames - 1, i + sampleStep);
                const nextStr = fmtVal(sampleAt(arr, nextIdx, mode));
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

    // 1б. Единый виртуальный риг 2.5D-камеры (ставится ДО ручных узлов audioReactors,
    // чтобы при желании точечные реакторы могли переопределить свойства конкретного слоя).
    css += compileCameraRigCss(director, log);

    // 2. Генерация правил из director-config.json (Ноды + Огибающие + Гейты)
    if (director.audioReactors && director.audioReactors.enabled && director.audioReactors.nodes) {
        css += `/* === РЕЖИССЕРСКИЕ УЗЛЫ (AUDIO REACTORS NODES) === */\n`;
        
        const compiledMap = {}; 
        const gateRegex = /var\(--gate(?:-\d+)?(?:\s*,\s*[^)]+)?\)/g;
        let envCounter = 0;
        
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
            const signalVarRegex = new RegExp(`var\\(--(${Object.keys(signalsRegistry).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![a-zA-Z0-9_-])([^)]*)\\)`, 'g');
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

            // ОБРАБОТКА ОГИБАЮЩИХ (ENVELOPES) И АВТО-ГЕЙТА ПО СЕКЦИЯМ (sectionTypes)
            const fullDur = Number(config.project?.totalDuration) || duration;
            let rawEnvelope = node.envelope;
            let isAutoSectionEnv = false;
            if (!rawEnvelope && node.sectionTypes) {
                rawEnvelope = buildSectionEnvelope(node.sectionTypes, director.songStructure, fullDur, node.sectionRamp);
                isAutoSectionEnv = Boolean(rawEnvelope);
            }
            if (rawEnvelope) {
                const envId = envCounter++;
                const envVar = `--env_${envId}`;
                const hasExplicitEnvRef = /--env\b/.test(finalFormula);
                if (hasExplicitEnvRef) {
                    finalFormula = finalFormula.replace(/--env\b/g, envVar);
                } else if (isAutoSectionEnv) {
                    signalVarRegex.lastIndex = 0;
                    if (signalVarRegex.test(finalFormula)) {
                        signalVarRegex.lastIndex = 0;
                        finalFormula = finalFormula.replace(signalVarRegex, (match) => `calc(${match} * var(${envVar}, 0))`);
                    }
                }

                let envData = typeof rawEnvelope === 'string' ? library?.effectsPool?.envelopes?.[rawEnvelope] : rawEnvelope;
                if (envData && envData.points && envData.points.length) {
                    const kfName = `env_anim_${envId}`;
                    // Поддерживаем точки как в долях x (0..1), так и в секундах t
                    let points = envData.points.map(pt => {
                        const nx = (pt.t !== undefined && Number.isFinite(Number(pt.t)) && fullDur > 0)
                            ? Math.max(0, Math.min(1, Number(pt.t) / fullDur))
                            : Number(pt.x);
                        return { x: nx, y: Number(pt.y) };
                    });
                    if (isTest && fullDur > 0) {
                        const x0 = Math.max(0, Math.min(1, testStart / fullDur));
                        const x1 = Math.max(x0, Math.min(1, (testStart + duration) / fullDur));
                        const span = Math.max(1e-6, x1 - x0);
                        const sorted = [...points].sort((a, b) => a.x - b.x);
                        const evalAt = (x) => {
                            if (x <= sorted[0].x) return sorted[0].y;
                            if (x >= sorted[sorted.length - 1].x) return sorted[sorted.length - 1].y;
                            for (let i = 0; i < sorted.length - 1; i++) {
                                const a = sorted[i], b = sorted[i + 1];
                                if (x >= a.x && x <= b.x) {
                                    const t = b.x === a.x ? 0 : (x - a.x) / (b.x - a.x);
                                    return a.y + (b.y - a.y) * t;
                                }
                            }
                            return sorted[sorted.length - 1].y;
                        };
                        const sliced = [{ x: 0, y: Number(evalAt(x0).toFixed(4)) }];
                        for (const pt of sorted) {
                            if (pt.x > x0 && pt.x < x1) {
                                sliced.push({ x: (pt.x - x0) / span, y: pt.y });
                            }
                        }
                        sliced.push({ x: 1, y: Number(evalAt(x1).toFixed(4)) });
                        points = sliced;
                    }
                    css += `@property ${envVar} { syntax: '<number>'; inherits: true; initial-value: 1; }\n`;
                    css += `@keyframes ${kfName} {\n`;
                    points.forEach(pt => {
                        css += `  ${(pt.x * 100).toFixed(2)}% { ${envVar}: ${pt.y}; }\n`;
                    });
                    css += `}\n\n`;
                    compiledMap[node.target].animations.push(`${kfName} ${duration}s linear forwards`);
                    if (isAutoSectionEnv) {
                        const typesLabel = Array.isArray(node.sectionTypes) ? node.sectionTypes.join(',') : node.sectionTypes;
                        log(`🎭 Секционный гейт ${envVar} собран для узла «${node.name || node.target}» (sectionTypes: [${typesLabel}])`);
                    }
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