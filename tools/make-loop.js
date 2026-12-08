/**
 * Файл: tools/make-loop.js
 * Описание: сшивает видео в бесшовную петлю, чтобы не было провала на стыке.
 *
 * Зачем: CSS-затухание в конце петли гасит слой в ноль — картинка мигает.
 * Если сшить конец с началом кроссфейдом, файл можно играть по кругу без затуханий.
 *
 * Как работает (длительность D, кроссфейд F):
 *   1. body  =  F .. D−F      (середина без краёв)
 *   2. tail  =  D−F .. D      (хвост)
 *   3. head  =  0 .. F        (начало)
 *   4. tail плавно переходит в head (xfade), результат приклеивается к body.
 *   Длина: (D−2F) + F = D−F.
 *
 * Запуск:
 *   npm run make-loop -- --project SG-521 --file media/sfx/Bokeh-white-dots-tinted/b-wd-11_dbb25a.mp4 --fade 1.5
 *
 * Результат: <папка>-loop/<имя>_loop<F>.mp4 — оригинал не трогается.
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, def) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const project = arg('--project');
const relFile = arg('--file');
const fade = parseFloat(arg('--fade', '1.5'));

if (!project || !relFile) {
    console.error('❌ Нужно: --project <клип> --file <путь к mp4> [--fade 1.5]');
    process.exit(1);
}

const srcPath = path.join(engineDir, 'projects', project, relFile);
if (!fs.existsSync(srcPath)) {
    console.error(`❌ Файл не найден: ${srcPath}`);
    process.exit(1);
}

const probe = (await import('ffprobe-static')).default;
const total = parseFloat(execFileSync(probe.path, [
    '-v', 'error', '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1', srcPath,
], { encoding: 'utf8' }).trim());

if (!(total > fade * 3)) {
    console.error(`❌ Файл ${total.toFixed(2)} с слишком короткий для кроссфейда ${fade} с`);
    process.exit(1);
}

const base = path.parse(srcPath);
const outDir = path.join(base.dir, '..', `${path.basename(base.dir)}-loop`);
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, `${base.name}_loop${fade}${base.ext}`);

const filter = [
    `[0:v]trim=0:${fade},setpts=PTS-STARTPTS[head]`,
    `[0:v]trim=${fade}:${(total - fade).toFixed(3)},setpts=PTS-STARTPTS[body]`,
    `[0:v]trim=${(total - fade).toFixed(3)}:${total.toFixed(3)},setpts=PTS-STARTPTS[tail]`,
    `[tail][head]xfade=transition=fade:duration=${fade}:offset=0[xf]`,
    `[body][xf]concat=n=2:v=1:a=0[out]`,
].join(';');

try {
    execFileSync('ffmpeg', [
        '-y', '-v', 'error',
        '-i', srcPath,
        '-filter_complex', filter,
        '-map', '[out]', '-an',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
        outPath,
    ], { stdio: 'inherit' });
} catch (e) {
    console.error(`❌ ffmpeg не сработал: ${e.message}`);
    process.exit(1);
}

console.log(`✅ ${path.relative(engineDir, outPath)}`);
console.log(`   исходник ${total.toFixed(2)} с → петля ${(total - fade).toFixed(2)} с, кроссфейд ${fade} с`);
console.log('   В пуле убрать fadeSeconds и loopSeconds, оставить "loop": true');
