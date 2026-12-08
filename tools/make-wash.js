/**
 * Файл: tools/make-wash.js
 * Описание: генерирует полноэкранную цветную пелену с шумом и размытием.
 *
 * Зачем: эффект «вспышка / заливка» не должен зависеть от исходного ролика.
 * Берём ровный цвет, добавляем живой шум (чтобы не было «пластика») и размываем —
 * получается облако, которое заполняет кадр целиком.
 *
 * Запуск:
 *   npm run make-wash -- --project SG-521 --color aa6f3f --duration 3.2 --noise 22 --blur 8
 *
 * Результат: media/sfx/Wash-<цвет>/wash-<цвет>_n<шум>_b<размытие>.mp4
 * Одна папка на эффект — чтобы пул не чередовал файлы.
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
const color = String(arg('--color', 'aa6f3f')).replace('#', '').toLowerCase();
const duration = parseFloat(arg('--duration', '3.2'));
const noise = parseFloat(arg('--noise', '22'));
const blur = parseFloat(arg('--blur', '8'));
const width = parseInt(arg('--width', '1920'), 10);
const height = parseInt(arg('--height', '1080'), 10);

if (!project) {
    console.error('❌ Нужно: --project <клип> [--color aa6f3f] [--duration 3.2] [--noise 22] [--blur 8]');
    process.exit(1);
}
if (!/^[0-9a-f]{6}$/.test(color)) {
    console.error(`❌ Цвет «${color}» не похож на hex из шести знаков`);
    process.exit(1);
}

const projectDir = path.join(engineDir, 'projects', project);
if (!fs.existsSync(projectDir)) {
    console.error(`❌ Клип не найден: ${projectDir}`);
    process.exit(1);
}

const outDir = path.join(projectDir, 'media', 'sfx', `Wash-${color}`);
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, `wash-${color}_n${noise}_b${blur}.mp4`);

// color → шум → размытие. Шум даёт «живую» поверхность, размытие убирает
// цифровую зернистость и превращает пятна в ровную дымку.
const filter = [
    `noise=alls=${noise}:allf=t+u`,
    blur > 0 ? `gblur=sigma=${blur}` : '',
].filter(Boolean).join(',');

try {
    execFileSync('ffmpeg', [
        '-y', '-v', 'error',
        '-f', 'lavfi',
        '-i', `color=c=0x${color}:s=${width}x${height}:r=30:d=${duration}`,
        '-vf', filter,
        '-an',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
        outPath,
    ], { stdio: 'inherit' });
} catch (e) {
    console.error(`❌ ffmpeg не сработал: ${e.message}`);
    process.exit(1);
}

console.log(`✅ ${path.relative(engineDir, outPath)}`);
console.log(`   цвет #${color}, ${duration} с, шум ${noise}, размытие ${blur}, ${width}x${height}`);
console.log(`   Пропиши в пуле: "path": "media/sfx/Wash-${color}"`);
