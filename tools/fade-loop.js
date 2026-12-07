/**
 * Файл: tools/fade-loop.js
 * Описание: дописывает в конец зацикленного видео плавное затухание.
 *
 * Зачем: у библиотечных эффектов часто есть мягкое появление в начале, но конец
 * обрывается в чёрное. При зацикливании это видно как «резко исчез, мягко появился».
 * Инструмент не режет исходник, а добавляет fade-out в последние секунды файла —
 * тогда петля стыкуется плавно с обеих сторон.
 *
 * Запуск (из корня ядра):
 *   npm run fade-loop -- --project SG-521 --file media/sfx/Bokeh-white-dots/b-wd-11.mp4 --fade 1.5
 *
 * Результат рядом с исходником: <имя>_faded.mp4
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import ffprobe from 'ffprobe-static';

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
    console.error('❌ Нужно: --project <клип> --file <путь к mp4 внутри клипа>');
    process.exit(1);
}

const srcPath = path.join(engineDir, 'projects', project, relFile);
if (!fs.existsSync(srcPath)) {
    console.error(`❌ Файл не найден: ${srcPath}`);
    process.exit(1);
}

const raw = execFileSync(ffprobe.path, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', srcPath], { encoding: 'utf8' });
const total = parseFloat(raw.trim());
if (!isFinite(total) || total <= fade * 2) {
    console.error(`❌ Длительность ${total} с — мало для затухания ${fade} с`);
    process.exit(1);
}

const base = path.parse(srcPath);
const outPath = path.join(base.dir, `${base.name}_faded${base.ext}`);
const start = (total - fade).toFixed(3);

try {
    execFileSync('ffmpeg', [
        '-y', '-v', 'error',
        '-i', srcPath,
        '-vf', `fade=t=out:st=${start}:d=${fade}`,
        '-an',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
        outPath,
    ], { stdio: 'inherit' });
} catch (e) {
    console.error(`❌ ffmpeg не сработал: ${e.message}`);
    process.exit(1);
}

console.log(`✅ ${path.relative(engineDir, outPath)}`);
console.log(`   длительность ${total.toFixed(2)} с, затухание в последние ${fade} с`);
console.log('   Пропиши этот файл в пуле вместо исходного.');
