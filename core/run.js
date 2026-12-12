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

// Корень ЯДРА определяется по расположению этого файла (core/run.js → ..), а не по
// текущей папке запуска. Благодаря этому движок можно запускать откуда угодно.
const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Клип выбирается флагом --project <имя>: папка projects/<имя>.
// Без флага работаем как раньше — с текущей папкой (обратная совместимость).
const cliArgs = process.argv.slice(2);
const projectFlagIndex = cliArgs.indexOf('--project');
const projectArg = projectFlagIndex >= 0 ? cliArgs[projectFlagIndex + 1] : null;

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
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

// Умолчания публикации из библиотеки ядра: клип их перебивает своими полями.
let enginePublishDefaults = {};
try {
    const lib = JSON.parse(fs.readFileSync(path.join(engineDir, 'configs', 'library-config.json'), 'utf8'));
    enginePublishDefaults = lib.publishDefaults || {};
} catch { /* библиотеки может не быть */ }

// Имя версии можно передать одной строкой: npm start -- v0.11_что-изменилось
// Значение --notes не должно попасть ни в имя версии, ни в аргументы рендера.
const notesIdx = cliArgs.indexOf('--notes');
const notesRaw = notesIdx >= 0 ? String(cliArgs[notesIdx + 1] || '') : '';
const versionArg = cliArgs.find(a => !a.startsWith('-') && a !== projectArg && a !== notesRaw);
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
    path.join('core', 'build', 'index.js')
];

function getTime() {
    return new Date().toLocaleTimeString();
}

async function runPipeline() {
    console.log(`[${getTime()}] 🚀 ЗАПУСК ПАЙПЛАЙНА ГЕНЕРАЦИИ ВИДЕО: "${config.project.name}" (${outRes.width}x${outRes.height}, ${config.render?.fps ?? '—'} FPS)\n`);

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
        scripts.forEach(script => {
            const fullScriptPath = path.join(engineDir, script);
            if (fs.existsSync(fullScriptPath)) {
                console.log(`[${getTime()}] --- Выполняется ${script} ---`);
                execSync(`node "${fullScriptPath}"`, { stdio: 'inherit', cwd: rootDir });
                console.log(""); 
            } else {
                console.log(`⚠️ Пропущен ${script} (файл не найден в папке core/build)\n`);
            }
        });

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
        // Наши собственные флаги (--project, --build-only, --notes) пробрасывать нельзя:
        // HyperFrames их не знает и падает с «Unknown flag». Значение --notes тоже
        // не должно уехать в рендер как позиционный аргумент.
        const OWN_FLAGS = new Set(['--project', '--build-only', '--no-publish', '--publish', '--notes']);
        const notesValue = cliArgs.includes('--notes') ? cliArgs[cliArgs.indexOf('--notes') + 1] : null;
        const passThroughFlags = process.argv.slice(2)
            .filter(a => a.startsWith('--') && !OWN_FLAGS.has(a))
            .filter(a => a !== notesValue);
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