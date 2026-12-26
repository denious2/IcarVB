/**
 * Файл: core/config_loader.js
 * Версия: 2.2.0 (Audio Path Resolver)
 * Описание: Централизованная загрузка конфигураций и логгер.
 * ИСПРАВЛЕНИЕ: Аудиотрек разрешается по конфигу, а не по захардкоженному имени файла.
 * Генераторы стемов ищут дорожку через resolveAudioFile(), поэтому проект может держать
 * звук в любой подпапке media/ и менять имя без правок кода.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Корень ЯДРА: config_loader лежит в core/, значит ядро — на уровень выше.
// Библиотека пресетов принадлежит ядру, а не клипу: одна на все клипы.
const ENGINE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE_LIBRARY = path.join(ENGINE_DIR, 'configs', 'library-config.json');

export function createLogger(rootDir) {
    const logFile = path.join(rootDir, 'debug_log.txt');
    return function log(msg) {
        console.log(msg);
        fs.appendFileSync(logFile, msg + "\n", 'utf8');
    };
}

/** Папка данных клипа: сюда пишутся огибающие звука (beats, bass, drums…). */
export function dataDir(projectDir) {
    const dir = path.join(projectDir, 'data');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
}

/**
 * Путь к файлу данных клипа. Сначала data/, затем корень клипа (старая схема).
 * Так пасы не знают, где именно лежит огибающая, и старые клипы продолжают работать.
 */
export function dataPath(projectDir, name) {
    const inData = path.join(projectDir, 'data', name);
    if (fs.existsSync(inData)) return inData;
    return path.join(projectDir, name);
}

/**
 * Рабочая папка клипа для отдельного скрипта.
 * Приоритет: --project <имя> → текущая папка (если в ней есть configs/config.json).
 * Нужна тем утилитам, которые раньше вычисляли корень от своего файла и потому
 * всегда смотрели в ядро, игнорируя клип.
 */
export function resolveProjectCwd(importMetaUrl, label = 'скрипт') {
    const engineDir = path.resolve(path.dirname(fileURLToPath(importMetaUrl)), '../..');
    const args = process.argv.slice(2);
    const idx = args.indexOf('--project');
    if (idx >= 0 && args[idx + 1]) {
        const candidate = path.join(engineDir, 'projects', args[idx + 1]);
        if (!fs.existsSync(candidate)) {
            console.error(`❌ Клип «${args[idx + 1]}» не найден: ${candidate}`);
            process.exit(1);
        }
        return candidate;
    }
    return process.cwd();
}

/**
 * Переопределения тестового окна из CLI-флагов run.js (--start, --duration, --fps, --hud/--no-hud).
 * Передаются дочерним пасам через переменные окружения ICAR_TEST_*, чтобы быстрый
 * прогон фрагмента не требовал править и потом откатывать config.json.
 */
export function applyTestOverrides(config, env = process.env) {
    if (!config || typeof config !== 'object') return config;
    const rawStart = env.ICAR_TEST_START;
    const rawDur = env.ICAR_TEST_DURATION;
    const rawFps = env.ICAR_TEST_FPS;
    const rawHud = env.ICAR_TEST_HUD;

    const hasStart = rawStart !== undefined && rawStart !== '';
    const hasDur = rawDur !== undefined && rawDur !== '';
    const hasFps = rawFps !== undefined && rawFps !== '';
    const hasHud = rawHud === 'true' || rawHud === 'false';

    if (!hasStart && !hasDur && !hasFps && !hasHud) return config;

    const total = Number(config.project?.totalDuration) || 0;
    const baseEnabled = config.testMode?.enabled === true || config.testMode?.enabled === 'true';
    // Включаем testMode только при явном окне (--start / --duration) или если он уже включён в config.json.
    // Флаги --no-hud / --hud / --fps на полном релизе НЕ должны молча переключать рендер в 15-секундный тест!
    const enableTest = hasStart || hasDur || baseEnabled;
    const tm = { ...(config.testMode || {}), enabled: enableTest };

    if (enableTest) {
        if (hasStart) {
            const s = Number(rawStart);
            if (Number.isFinite(s) && s >= 0) tm.start = total > 0 ? Math.min(s, Math.max(0, total - 0.5)) : s;
        } else if (!Number.isFinite(Number(tm.start))) {
            tm.start = 0;
        }

        if (hasDur) {
            const d = Number(rawDur);
            if (Number.isFinite(d) && d > 0) tm.duration = d;
        } else if (!Number.isFinite(Number(tm.duration)) || Number(tm.duration) <= 0) {
            tm.duration = total > 0 ? Math.max(0.5, total - tm.start) : 10;
        }

        if (total > 0 && tm.start + tm.duration > total) {
            tm.duration = Math.max(0.5, Number((total - tm.start).toFixed(3)));
        }

        if (hasFps) {
            const f = Number(rawFps);
            if (Number.isFinite(f) && f > 0) tm.fps = f;
        }
    } else if (hasFps) {
        const f = Number(rawFps);
        if (Number.isFinite(f) && f > 0) {
            config.render = { ...(config.render || {}), fps: f };
        }
    }

    if (hasHud) {
        tm.hud = rawHud === 'true';
    }

    config.testMode = tm;
    return config;
}

export function loadConfigs(rootDir) {
    const configPath = path.join(rootDir, 'configs', 'config.json');
    const directorPath = path.join(rootDir, 'configs', 'director-config.json');
    // Библиотека — из ядра; если клип держит свою (старая схема) — берём её.
    const projectLibrary = path.join(rootDir, 'configs', 'library-config.json');
    const libraryPath = fs.existsSync(projectLibrary) ? projectLibrary : ENGINE_LIBRARY;

    if (!fs.existsSync(configPath)) throw new Error(`config.json не найден по пути: ${configPath}`);
    if (!fs.existsSync(directorPath)) throw new Error(`director-config.json не найден по пути: ${directorPath}`);
    if (!fs.existsSync(libraryPath)) throw new Error(`library-config.json не найден ни у клипа, ни в ядре: ${libraryPath}`);

    const config = applyTestOverrides(JSON.parse(fs.readFileSync(configPath, 'utf8')));
    const director = JSON.parse(fs.readFileSync(directorPath, 'utf8'));

    // НАСЛЕДОВАНИЕ ПУЛОВ (`extends: "scene_main"`):
    // Дочерний пул перенимает все поля базового и поэлементно сливает словари слоёв
    // (layerDepth, layerBlend, layerMotion, layerOpacity, layerLoop, layerStyle и т.д.).
    // Значение null в словаре дочернего пула удаляет унаследованный ключ.
    // Поле layerIndex всегда берётся из реестра layers для КАЖДОГО пула отдельно.
    const POOL_MAP_KEYS = [
        'layerDepth', 'layerBlend', 'layerFilter', 'layerMotion',
        'layerMotionSeconds', 'layerMotionCycle', 'layerOpacity',
        'layerLoop', 'layerPersistent', 'layerTransformOrigin',
        'layerCamFactor', 'layerStyle'
    ];
    const normalizePersistentMap = (val) => {
        if (!val) return {};
        if (Array.isArray(val)) {
            const out = {};
            for (const item of val) if (item) out[String(item)] = true;
            return out;
        }
        return typeof val === 'object' ? val : {};
    };
    if (director.assetPools) {
        const rawPools = director.assetPools;
        const resolved = {};
        const resolvePool = (name, stack = new Set()) => {
            if (resolved[name]) return resolved[name];
            const own = rawPools[name];
            if (!own || typeof own !== 'object') return own;
            if (!own.extends || !rawPools[own.extends] || stack.has(name)) {
                resolved[name] = { ...own };
                return resolved[name];
            }
            stack.add(name);
            const base = resolvePool(own.extends, stack);
            const merged = { ...base, ...own };
            delete merged.extends;
            for (const key of POOL_MAP_KEYS) {
                if (base?.[key] || own?.[key]) {
                    const baseObj = key === 'layerPersistent' ? normalizePersistentMap(base?.[key]) : (base?.[key] || {});
                    const ownObj = key === 'layerPersistent' ? normalizePersistentMap(own?.[key]) : (own?.[key] || {});
                    const map = { ...baseObj, ...ownObj };
                    for (const [k, v] of Object.entries(map)) {
                        if (v === null) delete map[k];
                    }
                    merged[key] = map;
                }
            }
            resolved[name] = merged;
            return merged;
        };

        for (const poolName of Object.keys(rawPools)) {
            if (poolName.startsWith('_')) continue;
            rawPools[poolName] = resolvePool(poolName);
            const regZ = Number(director.layers?.[poolName]?.layerIndex);
            if (Number.isFinite(regZ)) rawPools[poolName].layerIndex = regZ;
        }
    }

    return {
        config,
        director,
        library: JSON.parse(fs.readFileSync(libraryPath, 'utf8'))
    };
}

export function loadBeats(rootDir, log, sourceFile = 'beats.json') {
    let beats = [];
    try {
        // Новое место — data/ клипа; старое (корень) читаем как запасное.
        const fileName = sourceFile || 'beats.json';
        const candidates = [path.join(rootDir, 'data', fileName), path.join(rootDir, fileName)];
        const beatsPath = candidates.find(p => fs.existsSync(p));
        if (beatsPath) {
            const beatsData = JSON.parse(fs.readFileSync(beatsPath, 'utf8'));
            beats = beatsData.beats || beatsData || [];
            log(`🎵 УСПЕХ: Загружено битов - ${beats.length} (${path.relative(rootDir, beatsPath)})`);
        } else {
            log(`ℹ️ ${fileName} не найден (искал: data/${fileName} и ${fileName}). Модуль пропущен.`);
        }
    } catch (e) {
        log(`⚠️ Ошибка чтения битов: ${e.message}`);
    }
    return beats;
}

/**
 * Разрешает главный аудиотрек строго по конфигу (никаких хардкодов имени файла).
 * 1. Явный путь: config.project.audioFile, затем config.media.audioFile — файл может лежать
 *    в любой подпапке media/ (например, media/Scenes/grave-s-11.mp3).
 * 2. Фолбэк: файл с тем же базовым именем в корне media/.
 * @returns {{ name: string, abs: string, rel: string } | null}
 */
export function resolveAudioFile(rootDir, config) {
    // Единственный источник истины — project.audioFile. media.audioFile читается
    // только как запасной путь для старых клипов: два поля с одним смыслом
    // рассинхронизируются при смене песни и рендер падает на мёртвом источнике.
    const declared = config?.project?.audioFile || config?.media?.audioFile;
    if (!declared || typeof declared !== 'string' || declared.trim() === '') return null;

    const rel = declared.replace(/\\/g, '/').replace(/^\.\//, '');

    const abs = path.join(rootDir, rel);
    if (fs.existsSync(abs)) return { name: path.basename(abs), abs, rel };

    const baseName = path.basename(rel);
    const inMediaAbs = path.join(rootDir, 'media', baseName);
    if (fs.existsSync(inMediaAbs)) return { name: baseName, abs: inMediaAbs, rel: `media/${baseName}` };

    return null;
}

export function loadSubtitlesStarts(rootDir, log) {
    let subtitleStarts = [];
    try {
        const { config } = loadConfigs(rootDir);
        const subPathRel = config.media?.subtitlesFile;
        
        if (!subPathRel || subPathRel.trim() === '') {
            return []; // Субтитры отключены
        }

        const srtPath = path.join(rootDir, subPathRel);
        
        if (fs.existsSync(srtPath)) {
            const srtContent = fs.readFileSync(srtPath, 'utf8');
            const timeRegex = /(\d{2}):(\d{2}):(\d{2}),(\d{3})\s*-->/g;
            let match;
            while ((match = timeRegex.exec(srtContent)) !== null) {
                const h = parseInt(match[1], 10);
                const m = parseInt(match[2], 10);
                const s = parseInt(match[3], 10);
                const ms = parseInt(match[4], 10);
                subtitleStarts.push(h * 3600 + m * 60 + s + ms / 1000);
            }
            log(`💬 УСПЕХ: Загружено строк субтитров - ${subtitleStarts.length} из ${subPathRel}`);
        } else {
            log(`❌ КРИТИЧНО: Файл субтитров не найден по пути ${srtPath}`);
        }
    } catch (e) {
        log(`⚠️ Ошибка чтения субтитров: ${e.message}`);
    }
    return subtitleStarts;
}
