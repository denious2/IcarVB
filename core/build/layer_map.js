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
    className = '',
    sectionId = '',
    pool = '',
    channel = ''
}) {
    return {
        id,
        kind,
        file: String(file || '').replace(/\\/g, '/'),
        zone,
        channel,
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
        class: className,
        sectionId,
        pool
    };
}

/** Пишет часть карты от одного паса. */
export function writeLayerMapPart(compDir, partName, records, log = () => { }) {
    try {
        if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });
        const target = path.join(compDir, `layer_map_${partName}.json`);
        fs.writeFileSync(target, JSON.stringify(records, null, 2), 'utf8');
        log(`🗺️ Карта слоёв (${partName}): ${records.length} записей`);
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

    for (const name of partFiles) {
        const file = path.join(compDir, name);
        try {
            const records = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (Array.isArray(records)) all.push(...records);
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

    const byZone = {};
    for (const r of all) byZone[r.zone] = (byZone[r.zone] || 0) + 1;
    log(`   по зонам: ${Object.entries(byZone).map(([z, n]) => `${z}=${n}`).join(', ')}`);

    // Каналы — единый порядок слоёв (CHANNELS_PLAN.md). Пока только отчёт:
    // z по-прежнему считается прежним способом (этап Ш9.0 ничего не меняет в картинке).
    const byChannel = {};
    for (const r of all) {
        const key = r.channel || 'без канала';
        byChannel[key] = (byChannel[key] || 0) + 1;
    }
    log(`   по каналам: ${Object.entries(byChannel).map(([c, n]) => `${c}=${n}`).join(', ')}`);
    const noChannel = all.filter(r => !r.channel);
    if (noChannel.length) {
        log(`   ⚠️ без канала: ${noChannel.map(r => r.id).slice(0, 12).join(', ')}`);
    }

    const moving = all.filter(r => r.motion && r.motion !== 'none');
    log(`   с движением: ${moving.length}${moving.length ? ' → ' + moving.map(r => `${r.id}:${r.motion}`).slice(0, 8).join(', ') + (moving.length > 8 ? ' …' : '') : ''}`);

    const suspicious = all.filter(r => (r.window.end - r.window.start) <= 0.05);
    if (suspicious.length) {
        log(`   ⚠️ нулевые/микроскопические окна: ${suspicious.map(r => r.id).join(', ')}`);
    }

    return all;
}
