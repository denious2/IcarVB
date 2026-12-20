/**
 * Файл: core/build/hud_graph.js
 * Версия: 1.0.0
 * Описание: Векторный график огибающих звуковых источников и меток (beats/accents)
 * для тестового HUD. Один <svg id="test-hud-env" class="clip"> вместо сотен div-столбиков.
 * Детерминированный: строится при сборке из data/*.json (или корня проекта через dataPath),
 * без JS в рантайме, без canvas и web-шрифтов.
 */

import fs from 'fs';
import { dataPath } from '../config_loader.js';

const DEFAULT_COLORS = {
    bass: '#e9bc5b',
    drums: '#c4c8d0',
    vocal: '#ffffff',
    melody: '#8cc8ff',
    beats: '#ffffff',
    accents: '#ff5a5f'
};

/**
 * Разрешает имя файла источника по director-config.json (без хардкода).
 */
function resolveSourceFile(name, director) {
    if (name === 'beats') return director?.beatsConfig?.sourceFile || 'beats.json';
    if (name === 'accents') return director?.accents?.sourceFile || 'accents.json';
    if (director?.[name]?.sourceFile) return director[name].sourceFile;
    return `${name}.json`;
}

/**
 * Безопасно читает JSON-файл огибающей { fps, frames } (или массив значений).
 * Если файла нет или он некорректен — возвращает null без падения.
 */
function readEnvelopeFile(rootDir, name, director) {
    const fileName = resolveSourceFile(name, director);
    const fullPath = dataPath(rootDir, fileName);
    if (!fs.existsSync(fullPath)) return null;
    try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        let frames = null;
        if (Array.isArray(parsed)) frames = parsed;
        else if (Array.isArray(parsed?.frames)) frames = parsed.frames;
        else if (Array.isArray(parsed?.[name])) frames = parsed[name];
        if (!frames || frames.length === 0) return null;
        const fps = Number(parsed?.fps) > 0 ? Number(parsed.fps) : 30;
        return { frames, fps };
    } catch {
        return null;
    }
}

/**
 * Безопасно читает JSON-файл меток времени в секундах (beats.json / accents.json).
 */
function readMarkersFile(rootDir, name, director) {
    const fileName = resolveSourceFile(name, director);
    const fullPath = dataPath(rootDir, fileName);
    if (!fs.existsSync(fullPath)) return null;
    try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        if (Array.isArray(parsed)) return parsed;
        if (Array.isArray(parsed?.[name])) return parsed[name];
        if (name === 'beats' && Array.isArray(parsed?.beats)) return parsed.beats;
        if (name === 'accents' && Array.isArray(parsed?.accents)) return parsed.accents;
        return null;
    } catch {
        return null;
    }
}

/**
 * Строит SVG path `d` для огибающей на окне [testStart, testStart + duration].
 * Координаты viewBox: X ∈ [0..1000], Y ∈ [4..98] (небольшой запас, чтобы stroke-width 1.5 не обрезался).
 */
function buildEnvelopePath(frames, fps, testStart, duration, stepSec) {
    if (!frames.length || duration <= 0) return '';
    const points = [];
    const lastIdx = frames.length - 1;

    const sampleAt = (t) => {
        const absT = testStart + t;
        const idx = Math.max(0, Math.min(lastIdx, Math.round(absT * fps)));
        const v = Math.max(0, Math.min(1, Number(frames[idx]) || 0));
        const x = (t / duration) * 1000;
        const y = 98 - v * 94;
        return `${x.toFixed(1)} ${y.toFixed(1)}`;
    };

    const steps = Math.max(1, Math.ceil(duration / stepSec));
    for (let i = 0; i <= steps; i++) {
        const t = Math.min(duration, i * stepSec);
        points.push(sampleAt(t));
    }

    return points.length ? `M${points[0]} L${points.slice(1).join(' L')}` : '';
}

/**
 * Генерирует компактную SVG-кривую и легенду для HUD в тестовом режиме.
 *
 * Конфиг (config.testMode.hudGraph, необязательный):
 *   {
 *     "enabled": true,
 *     "sources": ["bass"],
 *     "markers": ["beats", "accents"],
 *     "stepSec": 0.25,
 *     "height": 64,
 *     "bottom": 42,
 *     "opacity": 0.75,
 *     "strokeWidth": 1.5,
 *     "colors": { "bass": "#e9bc5b" }
 *   }
 * Если поля hudGraph нет — по умолчанию sources: ["bass"], markers: [].
 */
export function buildHudGraph({ rootDir, config, director, testStart = 0, duration = 0, log = () => {} }) {
    const graphCfg = config?.testMode?.hudGraph;
    if (graphCfg === false || graphCfg?.enabled === false || duration <= 0) {
        return { svgHtml: '', legendHtml: '', stats: { sources: [], markers: {} } };
    }

    const sources = Array.isArray(graphCfg?.sources) ? graphCfg.sources : ['bass'];
    const markers = Array.isArray(graphCfg?.markers) ? graphCfg.markers : [];
    const stepSec = Number(graphCfg?.stepSec) > 0 ? Number(graphCfg.stepSec) : 0.25;
    const height = Number(graphCfg?.height) > 0 ? Number(graphCfg.height) : 64;
    const bottom = graphCfg?.bottom !== undefined ? Number(graphCfg.bottom) : 42;
    const opacity = graphCfg?.opacity !== undefined ? Number(graphCfg.opacity) : 0.75;
    const strokeWidth = Number(graphCfg?.strokeWidth) > 0 ? Number(graphCfg.strokeWidth) : 1.5;
    const colors = { ...DEFAULT_COLORS, ...(graphCfg?.colors || {}) };

    const testEnd = testStart + duration;
    const backMarkerElements = [];
    const frontMarkerElements = [];
    const pathElements = [];
    const drawnSources = [];
    const markerStats = {};

    const beatsHeightPx = Number(graphCfg?.beatsHeight) > 0 ? Number(graphCfg.beatsHeight) : 8;
    const beatsOpacity = graphCfg?.beatsOpacity !== undefined ? Number(graphCfg.beatsOpacity) : 0.35;
    const accentsHeightPx = Number(graphCfg?.accentsHeight) > 0 ? Number(graphCfg.accentsHeight) : 52;
    const accentsOpacity = graphCfg?.accentsOpacity !== undefined ? Number(graphCfg.accentsOpacity) : 0.9;
    const accentsWidth = Number(graphCfg?.accentsWidth) > 0 ? Number(graphCfg.accentsWidth) : 2;

    // 1. Метки (beats — на задний план под кривые, accents — высокие контрастные поверх кривых)
    for (const markerName of markers) {
        const times = readMarkersFile(rootDir, markerName, director);
        if (!times) continue;

        const isAccent = markerName === 'accents';
        const lineHeightPx = isAccent ? accentsHeightPx : beatsHeightPx;
        const lineOpacity = isAccent ? accentsOpacity : beatsOpacity;
        const lineWidth = isAccent ? accentsWidth : 1;
        const y2 = Math.max(0, 100 - (lineHeightPx / height) * 100).toFixed(1);
        const color = colors[markerName] || (isAccent ? '#ff5a5f' : '#ffffff');
        const targetList = isAccent ? frontMarkerElements : backMarkerElements;

        let count = 0;
        for (const rawT of times) {
            const tAbs = Number(rawT);
            if (!Number.isFinite(tAbs) || tAbs < testStart || tAbs > testEnd) continue;
            const x = (((tAbs - testStart) / duration) * 1000).toFixed(1);
            targetList.push(
                `<line x1="${x}" y1="100" x2="${x}" y2="${y2}" stroke="${color}" stroke-opacity="${lineOpacity}" stroke-width="${lineWidth}" vector-effect="non-scaling-stroke"/>`
            );
            count++;
        }
        if (count > 0) markerStats[markerName] = count;
    }

    // 2. Кривые огибающих выбранных источников
    for (const srcName of sources) {
        const env = readEnvelopeFile(rootDir, srcName, director);
        if (!env) continue;

        const d = buildEnvelopePath(env.frames, env.fps, testStart, duration, stepSec);
        if (!d) continue;

        const color = colors[srcName] || '#e9bc5b';
        pathElements.push(
            `<path data-source="${srcName}" fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-opacity="${opacity}" stroke-linejoin="round" vector-effect="non-scaling-stroke" d="${d}"/>`
        );
        drawnSources.push({ name: srcName, color });
    }

    if (backMarkerElements.length === 0 && frontMarkerElements.length === 0 && pathElements.length === 0) {
        return { svgHtml: '', legendHtml: '', stats: { sources: [], markers: {} } };
    }

    const svgStyle = `position: absolute; left: 2%; width: 96%; bottom: ${bottom}px; height: ${height}px; z-index: 10005; pointer-events: none; overflow: visible;`;
    const svgHtml = `\n            <svg id="test-hud-env" class="clip" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 100" preserveAspectRatio="none" style="${svgStyle}" data-start="0" data-duration="${duration.toFixed(3)}">${backMarkerElements.join('')}${pathElements.join('')}${frontMarkerElements.join('')}</svg>`;

    // Компактная легенда справа над графиком (живёт внутри #test-hud-static — 0 лишних clip-элементов)
    const legendItems = drawnSources.map(
        (s) => `<span style="display:inline-flex;align-items:center;gap:4px;"><span style="display:inline-block;width:10px;height:2px;background:${s.color};opacity:${opacity};"></span>${s.name}</span>`
    );
    if (markerStats.beats) {
        legendItems.push(`<span style="display:inline-flex;align-items:center;gap:4px;opacity:0.65;"><span style="display:inline-block;width:1px;height:7px;background:${colors.beats};opacity:0.6;"></span>beats(${markerStats.beats})</span>`);
    }
    if (markerStats.accents) {
        legendItems.push(`<span style="display:inline-flex;align-items:center;gap:4px;color:${colors.accents};"><span style="display:inline-block;width:2px;height:11px;background:${colors.accents};"></span>accents(${markerStats.accents})</span>`);
    }
    const legendHtml = legendItems.length
        ? `<div style="position:absolute;right:2%;bottom:${bottom + height + 4}px;display:flex;gap:10px;font-family:monospace;font-size:12px;line-height:1;color:#d8d8d8;background:rgba(0,0,0,0.48);padding:3px 7px;border-radius:3px;pointer-events:none;">${legendItems.join('')}</div>`
        : '';

    const markerSummary = Object.entries(markerStats).map(([k, v]) => `${k}:${v}`).join(', ');
    log(`📈 HUD SVG-график: кривые [${drawnSources.map(s => s.name).join(', ') || 'нет'}]${markerSummary ? `, метки [${markerSummary}]` : ''}.`);

    return {
        svgHtml,
        legendHtml,
        stats: { sources: drawnSources.map(s => s.name), markers: markerStats }
    };
}
