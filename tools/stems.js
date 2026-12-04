/**
 * Файл: tools/stems.js
 * Описание: прогоняет все анализаторы звука (стемы) для выбранного клипа.
 *
 * Зачем обёртка: каждый generate_*.js работает с ТЕКУЩЕЙ папкой, поэтому
 * запускать их из корня ядра бессмысленно — они читали бы не тот клип.
 * Здесь мы один раз выбираем клип и запускаем анализаторы с его рабочей папкой.
 *
 * Запуск:
 *   npm run analyze -- --project SG-511
 *   npm run analyze -- --project SG-511 --only beats,drums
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
    console.error('❌ Укажи клип: npm run analyze -- --project <имя>');
    process.exit(1);
}

const projectDir = path.join(engineDir, 'projects', projectName);
if (!fs.existsSync(projectDir)) {
    console.error(`❌ Клип «${projectName}» не найден: ${projectDir}`);
    process.exit(1);
}
if (!fs.existsSync(path.join(projectDir, 'configs', 'config.json'))) {
    console.error(`❌ У клипа нет configs/config.json — сначала заполни конфиг (трек, длительность).`);
    process.exit(1);
}

// Порядок важен: сначала биты и бас, потом остальное.
// bas2beats не нужен: биты уже даёт generate_beats.
const ALL = [
    ['beats', 'core/utils/generate_beats.js'],
    ['bass', 'core/utils/generate_bass.js'],
    ['melody', 'core/utils/generate_melody.js'],
    ['vocal', 'core/utils/generate_vocal.js'],
    ['drums', 'core/utils/generate_drums.js'],
    ['accents', 'core/utils/generate_accents.js']
];

const onlyIdx = args.indexOf('--only');
const only = onlyIdx >= 0 ? args[onlyIdx + 1].split(',').map(s => s.trim()) : null;
const jobs = only ? ALL.filter(([name]) => only.includes(name)) : ALL;

if (!jobs.length) {
    console.error(`❌ Нечего запускать. Доступно: ${ALL.map(([n]) => n).join(', ')}`);
    process.exit(1);
}

console.log(`🎧 Клип «${projectName}»: анализаторы → ${jobs.map(([n]) => n).join(', ')}`);
console.log(`   данные попадут в ${path.join('projects', projectName, 'data')}`);
console.log('');

let failed = 0;
for (const [name, script] of jobs) {
    const full = path.join(engineDir, script);
    if (!fs.existsSync(full)) {
        console.warn(`⚠️ Нет файла ${script} — пропускаю ${name}`);
        continue;
    }
    console.log(`--- ${name} ---`);
    const res = spawnSync(process.execPath, [full], { cwd: projectDir, stdio: 'inherit' });
    if (res.status !== 0) {
        console.error(`❌ ${name} завершился с кодом ${res.status}`);
        failed++;
    }
    console.log('');
}

console.log(failed ? `Готово с ошибками: ${failed}` : 'Готово: все анализаторы отработали.');
console.log(`Дальше: npm run build -- --project ${projectName}`);
