/**
 * Файл: tools/make_boil_frames.js
 * Описание: делает из одного PNG несколько версий с ДЕФОРМИРОВАННОЙ кромкой.
 *
 * Что делает: смещает каждый пиксель по шуму (эквивалент feDisplacementMap,
 * посчитанный заранее). Край букв изгибается, а не просто выбивается точками.
 * Внутри надписи смещение меньше, у края — больше.
 *
 * Запуск (из корня ядра):
 *   npm run boil-frames -- --project SG-511 --file media/Titles/Intro-21.png --frames 3
 *
 * Результат рядом с исходником: Intro-21_boil-1.png … _boil-N.png
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, def) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const project = arg('--project');
const relFile = arg('--file');
const frames = parseInt(arg('--frames', '3'), 10);
const strength = parseFloat(arg('--strength', '4.5')); // максимальный сдвиг в пикселях
const brightness = parseFloat(arg('--brightness', '1.25')); // осветление картинки
// Градиент по вертикали: сверху буквы подмешиваем белый, книзу — исходный цвет.
// 0 = без градиента, 0.6 = сверху почти белый.
const grad = parseFloat(arg('--grad', '0.45'));

if (!project || !relFile) {
    console.error('❌ Нужно: --project <клип> --file <путь к png внутри клипа>');
    process.exit(1);
}

const projectDir = path.join(engineDir, 'projects', project);
const srcPath = path.join(projectDir, relFile);
if (!fs.existsSync(srcPath)) {
    console.error(`❌ Файл не найден: ${srcPath}`);
    process.exit(1);
}

// Детерминированный шум: две независимые «волны» для X и Y.
function wave(x, y, seed, freqX, freqY) {
    const v = Math.sin(x * freqX + seed * 1.7) * Math.cos(y * freqY + seed * 2.3)
        + 0.5 * Math.sin((x + y) * freqX * 0.7 + seed * 3.1);
    return v / 1.5; // примерно -1..1
}

const base = path.parse(srcPath);
const run = async () => {
    const { data, info } = await sharp(srcPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width, height, channels } = info;

    // Карта «где край»: 1 рядом с прозрачным, 0 в глубине буквы.
    const edge = new Float32Array(width * height);
    const probe = 6;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const a = data[(y * width + x) * channels + 3];
            if (a < 8) continue;
            let near = 0;
            for (const [dx, dy] of [[probe, 0], [-probe, 0], [0, probe], [0, -probe], [probe, probe], [-probe, -probe]]) {
                const nx = Math.min(width - 1, Math.max(0, x + dx));
                const ny = Math.min(height - 1, Math.max(0, y + dy));
                if (data[(ny * width + nx) * channels + 3] < 60) near++;
            }
            if (near > 0) edge[y * width + x] = Math.min(1, near / 3);
        }
    }

    for (let f = 1; f <= frames; f++) {
        const seed = f * 13.37;
        const out = Buffer.from(data);
        // Подмешивание белого по вертикали: сверху сильнее, книзу слабее.
        const whiteMix = (y) => grad * (1 - y / (height - 1));
        // Итоговый цвет пикселя: сначала общая яркость, затем белая дымка по градиенту.
        const shade = (c, y) => {
            const v = Math.min(255, c * brightness);
            const k = whiteMix(y);
            return Math.min(255, Math.round(v + (255 - v) * k));
        };

        // Сэмплируем источник со сдвигом: получается настоящая деформация контура.
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * channels;
                const e = edge[y * width + x];
                // Внутри надписи ничего не меняем: только осветляем.
                if (e === 0) {
                    out[i] = shade(data[i], y);
                    out[i + 1] = shade(data[i + 1], y);
                    out[i + 2] = shade(data[i + 2], y);
                    out[i + 3] = data[i + 3];
                    continue;
                }

                const dx = wave(x, y, seed, 0.010, 0.012) * strength * e;
                const dy = wave(x, y, seed + 5.5, 0.013, 0.009) * strength * e;

                const sx = Math.min(width - 1, Math.max(0, Math.round(x + dx)));
                const sy = Math.min(height - 1, Math.max(0, Math.round(y + dy)));
                const si = (sy * width + sx) * channels;

                // Смещаем цвет к соседу, но прозрачность не рвём: если сосед пустой,
                // остаётся исходный пиксель — дырок внутри не появляется.
                if (data[si + 3] < 40) continue;
                out[i] = shade(data[si], y);
                out[i + 1] = shade(data[si + 1], y);
                out[i + 2] = shade(data[si + 2], y);
                out[i + 3] = data[si + 3];
            }
        }

        const outPath = path.join(base.dir, `${base.name}_boil-${f}${base.ext}`);
        await sharp(out, { raw: { width, height, channels } }).png().toFile(outPath);
        console.log(`✅ ${path.relative(engineDir, outPath)}`);
    }

    console.log(`Готово: ${frames} вариантов с деформированной кромкой.`);
};

run().catch(e => {
    console.error(`❌ Ошибка: ${e.message}`);
    process.exit(1);
});
