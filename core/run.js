/**
 * Файл: run.js (или index.js)
 * Версия: 2.1.2 (Pipeline Orchestrator)
 * Описание: Главный запускальщик пайплайна генерации видео.
 * Последовательно выполняет сборку всех слоев (audio, beats, images, visuals и т.д.),
 * а затем вызывает CLI-рендер HyperFrames с фильтрацией логов.
 */

import { execSync, spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getRenderResolution, isTestMode } from './utils/render_resolution.js';
import { estimateRenderCost, formatRenderCost } from './utils/render_cost.js';
import { applyTestOverrides } from './config_loader.js';

// Корень ЯДРА определяется по расположению этого файла (core/run.js → ..), а не по
// текущей папке запуска. Благодаря этому движок можно запускать откуда угодно.
const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Клип выбирается флагом --project <имя>: папка projects/<имя>.
// Без флага работаем как раньше — с текущей папкой (обратная совместимость).
const cliArgs = process.argv.slice(2);
const consumedArgIndices = new Set();

function readCliOption(flagName) {
    for (let i = 0; i < cliArgs.length; i++) {
        const arg = cliArgs[i];
        if (arg === flagName) {
            consumedArgIndices.add(i);
            if (i + 1 < cliArgs.length) {
                consumedArgIndices.add(i + 1);
                return cliArgs[i + 1];
            }
            return '';
        }
        if (arg.startsWith(`${flagName}=`)) {
            consumedArgIndices.add(i);
            return arg.slice(flagName.length + 1);
        }
    }
    return null;
}

const projectArg = readCliOption('--project');
const notesRaw = readCliOption('--notes') || '';
const cliStart = readCliOption('--start');
const cliDuration = readCliOption('--duration');
const cliFps = readCliOption('--fps');
const cliHud = cliArgs.includes('--no-hud') ? 'false' : (cliArgs.includes('--hud') ? 'true' : null);

// Пробрасываем CLI-переопределения тестового окна в дочерние пасы через env
// (config.json на диске остаётся нетронутым).
const cliOverrideNotes = [];
if (cliStart !== null && cliStart !== '') {
    process.env.ICAR_TEST_START = String(cliStart);
    cliOverrideNotes.push(`start=${cliStart}s`);
}
if (cliDuration !== null && cliDuration !== '') {
    process.env.ICAR_TEST_DURATION = String(cliDuration);
    cliOverrideNotes.push(`duration=${cliDuration}s`);
}
if (cliFps !== null && cliFps !== '') {
    process.env.ICAR_TEST_FPS = String(cliFps);
    cliOverrideNotes.push(`fps=${cliFps}`);
}
if (cliHud !== null) {
    process.env.ICAR_TEST_HUD = cliHud;
    cliOverrideNotes.push(`hud=${cliHud}`);
}

const projectsDir = path.join(engineDir, 'projects');
let rootDir = process.cwd();
let projectName = null;

if (projectArg) {
    const candidate = path.join(projectsDir, projectArg);
    if (!fs.existsSync(candidate)) {
        console.error(`❌ Клип «${projectArg}» не найден: нет папки ${candidate}`);
        console.error(`   Доступные клипы: ${fs.existsSync(projectsDir) ? fs.readdirSync(projectsDir).join(', ') : '(папки projects нет)'}`);
        process.exit(1);
    }
    rootDir = candidate;
    projectName = projectArg;
}

const configPath = path.join(rootDir, 'configs', 'config.json');

if (!fs.existsSync(configPath)) {
    console.error(`❌ Ошибка: Файл config.json не найден в ${path.dirname(configPath)}`);
    process.exit(1);
}
const config = applyTestOverrides(JSON.parse(fs.readFileSync(configPath, 'utf8')));
if (cliOverrideNotes.length) {
    console.log(`⚡ CLI-переопределение теста (${cliOverrideNotes.join(', ')}) — config.json не изменён.`);
}

// Умолчания публикации из библиотеки ядра: клип их перебивает своими полями.
let enginePublishDefaults = {};
try {
    const lib = JSON.parse(fs.readFileSync(path.join(engineDir, 'configs', 'library-config.json'), 'utf8'));
    enginePublishDefaults = lib.publishDefaults || {};
} catch { /* библиотеки может не быть */ }

// Имя версии можно передать одной строкой: npm start -- v0.11_что-изменилось
// Значения служебных флагов (--project, --notes, --start, --duration, --fps) не считаются версией.
const versionArg = cliArgs.find((a, idx) => !a.startsWith('-') && !consumedArgIndices.has(idx));
if (versionArg) {
    // Первая строка VERSION.txt — имя версии. Строки ниже — описание правок для CHANGELOG:
    // передаются флагом --notes "правка; вторая правка" и пишутся по одной на строку.
    const notes = notesRaw.split(';').map(s => s.trim()).filter(Boolean);
    const body = versionArg + '\n' + notes.map(n => n + '\n').join('');
    fs.writeFileSync(path.join(rootDir, 'VERSION.txt'), body, 'utf8');
    if (rootDir !== engineDir) {
        fs.writeFileSync(path.join(engineDir, 'VERSION.txt'), body, 'utf8');
    }
    console.log(`🏷️ Версия для коммита: ${versionArg}${notes.length ? ` (описание: ${notes.length})` : ''}`);
}

// debug_log.txt — журнал ТОЛЬКО текущей сборки, а не бесконечная хроника.
// Чистим перед стартом и пишем шапку: агент должен мочь прочитать результат сборки
// сам, без пересылки вывода в чат.
// В шапке ФАКТИЧЕСКИЙ размер кадра этого прогона, а не проектный: в тестовом режиме
// кадр мельче, и цифра 1920x1080 в журнале вводила в заблуждение при разборе лога.
const headerRes = getRenderResolution(config);
const headerIsTestRes = headerRes.width !== config.project.resolution.width
    || headerRes.height !== config.project.resolution.height;
const logPath = path.join(rootDir, 'debug_log.txt');
fs.writeFileSync(
    logPath,
    `=== СБОРКА ${versionArg || '(без версии)'} — ${new Date().toISOString()} ===\n` +
    `проект: ${config.project.name} · ${headerRes.width}x${headerRes.height}${headerIsTestRes ? ` (тест; чистовик ${config.project.resolution.width}x${config.project.resolution.height})` : ''} · ${config.project.totalDuration}s\n`,
    'utf8'
);

// Рендер идёт отдельным процессом и свои строки в журнал не пишет. Дописываем сюда
// ключевые: старт, итог линтера HF и завершение. Без этого по логу нельзя понять,
// закончился рендер или ещё идёт.
const appendLog = (text) => {
    try {
        fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${text}\n`, 'utf8');
    } catch { /* журнал не критичен для рендера */ }
};

// Полный вывод рендера (включая находки линтера HF с номерами строк) пишем отдельно:
// в debug_log.txt попадала только сводка «N errors», по которой ничего не найти.
const renderLogPath = path.join(rootDir, 'render_log.txt');
try {
    fs.writeFileSync(renderLogPath, `=== РЕНДЕР ${versionArg || ''} — ${new Date().toISOString()} ===\n`, 'utf8');
} catch { /* не критично */ }

const appendRenderLog = (text) => {
    try {
        fs.appendFileSync(renderLogPath, text.endsWith('\n') ? text : text + '\n', 'utf8');
    } catch { /* не критично */ }
};

const resW = config.project.resolution.width;
const resH = config.project.resolution.height;
const safeProjectName = config.project.name.replace(/[:\\/*?"<>|]/g, '-');

// Проверяем тестовый режим. Источник — одна функция (utils/render_resolution.js):
// локальный флаг разошёлся бы с ней при enabled строкой "true".
const isTest = isTestMode(config);
const testStart = isTest ? config.testMode.start : 0;
const testDuration = isTest ? config.testMode.duration : config.project.totalDuration;

// Размер кадра решает общая точка (utils/render_resolution.js): в тестовом режиме
// с заданным testMode.resolution кадр мельче. Имя файла обязано это отражать,
// иначе получим 1280x720 с подписью «1920x1080» и путаницу в архиве рендеров.
const outRes = getRenderResolution(config);

const outputFileName = isTest 
    ? `${safeProjectName}_TEST_${outRes.width}x${outRes.height}.mp4` 
    : `${safeProjectName}_${outRes.width}x${outRes.height}.mp4`; 

if (isTest) {
    const resNote = (outRes.width !== resW || outRes.height !== resH)
        ? ` (тест ${outRes.width}x${outRes.height}, чистовик ${resW}x${resH})`
        : '';
    console.log(`🧪 ТЕСТОВЫЙ РЕЖИМ: старт с ${testStart}s, длительность ${testDuration}s${resNote}, файл "${outputFileName}"\n`);
}

// Полное время прогона: от запуска Node до готового файла.
const runStartedAt = Date.now();

// Читаем настройки рендера.
// В тестовом режиме fps берётся из testMode.fps, если он задан: проверочный прогон
// дешевле и реже (15 fps), а чистовой — своим fps (30). Разрешение решает render_resolution.js.
const hideDebugLogs = config.render?.hideDebugLogs !== false;
const renderQuality = config.render?.quality;
const testFpsRaw = Number(config.testMode?.fps);
const renderFps = isTest && Number.isFinite(testFpsRaw) && testFpsRaw > 0
    ? testFpsRaw
    : config.render?.fps;

// Модули сборки (выполняются строго по очереди).
// images идёт ДО reactors: реакторы берут окна кадров из scene_windows.json,
// и при обратном порядке они работали по расписанию прошлой сборки.
const scripts = [
    path.join('core', 'build', 'audio.js'),
    path.join('core', 'build', 'images.js'),
    path.join('core', 'build', 'beats.js'),     
    path.join('core', 'build', 'accents.js'),
    path.join('core', 'build', 'reactors.js'),   
    path.join('core', 'build', 'visuals.js'),   
    path.join('core', 'build', 'subs.js'),
    path.join('core', 'build', 'info.js'),
    path.join('core', 'build', 'index.js'),
    // Идёт ПОСЛЕ index.js (и, значит, после плагинов, которые срабатывают на шаге index):
    // дописывает в reactors.css сигнал --scene по окончательным окнам сюжетных кадров.
    path.join('core', 'build', 'scene_envelope.js')
];

// ПЛАГИНЫ: необязательные пасы из папки plugins/, которые клип включает у себя
// в config.json → "plugins": { "<имя>": { "enabled": true } }. По умолчанию пусто:
// без блока плагины не читаются и поведение ядра не меняется.
// Запуск — сразу после visuals.js: именно этот пас пишет compositions/visuals.html,
// который плагин правит. Раньше (после images) правка затиралась visuals.js.
// Папка plugins/ живёт в КОРНЕ ЯДРА (как core/ и tools/), а не в клипе: плагин —
// общий код для всех клипов, клип только включает его у себя.
function activePlugins(conf) {
    const declared = conf.plugins || {};
    const list = [];
    for (const [name, options] of Object.entries(declared)) {
        if (!options || options.enabled !== true) continue;
        const entry = path.join(engineDir, 'plugins', name, 'index.js');
        if (fs.existsSync(entry)) list.push({ name, entry });
        else console.log(`⚠️ Плагин «${name}» включён в конфиге, но plugins/${name}/index.js не найден — пропущен.`);
    }
    return list;
}
const plugins = activePlugins(config);

function getTime() {
    return new Date().toLocaleTimeString();
}

// Перепроверка после плагинов: index.js проверял разметку до их правки.
// Окна в карте слоёв пересчитываются по scene_windows.json, отчёт дописывается
// в журнал — иначе в debug_log.txt остался бы линт по устаревшим окнам.
function rerunLintAfterPlugins() {
    const script = path.join(engineDir, 'core', 'build', 'lint_after_plugins.js');
    if (!fs.existsSync(script)) return;
    const header = '--- Линт после плагинов ---';
    console.log(`[${getTime()}] ${header}`);
    appendLog(header);
    let output = '';
    try {
        output = execSync(`node "${script}"`, { encoding: 'utf8', cwd: rootDir });
    } catch (lintError) {
        output = `${lintError.stdout || ''}${lintError.stderr || ''}`;
        process.stdout.write(output);
        appendLog(output.trim());
        throw lintError;
    }
    process.stdout.write(output);
    appendLog(output.trim());
    console.log("");
}

async function runPipeline() {
    // fps в шапке — ФАКТИЧЕСКИЙ (renderFps), а не config.render.fps: в тестовом режиме
    // он берётся из testMode.fps, и шапка с чистовиковым 30 вводила в заблуждение.
    console.log(`[${getTime()}] 🚀 ЗАПУСК ПАЙПЛАЙНА ГЕНЕРАЦИИ ВИДЕО: "${config.project.name}" (${outRes.width}x${outRes.height}, ${renderFps ?? '—'} FPS)\n`);

    // Снимок версии в git ДО сборки — но только когда версия задана явно.
    // Тестовые прогоны (без имени версии) в историю не попадают.
    if (versionArg) {
        try {
            // Передаём версию и клип: журнал CHANGELOG.md ведётся в папке клипа.
            const backupArgs = [path.join(engineDir, 'tools', 'backup.js')];
            if (versionArg) backupArgs.push(versionArg);
            if (projectName) backupArgs.push('--project', projectName);
            execSync(`node "${backupArgs.join('" "')}"`, { stdio: 'inherit', cwd: engineDir });
        } catch (e) {
            console.log('⚠️ Бэкап не сделан (git недоступен или ошибка) — продолжаю без снимка.');
        }
    } else {
        console.log('↷ Бэкап пропущен: имя версии не указано (тестовый прогон).');
    }

    try {
        // Шаг 1: Сборка всех слоев. Скрипты берутся из ЯДРА, а рабочая папка — клип:
        // пасы читают configs/media/data клипа и пишут его compositions/index.html.
        for (const script of scripts) {
            const fullScriptPath = path.join(engineDir, script);
            if (fs.existsSync(fullScriptPath)) {
                console.log(`[${getTime()}] --- Выполняется ${script} ---`);
                execSync(`node "${fullScriptPath}"`, { stdio: 'inherit', cwd: rootDir });
                console.log("");
            } else {
                console.log(`⚠️ Пропущен ${script} (файл не найден в папке core/build)\n`);
            }

            // Плагины идут ПОСЛЕДНИМИ — после index.js. Причины в порядке обнаружения:
            //   1) пас visuals.js пишет compositions/visuals.html;
            //   2) пас index.js ПЕРЕСОБИРАЕТ его заново через buildFlatHost.
            // Если запустить плагин раньше, правка окон затирается одним из них.
            // После index.js писать уже некому, поэтому правка доживает до рендера.
            //
            // Линт: index.js проверил разметку ДО плагина, а плагин меняет окна —
            // поэтому после поисковых плагинов линт перезапускается и окна карты
            // слоёв пересчитываются по scene_windows.json (resyncFromWindows).
            //
            // Вывод плагина перехватывается целиком и пишется в debug_log.txt:
            // плагины — внешний код, своего logger у них нет, и без этого их работа
            // видна только в консоли, то есть недоступна при разборе журнала задним числом.
            if (script.endsWith(path.join('core', 'build', 'index.js')) && plugins.length > 0) {
                for (const plugin of plugins) {
                    const header = `--- Плагин ${plugin.name} ---`;
                    console.log(`[${getTime()}] ${header}`);
                    appendLog(header);
                    let output = '';
                    try {
                        output = execSync(`node "${plugin.entry}"`, { encoding: 'utf8', cwd: rootDir });
                    } catch (pluginError) {
                        if (pluginError.stdout) output += pluginError.stdout;
                        if (pluginError.stderr) output += pluginError.stderr;
                        process.stdout.write(output);
                        appendLog(output.trim());
                        throw pluginError;
                    }
                    process.stdout.write(output);
                    appendLog(output.trim());
                    console.log("");
                }
                rerunLintAfterPlugins();
            }
        }

        // Оценка стоимости рендера: считается по готовым документам (после плагинов),
        // потому что HyperFrames извлекает кадры из каждого видео в композиции.
        // Показываем до запуска, чтобы «долго» было видно до ожидания, а не после.
        try {
            const cost = estimateRenderCost({ rootDir, config, compDir: path.join(rootDir, 'compositions') });
            const costText = formatRenderCost(cost);
            console.log(costText);
            appendLog(costText);
            fs.writeFileSync(
                path.join(rootDir, 'compositions', 'render_cost.json'),
                JSON.stringify(cost, null, 2),
                'utf8'
            );
        } catch (e) {
            console.log(`⚠️ Оценка рендера не посчитана: ${e.message}`);
        }

        // Быстрый цикл: собрать всё, но не рендерить. Дальше кадр снимается
        // скриншотом: npx hyperframes snapshot --at 5 — секунды вместо минут.
        if (process.argv.slice(2).includes('--build-only')) {
            console.log(`[${getTime()}] ✅ СБОРКА БЕЗ РЕНДЕРА (--build-only). Кадр снять: npm run snap -- 5`);
            return;
        }

        console.log(`[${getTime()}] 🎬 ВСЕ СЦЕНЫ СОБРАНЫ. ЗАПУСКАЮ РЕНДЕР...`);
        
        // Шаг 2: Формируем динамический массив аргументов для hyperframes
        const renderArgs = ['hyperframes', 'render', '.'];
        
        if (renderQuality) {
            renderArgs.push('--quality', renderQuality);
            console.log(`✨ Качество рендера: ${renderQuality}`);
        }
        if (renderFps) {
            renderArgs.push('--fps', renderFps.toString());
            console.log(`🎥 Частота кадров: ${renderFps} FPS`);
        }
        
        if (isTest) {
            console.log(`🧪 ТЕСТОВЫЙ РЕЖИМ: Старт с ${testStart}s, Длительность ${testDuration}s`);
        }

        // Флаги вида --lint-verbose пробрасываются в hyperframes как есть.
        // Наши собственные флаги (--project, --build-only, --notes, --start, --duration, --fps, --hud/--no-hud)
        // пробрасывать нельзя: HyperFrames их не знает и падает с «Unknown flag».
        const OWN_FLAGS = new Set([
            '--project', '--build-only', '--no-publish', '--publish', '--notes',
            '--start', '--duration', '--fps', '--hud', '--no-hud'
        ]);
        const passThroughFlags = cliArgs
            .filter((a, idx) => {
                if (consumedArgIndices.has(idx)) return false;
                if (!a.startsWith('--')) return false;
                const flagKey = a.includes('=') ? a.slice(0, a.indexOf('=')) : a;
                return !OWN_FLAGS.has(flagKey);
            });
        if (passThroughFlags.length) {
            renderArgs.push(...passThroughFlags);
            console.log(`🔎 Флаги рендера: ${passThroughFlags.join(' ')}`);
        }

        renderArgs.push('-o', outputFileName);

        console.log(`⏳ Идет рендер файла: "${outputFileName}". Технический мусор скрыт, ожидайте прогресс...\n`);
        appendLog(`🎬 СТАРТ РЕНДЕРА: ${outputFileName} (quality=${renderQuality || 'default'}, fps=${renderFps || 'default'})`);
        const renderStartedAt = Date.now();
        
        // Шаг 3: Запускаем рендер асинхронно через перехват потока.
        // Рендерим ПАПКУ КЛИПА (в ней index.html и compositions/), а бинарник HF берём
        // из node_modules ЯДРА: в папке клипа своих зависимостей нет.
        const hfBin = path.join(engineDir, 'node_modules', '.bin', process.platform === 'win32' ? 'hyperframes.cmd' : 'hyperframes');
        const hfCommand = fs.existsSync(hfBin) ? hfBin : 'npx';
        const hfArgs = fs.existsSync(hfBin) ? renderArgs.slice(1) : renderArgs; // без слова 'hyperframes'
        await new Promise((resolve, reject) => {
            const renderProcess = spawn(hfCommand, hfArgs, {
                shell: process.platform === 'win32',
                cwd: rootDir,
                env: { ...process.env, PATH: `${path.join(engineDir, 'node_modules', '.bin')}${path.delimiter}${process.env.PATH || ''}` }
            });

            const filterOutput = (data) => {
                const text = data.toString();
                appendRenderLog(text);

                // Итог линтера HF — единственная строка рендера, которую важно сохранить в журнале
                if (/Lint:\s*\d+\s*error/.test(text)) {
                    const line = text.split('\n').find(l => /Lint:\s*\d+\s*error/.test(l));
                    if (line) appendLog(line.trim());
                }
                
                if (hideDebugLogs) {
                    if (text.includes('[initSession') || 
                        text.includes('[BrowserManager]') || 
                        text.includes('[HyperFrames]') || 
                        text.includes('[WARN]') || 
                        text.includes('[INFO]') || 
                        text.includes('hyperframes]')) {
                        return; // Молча игнорируем технические логи
                    }
                }
                
                // Пропускаем чистый прогресс (FFmpeg) на экран
                process.stdout.write(text);
            };

            renderProcess.stdout.on('data', filterOutput);
            renderProcess.stderr.on('data', filterOutput);

            renderProcess.on('close', (code) => {
                const secs = ((Date.now() - renderStartedAt) / 1000).toFixed(1);
                if (code === 0) {
                    appendLog(`✅ РЕНДЕР ЗАВЕРШЁН за ${secs}s: ${outputFileName}`);
                    resolve();
                } else {
                    appendLog(`❌ РЕНДЕР УПАЛ (код ${code}) через ${secs}s: ${outputFileName}`);
                    reject(new Error(`Процесс завершился с кодом ${code}`));
                }
            });
        });

        console.log(`\n[${getTime()}] ✅ УСПЕХ! Рендер завершен. Видео сохранено как: ${outputFileName}`);
        const trtSec = ((Date.now() - runStartedAt) / 1000).toFixed(1);
        console.log(`⏱️ TRT ${Math.floor(trtSec / 60)}m ${(trtSec % 60).toFixed(1)}s — полное время прогона от запуска до файла.`);
        appendLog(`[TRT ${trtSec}s] ${outputFileName}`);

        // Публикация сразу после успешного рендера: файл уезжает в облако сам.
        // Переключатели: --no-publish (пропустить), --publish (заставить);
        // без флагов решает publish.auto у клипа, затем publishDefaults.auto у ядра.
        const publishAuto = cliArgs.includes('--no-publish')
            ? false
            : (cliArgs.includes('--publish') ? true : (config.publish?.auto ?? enginePublishDefaults?.auto));
        const canPublish = Boolean(config.publish?.dir || config.publish?.rcloneRemote);
        if (publishAuto && canPublish) {
            console.log(`📤 Публикую рендер в облако...`);
            const pubResult = spawnSync(process.execPath, [path.join(engineDir, 'tools', 'publish.js'), '--project', projectName], {
                cwd: rootDir,
                stdio: 'inherit',
            });
            if (pubResult.status !== 0) {
                appendLog('⚠️ Публикация не удалась — файл остался в папке клипа');
            }
        } else if (cliArgs.includes('--no-publish')) {
            console.log(`[${getTime()}] ⏭️ Публикация пропущена (--no-publish)`);
        }
    } catch (error) {
        appendLog(`❌ ПАЙПЛАЙН ОСТАНОВЛЕН: ${error.message}`);
        console.error(`\n[${getTime()}] ❌ ПРОЦЕСС ПРЕРВАН ИЗ-ЗА ОШИБКИ:`);
        console.error(error.message);
    }
}

// Запускаем пайплайн
runPipeline();