/**
 * Файл: tools/chroma_key.js
 * Версия: 2.1.0 (CLI + --project, --auto-color, --check-loop, --pingpong)
 *
 * Вырезает цветной (хромакей) фон из видео силами ffmpeg и собирает WebM VP9/VP8
 * с настоящей альфой. mp4 альфу не умеет, а браузерный CSS-ключ на сжатом h264
 * «съедает» края рисунка (цвет хранится с прореживанием 4:2:0), поэтому ключ
 * делается офлайн.
 *
 * ── Как запускать ────────────────────────────────────────────────────────────
 *   npm run chroma-key -- [--project <клип>] <вход> [выход] [цвет] [сила]
 *
 *   <вход>   файл или папка (папка — обработает все видео внутри)
 *   [выход]  файл или папка; по умолчанию рядом с исходником, имя = <база>.webm
 *   [цвет]   хромакей-цвет: 0x1cd434, #1cd434 или 1cd434 (или --auto-color)
 *   [сила]   сила удаления (similarity), 0..1; больше — агрессивнее режет
 *
 * ── Примеры ──────────────────────────────────────────────────────────────────
 *   npm run chroma-key -- --project Robo-130 media/no-use/robo-31.mp4 --out media/scenes_anim_2/robo-31.webm --auto-color --check-loop --pingpong --similarity 0.16 --blend 0.03
 *   npm run chroma-key -- media/Scenes/chromakey/vid-11.mp4 media/Scenes/prlx/bar-11-prlx-b-1.webm 0x1cd434 0.12
 *
 * ── Флаги (альтернатива позиционным) ─────────────────────────────────────────
 *   --project <клип>    рабочий клип в projects/<клип> (иначе cwd)
 *   --out <путь>        куда положить результат (файл или папка)
 *   --color <hex>       хромакей-цвет
 *   --auto-color        снять реальный RGB фона по углам 1-го кадра (H.264 смещает hex)
 *   --check-loop        сравнить 1-й и последний кадр исходника и предупредить о рывке
 *   --pingpong          пересобрать в бесшовный пинг-понг (0..T/2 вперёд + назад)
 *   --key <chromakey|colorkey> фильтр ключа (по умолчанию chromakey; colorkey мягче для ярких циановых/чёрных фонов)
 *   --similarity <0..1> сила удаления
 *   --blend <0..1>      мягкость края (по умолчанию 0.02)
 *   --quality <битрейт> например 4M (по умолчанию из config.json)
 *   --suffix <строка>   дописать к имени файла перед .webm
 *   --codec <vp9|vp8>   кодек WebM (по умолчанию vp9; vp8 пишет альфу отдельным потоком)
 *   --despill [0..1]    подавление зелёной засветки (по умолчанию ВЫКЛ)
 *
 * Без аргументов берёт значения из configs/config.json -> chromaKey.
 */

import path from 'path';
import fs from 'fs';
import os from 'os';
import { spawnSync, execFileSync } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import sharp from 'sharp';
import { loadConfigs, resolveProjectCwd } from '../core/config_loader.js';

const rootDir = resolveProjectCwd(import.meta.url, 'chroma_key');
const VIDEO_EXT = ['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi'];

// ── Разбор аргументов ───────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const positional = [];
const flags = {};
const BOOL_FLAGS = new Set(['auto-color', 'check-loop', 'pingpong', 'no-despill']);

for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
        const key = a.slice(2);
        if (key === 'no-despill') { flags.despill = false; continue; }
        if (BOOL_FLAGS.has(key)) { flags[key] = true; continue; }
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) { flags[key] = next; i++; }
        else { flags[key] = true; }
    } else {
        positional.push(a);
    }
}

let config = {};
try {
    config = loadConfigs(rootDir).config || {};
} catch {
    // Разрешаем запуск даже вне папки клипа, если переданы все пути и параметры.
}
const cfg = config.chromaKey || {};

const inputArg = positional[0] || cfg.input;
const outputArg = positional[1] || flags.out || cfg.output || null;
const useAutoColor = flags['auto-color'] === true;
const checkLoop = flags['check-loop'] === true;
const usePingpong = flags.pingpong === true;
const keyFilterName = String(flags.key || 'chromakey').toLowerCase() === 'colorkey' ? 'colorkey' : 'chromakey';
const rawColor = positional[2] || flags.color || cfg.color || '0x00ff00';
const rawSimilarity = positional[3] !== undefined ? positional[3] : (flags.similarity !== undefined ? flags.similarity : cfg.similarity);
const rawBlend = flags.blend !== undefined ? flags.blend : cfg.blend;
const quality = flags.quality || cfg.quality || '4M';
const suffix = flags.suffix || '';

function parseUnit(value, fallback, name) {
    if (value === undefined || value === null || value === true || value === '') return fallback;
    const n = parseFloat(value);
    if (!isFinite(n) || n < 0 || n > 1) {
        console.error(`❌ ${name} должен быть числом от 0 до 1 (получено «${value}»).`);
        process.exit(1);
    }
    return n;
}

const despillFlag = flags.despill;
const useDespill = despillFlag !== undefined && despillFlag !== false;
const despillMix = flags['despill-mix'] !== undefined
    ? parseUnit(flags['despill-mix'], 0.2, '--despill-mix')
    : (typeof despillFlag === 'string' && isFinite(parseFloat(despillFlag))
        ? Math.min(1, Math.max(0, parseFloat(despillFlag)))
        : 0.5);

const codecName = String(flags.codec || 'vp9').toLowerCase() === 'vp8' ? 'vp8' : 'vp9';

function normalizeColor(value) {
    let v = String(value).trim().replace(/^#/, '').replace(/^0x/i, '');
    if (!/^[0-9a-fA-F]{6}$/.test(v)) {
        console.error(`❌ Цвет «${value}» не похож на хромакей-цвет. Нужен вид 0x1cd434, #1cd434 или 1cd434.`);
        process.exit(1);
    }
    return `0x${v.toLowerCase()}`;
}

const defaultColor = normalizeColor(rawColor);
const similarity = parseUnit(rawSimilarity, 0.1, '--similarity (сила удаления)');
const blend = parseUnit(rawBlend, 0.02, '--blend (мягкость края)');

if (!inputArg) {
    console.error('❌ Не указан вход. Пример: npm run chroma-key -- --project Robo-130 media/no-use/robo-31.mp4 --auto-color');
    process.exit(1);
}

const inputAbs = path.isAbsolute(inputArg) ? inputArg : path.join(rootDir, inputArg);
if (!fs.existsSync(inputAbs)) {
    console.error(`❌ Не найдено: ${inputArg}`);
    process.exit(1);
}

// ── Собираем список задач ───────────────────────────────────────────────────
const isDirInput = fs.statSync(inputAbs).isDirectory();
const outBaseAbs = outputArg ? (path.isAbsolute(outputArg) ? outputArg : path.join(rootDir, outputArg)) : null;
const outputIsDir = outBaseAbs ? (fs.existsSync(outBaseAbs) && fs.statSync(outBaseAbs).isDirectory()) : false;

const jobs = [];
if (isDirInput) {
    const files = fs.readdirSync(inputAbs)
        .filter(f => VIDEO_EXT.includes(path.extname(f).toLowerCase()))
        .sort();
    if (files.length === 0) {
        console.error(`❌ В папке ${inputArg} нет видео (${VIDEO_EXT.join(', ')}).`);
        process.exit(1);
    }
    for (const f of files) {
        const base = path.basename(f, path.extname(f));
        const outDir = outBaseAbs || inputAbs;
        jobs.push({
            input: path.join(inputAbs, f),
            output: path.join(outDir, `${base}${suffix}.webm`)
        });
    }
} else {
    const base = path.basename(inputAbs, path.extname(inputAbs));
    let outputAbs;
    if (!outBaseAbs) outputAbs = path.join(path.dirname(inputAbs), `${base}${suffix}.webm`);
    else if (outputIsDir || path.extname(outBaseAbs) === '') outputAbs = path.join(outBaseAbs, `${base}${suffix}.webm`);
    else outputAbs = outBaseAbs;
    jobs.push({ input: inputAbs, output: outputAbs });
}

// ── Утилиты анализа кадра ───────────────────────────────────────────────────
function probeDuration(file) {
    try {
        const out = execFileSync(ffprobe.path, [
            '-v', 'error',
            '-show_entries', 'format=duration',
            '-of', 'default=noprint_wrappers=1:nokey=1',
            file
        ], { encoding: 'utf8' });
        const d = parseFloat(out.trim());
        return isFinite(d) && d > 0 ? d : 0;
    } catch {
        return 0;
    }
}

function probeVideoInfo(file) {
    try {
        const out = execFileSync(ffprobe.path, [
            '-v', 'error',
            '-select_streams', 'v',
            '-show_entries', 'stream=pix_fmt:stream_tags=alpha_mode',
            '-of', 'default=noprint_wrappers=1',
            file
        ], { encoding: 'utf8' });
        const lines = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        const pixLine = lines.find(l => l.startsWith('pix_fmt=')) || '';
        const alphaLine = lines.find(l => l.includes('alpha_mode=')) || '';
        const pixFmt = pixLine.split('=')[1] || 'unknown';
        const alphaMode = alphaLine.split('=')[1] || '0';
        const videoStreams = lines.filter(l => l.startsWith('pix_fmt=')).length;
        return { pixFmt, alphaMode, videoStreams };
    } catch {
        return { pixFmt: 'unknown', alphaMode: '0', videoStreams: 0 };
    }
}

function extractFramePng(videoFile, timeSec, outPng) {
    const args = ['-y', '-hide_banner', '-loglevel', 'error'];
    if (timeSec !== null && timeSec > 0) args.push('-ss', String(timeSec.toFixed(3)));
    args.push('-i', videoFile, '-frames:v', '1', outPng);
    const r = spawnSync(ffmpegPath, args, { stdio: 'pipe' });
    return r.status === 0 && fs.existsSync(outPng);
}

/** Пипетка реального цвета хромакея по 4 углам (8×8 px) первого кадра. */
async function detectCornerColor(videoFile) {
    const tmpPng = path.join(os.tmpdir(), `ck_probe_${Date.now()}_${Math.random().toString(16).slice(2)}.png`);
    try {
        if (!extractFramePng(videoFile, 0, tmpPng)) return null;
        const { data, info } = await sharp(tmpPng).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const { width, height, channels } = info;
        const pad = Math.min(8, Math.floor(width / 20), Math.floor(height / 20));
        const boxes = [
            [pad, pad],
            [width - pad * 2, pad],
            [pad, height - pad * 2],
            [width - pad * 2, height - pad * 2]
        ];
        const rs = [], gs = [], bs = [];
        for (const [bx, by] of boxes) {
            for (let y = by; y < by + pad; y++) {
                for (let x = bx; x < bx + pad; x++) {
                    const idx = (y * width + x) * channels;
                    rs.push(data[idx]);
                    gs.push(data[idx + 1]);
                    bs.push(data[idx + 2]);
                }
            }
        }
        const median = (arr) => {
            arr.sort((a, b) => a - b);
            return arr[Math.floor(arr.length / 2)] || 0;
        };
        const hex = (n) => n.toString(16).padStart(2, '0');
        return `0x${hex(median(rs))}${hex(median(gs))}${hex(median(bs))}`;
    } finally {
        if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng);
    }
}

/** Сравнивает 1-й и последний кадр видео (MAE 0..255), чтобы поймать рывок на стыке ДО рендера. */
async function checkVideoLoop(videoFile, duration) {
    if (!duration || duration < 0.2) return null;
    const stamp = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const firstPng = path.join(os.tmpdir(), `ck_first_${stamp}.png`);
    const lastPng = path.join(os.tmpdir(), `ck_last_${stamp}.png`);
    try {
        const ok1 = extractFramePng(videoFile, 0, firstPng);
        const ok2 = extractFramePng(videoFile, Math.max(0, duration - 0.12), lastPng);
        if (!ok1 || !ok2) return null;
        const a = await sharp(firstPng).resize(270, 480, { fit: 'inside' }).removeAlpha().raw().toBuffer();
        const b = await sharp(lastPng).resize(270, 480, { fit: 'inside' }).removeAlpha().raw().toBuffer();
        const len = Math.min(a.length, b.length);
        let sum = 0, bigDiff = 0;
        for (let i = 0; i < len; i++) {
            const d = Math.abs(a[i] - b[i]);
            sum += d;
            if (d > 25) bigDiff++;
        }
        return {
            mae: sum / len,
            changedPct: (bigDiff / len) * 100
        };
    } finally {
        if (fs.existsSync(firstPng)) fs.unlinkSync(firstPng);
        if (fs.existsSync(lastPng)) fs.unlinkSync(lastPng);
    }
}

// ── Кодирование ─────────────────────────────────────────────────────────────
function encode(job, { keyFilter, label, duration }) {
    const outDir = path.dirname(job.output);
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

    console.log(`\n🎬 ${path.relative(rootDir, job.input)} → ${path.relative(rootDir, job.output)}`);
    console.log(`   ${label}`);

    const ffArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-stats', '-i', job.input];

    if (usePingpong && duration > 0.2) {
        const half = (duration / 2).toFixed(3);
        const fc = `[0:v]trim=0:${half},setpts=PTS-STARTPTS,${keyFilter}[fwd];[fwd]split[a][b];[b]reverse,setpts=PTS-STARTPTS[rev];[a][rev]concat=n=2:v=1:a=0,format=yuva420p[out]`;
        console.log(`   pingpong: 0..${half}s вперёд + назад (итого ~${duration.toFixed(2)}s)`);
        console.log(`   filter_complex: ${fc}\n`);
        ffArgs.push('-filter_complex', fc, '-map', '[out]');
    } else {
        const vf = `${keyFilter},format=yuva420p`;
        console.log(`   filter: ${vf}\n`);
        ffArgs.push('-vf', vf);
    }

    ffArgs.push(
        ...(codecName === 'vp8'
            ? ['-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-b:v', quality, '-auto-alt-ref', '0']
            : ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', quality, '-auto-alt-ref', '0']),
        '-an',
        job.output
    );

    const res = spawnSync(ffmpegPath, ffArgs, { stdio: 'inherit' });
    return res.status === 0;
}

// ── Главный цикл ────────────────────────────────────────────────────────────
async function main() {
    console.log('=== ХРОМАКЕЙ → WEBM С АЛЬФОЙ (v2.1) ===');
    console.log(`Фильтр: ${keyFilterName} | сила: ${similarity} | мягкость края: ${blend} | битрейт: ${quality} | кодек: ${codecName}`);
    console.log(`Опции: auto-color=${useAutoColor ? 'ВКЛ' : 'выкл'} | check-loop=${checkLoop ? 'ВКЛ' : 'выкл'} | pingpong=${usePingpong ? 'ВКЛ' : 'выкл'} | despill=${useDespill ? `ВКЛ (${despillMix})` : 'выкл'}`);

    const done = [];

    for (const job of jobs) {
        const duration = probeDuration(job.input);

        if (checkLoop) {
            const loopRes = await checkVideoLoop(job.input, duration);
            if (loopRes) {
                const seamless = loopRes.mae < 4.0 && loopRes.changedPct < 3.0;
                if (seamless) {
                    console.log(`\n🔁 Loop-чек (${path.basename(job.input)}): ✅ бесшовный (MAE=${loopRes.mae.toFixed(1)}, изменённых пикселей ${loopRes.changedPct.toFixed(1)}%)`);
                } else {
                    console.log(`\n🔁 Loop-чек (${path.basename(job.input)}): ⚠️ последний кадр отличается от первого (MAE=${loopRes.mae.toFixed(1)}, изменённых пикселей ${loopRes.changedPct.toFixed(1)}%)${usePingpong ? ' — исправляю через --pingpong' : ' — на стыке будет рывок! Рекомендуется --pingpong'}`);
                }
            }
        }

        let jobColor = defaultColor;
        if (useAutoColor) {
            const detected = await detectCornerColor(job.input);
            if (detected) {
                jobColor = detected;
                console.log(`🎯 Auto-color (${path.basename(job.input)}): реальный цвет углов = ${jobColor}`);
            } else {
                console.log(`⚠️ Auto-color не сработал — использую ${jobColor}`);
            }
        }

        const keyOnly = `${keyFilterName}=${jobColor}:${similarity}:${blend}`;
        const withDespill = `${keyOnly},despill=type=green:mix=${despillMix}`;

        let ok = encode(job, {
            keyFilter: useDespill ? withDespill : keyOnly,
            label: useDespill ? `цвет ${jobColor}, despill ${despillMix}` : `цвет ${jobColor}, без despill`,
            duration
        });

        if (!ok && useDespill) {
            console.log('\n⚠️ С despill не получилось — повторяю без него.');
            if (fs.existsSync(job.output)) fs.unlinkSync(job.output);
            ok = encode(job, { keyFilter: keyOnly, label: `цвет ${jobColor}, без despill`, duration });
        }

        if (!ok) {
            console.error(`\n❌ Не удалось: ${path.relative(rootDir, job.input)}`);
            continue;
        }

        const mb = (fs.statSync(job.output).size / (1024 * 1024)).toFixed(1);
        const info = probeVideoInfo(job.output);
        done.push({ file: path.relative(rootDir, job.output), mb, info });
    }

    console.log('\n=== ИТОГ ===');
    if (done.length === 0) {
        console.error('❌ Ни одного файла не собрано.');
        process.exit(1);
    }
    done.forEach(d => {
        console.log(`✅ ${d.file} — ${d.mb} MB | alpha_mode: ${d.info.alphaMode} | pix_fmt: ${d.info.pixFmt}`);
    });
}

main().catch(err => {
    console.error('❌ Ошибка chroma_key:', err);
    process.exit(1);
});
