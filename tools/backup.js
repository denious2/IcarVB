/**
 * Файл: tools/backup.js
 * Назначение: снимок проекта в git + запись в CHANGELOG.md клипа.
 *
 *   node tools/backup.js                          — add + commit + запись в журнал
 *   node tools/backup.js --push                   — то же + push в origin
 *   node tools/backup.js v1.2_что-то              — имя версии аргументом
 *   node tools/backup.js v1.2_имя "правка; вторая" — имя и описание
 *   node tools/backup.js --project SG-521         — журнал в projects/SG-521/
 *
 * VERSION.txt  — ярлык текущей версии. Первая строка: имя. Строки 2..N: описание правок.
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

// Куда писать журнал: в папку клипа, если он указан и существует, иначе в корень.
const projectFlagIndex = process.argv.indexOf('--project');
const projectName = projectFlagIndex >= 0 ? process.argv[projectFlagIndex + 1] : null;
const projectDir = projectName ? path.join(root, 'projects', projectName) : null;
const logDir = projectDir && fs.existsSync(projectDir) ? projectDir : root;

const versionPath = path.join(logDir, 'VERSION.txt');
const changelogPath = path.join(logDir, 'CHANGELOG.md');

function readVersion() {
    if (!fs.existsSync(versionPath)) return '';
    return fs.readFileSync(versionPath, 'utf8').split(/\r?\n/)[0].trim();
}

// Описание правок живёт в VERSION.txt строками ниже версии — иначе в журнале
// остаются одни имена файлов, по которым историю не восстановить.
function readVersionNotes() {
    if (!fs.existsSync(versionPath)) return '';
    return fs.readFileSync(versionPath, 'utf8')
        .split(/\r?\n/).slice(1)
        .map((l) => l.trim()).filter(Boolean)
        .join('; ');
}

const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
const positional = process.argv.slice(2).filter((a) => !a.startsWith('-') && a !== projectName);
const versionArg = positional[0];

let notes = positional.slice(1).join(' ').trim();
if (!notes) notes = readVersionNotes();

let version = versionArg || readVersion();
if (!version) version = `auto_${stamp.replace(/[: ]/g, '-')}`;
if (!versionArg) {
    console.log(`⚠️ Имя версии не передано — снимок подписан как «${version}». VERSION.txt не изменён.`);
}

// Журнал не должен содержать две записи с одним именем: иначе история теряет смысл.
// Если имя уже встречалось — добавляем суффикс _2, _3 и говорим об этом вслух.
function uniqueVersion(base) {
    if (!fs.existsSync(changelogPath)) return base;
    const text = fs.readFileSync(changelogPath, 'utf8');
    const used = new Set(
        [...text.matchAll(/^## (\S+)/gm)].map(m => m[1])
    );
    if (!used.has(base)) return base;
    let n = 2;
    while (used.has(`${base}_${n}`)) n++;
    const fixed = `${base}_${n}`;
    console.log(`ℹ️ Версия «${base}» уже есть в журнале — записываю как «${fixed}».`);
    return fixed;
}
version = uniqueVersion(version);

function appendChangelog(paths) {
    if (!fs.existsSync(changelogPath)) {
        fs.writeFileSync(
            changelogPath,
            `# История версий${projectName ? ` — ${projectName}` : ''}\n\nАвтоматически пополняется \`tools/backup.js\` при каждом коммите.\n\n`,
            'utf8'
        );
    }

    // На входе — готовые пути (`git diff --cached --name-only`), резать строки не нужно.
    const files = paths.map((f) => String(f).trim()).filter(Boolean);
    const shown = files.slice(0, 25);
    const rest = files.length - shown.length;
    const list = shown.map((f) => `- \`${f}\``).join('\n');
    const noteBlock = notes
        ? `\n**Что сделано:**\n${notes.split(/;\s*/).filter(Boolean).map((n) => `- ${n}`).join('\n')}\n`
        : '\n_Описание не передано._\n';
    const entry = `## ${version} — ${stamp}\n${noteBlock}\nФайлов изменено: ${files.length}\n${list}${rest > 0 ? `\n- …и ещё ${rest}` : ''}\n\n`;

    fs.appendFileSync(changelogPath, entry, 'utf8');
}

let insideRepo = true;
try {
    git(['rev-parse', '--is-inside-work-tree']);
} catch {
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
    git(['add', '-A']);

    // Список файлов берём у git, а не парсим `status --porcelain`:
    // у статуса плавающий формат (1–2 пробела после кодов), и строки резались
    // по живому — в журнале появлялись `GENTS.md` вместо `AGENTS.md`.
    const staged = git(['diff', '--cached', '--name-only']).split('\n').map(s => s.trim()).filter(Boolean);

    // Журнал пишем ДО коммита и дос-тейджим его, иначе запись останется вне снимка.
    appendChangelog(staged);
    git(['add', '-A']);

    const message = `${version}\n\nСнимок перед сборкой/рендером, ${stamp}. Изменено файлов: ${staged.length}.`;
    git(['commit', '-m', message]);
    console.log(`✅ Коммит: «${version}» (файлов: ${staged.length}), запись в ${path.relative(root, changelogPath)}`);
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
