/**
 * Файл: tools/preview.js
 * Версия: 1.0.0
 * Описание: короткий видео-превью вокруг заданного таймкода (стык, вспышка, джиттер, кипение тени)
 * за ~15–25 секунд без полного рендера клипа. Сохраняет файл с таймкодом в имени,
 * чтобы проверки разных стыков не перезатирали друг друга.
 *
 * Запуск из корня ЯДРА:
 *   npm run preview -- --project Robo-130 --at 24
 *   npm run preview -- --project Robo-130 --at 24 --span 4 --fps 15
 *   npm run preview -- --project Robo-130 --at 79.95 --span 5 --fps 24 --hud
 *
 * Флаги:
 *   --project <клип>  обязательно: имя папки в projects/
 *   --at <сек>        центр окна превью в секундах (например 24 или 79.95)
 *   --span <сек>      длина окна в секундах (по умолчанию 4)
 *   --fps <число>     частота кадров (по умолчанию 15)
 *   --hud             включить HUD (по умолчанию выключен)
 */

import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { loadConfigs } from '../core/config_loader.js';

const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

function readOpt(flagName, def = null) {
    for (let i = 0; i < args.length; i++) {
        if (args[i] === flagName && args[i + 1] !== undefined && !args[i + 1].startsWith('--')) return args[i + 1];
        if (args[i].startsWith(`${flagName}=`)) return args[i].slice(flagName.length + 1);
    }
    return def;
}

const projectName = readOpt('--project');
const atRaw = readOpt('--at');

if (!projectName || atRaw === null) {
    console.error('❌ Укажи клип и таймкод: npm run preview -- --project Robo-130 --at 24 [--span 4] [--fps 15]');
    process.exit(1);
}

const projectDir = path.join(engineDir, 'projects', projectName);
if (!fs.existsSync(projectDir)) {
    console.error(`❌ Клип «${projectName}» не найден: ${projectDir}`);
    process.exit(1);
}

const at = parseFloat(atRaw);
const span = Math.max(0.5, parseFloat(readOpt('--span', '4')) || 4);
const fps = Math.max(1, parseInt(readOpt('--fps', '15'), 10) || 15);
const withHud = args.includes('--hud');

if (!Number.isFinite(at) || at < 0) {
    console.error(`❌ Некорректный таймкод --at: ${atRaw}`);
    process.exit(1);
}

const { config } = loadConfigs(projectDir);
const total = Number(config.project?.totalDuration) || 0;
const start = Math.max(0, Number((at - span / 2).toFixed(3)));
const duration = total > 0
    ? Math.max(0.5, Number(Math.min(span, total - start).toFixed(3)))
    : Number(span.toFixed(3));

console.log(`🎬 Превью «${projectName}»: центр ${at}с → окно ${start}..${(start + duration).toFixed(2)}с (${duration}с @ ${fps}fps, HUD: ${withHud ? 'ВКЛ' : 'выкл'})`);

const runArgs = [
    path.join(engineDir, 'core', 'run.js'),
    '--project', projectName,
    '--start', String(start),
    '--duration', String(duration),
    '--fps', String(fps),
    withHud ? '--hud' : '--no-hud'
];

const res = spawnSync(process.execPath, runArgs, { cwd: engineDir, stdio: 'inherit' });
if (res.status !== 0) {
    process.exit(res.status || 1);
}

const testDir = path.join(projectDir, 'test_mode');
if (fs.existsSync(testDir)) {
    const mp4s = fs.readdirSync(testDir)
        .filter(f => f.toLowerCase().endsWith('.mp4') && !f.startsWith('preview_at_'))
        .map(f => ({ name: f, mtime: fs.statSync(path.join(testDir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);

    if (mp4s.length > 0) {
        const safeAt = String(at).replace('.', '_');
        const safeDur = String(duration).replace('.', '_');
        const outName = `preview_at_${safeAt}s_${safeDur}s_${fps}fps.mp4`;
        const src = path.join(testDir, mp4s[0].name);
        const dst = path.join(testDir, outName);
        fs.copyFileSync(src, dst);
        console.log(`✅ Превью сохранено отдельно: projects/${projectName}/test_mode/${outName}`);
    }
}
