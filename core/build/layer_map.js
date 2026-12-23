/**
 * Файл: core/build/layer_map.js
 * Версия: 1.0.0
 * Описание: Экспорт «карты слоёв» — отчёт о том, какие визуальные объекты собраны,
 * в каком они хосте, на каком z, в каком окне и с каким движением.
 *
 * Это ЭТАП 0 внедрения объектной модели: ничего в кадре не меняет, только фиксирует
 * фактическое состояние сборки. По нему видно, где представление режиссёра о монтаже
 * расходится с тем, что реально собирает движок.
 *
 * Пасы пишут свои части в отдельные файлы (они могут выполняться в разных процессах),
 * а index.js сводит их в compositions/layer_map.json.
 */

import fs from 'fs';
import path from 'path';

/**
 * Запись о слое в едином виде. Все поля явные, ничего не додумывается.
 *
 * `zone` — назначение слоя (scene/front/screen/…), а не DOM-контейнер: визуальные слои
 * живут в одном документе, поэтому «хост» как адрес больше не имеет смысла.
 */
export function makeRecord({
    id,
    kind,
    file,
    zone,
    z,
    start,
    end,
    depth = 0,
    blend = 'normal',
    opacity = 1,
    motion = 'none',
    motionCycle = 0,
    origin = '',
    animIn = '',
    animOut = '',
    transitionDuration = 0,
    className = '',
    sectionId = '',
    pool = '',
    layerClass = ''
}) {
    return {
        id,
        kind,
        file: String(file || '').replace(/\\/g, '/'),
        zone,
        layerClass,
        z,
        depth,
        window: { start: Number(start.toFixed ? start.toFixed(3) : start), end: Number(end.toFixed ? end.toFixed(3) : end) },
        blend,
        opacity,
        motion,
        motionCycle,
        origin,
        animIn,
        animOut,
        ...(transitionDuration > 0 ? { transitionDuration: Number(transitionDuration.toFixed ? transitionDuration.toFixed(3) : transitionDuration) } : {}),
        class: className,
        sectionId,
        pool
    };
}

/** Пишет часть карты от одного паса. Отчёт печатает только mergeLayerMaps — один стиль, без дублей. */
export function writeLayerMapPart(compDir, partName, records, log = () => { }) {
    try {
        if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });
        const target = path.join(compDir, `layer_map_${partName}.json`);
        fs.writeFileSync(target, JSON.stringify(records, null, 2), 'utf8');
        return target;
    } catch (e) {
        log(`⚠️ Не удалось записать карту слоёв (${partName}): ${e.message}`);
        return null;
    }
}

/** Сводит части карты в один файл и печатает сводку. */
export function mergeLayerMaps(compDir, log = console.log) {
    const all = [];

    // Части определяются по имени файла, а не списком: новый пас, который вызвал
    // writeLayerMapPart(), попадёт в отчёт сам, без правки этого модуля.
    let partFiles = [];
    try {
        partFiles = fs.readdirSync(compDir).filter(f => /^layer_map_.+\.json$/i.test(f)).sort();
    } catch (e) {
        log(`⚠️ Не читается папка композиций: ${e.message}`);
        return all;
    }

    const partCounts = {};
    for (const name of partFiles) {
        const file = path.join(compDir, name);
        try {
            const records = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (Array.isArray(records)) {
                all.push(...records);
                partCounts[name.replace(/^layer_map_|\.json$/g, '')] = records.length;
            }
        } catch (e) {
            log(`⚠️ Не читается ${name}: ${e.message}`);
        }
    }

    all.sort((a, b) => (a.window.start - b.window.start) || (a.z - b.z));

    const target = path.join(compDir, 'layer_map.json');
    try {
        fs.writeFileSync(target, JSON.stringify(all, null, 2), 'utf8');
    } catch (e) {
        log(`⚠️ Не удалось записать layer_map.json: ${e.message}`);
        return all;
    }

    log(`🗺️ КАРТА СЛОЁВ: ${all.length} объектов → compositions/layer_map.json`);
    log(`   части: ${Object.entries(partCounts).map(([p, n]) => `${p}=${n}`).join(', ')}`);

    const byZone = {};
    for (const r of all) byZone[r.zone] = (byZone[r.zone] || 0) + 1;
    log(`   по зонам: ${Object.entries(byZone).map(([z, n]) => `${z}=${n}`).join(', ')}`);

    // Класс — тип и поведение объекта (narrative / text / atmosphere / …).
    // Положение класс не задаёт: порядок задаёт z.
    const byClass = {};
    const classLists = {};
    for (const r of all) {
        const cls = r.layerClass || 'не указан';
        byClass[cls] = (byClass[cls] || 0) + 1;
        (classLists[cls] = classLists[cls] || []).push(r);
    }
    log(`   по классам: ${Object.entries(byClass).map(([c, n]) => `${c}=${n}`).join(', ')}`);

    // Счётчика мало: по нему не видно, какой именно слой пропал. Печатаем состав —
    // мелкие группы целиком, крупные сокращённо. Полный список пишем в файл.
    const INLINE_LIMIT = 8;
    for (const [cls, list] of Object.entries(classLists)) {
        const ids = list.map(r => r.id);
        const shown = ids.length <= INLINE_LIMIT
            ? ids.join(', ')
            : `${ids.slice(0, INLINE_LIMIT).join(', ')} … +${ids.length - INLINE_LIMIT}`;
        log(`      ${cls} (${ids.length}): ${shown}`);
    }

    try {
        const grouped = Object.entries(classLists)
            .map(([cls, list]) => {
                const lines = list.map(r => `  ${r.id}  z=${r.z}  ${r.window.start}–${r.window.end}  ${r.pool || ''}`);
                return `## ${cls} (${list.length})\n${lines.join('\n')}`;
            })
            .join('\n\n');
        fs.writeFileSync(path.join(compDir, 'layers_by_class.txt'), grouped + '\n', 'utf8');
        log(`   полный список по классам: compositions/layers_by_class.txt`);
    } catch (e) {
        log(`⚠️ Не удалось записать layers_by_class.txt: ${e.message}`);
    }

    const moving = all.filter(r => r.motion && r.motion !== 'none');
    log(`   с движением: ${moving.length}${moving.length ? ' → ' + moving.map(r => `${r.id}:${r.motion}`).slice(0, 8).join(', ') + (moving.length > 8 ? ' …' : '') : ''}`);

    const suspicious = all.filter(r => (r.window.end - r.window.start) <= 0.05);
    if (suspicious.length) {
        log(`   ⚠️ нулевые/микроскопические окна: ${suspicious.map(r => r.id).join(', ')}`);
    }

    return all;
}
