/**
 * Файл: core/utils/images/media_scanner.js
 * Версия: 3.2.0 (Video Extensions)
 * Описание: Сканирование пулов ассетов и сбор информации о медиафайлах.
 * ИСПРАВЛЕНИЕ: Поддержка проверки как по class, так и по role для сюжетных пулов.
 * ИСПРАВЛЕНИЕ: Кадры сцены бывают не только mp4 — добавлены webm/mov/m4v, и длительность
 * читается у любого видео. Иначе webm-кадр считался картинкой: магнит не знал его реальной
 * длины и мог выдать слот длиннее файла.
 */

import fs from 'fs';
import path from 'path';
import { getVideoDurationInSeconds } from 'get-video-duration';
import ffprobe from 'ffprobe-static';

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.mov', '.m4v'];

// Сканирование пулов ассетов и сбор информации о медиафайлах
export async function scanPools(config, director, rootDir, log) {
    const activeAssetPools = director.assetPools || config.assetPools;
    const narrativePools = {};

    for (const [poolName, pool] of Object.entries(activeAssetPools)) {
        // Проверяем как старый class, так и новую role
        const isNarrative = pool.class === "narrative" || pool.role === "narrative";

        if (pool.enabled && isNarrative) {
            // Одна часть песни — одна папка. Подпапки (кроме prlx со слоями) не
            // анализируются: там лежат запасные файлы, а не кадры монтажа.
            const scenesPath = path.join(rootDir, pool.path);
            if (!fs.existsSync(scenesPath)) {
                log(`⚠️ Пул '${poolName}': нет папки ${pool.path}`);
                continue;
            }

            const entries = fs.readdirSync(scenesPath, { withFileTypes: true });

            // Считаем, что лежит в подпапках: если там есть файлы кадров, говорим об этом
            // вслух. Так видно, что движок их видит, но в монтаж не берёт.
            const nestedDirs = entries.filter(e => e.isDirectory() && e.name !== 'prlx');
            let nestedFrameFiles = 0;
            for (const dir of nestedDirs) {
                try {
                    nestedFrameFiles += fs.readdirSync(path.join(scenesPath, dir.name))
                        .filter(f => [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS].includes(path.extname(f).toLowerCase()))
                        .length;
                } catch { /* недоступная подпапка — не повод падать */ }
            }
            if (nestedFrameFiles > 0) {
                log(`ℹ️ Пул '${poolName}': в подпапках ${nestedFrameFiles} файлов — в монтаж не берутся`);
            }

            const rawFiles = entries
                .filter(e => e.isFile())
                .map(e => e.name)
                .filter(f => [...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS].includes(path.extname(f).toLowerCase()))
                .filter(f => !f.toLowerCase().includes('-prlx-'))
                .filter(f => !/_snapshot/i.test(f));

            const files = [];
            for (const f of rawFiles) {
                const isVideoFile = VIDEO_EXTENSIONS.includes(path.extname(f).toLowerCase());
                let realDuration = null;

                if (isVideoFile) {
                    try {
                        const fullPath = path.join(scenesPath, f);
                        realDuration = await getVideoDurationInSeconds(fullPath, ffprobe.path);
                    } catch (err) {
                        log(`⚠️ Ошибка чтения длины видео ${f}: ${err.message}`);
                    }
                }

                files.push({
                    name: f,
                    path: `${pool.path}/${f}`,
                    baseName: path.parse(f).name,
                    realDuration
                });
            }

            if (files.length > 0) {
                narrativePools[poolName] = {
                    ...pool,
                    files,
                    currentIndex: 0
                };
                log(`📂 Пул '${poolName}' [Слой ${pool.layerIndex || pool.z}]: найдено ${files.length} медиафайлов.`);
            }
        }
    }
    return narrativePools;
}

// Умный поиск переопределений (Fuzzy Match по базовому имени файла)
export function getOverride(filePath, config, director) {
    const overrides = director.directorOverrides?.files || config.directorOverrides?.files || {};
    
    // 1. Ищем точное совпадение
    if (overrides[filePath]) return overrides[filePath];
    
    // 2. Ищем совпадение только по имени файла (игнорируя папки)
    const targetBase = filePath.split('/').pop().split('\\').pop();
    for (const [key, val] of Object.entries(overrides)) {
        const keyBase = key.split('/').pop().split('\\').pop();
        if (keyBase === targetBase) {
            return val;
        }
    }
    return null;
}
