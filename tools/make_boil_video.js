/**
 * Файл: tools/make_boil_video.js
 * Версия: 1.0.0
 * Описание: склеивает 2+ PNG с прозрачным фоном в «кипящее» WebM VP9 видео с альфа-каналом
 * (hand-drawn boil — быстрая псевдослучайная смена очертаний без повторов подряд).
 *
 * Запуск из корня ЯДРА:
 *   npm run boil-video -- --project Robo-130 --files media/robo-prlx-b91-11.png,media/robo-prlx-b92-11.png,media/robo-prlx-b93-11.png --out media/scenes/prlx/robo-prlx-b91-shadow.webm --duration 17 --step 2-3
 *
 * Флаги:
 *   --project <клип>       клип в projects/<клип> (берёт fps и resolution из config.json)
 *   --files <a,b,c>        список PNG через запятую (относительно клипа или абсолютные)
 *   --out <путь.webm>      выходной WebM-файл
 *   --duration <сек>       длительность видео в секундах (по умолчанию 10)
 *   --fps <число>          частота кадров (по умолчанию из config.json или 24)
 *   --step <min-max|N>     сколько кадров держится один рисунок (по умолчанию 2-3)
 *   --size <WxH>           разрешение выхода (по умолчанию из config.json, напр. 1080x1920)
 *   --crf <число>          качество VP9 (по умолчанию 24)
 *   --seed <число>         зерно генератора (по умолчанию 130 — полная воспроизводимость)
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync, execFileSync } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import { loadConfigs, resolveProjectCwd } from '../core/config_loader.js';

const rootDir = resolveProjectCwd(import.meta.url, 'make_boil_video');
const args = process.argv.slice(2);
const readArg = (name, def = null) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};

let config = {};
try {
    config = loadConfigs(rootDir).config || {};
} catch { /* опционально */ }

const filesRaw = readArg('--files');
const outRaw = readArg('--out');
if (!filesRaw || !outRaw) {
    console.error('❌ Нужно указать --files a.png,b.png,c.png и --out <путь.webm>');
    process.exit(1);
}

const inputFiles = filesRaw
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(p => (path.isAbsolute(p) ? p : path.join(rootDir, p)));

if (inputFiles.length < 2) {
    console.error('❌ Для кипения нужно минимум 2 PNG-файла.');
    process.exit(1);
}
for (const f of inputFiles) {
    if (!fs.existsSync(f)) {
        console.error(`❌ Файл не найден: ${f}`);
        process.exit(1);
    }
}

const duration = Math.max(0.5, parseFloat(readArg('--duration', '10')) || 10);
const fps = Math.max(1, parseInt(readArg('--fps', String(config.render?.fps || 24)), 10) || 24);
const crf = Math.max(4, Math.min(50, parseInt(readArg('--crf', '24'), 10) || 24));
const seedInit = parseInt(readArg('--seed', '130'), 10) || 130;

const stepRaw = String(readArg('--step', '2-3'));
const stepParts = stepRaw.split('-').map(n => Math.max(1, parseInt(n, 10) || 2));
const stepMin = stepParts[0];
const stepMax = stepParts[1] !== undefined ? Math.max(stepMin, stepParts[1]) : stepMin;

const defaultSize = config.project?.resolution
    ? `${config.project.resolution.width}x${config.project.resolution.height}`
    : null;
const sizeStr = readArg('--size', defaultSize);
const sizeMatch = sizeStr ? String(sizeStr).match(/^(\d+)x(\d+)$/i) : null;

const outAbs = path.isAbsolute(outRaw) ? outRaw : path.join(rootDir, outRaw);
fs.mkdirSync(path.dirname(outAbs), { recursive: true });

// Детерминированный PRNG (Mulberry32)
function makeRng(seed) {
    let a = seed >>> 0;
    return () => {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const rng = makeRng(seedInit);
const totalFrames = Math.round(duration * fps);
const lines = [];
let framePos = 0;
let prevIdx = -1;

while (framePos < totalFrames) {
    let durFrames = stepMin === stepMax
        ? stepMin
        : stepMin + Math.floor(rng() * (stepMax - stepMin + 1));
    if (framePos + durFrames > totalFrames) durFrames = totalFrames - framePos;

    let idx;
    do {
        idx = Math.floor(rng() * inputFiles.length);
    } while (idx === prevIdx);
    prevIdx = idx;

    const escaped = inputFiles[idx].replace(/\\/g, '/').replace(/'/g, "'\\''");
    lines.push(`file '${escaped}'`);
    lines.push(`duration ${(durFrames / fps).toFixed(6)}`);
    framePos += durFrames;
}
lines.push(`file '${inputFiles[prevIdx].replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);

const listPath = path.join(os.tmpdir(), `boil_concat_${Date.now()}.txt`);
fs.writeFileSync(listPath, lines.join('\n') + '\n', 'utf8');

const vfParts = [`fps=${fps}`];
if (sizeMatch) vfParts.push(`scale=${sizeMatch[1]}:${sizeMatch[2]}:flags=lanczos`);
vfParts.push('format=yuva420p');

console.log(`🔥 Сборка boil-видео (${inputFiles.length} PNG → ${duration}s @ ${fps}fps, шаг ${stepMin}–${stepMax} кадр.)`);
const res = spawnSync(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error', '-stats',
    '-f', 'concat', '-safe', '0', '-i', listPath,
    '-vf', vfParts.join(','),
    '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf),
    '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0',
    '-deadline', 'good', '-cpu-used', '4',
    '-t', String(duration),
    outAbs
], { stdio: 'inherit' });

if (fs.existsSync(listPath)) fs.unlinkSync(listPath);

if (res.status !== 0) {
    console.error('❌ Не удалось собрать boil-видео.');
    process.exit(1);
}

let alphaMode = '?';
try {
    const info = execFileSync(ffprobe.path, [
        '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream_tags=alpha_mode',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        outAbs
    ], { encoding: 'utf8' }).trim();
    if (info) alphaMode = info;
} catch { /* ignore */ }

const mb = (fs.statSync(outAbs).size / (1024 * 1024)).toFixed(2);
console.log(`✅ Готово: ${path.relative(rootDir, outAbs)} (${mb} MB, alpha_mode=${alphaMode})`);
