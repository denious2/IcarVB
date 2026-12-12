/**
 * Разовый диагностический скрипт: сколько сюжетных слотов в каждой секции
 * и сколько окон выдал плагин subtitle_gaps. Нужен, чтобы понять, почему
 * часть окон не получила слоя: не хватает слотов или открытия слоя.
 *
 * Запуск (из корня ядра, откуда угодно):
 *   node tools/diag_slots.js NOMOEX-31
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const project = process.argv[2];
if (!project) {
    console.error('Укажи клип: node tools/diag_slots.js <имя>');
    process.exit(1);
}
const projectDir = path.join(engineDir, 'projects', project);

const readJson = (p, fb) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fb; } };

// 1. Слоты сюжетного пула в разметке, по секциям.
const html = fs.readFileSync(path.join(projectDir, 'compositions', 'visuals.html'), 'utf8');
const attr = (raw, name) => {
    const m = raw.match(new RegExp('\\s' + name + '="([^"]*)"'));
    return m ? m[1] : '';
};
const slotsBySection = {};
for (const m of html.matchAll(/<(?:div|video)[^>]*data-pool="hero_1920"[^>]*>/g)) {
    const raw = m[0];
    const sec = attr(raw, 'data-section') || '(нет)';
    slotsBySection[sec] = (slotsBySection[sec] || 0) + 1;
}

// 2. Окна сюжета в расписании (то, что записал плагин).
const windows = readJson(path.join(projectDir, 'compositions', 'scene_windows.json'), []);
const director = readJson(path.join(projectDir, 'configs', 'director-config.json'), {});
const structure = (director.songStructure || []).slice().sort((a, b) => a.time - b.time);
const sectionAt = (t) => {
    let cur = structure[0] || { name: '?', type: '?' };
    for (const s of structure) { if (t + 0.01 >= s.time) cur = s; else break; }
    return cur;
};
const windowsBySection = {};
for (const w of windows) {
    if (!/^nm/.test(w.file)) continue;   // только сюжетный пул
    const sec = sectionAt(w.start);
    windowsBySection[sec.type] = (windowsBySection[sec.type] || 0) + 1;
}

console.log('секция                     слотов  окон  итог');
console.log('------------------------------------------------');
for (const sec of structure) {
    const s = slotsBySection[sec.type] || 0;
    const w = windowsBySection[sec.type] || 0;
    if (s === 0 && w === 0) continue;
    const verdict = w === 0 ? '' : (s >= w ? 'ok' : `не хватает ${w - s}`);
    console.log(`${sec.type.padEnd(26)} ${String(s).padStart(4)}  ${String(w).padStart(4)}  ${verdict}`);
}
console.log('------------------------------------------------');
const totalSlots = Object.values(slotsBySection).reduce((a, b) => a + b, 0);
const totalWin = Object.values(windowsBySection).reduce((a, b) => a + b, 0);
console.log(`всего слотов ${totalSlots}, окон ${totalWin}`);

// 3. Сколько файлов в пуле и сколько раз каждый показан.
const poolDir = path.join(projectDir, 'media', 'Scenes', '1920');
const files = fs.readdirSync(poolDir, { withFileTypes: true })
    .filter(e => e.isFile() && /\.(jpg|jpeg|png|webp|mp4|webm|mov|m4v)$/i.test(e.name))
    .map(e => e.name).sort((a, b) => a.localeCompare(b, 'ru'));
const shown = {};
windows.filter(w => /^nm/.test(w.file)).forEach(w => { shown[w.file] = (shown[w.file] || 0) + 1; });
console.log(`файлов в пуле ${files.length}`);
const missed = files.filter(f => !shown[f]);
const twice = Object.entries(shown).filter(([, n]) => n > 1);
if (missed.length) console.log(`не показаны: ${missed.join(', ')}`);
if (twice.length) console.log(`с повтором: ${twice.map(([f, n]) => `${f}×${n}`).join(', ')}`);
if (!missed.length && !twice.length) console.log('каждый файл показан ровно один раз');
