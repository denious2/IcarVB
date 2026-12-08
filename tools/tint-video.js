/**
 * Файл: tools/tint-video.js
 * Описание: создаёт ЦВЕТНУЮ КОПИЮ видеоэффекта, не трогая оригинал.
 *
 * Зачем: CSS-фильтры красят белые точки только приблизительно, а mix-blend-mode внутри
 * обёртки растеризатор не держит. Запекание даёт ровно нужный цвет и не зависит от браузера.
 *
 * Как работает: каждый канал умножается на коэффициент цвета. Белое становится ровно
 * заданным hex, чёрный остаётся чёрным (в `screen` не виден).
 *
 * Запуск (из корня ядра):
 *   npm run tint-video -- --project SG-521 --file media/sfx/Scattered-white-specks/scwhsps-11.mp4 --color dbb25a
 *
 * Результат: <папка>/tinted/<имя>_<цвет>.mp4 — оригинал остаётся на месте.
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
const color = String(arg('--color', 'dbb25a')).replace('#', '').toLowerCase();

if (!project || !relFile) {
    console.error('❌ Нужно: --project <клип> --file <путь к mp4> --color <hex без #>');
    process.exit(1);
}
if (!/^[0-9a-f]{6}$/.test(color)) {
    console.error(`❌ Цвет «${color}» не похож на hex из шести знаков`);
    process.exit(1);
}

const srcPath = path.join(engineDir, 'projects', project, relFile);
if (!fs.existsSync(srcPath)) {
    console.error(`❌ Файл не найден: ${srcPath}`);
    process.exit(1);
}

const [r, g, b] = [0, 2, 4].map(i => (parseInt(color.slice(i, i + 2), 16) / 255).toFixed(3));
const base = path.parse(srcPath);
// Папка-сосед на том же уровне: <папка эффекта>-tinted. Так пул указывает на неё одной
// строкой в конфиге, а оригинальная папка остаётся нетронутой.
const outDir = path.join(base.dir, '..', `${path.basename(base.dir)}-tinted`);
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, `${base.name}_${color}${base.ext}`);

try {
    execFileSync('ffmpeg', [
        '-y', '-v', 'error',
        '-i', srcPath,
        '-vf', `colorchannelmixer=rr=${r}:gg=${g}:bb=${b}`,
        '-an',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
        outPath,
    ], { stdio: 'inherit' });
} catch (e) {
    console.error(`❌ ffmpeg не сработал: ${e.message}`);
    process.exit(1);
}

console.log(`✅ ${path.relative(engineDir, outPath)}`);
console.log(`   цвет #${color} (каналы ×${r}/×${g}/×${b})`);
console.log('   Пропиши в пуле: "path": "' + path.relative(engineDir, outDir).replace(/\\/g, '/').replace(/^projects\/[^/]+\//, '') + '"');
