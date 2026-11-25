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
 *   --no-despill        не подавлять зелёную засветку на краях
 *
 * Без аргументов берёт значения из configs/config.json -> chromaKey.
 */

import path from 'path';
import fs from 'fs';
import { spawnSync } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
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
const useDespill = flags.despill !== false;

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

// ── Кодирование ─────────────────────────────────────────────────────────────
function encode(job, filter, label) {
    const outDir = path.dirname(job.output);
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

    console.log(`\n🎬 ${path.relative(rootDir, job.input)} → ${path.relative(rootDir, job.output)}`);
    console.log(`   ${label}`);
    console.log(`   filter: ${filter}\n`);

    const res = spawnSync(ffmpegPath, [
        '-y',
        '-i', job.input,
        '-vf', filter,
        '-c:v', 'libvpx-vp9',
        '-pix_fmt', 'yuva420p',
        '-b:v', quality,
        '-deadline', 'good',
        '-cpu-used', '2',
        '-auto-alt-ref', '0',
        '-row-mt', '1',
        '-an',
        job.output
    ], { stdio: 'inherit' });

    return res.status === 0;
}

const baseFilter = `chromakey=${color}:${similarity}:${blend}`;
const withDespill = `${baseFilter},despill=type=green:mix=0.5,format=yuva420p`;
const withoutDespill = `${baseFilter},format=yuva420p`;

console.log('=== ХРОМАКЕЙ → WEBM С АЛЬФОЙ ===');
console.log(`Цвет: ${color} | сила удаления: ${similarity} | мягкость края: ${blend}`);
console.log(`Битрейт: ${quality} | всего файлов: ${jobs.length}`);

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
    done.push({ file: path.relative(rootDir, job.output), mb });
}

console.log('\n=== ИТОГ ===');
if (done.length === 0) {
    console.error('❌ Ни одного файла не собрано.');
    process.exit(1);
}
done.forEach(d => console.log(`✅ ${d.file} — ${d.mb} MB`));

console.log('\n👉 WebM с альфой движок читает как обычный видео-слой.');
console.log('👉 Для слоёв сцены имя должно совпадать с конвенцией: <база>-prlx-b<N>.webm, где N<0 — перед кадром, N>0 — за кадром.');
