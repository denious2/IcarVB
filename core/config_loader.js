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

export function loadConfigs(rootDir) {
    const configPath = path.join(rootDir, 'configs', 'config.json');
    const directorPath = path.join(rootDir, 'configs', 'director-config.json');
    // Библиотека — из ядра; если клип держит свою (старая схема) — берём её.
    const projectLibrary = path.join(rootDir, 'configs', 'library-config.json');
    const libraryPath = fs.existsSync(projectLibrary) ? projectLibrary : ENGINE_LIBRARY;

    if (!fs.existsSync(configPath)) throw new Error(`config.json не найден по пути: ${configPath}`);
    if (!fs.existsSync(directorPath)) throw new Error(`director-config.json не найден по пути: ${directorPath}`);
    if (!fs.existsSync(libraryPath)) throw new Error(`library-config.json не найден ни у клипа, ни в ядре: ${libraryPath}`);

    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const director = JSON.parse(fs.readFileSync(directorPath, 'utf8'));

    // ЕДИНСТВЕННЫЙ ИСТОЧНИК НОМЕРА СЛОЯ — реестр layers.
    // В assetPools номера больше не пишутся: пул получает его здесь, при загрузке.
    // Так номер объявлен один раз, а пасы продолжают читать pool.layerIndex как раньше.
    if (director.assetPools) {
        for (const [poolName, pool] of Object.entries(director.assetPools)) {
            const regZ = Number(director.layers?.[poolName]?.layerIndex);
            if (Number.isFinite(regZ)) pool.layerIndex = regZ;
        }
    }

    return {
        config,
        director,
        library: JSON.parse(fs.readFileSync(libraryPath, 'utf8'))
    };
}

export function loadBeats(rootDir, log) {
    let beats = [];
    try {
        // Новое место — data/ клипа; старое (корень) читаем как запасное.
        const candidates = [path.join(rootDir, 'data', 'beats.json'), path.join(rootDir, 'beats.json')];
        const beatsPath = candidates.find(p => fs.existsSync(p));
        if (beatsPath) {
            const beatsData = JSON.parse(fs.readFileSync(beatsPath, 'utf8'));
            beats = beatsData.beats || beatsData || [];
            log(`🎵 УСПЕХ: Загружено битов - ${beats.length} (${path.relative(rootDir, beatsPath)})`);
        } else {
            log(`ℹ️ beats.json не найден (искал: data/beats.json и beats.json). Модуль пропущен.`);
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
