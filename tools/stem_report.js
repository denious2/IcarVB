/**
 * Файл: tools/stem_report.js
 * Версия: 1.0.0 (Stem Report)
 * Описание: Компактный отчёт по звуковым источникам клипа (bass / drums / melody / vocal,
 * плюс beats.json и accents.json). Нужен, чтобы расставлять секции `songStructure` по данным,
 * а не на глаз: огибающие в JSON лежат одной строкой на 1200+ чисел, читать их глазами нельзя.
 * Пути и длительность берутся из config.json через core/config_loader.js — ничего не хардкодим.
 * Запуск: node tools/stem_report.js  (или npm run stems)
 */

import fs from 'fs';
import path from 'path';
import { loadConfigs } from '../core/config_loader.js';

const engineDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const args = process.argv.slice(2);
const pIdx = args.indexOf('--project');
const projectName = pIdx >= 0 ? args[pIdx + 1] : null;
const rootDir = projectName ? path.join(engineDir, 'projects', projectName) : process.cwd();

if (projectName && !fs.existsSync(rootDir)) {
    console.error(`❌ Клип «${projectName}» не найден: ${rootDir}`);
    process.exit(1);
}

const STEM_NAMES = ['bass', 'drums', 'melody', 'vocal'];
const BUCKET = 0.5;   // секунд на строку отчёта
const PEAKS = 8;      // сколько пиков печатать в сводке

function readJson(relPath) {
    const abs = path.join(rootDir, 'data', relPath);
    if (!fs.existsSync(abs)) return null;
    try {
        return JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch (e) {
        console.log(`⚠️ Не читается data/${relPath}: ${e.message}`);
        return null;
    }
}

function meanOf(frames, fromIdx, toIdx) {
    const a = Math.max(0, fromIdx);
    const b = Math.min(frames.length, toIdx);
    if (b <= a) return 0;
    let sum = 0;
    for (let i = a; i < b; i++) sum += frames[i];
    return sum / (b - a);
}

function fmt(value) {
    return value.toFixed(2).padStart(5);
}

function timeToStr(sec) {
    return sec.toFixed(2).padStart(6);
}

// Локальные максимумы с шагом не меньше minGap секунд — так «дропы» не дублируются соседними кадрами
function topPeaks(frames, fps, count, minGap) {
    const peaks = [];
    for (let i = 1; i < frames.length - 1; i++) {
        const v = frames[i];
        if (v <= frames[i - 1] || v < frames[i + 1]) continue;
        if (v < 0.5) continue;
        peaks.push({ time: i / fps, value: v });
    }
    peaks.sort((a, b) => b.value - a.value);
    const picked = [];
    for (const p of peaks) {
        if (picked.every(q => Math.abs(q.time - p.time) >= minGap)) picked.push(p);
        if (picked.length >= count) break;
    }
    return picked.sort((a, b) => a.time - b.time);
}

const { config } = loadConfigs(rootDir);

const stems = {};
for (const name of STEM_NAMES) {
    const data = readJson(`${name}.json`);
    stems[name] = data && Array.isArray(data.frames)
        ? { fps: data.fps || 30, frames: data.frames, sourceFile: data.sourceFile || '?' }
        : null;
}

const beatsData = readJson('beats.json') || {};
const accentsData = readJson('accents.json') || {};
const beats = Array.isArray(beatsData.beats) ? beatsData.beats : [];
const accents = Array.isArray(accentsData.accents) ? accentsData.accents : [];

const referenceStem = stems.bass || stems.drums || stems.melody || stems.vocal;
const fps = referenceStem ? referenceStem.fps : 30;
const measuredDuration = referenceStem ? referenceStem.frames.length / fps : 0;
const duration = config.project?.totalDuration || measuredDuration;

console.log("=== ОТЧЁТ ПО ЗВУКОВЫМ ИСТОЧНИКАМ ===");
console.log(`Источник:          ${referenceStem ? referenceStem.sourceFile : '— нет стемов —'}`);
console.log(`Длительность:      ${duration.toFixed(3)} с (огибающие: ${measuredDuration.toFixed(2)} с @ ${fps} fps)`);
console.log(`Темп:              ${beatsData.bpm || '?'} BPM | ударов: ${beats.length}` +
    (beats.length ? ` | сетка: ${beats[0].toFixed(2)} … ${beats[beats.length - 1].toFixed(2)} с` : ""));
console.log(`Акценты:           ${accents.length} | threshold: ${accentsData.settings?.threshold ?? '?'}` +
    (accents.length ? ` | первый: ${accents[0].toFixed(2)} с, последний: ${accents[accents.length - 1].toFixed(2)} с` : ""));

const missing = STEM_NAMES.filter(n => !stems[n]);
if (missing.length) console.log(`⚠️ Нет файлов огибающих: ${missing.map(n => `${n}.json`).join(', ')}`);

console.log("\n  t,s |  bass | drums |   mel |   voc | bt | ac");
console.log("------+-------+-------+-------+-------+----+---");

for (let t = 0; t < duration; t += BUCKET) {
    const a = Math.round(t * fps);
    const b = Math.round((t + BUCKET) * fps);

    const cell = (stem) => stem ? fmt(meanOf(stem.frames, a, b)) : "    -";

    const beatCount = beats.filter(x => x >= t && x < t + BUCKET).length;
    const accentCount = accents.filter(x => x >= t && x < t + BUCKET).length;

    console.log(
        `${timeToStr(t)} |${cell(stems.bass)} |${cell(stems.drums)} |${cell(stems.melody)} |${cell(stems.vocal)} |` +
        ` ${String(beatCount).padStart(2)} | ${accentCount ? '*'.repeat(accentCount) : (accentCount === 0 ? '·' : '')}`
    );
}

console.log("\n=== СВОДКА ===");

const drumPeaks = stems.drums ? topPeaks(stems.drums.frames, fps, PEAKS, 1.5) : [];
const bassPeaks = stems.bass ? topPeaks(stems.bass.frames, fps, PEAKS, 1.5) : [];

if (drumPeaks.length) {
    console.log(`Пики ударных (drums > 0.5):   ${drumPeaks.map(p => `${p.time.toFixed(2)}s(${p.value.toFixed(2)})`).join('  ')}`);
}
if (bassPeaks.length) {
    console.log(`Пики баса (bass > 0.5):       ${bassPeaks.map(p => `${p.time.toFixed(2)}s(${p.value.toFixed(2)})`).join('  ')}`);
}

if (accents.length) {
    const groups = [];
    accents.forEach(t => {
        const last = groups[groups.length - 1];
        if (last && t - last.end < 2.0) last.end = t; else groups.push({ start: t, end: t });
    });
    console.log(`Плотные зоны акцентов:        ${groups.map(g => `${g.start.toFixed(1)}–${g.end.toFixed(1)}s (${accents.filter(x => x >= g.start && x <= g.end).length})`).join('  ')}`);
}

const silentSpans = [];
if (stems.bass) {
    let start = null;
    for (let i = 0; i < stems.bass.frames.length; i++) {
        const quiet = stems.bass.frames[i] < 0.02;
        if (quiet && start === null) start = i;
        if (!quiet && start !== null) {
            const from = start / fps, to = i / fps;
            if (to - from >= 1.0) silentSpans.push(`${from.toFixed(1)}–${to.toFixed(1)}s`);
            start = null;
        }
    }
    if (start !== null) {
        const to = stems.bass.frames.length / fps;
        if (to - start / fps >= 1.0) silentSpans.push(`${(start / fps).toFixed(1)}–${to.toFixed(1)}s`);
    }
}
console.log(`Бас молчит (bass < 0.02):     ${silentSpans.length ? silentSpans.join('  ') : '—'}`);

if (beats.length) {
    const gaps = [];
    for (let i = 1; i < beats.length; i++) {
        const gap = beats[i] - beats[i - 1];
        if (gap >= 1.0) gaps.push(`${beats[i - 1].toFixed(2)}–${beats[i].toFixed(2)}s (${gap.toFixed(2)} с)`);
    }
    if (beats[0] > 1.0) gaps.unshift(`старт–${beats[0].toFixed(2)}s`);
    if (duration - beats[beats.length - 1] > 1.0) gaps.push(`${beats[beats.length - 1].toFixed(2)}–${duration.toFixed(2)}s (финал без сетки)`);
    console.log(`Разрывы в сетке битов:        ${gaps.length ? gaps.join('  ') : '—'}`);
}

console.log("\nПодсказка: секции `songStructure` ставим по сменам плотности (bt/ac), по провалам баса и по разрывам сетки.");
