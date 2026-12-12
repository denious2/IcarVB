/**
 * Файл: core/build/flat_host.js
 * Версия: 1.0.0
 * Описание: Сборка единого визуального документа из чанков пасов images/visuals.
 *
 * Зачем: host-слот имеет position+z-index, то есть создаёт stacking context — группу.
 * Слои в разных хостах друг друга не видят, поэтому блендинг между ними невозможен.
 * Чтобы mix-blend-mode работал на каждом слое, все визуальные слои должны лежать
 * в одном документе. Фронт (камень/рамка/слова/титр) остаётся отдельным — он выше субтитров.
 *
 * Что делает:
 *  1. читает чанки, которые пасы положили рядом (css + body + svg);
 *  2. находит id, повторяющиеся в разных чанках, и префиксует их (плюс url(#id));
 *  3. разводит z-index по диапазонам источников, чтобы порядок между ними сохранился;
 *  4. пишет compositions/visuals.html.
 */

import fs from 'fs';
import path from 'path';
import { getRenderResolution, isTestMode } from '../utils/render_resolution.js';

// Порядок источников = прежний порядок хостов: bg 10 → images 20 → fg 30 → mul 40 → screen 41.
// Каждому источнику даём свой диапазон z, иначе внутренние z слоёв конфликтуют между источниками.
export const SOURCE_Z_BASE = {
    bg: 0,
    images: 1000,
    fg: 2000,
    mul: 3000,
    screen: 4000,
    beats: 5000,
    accents: 6000
};

const SOURCES = [
    { key: 'bg', file: '_chunk_bg.json', zBase: SOURCE_Z_BASE.bg },
    { key: 'images', file: '_chunk_images.json', zBase: SOURCE_Z_BASE.images },
    { key: 'fg', file: '_chunk_fg.json', zBase: SOURCE_Z_BASE.fg },
    { key: 'mul', file: '_chunk_mul.json', zBase: SOURCE_Z_BASE.mul },
    { key: 'screen', file: '_chunk_screen.json', zBase: SOURCE_Z_BASE.screen },
    // Вспышки по битам переехали из отдельного хоста: в общем документе они лежат
    // выше эффектов и ниже фронт-слоёв (камень, слова) по своим внутренним z.
    // Вспышки по битам: номер приходит из реестра слоёв (director.layers.beats.layerIndex),
    // поэтому канал НЕ сдвигает номера — иначе решение режиссёра перебивалось бы базой.
    { key: 'beats', file: '_chunk_beats.json', zBase: 0 },
    // Акценты — так же: номер из реестра (director.layers.accents.layerIndex).
    { key: 'accents', file: '_chunk_accents.json', zBase: 0 },
    // Накладки (виньетка, зерно, лампа, затемнение, засветка, переходы) — тоже слои
    // общего документа. Отдельного index.html-уровня для них больше нет: один документ,
    // один порядок, номера из реестра слоёв.
    { key: 'overlays', file: '_chunk_overlays.json', zBase: 0 },
    // Верхний слой: камень, рамка, слова, титр. Их номера уже в диапазоне 10000+,
    // поэтому база 0 — числа остаются как есть.
    { key: 'front', file: '_chunk_front.json', zBase: 0 },
    // Глобальный цвет по частям песни: живёт внутри общего документа и лежит выше верхнего слоя.
    { key: 'filter', file: '_chunk_filter.json', zBase: 0 }
];

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildFlatHost({ compDir, config, log = console.log }) {
    const chunks = [];
    // Чанки — транспорт между пасами, поэтому лежат в подпапке, а не рядом с композициями
    const chunksDir = path.join(compDir, '_chunks');

    for (const source of SOURCES) {
        const file = path.join(chunksDir, source.file);
        if (!fs.existsSync(file)) continue;
        try {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            chunks.push({
                key: source.key,
                zBase: source.zBase,
                // Чанки кладут CSS вместе с обёрткой <style>…</style>. Внутри общего
                // <style> это недопустимо: первый </style> закрывает блок, и весь
                // следующий CSS оказывается ТЕКСТОМ на экране, а правила не работают.
                css: String(data.css || '').replace(/<\/?style[^>]*>/gi, ''),
                body: data.body || '',
                svg: data.svg || ''
            });
        } catch (e) {
            log(`⚠️ flat: не читается ${source.file} — ${e.message}`);
        }
    }

    if (chunks.length === 0) {
        log('⚠️ flat: чанки не найдены, единый хост не собран');
        return null;
    }

    // id, встречающиеся больше чем в одном чанке, нужно развести — клонирования не будет
    const owners = new Map();
    const idRe = /\bid="([^"]+)"/g;
    for (const chunk of chunks) {
        for (const src of [chunk.body, chunk.svg]) {
            idRe.lastIndex = 0;
            let match;
            while ((match = idRe.exec(src)) !== null) {
                const id = match[1];
                if (!owners.has(id)) owners.set(id, new Set());
                owners.get(id).add(chunk.key);
            }
        }
    }
    const duplicated = new Set(
        [...owners.entries()].filter(([, keys]) => keys.size > 1).map(([id]) => id)
    );

    const applyPrefix = (text, chunk) => {
        let out = text;
        for (const id of duplicated) {
            const safe = escapeRegExp(id);
            const next = `${chunk.key}__${id}`;
            out = out.replace(new RegExp(`\\bid="${safe}"`, 'g'), `id="${next}"`);
            out = out.replace(new RegExp(`url\\(\\s*["']?#${safe}["']?\\s*\\)`, 'g'), `url(#${next})`);
        }
        return out;
    };

    // z-index внутри источника сдвигаем в его диапазон, сохраняя внутренний порядок
    const offsetZ = (text, chunk) =>
        text.replace(/z-index:\s*(-?\d+)/g, (_, value) => `z-index: ${Number(value) + chunk.zBase}`);

    let cssParts = [];
    let svgParts = [];
    let bodyParts = [];

    for (const chunk of chunks) {
        cssParts.push(applyPrefix(chunk.css, chunk));
        if (chunk.svg) svgParts.push(applyPrefix(chunk.svg, chunk));
        bodyParts.push(offsetZ(applyPrefix(chunk.body, chunk), chunk));
    }

    const resolution = getRenderResolution(config);
    const isTest = isTestMode(config);
    const total = isTest ? config.testMode.duration : config.project.totalDuration;

    const html = `<!DOCTYPE html>
<html>
<head>
<link rel="stylesheet" href="reactors.css">
<link rel="stylesheet" href="accents_camera.css">
<style>
    body { margin: 0; background: transparent; overflow: hidden; }
    #root { position: absolute; width: 100vw; height: 100vh; pointer-events: none; }
${cssParts.join('\n')}
</style>
</head>
<body>
    <div id="root" data-composition-id="visuals" data-width="${resolution.width}" data-height="${resolution.height}" data-duration="${total}">
${svgParts.join('\n')}
${bodyParts.join('\n')}
    </div>
    <script>
        window.__timelines = window.__timelines || {};
        window.__timelines["visuals"] = document.querySelector('#root');
    </script>
</body>
</html>`;

    const outPath = path.join(compDir, 'visuals.html');
    fs.writeFileSync(outPath, html, 'utf8');

    // Убираем чанки старого формата, оставшиеся в корне compositions/ от прежних сборок
    for (const source of SOURCES) {
        const legacy = path.join(compDir, source.file);
        if (fs.existsSync(legacy)) {
            try {
                fs.unlinkSync(legacy);
            } catch (e) {
                log(`⚠️ Не удалось удалить устаревший ${source.file}: ${e.message}`);
            }
        }
    }

    log(`🧩 Единый визуальный хост собран: ${chunks.length} источников (${chunks.map(c => c.key).join(' + ')})`);
    if (duplicated.size > 0) {
        log(`🧩 Разведены дубли id: ${[...duplicated].join(', ')}`);
    }

    return outPath;
}
