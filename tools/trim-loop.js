/**
 * Файл: tools/trim-loop.js
 * Описание: обрезает у зацикленного видео начало и конец, где записаны встроенные
 * fade-in/fade-out. Без этого эффект «мигает» на каждом обороте петли: файл гаснет
 * сам, а не по нашей команде.
 *
 * Запуск (из корня ядра):
 *   npm run trim-loop -- --project SG-521 --file media/sfx/Bokeh-white-dots/b-wd-11.mp4 --head 1.5 --tail 1.5
 *
 * Результат рядом с исходником: <имя>_loop.mp4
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
const head = parseFloat(arg('--head', '1.5'));
const tail = parseFloat(arg('--tail', '1.5'));

if (!project || !relFile) {
    console.error('❌ Нужно: --project <клип> --file <путь к mp4 внутри клипа>');
    process.exit(1);
}

const srcPath = path.join(engineDir, 'projects', project, relFile);
if (!fs.existsSync(srcPath)) {
    console.error(`❌ Файл не найден: ${srcPath}`);
    process.exit(1);
}

// Длительность берём у ffprobe, чтобы не угадывать.
const probe = (await import('ffprobe-static')).default;
const raw = execFileSync(probe.path, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', srcPath], { encoding: 'utf8' });
const total = parseFloat(raw.trim());
if (!isFinite(total)) {
    console.error('❌ Не удалось прочитать длительность');
    process.exit(1);
}

const keep = total - head - tail;
if (keep <= 1) {
    console.error(`❌ После обрезки останется ${keep.toFixed(2)} с — слишком мало`);
    process.exit(1);
}

const base = path.parse(srcPath);
const outPath = path.join(base.dir, `${base.name}_loop${base.ext}`);

try {
    execFileSync('ffmpeg', [
        '-y', '-v', 'error',
        '-ss', String(head),
        '-i', srcPath,
        '-t', String(keep),
        '-an',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
        outPath,
    ], { stdio: 'inherit' });
} catch (e) {
    console.error(`❌ ffmpeg не сработал: ${e.message}`);
    process.exit(1);
}

console.log(`✅ ${path.relative(engineDir, outPath)}`);
console.log(`   было ${total.toFixed(2)} с → стало ${keep.toFixed(2)} с (срезано по ${head} с с краёв)`);
console.log('   Пропиши этот файл в пуле: path и file.');
