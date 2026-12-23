/**
 * Файл: core/build/lint.js
 * Версия: 1.0.0
 * Описание: Проверки по карте слоёв (compositions/layer_map.json).
 *
 * Ничего не меняет в кадре: читает отчёт о сборке и печатает находки.
 * Ловит ровно те классы ошибок, которые в проекте Dense-BQ-Grave искали глазами:
 * слой, закрытый непрозрачным кадром; слой, попавший в контейнер ниже сцены;
 * окно нулевой длины; дубль базового файла; движение, которого нет в библиотеке.
 *
 * Режим: по умолчанию только отчёт, при `director.lint.strict: true` сборка падает
 * на находках уровня error.
 */

import fs from 'fs';
import path from 'path';

const SEVERITY_ERROR = 'error';
const SEVERITY_WARN = 'warn';

/**
 * СЛУЖЕБНЫЕ ПОРОГИ ЛИНТЕРА.
 *
 * Это не настройки режиссёра, а границы «что вообще считается существующим».
 * Их не нужно повторять в конфиге каждого клипа: значение — свойство проверки,
 * а не проекта. Если понадобится другое — меняется здесь, с этим комментарием.
 *
 * MIN_LAYER_SECONDS  — слой короче считается артефактом разметки (не рисуется
 *                      или мигает); такие записи линтер не проверяет вообще.
 * MIN_FRAME_SECONDS  — кадр короче этого читается как мигание, а не как кадр.
 *                      Кадры 1.6–2.5 с плагин ставит осознанно: в коротком
 *                      инструментале кадр короче обычного слота — это норма.
 */
const MIN_LAYER_SECONDS = 0.05;
const MIN_FRAME_SECONDS = 1.6;

// Полосы зон: чем больше число, тем слой выше в кадре
const ZONE_BANDS = {
    'bg': 10,
    'images': 20,
    'fg': 30,
    'mul': 40,
    'screen': 41,
    'beats': 51,
    'accents': 60,
    'dust': 90,
    'front': 10050
};

function bandOf(zone) {
    return ZONE_BANDS[zone] !== undefined ? ZONE_BANDS[zone] : 0;
}

function overlaps(a, b) {
    return Math.min(a.window.end, b.window.end) - Math.max(a.window.start, b.window.start) > 0.001;
}

function baseOf(record) {
    // id вида "bar-31.b-2" → "bar-31"; у оверлеев id без точки
    const dot = record.id.indexOf('.');
    return dot === -1 ? record.id : record.id.slice(0, dot);
}

/** Собирает имена всех ключевых кадров, объявленных в библиотеке. */
function collectLibraryKeyframes(library) {
    const names = new Set();
    const pool = library?.effectsPool || {};
    for (const group of ['movements', 'appearances', 'envelopes']) {
        if (pool[group] && typeof pool[group] === 'object') {
            Object.keys(pool[group]).forEach(k => names.add(k));
        }
    }
    return names;
}

export function lintLayerMap({ records, library = {}, totalDuration = 0, log = console.log, print = true }) {
    const findings = [];
    const add = (severity, id, message) => findings.push({ severity, id, message });

    if (!Array.isArray(records) || records.length === 0) {        log('🧹 ЛИНТ: карта слоёв пуста — проверять нечего.');
        return findings;
    }

    // 1. Дубли идентификаторов
    const seen = new Map();
    for (const r of records) {
        if (seen.has(r.id)) {
            add(SEVERITY_ERROR, r.id, 'идентификатор встречается дважды (два слоя с одним id)');
        } else {
            seen.set(r.id, r);
        }
    }

    // 1б. Слой без z-index в общем документе рисуется ПОД кадрами (у них z 1000+)
    // и становится невидимым независимо от яркости. Это уже случалось с битами.
    for (const r of records) {
        if (r.zone === 'index') continue; // у них своя шкала, см. раздел 4
        const z = Number(r.z);
        if (!Number.isFinite(z) || z === 0) {
            add(SEVERITY_ERROR, r.id, 'нет z-index — в общем документе слой окажется под кадром и не будет виден');
        }
    }

    // 2. Пустые или микроскопические окна
    for (const r of records) {
        const len = (r.window?.end || 0) - (r.window?.start || 0);
        if (len <= MIN_LAYER_SECONDS) {
            add(SEVERITY_ERROR, r.id, `окно ${len.toFixed(3)} с — слой практически не виден`);
        }
        if (totalDuration > 0 && (r.window?.end || 0) > totalDuration + 0.01) {
            add(SEVERITY_WARN, r.id, `окно выходит за длительность клипа (${r.window.end} > ${totalDuration})`);
        }
    }

    // 3. Одна база в разных форматах — это два разных кадра в монтаже
    const baseFiles = new Map();
    for (const r of records) {
        if (r.kind !== 'scene') continue;
        const base = baseOf(r);
        const ext = path.extname(r.file || '').toLowerCase();
        if (!baseFiles.has(base)) baseFiles.set(base, new Set());
        baseFiles.get(base).add(ext);
    }
    for (const [base, exts] of baseFiles) {
        if (exts.size > 1) {
            add(SEVERITY_WARN, base, `база существует в нескольких форматах (${[...exts].join(', ')}) — кадр попадёт в монтаж дважды`);
        }
    }

    // 4. Слои, закрытые непрозрачным кадром. Проверяем только то, что должно быть
    // ПЕРЕД кадром: глубина > 0 — это фон за кадром, он обязан быть ниже и это не баг.
    const sceneBases = records.filter(r => r.kind === 'scene');
    for (const r of records) {
        if (r.kind === 'scene') continue;
        // Записи зоны 'index' живут в index.html и меряются другой шкалой z:
        // сравнивать их порядок с визуальным документом нельзя.
        if (r.zone === 'index') continue;
        if ((r.depth || 0) > 0) continue;
        const sameHostLower = sceneBases.some(b => {
            if (b.zone !== r.zone || b.z <= r.z || !overlaps(b, r)) return false;
            // Штатное перекрытие в окне реального перехода (crossfade/wipe/blur/blend) — не баг
            const ov = Math.min(b.window.end, r.window.end) - Math.max(b.window.start, r.window.start);
            if (Number(b.transitionDuration) > 0 && ov <= Number(b.transitionDuration) + 0.06) return false;
            return true;
        });
        if (sameHostLower) {
            add(SEVERITY_ERROR, r.id, `закрыт непрозрачным кадром в том же хосте (z ${r.z} < z кадра)`);
            continue;
        }
        const higherBandBase = sceneBases.some(b => bandOf(b.zone) > bandOf(r.zone) && overlaps(b, r));
        if (higherBandBase) {
            add(SEVERITY_ERROR, r.id, `лежит в зоне ниже сцены (${r.zone}) — кадр полностью его закрывает`);
        }
    }

    // 5. Движение без ключевых кадров в библиотеке
    const keyframes = collectLibraryKeyframes(library);
    if (keyframes.size > 0) {
        for (const r of records) {
            if (!r.motion || r.motion === 'none') continue;
            if (!keyframes.has(r.motion)) {
                add(SEVERITY_ERROR, r.id, `движение «${r.motion}» не найдено в эффект-пуле библиотеки`);
            }
        }
    }

    // 6. Кадр, который показывается слишком коротко.
    // Про цикл движения не проверяем: движок подбирает ЦЕЛОЕ число циклов по окну,
    // поэтому обрезки не бывает — а вот огрызок кадра в 0.2 с виден как мигание.
    // Порог — MIN_FRAME_SECONDS в шапке файла.
    for (const r of records) {
        if (r.kind !== 'scene') continue;
        const len = (r.window?.end || 0) - (r.window?.start || 0);
        if (len > MIN_LAYER_SECONDS && len < MIN_FRAME_SECONDS) {
            add(SEVERITY_WARN, r.id, `кадр показывается ${len.toFixed(2)} с — меньше ${MIN_FRAME_SECONDS} с, читается как мигание`);
        }
    }

    // 7. Финал клипа. Если последний кадр кончается раньше общей длительности,
    // значит totalDuration в конфиге не совпадает с монтажом — и хвост клипа обрезан.
    // Именно так потерялись 2 секунды финала: в конфиге стояло 42.005 вместо 44.005.
    const sceneRecords = records.filter(r => r.kind === 'scene');
    if (totalDuration > 0 && sceneRecords.length) {
        const lastEnd = Math.max(...sceneRecords.map(r => r.window?.end || 0));
        if (lastEnd > 0 && Math.abs(lastEnd - totalDuration) > 0.05) {
            add(
                SEVERITY_ERROR,
                'timeline',
                `монтаж заканчивается на ${lastEnd.toFixed(3)} с, а клип длится ${Number(totalDuration).toFixed(3)} с — финал обрезан или остаётся пустота. Проверь project.totalDuration`
            );
        }
    }

    // Печать
    const errors = findings.filter(f => f.severity === SEVERITY_ERROR);
    const warns = findings.filter(f => f.severity === SEVERITY_WARN);

    if (!print) return findings;

    if (findings.length === 0) {
        log(`🧹 ЛИНТ: проверено ${records.length} слоёв — находок нет.`);
        return findings;
    }

    log(`🧹 ЛИНТ: проверено ${records.length} слоёв — ошибок ${errors.length}, предупреждений ${warns.length}`);
    for (const f of [...errors, ...warns]) {
        log(`   ${f.severity === SEVERITY_ERROR ? '⛔' : '⚠️'} [${f.id}] ${f.message}`);
    }
    return findings;
}

/** Читает карту с диска и запускает проверки. Возвращает { errors, warns }. */
/**
 * Проверки по готовой разметке композиций.
 * HyperFrames падает на рендере, если у элемента с class="clip" нет id или если id
 * повторяется. Ловим это до рендера, а не по ошибке в конце сборки.
 */
export function lintCompositionHtml({ compDir }) {
    const findings = [];
    let files = [];
    try {
        files = fs.readdirSync(compDir).filter(f => /\.html$/i.test(f)).sort();
    } catch (e) {
        return findings;
    }

    // Проверяем только то, что реально смонтировано в index.html.
    // Промежуточные файлы пасов (visuals_bg/fg/mul, images) не монтируются —
    // их пустота нормальна и не должна давать ошибок.
    const mounted = new Set();
    try {
        const indexHtml = fs.readFileSync(path.join(compDir, '..', 'index.html'), 'utf8');
        const re = /data-composition-src\s*=\s*"compositions\/([^"]+)"/g;
        let m;
        while ((m = re.exec(indexHtml)) !== null) mounted.add(m[1]);
    } catch { /* index.html ещё не собран — проверяем всё */ }

    for (const name of files) {
        if (mounted.size && !mounted.has(name)) continue;
        let html = '';
        try {
            html = fs.readFileSync(path.join(compDir, name), 'utf8');
        } catch (e) {
            continue;
        }

        const tagRe = /<(div|video|img|section|span|svg)\b[^>]*>/gi;

        // Композиция без временных элементов не рисуется вовсе: HyperFrames показывает
        // содержимое по data-start. Это тихая ошибка — файл есть, кадра нет.
        if (!/data-start\s*=\s*"/i.test(html)) {
            findings.push({
                severity: SEVERITY_ERROR,
                id: name,
                message: `в ${name} нет ни одного элемента с data-start — композиция не будет отрисована`
            });
        }

        const idCounts = new Map();
        let match;
        while ((match = tagRe.exec(html)) !== null) {
            const tag = match[0];
            if (!/\bclass\s*=\s*"[^"]*\bclip\b/i.test(tag)) continue;

            const idMatch = tag.match(/[<\s]id\s*=\s*"([^"]*)"/i);
            if (!idMatch || idMatch[1].trim() === '') {
                const snippet = tag.slice(0, 90).replace(/\s+/g, ' ');
                findings.push({
                    severity: SEVERITY_ERROR,
                    id: name,
                    message: `элемент с class="clip" без id — рендер упадёт (${snippet}…)`
                });
                continue;
            }

            const id = idMatch[1].trim();
            idCounts.set(id, (idCounts.get(id) || 0) + 1);
        }

        for (const [id, count] of idCounts) {
            if (count > 1) {
                findings.push({
                    severity: SEVERITY_ERROR,
                    id,
                    message: `id повторяется ${count} раза в ${name} — HyperFrames не примет`
                });
            }
        }

        // Дубли id по ВСЕЙ разметке файла, а не только у clip-элементов.
        // Такой случай уже был: персистентный пул давал один id на все свои отрезки.
        // ВАЖНО: [<\s] перед id обязателен — иначе регулярка цепляет `id="..."` внутри
        // `data-composition-id="..."` и даёт ложные дубли.
        const allIds = new Map();
        const anyIdRe = /[<\s]id\s*=\s*"([^"]+)"/g;
        let anyMatch;
        while ((anyMatch = anyIdRe.exec(html)) !== null) {
            const id = anyMatch[1].trim();
            if (!id) continue;
            allIds.set(id, (allIds.get(id) || 0) + 1);
        }
        for (const [id, count] of allIds) {
            if (count > 1) {
                findings.push({
                    severity: SEVERITY_ERROR,
                    id,
                    message: `id повторяется ${count} раз в ${name} — невалидная разметка`
                });
            }
        }
    }

    return findings;
}

/**
 * Пересчитать разметку по фактическим окнам (compositions/scene_windows.json).
 * Нужен после плагинов: пас index.js собирает visuals.html и линтер проверяет его,
 * а плагин правит окна позже — в карте слоёв остаются старые длины.
 *
 * Возвращает новую карту (records), ничего не пишет; вызывающий сам решает,
 * перезаписать ли layer_map.json и перепечатать отчёт.
 */
export function syncLayerMapWindows({ records = [], windows = [] } = {}) {
    if (!Array.isArray(records) || !Array.isArray(windows)) return records;
    // Окна по имени файла (с расширением) — в порядке времени.
    const byFile = {};
    for (const w of windows) {
        const name = String(w.file || '').split('/').pop();
        (byFile[name] = byFile[name] || []).push(w);
    }
    const used = {};
    return records.map(r => {
        const name = String(r.file || '').split('/').pop();
        const list = byFile[name];
        if (!list || list.length === 0) return r;
        const idx = used[name] || 0;
        const win = list[Math.min(idx, list.length - 1)];
        used[name] = idx + 1;
        return { ...r, window: { start: win.start, end: win.end } };
    });
}

/** Читает карту с диска, проверяет и карту, и разметку. Печатает сводку. */
export function runLint({ rootDir, compDir, library = {}, totalDuration = 0, strict = false, log = console.log, resyncFromWindows = false }) {
    const dir = compDir || path.join(rootDir, 'compositions');
    let findings = [];

    // 1. Карта слоёв
    const mapPath = path.join(dir, 'layer_map.json');
    if (fs.existsSync(mapPath)) {
        let records = [];
        try {
            records = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
        } catch (e) {
            log(`🧹 ЛИНТ: не удалось прочитать карту слоёв — ${e.message}`);
        }

        // После плагинов окна в карте устарели: плагин правит разметку и
        // scene_windows.json, а карту собирал index.js до него. Пересчитываем окна
        // по фактическому расписанию и записываем карту обратно, иначе линтер
        // ругается на огрызки, которых в кадре уже нет.
        if (resyncFromWindows) {
            const windowsPath = path.join(dir, 'scene_windows.json');
            if (fs.existsSync(windowsPath)) {
                try {
                    const windows = JSON.parse(fs.readFileSync(windowsPath, 'utf8'));
                    const synced = syncLayerMapWindows({ records, windows });
                    fs.writeFileSync(mapPath, JSON.stringify(synced, null, 2), 'utf8');
                    records = synced;
                    log(`🧹 ЛИНТ: окна карты слоёв пересчитаны по scene_windows.json (${records.length} записей).`);
                } catch (e) {
                    log(`⚠️ ЛИНТ: не удалось пересчитать окна — ${e.message}`);
                }
            }
        }

        findings = findings.concat(lintLayerMap({ records, library, totalDuration, print: false }));
    } else {
        log('🧹 ЛИНТ: layer_map.json не найден — проверка слоёв пропущена.');
    }

    // 2. Разметка композиций: id у clip-элементов и повторы id
    const htmlFindings = lintCompositionHtml({ compDir: dir });
    findings = findings.concat(htmlFindings);

    const errors = findings.filter(f => f.severity === SEVERITY_ERROR);
    const warns = findings.filter(f => f.severity === SEVERITY_WARN);

    if (findings.length === 0) {
        log('🧹 ЛИНТ: карта и разметка проверены — находок нет.');
    } else {
        log(`🧹 ЛИНТ: ошибок ${errors.length}, предупреждений ${warns.length}`);
        for (const f of [...errors, ...warns]) {
            log(`   ${f.severity === SEVERITY_ERROR ? '⛔' : '⚠️'} [${f.id}] ${f.message}`);
        }
    }

    if (strict && errors.length > 0) {
        log(`🛑 ЛИНТ: ${errors.length} ошибок при director.lint.strict=true — сборка остановлена.`);
        process.exit(1);
    }

    return { errors: errors.length, warns: warns.length, findings };
}
