/**
 * Файл: tools/snap.js
 * Описание: быстрый снимок кадров клипа без полного рендера.
 *
 * Оптимизации (v2.0):
 *   1. Все --at передаются в ОДИН запуск hyperframes snapshot (один старт браузера и одна сборка бандла вместо N).
 *   2. При --build по умолчанию ставится --fps 1 (для статичных кадров 15/30 fps не нужны)
 *      и окно сборки автоматически сужается до [min(at) - 2s .. max(at) + 2s], чтобы
 *      не тянуть все <video> с полного клипа. Для полного окна (напр. весь HUD) передайте --full.
 *   3. Поддерживаются явные флаги --start, --duration, --fps, --hud / --no-hud, --full.
 *
 * Запуск из корня ЯДРА:
 *   npm run snap -- --project LifeIB12 --build --at 241
 *   npm run snap -- --project LifeIB12 --build --at 190,241,286,292
 *   npm run snap -- --project LifeIB12 --build --full --at 190
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

function readOpt(flagName) {
    for (let i = 0; i < args.length; i++) {
        if (args[i] === flagName && args[i + 1] !== undefined) return args[i + 1];
        if (args[i].startsWith(`${flagName}=`)) return args[i].slice(flagName.length + 1);
    }
    return null;
}

const projectName = readOpt('--project');

if (!projectName) {
    console.error('❌ Укажи клип: npm run snap -- --project <имя> --at 20');
    process.exit(1);
}

const projectDir = path.join(engineDir, 'projects', projectName);
if (!fs.existsSync(projectDir)) {
    console.error(`❌ Клип «${projectName}» не найден: нет папки ${projectDir}`);
    process.exit(1);
}

const doBuild = args.includes('--build');
if (!doBuild && !fs.existsSync(path.join(projectDir, 'index.html'))) {
    console.error(`❌ В клипе нет index.html — сначала собери: npm run build -- --project ${projectName} (или добавь --build)`);
    process.exit(1);
}

// Все времена из аргументов --at; поддерживается и список через запятую.
// По умолчанию один кадр на 20 с.
const times = [];
for (let i = 0; i < args.length; i++) {
    if (args[i] === '--at' && args[i + 1] !== undefined) {
        for (const t of String(args[i + 1]).split(',')) {
            const v = t.trim();
            if (v) times.push(v);
        }
    } else if (args[i].startsWith('--at=')) {
        for (const t of args[i].slice(5).split(',')) {
            const v = t.trim();
            if (v) times.push(v);
        }
    }
}
if (times.length === 0) times.push('20');

const numericTimes = times.map(t => Number(t)).filter(n => Number.isFinite(n) && n >= 0);

const isFull = args.includes('--full');
const cliStart = readOpt('--start');
const cliDuration = readOpt('--duration');
const cliFps = readOpt('--fps');
const hasNoHud = args.includes('--no-hud');
const hasHud = args.includes('--hud');

let windowStart = 0;

// --build: сначала пересобрать пасы (по умолчанию 1 fps и узкое окно вокруг --at), потом снять кадры.
if (doBuild) {
    let totalDuration = 0;
    let cfgStart = 0;
    try {
        const cfg = JSON.parse(fs.readFileSync(path.join(projectDir, 'configs', 'config.json'), 'utf8'));
        totalDuration = Number(cfg?.project?.totalDuration) || 0;
        if (cfg?.testMode?.enabled) cfgStart = Number(cfg.testMode.start) || 0;
    } catch { /* без config.json используем сырые времена */ }

    const buildArgs = [path.join(engineDir, 'core', 'run.js'), '--build-only', '--project', projectName];
    const snapFps = (cliFps !== null && cliFps !== '') ? cliFps : '1';
    buildArgs.push('--fps', String(snapFps));

    if (hasNoHud) buildArgs.push('--no-hud');
    else if (hasHud) buildArgs.push('--hud');

    if (cliStart !== null || cliDuration !== null) {
        windowStart = cliStart !== null && cliStart !== '' ? Math.max(0, Number(cliStart) || 0) : cfgStart;
        if (cliStart !== null && cliStart !== '') buildArgs.push('--start', String(cliStart));
        if (cliDuration !== null && cliDuration !== '') buildArgs.push('--duration', String(cliDuration));
        console.log(`🔧 Пересборка клипа ${projectName} (ручное окно, ${snapFps} fps)...`);
    } else if (!isFull && numericTimes.length > 0) {
        const minT = Math.min(...numericTimes);
        const maxT = Math.max(...numericTimes);
        const pad = 2;
        const winStart = Math.max(0, Math.floor(minT - pad));
        const rawEnd = Math.ceil(maxT + pad);
        const winEnd = totalDuration > 0 ? Math.min(totalDuration, rawEnd) : rawEnd;
        const winDur = Math.max(2, Number((winEnd - winStart).toFixed(3)));
        windowStart = winStart;
        buildArgs.push('--start', String(winStart), '--duration', String(winDur));
        console.log(`⚡ Быстрая snap-пересборка ${projectName}: окно ${winStart}s–${(winStart + winDur).toFixed(1)}s (${winDur}s${totalDuration ? ` вместо ${totalDuration}s` : ''}), ${snapFps} fps`);
    } else {
        windowStart = cfgStart;
        console.log(`🔧 Пересборка клипа ${projectName} (--full, ${snapFps} fps)...`);
    }

    const build = spawnSync(process.execPath, buildArgs, {
        cwd: engineDir,
        stdio: 'inherit',
    });
    if (build.status !== 0) {
        console.error(`❌ Сборка упала (код ${build.status}) — кадры не снимаю.`);
        process.exit(build.status || 1);
    }
}

// Переводим абсолютные секунды в локальные координаты собранного окна
const localTimes = times.map((raw) => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return raw;
    const shifted = Math.max(0, n - windowStart);
    return Number(shifted.toFixed(3)).toString();
});

const binDir = path.join(engineDir, 'node_modules', '.bin');
const hfBin = path.join(binDir, process.platform === 'win32' ? 'hyperframes.cmd' : 'hyperframes');
const command = fs.existsSync(hfBin) ? hfBin : 'npx';
const baseArgs = fs.existsSync(hfBin) ? ['snapshot'] : ['hyperframes', 'snapshot'];

const atValue = localTimes.join(',');
const fullArgs = [...baseArgs, '--at', atValue];

const mappingNote = windowStart > 0
    ? ` (окно с ${windowStart}s: ${times.map((abs, i) => `${localTimes[i]}s=${abs}s`).join(', ')})`
    : '';
console.log(`📸 Снимки за 1 запуск: --at ${atValue}${mappingNote} → ${projectName}`);

const snapStartedAt = Date.now();
const res = spawnSync(command, fullArgs, {
    cwd: projectDir,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}` }
});
const elapsedSec = ((Date.now() - snapStartedAt) / 1000).toFixed(1);

const out = `${res.stdout || ''}${res.stderr || ''}`;
if (out) process.stdout.write(out);
try {
    const logFile = path.join(projectDir, '.hyperframes', 'snap_log.txt');
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, `\n=== SNAP at [${times.join(', ')}]s (local [${atValue}]s, ${elapsedSec}s) — ${new Date().toISOString()} ===\n${out}\n`, 'utf8');
    console.log(`📝 Лог снимка: ${logFile}`);
} catch (e) {
    console.error(`⚠️ Не удалось записать лог снимка: ${e.message}`);
}
if (res.status !== 0) {
    console.error(`⚠️ Снимки завершились с ошибкой (код ${res.status}) через ${elapsedSec}s`);
    process.exit(res.status || 1);
}

console.log(`✅ Готово за ${elapsedSec}s. Кадры лежат в projects/${projectName}/.hyperframes/artifacts/snapshots/`);
