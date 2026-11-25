/**
 * Файл: tools/chroma_key.js
 * Версия: 2.0.0 (CLI: файл или папка, цвет и сила удаления в аргументах)
 *
 * Вырезает цветной (хромакей) фон из видео силами ffmpeg и собирает WebM VP9
 * с настоящей альфой. mp4 альфу не умеет, а браузерный CSS-ключ на сжатом h264
 * «съедает» края рисунка (цвет хранится с прореживанием 4:2:0), поэтому ключ
 * делается офлайн.
 *
 * ── Как запускать ────────────────────────────────────────────────────────────
 *   npm run chroma-key -- <вход> [выход] [цвет] [сила]
 *
 *   <вход>   файл или папка (папка — обработает все видео внутри)
 *   [выход]  файл или папка; по умолчанию рядом с исходником, имя = <база>.webm
 *   [цвет]   хромакей-цвет: 0x1cd434, #1cd434 или 1cd434
 *   [сила]   сила удаления (similarity), 0..1; больше — агрессивнее режет
 *
 * ── Примеры ──────────────────────────────────────────────────────────────────
 *   npm run chroma-key -- media/Scenes/chromakey/vid-11.mp4
 *   npm run chroma-key -- media/Scenes/chromakey/vid-11.mp4 media/Scenes/prlx/bar-11-prlx-b-1.webm 0x1cd434 0.12
 *   npm run chroma-key -- media/Scenes/chromakey --out media/Scenes/prlx --color 1cd434 --similarity 0.12
 *
 * ── Флаги (альтернатива позиционным) ─────────────────────────────────────────
 *   --out <путь>        куда положить результат (файл или папка)
 *   --color <hex>       хромакей-цвет
 *   --similarity <0..1> сила удаления
 *   --blend <0..1>      мягкость края (по умолчанию 0.02)
 *   --quality <битрейт> например 4M (по умолчанию из config.json)
 *   --suffix <строка>   дописать к имени файла перед .webm
 *   --codec <vp9|vp8>   кодек WebM (по умолчанию vp9; vp8 пишет альфу отдельным потоком)
 *   --despill [0..1]    подавление зелёной засветки; число — сила (mix).
 *                       Без числа = 0.5 (максимум, сильно сереет зелёный в кадре).
 *                       Рекомендуется 0.15–0.2: кайма уходит, цвет зелёных объектов живёт.
 *                       По умолчанию ВЫКЛ.
 *
 * Без аргументов берёт значения из configs/config.json -> chromaKey.
 */

import path from 'path';
import fs from 'fs';
import { spawnSync, execFileSync } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import { loadConfigs } from '../core/config_loader.js';

const rootDir = process.cwd();
const VIDEO_EXT = ['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi'];

// ── Разбор аргументов ───────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const positional = [];
const flags = {};

for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
        const key = a.slice(2);
        if (key === 'no-despill') { flags.despill = false; continue; }
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) { flags[key] = next; i++; }
        else { flags[key] = true; }
    } else {
        positional.push(a);
    }
}

const { config } = loadConfigs(rootDir);
const cfg = config.chromaKey || {};

const inputArg = positional[0] || cfg.input;
const outputArg = positional[1] || flags.out || cfg.output || null;
const rawColor = positional[2] || flags.color || cfg.color || '0x00ff00';
const rawSimilarity = positional[3] !== undefined ? positional[3] : (flags.similarity !== undefined ? flags.similarity : cfg.similarity);
const rawBlend = flags.blend !== undefined ? flags.blend : cfg.blend;
const quality = flags.quality || cfg.quality || '4M';
const suffix = flags.suffix || '';

// despill: по умолчанию ВЫКЛ. Сила (mix) — параметр, потому что от неё зависит,
// насколько сильно гасится зелёный у объектов в кадре (0.5 — очень сильно).
const despillFlag = flags.despill;
const useDespill = despillFlag !== undefined && despillFlag !== false;
const despillMix = flags['despill-mix'] !== undefined
    ? parseUnit(flags['despill-mix'], 0.2, '--despill-mix')
    : (typeof despillFlag === 'string' && isFinite(parseFloat(despillFlag))
        ? Math.min(1, Math.max(0, parseFloat(despillFlag)))
        : 0.5);

// WebM-мультиплексор на ffmpeg 6.1 теряет альфа-плоскость у VP9, а у VP8 пишет
// её отдельным потоком штатно. Поэтому кодек — параметр, и его можно переключить.
const codecName = String(flags.codec || 'vp9').toLowerCase() === 'vp8' ? 'vp8' : 'vp9';

// ── Валидация ───────────────────────────────────────────────────────────────
function normalizeColor(value) {
    let v = String(value).trim().replace(/^#/, '').replace(/^0x/i, '');
    if (!/^[0-9a-fA-F]{6}$/.test(v)) {
        console.error(`❌ Цвет «${value}» не похож на хромакей-цвет. Нужен вид 0x1cd434, #1cd434 или 1cd434.`);
        process.exit(1);
    }
    return `0x${v.toLowerCase()}`;
}

function parseUnit(value, fallback, name) {
    if (value === undefined || value === null || value === true || value === '') return fallback;
    const n = parseFloat(value);
    if (!isFinite(n) || n < 0 || n > 1) {
        console.error(`❌ ${name} должен быть числом от 0 до 1 (получено «${value}»).`);
        process.exit(1);
    }
    return n;
}

const color = normalizeColor(rawColor);
const similarity = parseUnit(rawSimilarity, 0.1, '--similarity (сила удаления)');
const blend = parseUnit(rawBlend, 0.02, '--blend (мягкость края)');

if (!inputArg) {
    console.error('❌ Не указан вход. Пример: npm run chroma-key -- media/Scenes/chromakey/vid-11.mp4');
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

// Проверяем, что альфа реально попала в файл. У VP8/VP9 в WebM альфа может лежать
// отдельным видеопотоком, поэтому смотрим и pix_fmt, и число видеопотоков.
function probeVideoInfo(file) {
    try {
        const out = execFileSync(ffprobe.path, [
            '-v', 'error',
            '-select_streams', 'v',
            '-show_entries', 'stream=pix_fmt',
            '-of', 'default=noprint_wrappers=1:nokey=1',
            file
        ], { encoding: 'utf8' });
        const lines = out.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        return { pixFmt: lines[0] || 'unknown', videoStreams: lines.length };
    } catch (e) {
        return { pixFmt: 'unknown', videoStreams: 0 };
    }
}

function isAlphaPresent(info) {
    return /a/i.test(info.pixFmt) || info.videoStreams > 1;
}

// ── Кодирование ─────────────────────────────────────────────────────────────
function encode(job, filter, label) {
    const outDir = path.dirname(job.output);
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

    console.log(`\n🎬 ${path.relative(rootDir, job.input)} → ${path.relative(rootDir, job.output)}`);
    console.log(`   ${label}`);
    console.log(`   filter: ${filter}\n`);

    const res = spawnSync(ffmpegPath, [
        '-y',
        '-hide_banner', '-loglevel', 'error', '-stats',
        '-i', job.input,
        '-vf', filter,
        ...(codecName === 'vp8'
            ? ['-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-b:v', quality, '-auto-alt-ref', '0']
            : ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', quality, '-auto-alt-ref', '0']),
        '-an',
        job.output
    ], { stdio: 'inherit' });

    return res.status === 0;
}

// ПОРЯДОК как в первом рабочем прогоне: ключ → (despill) → format=yuva420p в конце.
// Плюс кодировщик без -row-mt: построчный многопоточный режим libvpx не пишет альфа-плоскость.
const keyOnly = `chromakey=${color}:${similarity}:${blend},format=yuva420p`;
const withDespill = `chromakey=${color}:${similarity}:${blend},despill=type=green:mix=${despillMix},format=yuva420p`;
const withoutDespill = keyOnly;

console.log('=== ХРОМАКЕЙ → WEBM С АЛЬФОЙ ===');
console.log(`Цвет: ${color} | сила удаления: ${similarity} | мягкость края: ${blend}`);
console.log(`Битрейт: ${quality} | кодек: ${codecName} | всего файлов: ${jobs.length}`);
console.log(`Подавление зелёной засветки: ${useDespill ? `ВКЛ, mix ${despillMix}` : 'выкл'}`);

const done = [];

for (const job of jobs) {
    let ok = encode(job, useDespill ? withDespill : withoutDespill, useDespill ? 'с подавлением зелёной засветки (despill)' : 'без despill');

    if (!ok && useDespill) {
        console.log('\n⚠️ С despill не получилось (фильтр недоступен) — повторяю без него.');
        if (fs.existsSync(job.output)) fs.unlinkSync(job.output);
        ok = encode(job, withoutDespill, 'без despill');
    }

    if (!ok) {
        console.error(`\n❌ Не удалось: ${path.relative(rootDir, job.input)}`);
        continue;
    }

    const mb = (fs.statSync(job.output).size / (1024 * 1024)).toFixed(1);
    const info = probeVideoInfo(job.output);
    done.push({ file: path.relative(rootDir, job.output), mb, info, alphaOk: isAlphaPresent(info) });
}

console.log('\n=== ИТОГ ===');
if (done.length === 0) {
    console.error('❌ Ни одного файла не собрано.');
    process.exit(1);
}
done.forEach(d => {
    const mark = d.alphaOk ? '✅' : '⚠️';
    console.log(`${mark} ${d.file} — ${d.mb} MB | pix_fmt: ${d.info.pixFmt} | видеопотоков: ${d.info.videoStreams}${d.alphaOk ? '' : ' — АЛЬФЫ НЕТ'}`);
});

if (done.some(d => !d.alphaOk)) {
    console.log('\n⚠️ В части файлов альфы нет: в браузере будет виден исходный фон,');
    console.log('   а сила ключа на картинку не повлияет (chromakey меняет только альфу).');
    console.log('   Попробуйте тот же файл без --despill — и сравните цифры в этой строке.');
}

console.log('\n👉 WebM с альфой движок читает как обычный видео-слой.');
console.log('👉 Для слоёв сцены имя должно совпадать с конвенцией: <база>-prlx-b<N>.webm, где N<0 — перед кадром, N>0 — за кадром.');
