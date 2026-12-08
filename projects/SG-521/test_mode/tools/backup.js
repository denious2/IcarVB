/**
 * Файл: tools/backup.js
 * Назначение: снимок проекта в git + запись в CHANGELOG.md.
 *
 *   node tools/backup.js                 — add + commit (+ запись в журнал)
 *   node tools/backup.js --push          — то же + push в origin
 *   node tools/backup.js v1.2_что-то     — имя версии аргументом (иначе из VERSION.txt)
 *
 * VERSION.txt — ярлык текущей версии (одна строка, перезаписывается).
 * CHANGELOG.md — история версий, дописывается при каждом коммите.
 */

import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const doPush = process.argv.includes('--push');

function git(args, opts = {}) {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', ...opts });
}

function readVersion() {
    const file = path.join(root, 'VERSION.txt');
    if (fs.existsSync(file)) {
        const line = fs.readFileSync(file, 'utf8').split(/\r?\n/)[0].trim();
        if (line) return line;
    }
    return 'backup';
}

function readVersionNotes() {
    const file = path.join(root, 'VERSION.txt');
    if (!fs.existsSync(file)) return '';
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(1).map((l) => l.trim()).filter(Boolean);
    return lines.join(' ');
}

const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const versionArg = args[0];
let version = versionArg || readVersion();

// Описание правок: второй аргумент командной строки, иначе — строки 2..N в VERSION.txt
let notes = args.slice(1).join(' ').trim();
if (!notes) notes = readVersionNotes();

// Запуск без имени версии: не подписываем новый снимок старым ярлыком,
// иначе два разных набора правок окажутся под одним именем в журнале.
if (!versionArg) {
    version = `auto_${stamp.replace(/[: ]/g, '-')}`;
    console.warn(`⚠️ Имя версии не передано — снимок подписан как «${version}». VERSION.txt не изменён.`);
}

function appendChangelog(stamp, statusLines) {
    const file = path.join(root, 'CHANGELOG.md');
    if (!fs.existsSync(file)) {
        fs.writeFileSync(
            file,
            '# История версий\n\nАвтоматически пополняется `tools/backup.js` при каждом коммите.\n\n',
            'utf8'
        );
    }

    const files = statusLines.map((l) => l.slice(3).trim()).filter(Boolean);
    const shown = files.slice(0, 25);
    const rest = files.length - shown.length;
    const list = shown.map((f) => `- \`${f}\``).join('\n');
    const noteBlock = notes
        ? `\n**Что сделано:** ${notes
              .split(/;\s*/)
              .filter(Boolean)
              .map((n) => `\n- ${n}`)
              .join('')}\n`
        : '\n_Описание не передано._\n';
    const entry = `## ${version} — ${stamp}\n${noteBlock}\nФайлов изменено: ${files.length}\n${list}${rest > 0 ? `\n- …и ещё ${rest}` : ''}\n\n`;

    fs.appendFileSync(file, entry, 'utf8');
}

let insideRepo = true;
try {
    git(['rev-parse', '--is-inside-work-tree']);
} catch (e) {
    insideRepo = false;
}

if (!insideRepo) {
    console.error('⚠️ Это не git-репозиторий — снимок пропущен.');
    process.exit(0);
}

const status = git(['status', '--porcelain']).trim();

if (!status) {
    console.log(`ℹ️ Рабочее дерево чистое, коммит не нужен (версия: ${version}).`);
} else {
    const statusLines = status.split('\n').filter(Boolean);

    // Журнал пишем ДО git add, чтобы запись попала в тот же коммит
    appendChangelog(stamp, statusLines);

    git(['add', '-A']);
    const message = `${version}\n\nСнимок перед сборкой/рендером, ${stamp}. Изменено файлов: ${statusLines.length}.`;
    git(['commit', '-m', message]);
    console.log(`✅ Коммит: «${version}» (файлов: ${statusLines.length}), запись добавлена в CHANGELOG.md`);
}

if (doPush) {
    try {
        git(['push'], { stdio: 'inherit' });
        console.log('🚀 Отправлено в origin.');
    } catch (e) {
        console.error('❌ push не удался:', String(e.stderr || e.message).trim());
        process.exit(1);
    }
}
