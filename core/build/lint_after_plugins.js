/**
 * Файл: core/build/lint_after_plugins.js
 * Назначение: перепроверка разметки и карты слоёв ПОСЛЕ плагинов.
 *
 * Почему отдельный скрипт. Пас index.js проверяет сборку в конце своей работы,
 * но плагины запускаются ещё позже (их правка окон иначе затирается: visuals.js
 * и buildFlatHost внутри index.js пересобирают compositions/visuals.html).
 * Значит к моменту плагина линтер уже отчитался по устаревшим окнам.
 *
 * Запуск из core/run.js:
 *   node core/build/lint_after_plugins.js
 * Рабочая папка — папка клипа (как у остальных пасов).
 *
 * Что делает:
 *   1. читает configs/config.json клипа и общую библиотеку пресетов;
 *   2. пересчитывает окна в compositions/layer_map.json по compositions/scene_windows.json;
 *   3. прогоняет линтер и печатает только итог.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { runLint } from './lint.js';

const rootDir = process.cwd();
const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

try {
    const config = readJson(path.join(rootDir, 'configs', 'config.json'), {});
    if (!config.project) {
        console.log('⚠️ ЛИНТ ПОСЛЕ ПЛАГИНОВ: конфиг клипа не читается. Пропускаю.');
        process.exit(0);
    }

    // Библиотека пресетов: сначала своя у клипа, затем общая ядра (как в index.js).
    const library = readJson(path.join(rootDir, 'configs', 'library-config.json'), null)
        || readJson(path.join(engineDir, 'configs', 'library-config.json'), {});

    const director = readJson(path.join(rootDir, 'configs', 'director-config.json'), {});
    const isTest = config.testMode?.enabled === true;
    const duration = isTest ? config.testMode.duration : config.project.totalDuration;

    runLint({
        rootDir,
        compDir: path.join(rootDir, 'compositions'),
        library,
        totalDuration: duration,
        strict: director.lint?.strict === true,
        resyncFromWindows: true,
        log: console.log
    });
} catch (e) {
    console.error(`❌ ЛИНТ ПОСЛЕ ПЛАГИНОВ: ${e.message}`);
    process.exit(1);
}
