/**
 * Файл: tools/snap.js
 * Описание: снимок одного кадра клипа без полного рендера.
 *
 * Зачем: проверка вида не требует 660 кадров. Кадр снимается секундами,
 * поэтому подбор эффектов идёт циклом «правка → сборка → кадр», а не «правка → 3 минуты».
 *
 * Запуск из корня ЯДРА:
 *   npm run snap -- --project Dense-BQ-Grave --at 20
 *   npm run snap -- --project Dense-BQ-Grave --at 20 --at 21   (несколько кадров)
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

const projectIdx = args.indexOf('--project');
const projectName = projectIdx >= 0 ? args[projectIdx + 1] : null;

if (!projectName) {
    console.error('❌ Укажи клип: npm run snap -- --project <имя> --at 20');
    process.exit(1);
}

const projectDir = path.join(engineDir, 'projects', projectName);
if (!fs.existsSync(projectDir)) {
    console.error(`❌ Клип «${projectName}» не найден: нет папки ${projectDir}`);
    process.exit(1);
}

if (!fs.existsSync(path.join(projectDir, 'index.html'))) {
    console.error(`❌ В клипе нет index.html — сначала собери: npm run build -- --project ${projectName}`);
    process.exit(1);
}

// Все времена из аргументов --at; поддерживается и список через запятую.
// По умолчанию один кадр в середине клипа.
const times = [];
for (let i = 0; i < args.length; i++) {
    if (args[i] === '--at' && args[i + 1] !== undefined) {
        for (const t of String(args[i + 1]).split(',')) {
            const v = t.trim();
            if (v) times.push(v);
        }
    }
}
if (times.length === 0) times.push('20');

// --build: сначала пересобрать пасы, потом снимать кадры.
// Так проверка становится одной командой вместо двух.
if (args.includes('--build')) {
    console.log(`🔧 Пересборка клипа ${projectName}...`);
    const build = spawnSync(process.execPath, [path.join(engineDir, 'core', 'run.js'), '--build-only', '--project', projectName], {
        cwd: engineDir,
        stdio: 'inherit',
    });
    if (build.status !== 0) {
        console.error(`❌ Сборка упала (код ${build.status}) — кадры не снимаю.`);
        process.exit(build.status || 1);
    }
}

const binDir = path.join(engineDir, 'node_modules', '.bin');
const hfBin = path.join(binDir, process.platform === 'win32' ? 'hyperframes.cmd' : 'hyperframes');
const command = fs.existsSync(hfBin) ? hfBin : 'npx';
const baseArgs = fs.existsSync(hfBin) ? ['snapshot'] : ['hyperframes', 'snapshot'];

for (const time of times) {
    const fullArgs = [...baseArgs, '--at', String(time)];
    console.log(`📸 Кадр на ${time}s → ${projectName}`);
    // Вывод HF пишем в файл: иначе шаги вроде «Extracting video frames 3/40»
    // видны только в консоли, и по логу нельзя понять, где висит рендер.
    const res = spawnSync(command, fullArgs, {
        cwd: projectDir,
        encoding: 'utf8',
        shell: process.platform === 'win32',
        env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}` }
    });
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    if (out) process.stdout.write(out);
    try {
        const logFile = path.join(projectDir, '.hyperframes', 'snap_log.txt');
        fs.mkdirSync(path.dirname(logFile), { recursive: true });
        fs.appendFileSync(logFile, `\n=== SNAP at ${time}s — ${new Date().toISOString()} ===\n${out}\n`, 'utf8');
        console.log(`📝 Лог снимка: ${logFile}`);
    } catch (e) {
        console.error(`⚠️ Не удалось записать лог снимка: ${e.message}`);
    }
    if (res.status !== 0) {
        console.error(`⚠️ Кадр на ${time}s не снялся (код ${res.status})`);
    }
}

console.log('Готово. Кадры лежат в projects/<клип>/.hyperframes/artifacts/snapshots/');
