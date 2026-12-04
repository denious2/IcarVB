/**
 * Проверка целей аудио-реакторов.
 *
 * Реактор с селектором, который ничего не нашёл, работает МОЛЧА: сборка проходит,
 * рендер идёт, а слой просто не реагирует на звук. Найти это глазами трудно,
 * поэтому проверка встроена в сборку: после генерации композиций каждый target
 * сверяется с фактической разметкой.
 *
 * Поддерживаются селекторы, которые у нас реально используются:
 *   #id, .class, [data-attr="value"], а также составные вида `.a.b`.
 * Полноценный CSS-движок не нужен и не тянется.
 */

import fs from 'fs';
import path from 'path';

function readAll(dirs, files) {
    const texts = [];
    for (const file of files) {
        try {
            texts.push({ file, html: fs.readFileSync(file, 'utf8') });
        } catch { /* файла может не быть */ }
    }
    for (const dir of dirs) {
        let names = [];
        try {
            names = fs.readdirSync(dir).filter(n => n.endsWith('.html'));
        } catch { continue; }
        for (const name of names) {
            const full = path.join(dir, name);
            try {
                texts.push({ file: full, html: fs.readFileSync(full, 'utf8') });
            } catch { /* пропускаем */ }
        }
    }
    return texts;
}

/** Есть ли в разметке хоть один элемент под такой селектор. */
function matchesSelector(texts, selector) {
    const sel = String(selector).trim();
    if (!sel) return { found: 0, where: [] };

    let found = 0;
    const where = new Set();

    for (const { file, html } of texts) {
        // #id
        const idMatch = sel.match(/^#([\w-]+)$/);
        if (idMatch) {
            const re = new RegExp(`[<\\s]id\\s*=\\s*"${idMatch[1]}"`, 'g');
            const hits = (html.match(re) || []).length;
            if (hits) { found += hits; where.add(path.basename(file)); }
            continue;
        }

        // [data-attr="value"]
        const attrMatch = sel.match(/^\[data-([\w-]+)\s*=\s*"([^"]*)"\]$/);
        if (attrMatch) {
            const re = new RegExp(`data-${attrMatch[1]}\\s*=\\s*"${attrMatch[2]}"`, 'g');
            const hits = (html.match(re) || []).length;
            if (hits) { found += hits; where.add(path.basename(file)); }
            continue;
        }

        // .class или .class1.class2
        if (sel.startsWith('.')) {
            const classes = sel.split('.').filter(Boolean);
            const reClass = new RegExp(`class\\s*=\\s*"([^"]*)"`, 'g');
            let m;
            while ((m = reClass.exec(html)) !== null) {
                const list = m[1].split(/\s+/);
                if (classes.every(c => list.includes(c))) {
                    found += 1;
                    where.add(path.basename(file));
                }
            }
        }
    }

    return { found, where: [...where] };
}

/**
 * Проверяет все узлы audioReactors против сгенерированной разметки.
 * @returns {{checked:number, ok:number, dead:Array}}
 */
export function checkReactorTargets({ director, rootDir, log = console.log }) {
    const nodes = director?.audioReactors?.nodes || [];
    if (!director?.audioReactors?.enabled || !nodes.length) {
        log('🎯 Реакторы: выключены или нет узлов — проверка целей пропущена');
        return { checked: 0, ok: 0, dead: [] };
    }

    const compDir = path.join(rootDir, 'compositions');
    const texts = readAll([compDir], [path.join(rootDir, 'index.html')]);

    let ok = 0;
    const dead = [];
    const optionalMissing = [];

    for (const node of nodes) {
        // Выключенный узел не проверяем: его цель может отсутствовать намеренно.
        if (node.enabled === false) continue;
        const target = node.target;
        const res = matchesSelector(texts, target);
        if (res.found > 0) {
            ok += 1;
        } else if (node.optional === true) {
            // Узел навешен на слой, который в этой сборке отключён (например, субтитры).
            // Это не ошибка, но и не «всё хорошо» — фиксируем отдельно.
            optionalMissing.push(node.name || target);
        } else {
            dead.push({ name: node.name || target, target });
            log(`⚠️ Реактор «${node.name || target}»: цель ${target} не найдена ни в одной композиции — реакция не сработает`);
        }
    }

    if (dead.length === 0) {
        const opt = optionalMissing.length
            ? ` (необязательных без слоя: ${optionalMissing.length})`
            : '';
        log(`🎯 Реакторы: ${nodes.length} узлов, все обязательные цели найдены в разметке${opt}`);
    } else {
        log(`🎯 Реакторы: ${ok} из ${nodes.length} целей найдены, ${dead.length} без совпадений`);
    }

    return { checked: nodes.length, ok, dead };
}
