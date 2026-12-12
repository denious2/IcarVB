/**
 * Файл: tools/publish.js
 * Описание: забирает готовый рендер клипа и кладёт его в папку публикации
 * (например, в синхронизируемую папку Google Drive или Syncthing).
 * Дальше облако само уносит файл, а режиссёр скачивает его с ноутбука.
 *
 * Запуск:
 *   npm run publish -- --project SG-511
 *   npm run publish -- --project SG-511 --dir "G:\My Drive\Icar"
 *   npm run publish -- --project SG-511 --dry-run
 *
 * Настройки в configs/config.json клипа (все необязательные):
 *   "publish": {
 *     "dir": "G:\\My Drive\\Icar",     // куда копировать
 *     "rcloneRemote": "gdrive:Icar",   // если установлен rclone
 *     "keep": 5                        // сколько последних версий оставлять
 *   }
 */

import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
};

const projectName = flag('--project');
if (!projectName) {
    console.error('❌ Укажи клип: npm run publish -- --project <имя>');
    process.exit(1);
}

const projectDir = path.join(engineDir, 'projects', projectName);
if (!fs.existsSync(projectDir)) {
    console.error(`❌ Клип «${projectName}» не найден: ${projectDir}`);
    process.exit(1);
}

const configPath = path.join(projectDir, 'configs', 'config.json');
let config = {};
try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
} catch (e) {
    console.error(`❌ Не читается config.json: ${e.message}`);
    process.exit(1);
}

// Глобальные умолчания публикации: движок задаёт их один раз для всех клипов.
let engineDefaults = {};
try {
    const lib = JSON.parse(fs.readFileSync(path.join(engineDir, 'configs', 'library-config.json'), 'utf8'));
    engineDefaults = lib.publishDefaults || {};
} catch { /* библиотеки может не быть — работаем на настройках клипа */ }

// Клип главнее движка: его поля перебивают умолчания.
const pub = { ...engineDefaults, ...(config.publish || {}) };
const targetDir = flag('--dir') || pub.dir || null;
const rcloneRemote = pal(flag('--rclone') || pub.rcloneRemote);
const dryRun = args.includes('--dry-run');
const keep = Number(flag('--keep') ?? pub.keep ?? 0) || 0;

function pal(v) { return v ? String(v) : null; }

// Версия: сначала версия клипа, затем версия ядра.
function readVersion() {
    for (const p of [path.join(projectDir, 'VERSION.txt'), path.join(engineDir, 'VERSION.txt')]) {
        try {
            const v = fs.readFileSync(p, 'utf8').trim().split(/\r?\n/)[0].trim();
            if (v) return v.replace(/[^\w.\-]/g, '_');
        } catch { /* файла нет — пробуем следующий */ }
    }
    return 'no-version';
}

// Тестовый файл не бывает релизом. Два вида:
//   _test_*.m4a         — нарезка звука для быстрого прогона;
//   <клип>_TEST_*.mp4   — тестовый рендер (окно, 720p, HUD в кадре).
// Второй раньше уезжал в облако под именем релиза: фильтр ловил только первый.
const isTestArtifact = (name) => {
    const base = String(name).split(/[\\/]/).pop();
    return /^_test_/i.test(base) || /_TEST_/i.test(base);
};

// Готовый рендер: самый свежий mp4 в корне клипа, кроме тестовых.
function findRender() {
    const files = fs.readdirSync(projectDir)
        .filter(f => f.toLowerCase().endsWith('.mp4'))
        .filter(f => !isTestArtifact(f))
        .map(f => {
            const full = path.join(projectDir, f);
            return { full, name: f, mtime: fs.statSync(full).mtimeMs, size: fs.statSync(full).size };
        })
        .sort((a, b) => b.mtime - a.mtime);
    return files[0] || null;
}

const render = findRender();
if (!render) {
    // Если в папке лежат ТОЛЬКО тестовые рендеры, молчать нельзя: иначе следующий шаг —
    // ручная публикация «самого свежего mp4» и тест уедет как релиз.
    const onlyTest = fs.readdirSync(projectDir)
        .filter(f => f.toLowerCase().endsWith('.mp4') && isTestArtifact(f));
    if (onlyTest.length) {
        console.error(`❌ В папке клипа только тестовые рендеры — публиковать нечего:`);
        onlyTest.forEach(f => console.error(`   · ${f}`));
        console.error(`   Сделай чистовой рендер: npm start -- vX.Y_имя --project ${projectName} (testMode.enabled: false)`);
    } else {
        console.error(`❌ В папке клипа нет mp4 — сначала отрендери: npm start -- vX.Y_имя --project ${projectName}`);
    }
    process.exit(1);
}

if (!targetDir && !rcloneRemote) {
    console.error('❌ Не задана папка публикации.');
    console.error('   Добавь в config.json клипа: "publish": { "dir": "G:\\\\My Drive\\\\Icar" }');
    console.error('   Или укажи разово: --dir "G:\\My Drive\\Icar"');
    process.exit(1);
}

const version = readVersion();
const publishName = `${projectName}_${version}.mp4`;
const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(1) + ' МБ';

console.log(`🎬 Рендер: ${render.name} (${mb(render.size)}, ${new Date(render.mtime).toLocaleString('ru-RU')})`);
console.log(`🏷️ Версия: ${version} → имя при публикации: ${publishName}`);

if (dryRun) {
    console.log(`🔍 Проверка без копирования. Цель: ${targetDir || rcloneRemote}`);
    process.exit(0);
}

if (targetDir) {
    fs.mkdirSync(targetDir, { recursive: true });
    const dest = path.join(targetDir, publishName);
    fs.copyFileSync(render.full, dest);
    console.log(`✅ Скопировано: ${dest}`);

    // Чистка старых версий этого клипа: оставляем N самых свежих.
    if (keep > 0) {
        const old = fs.readdirSync(targetDir)
            .filter(f => f.startsWith(`${projectName}_`) && f.endsWith('.mp4'))
            .map(f => ({ f, t: fs.statSync(path.join(targetDir, f)).mtimeMs }))
            .sort((a, b) => b.t - a.t)
            .slice(keep);
        for (const o of old) {
            try { fs.unlinkSync(path.join(targetDir, o.f)); } catch { /* занят — пропускаем */ }
        }
        if (old.length) console.log(`🧹 Удалено старых версий: ${old.length} (оставлено ${keep})`);
    }
}

if (rcloneRemote) {
    const r = spawnSync('rclone', ['copyto', render.full, `${rcloneRemote}/${publishName}`, '--stats-one-line'], {
        stdio: 'inherit',
        shell: false,
    });
    if (r.error) {
        console.error(`⚠️ rclone не запустился: ${r.error.message}`);
        console.error('   Установи rclone или используй --dir вместо --rclone.');
    } else if (r.status !== 0) {
        console.error(`⚠️ rclone завершился с кодом ${r.status}`);
    } else {
        console.log(`✅ Отправлено через rclone: ${rcloneRemote}/${publishName}`);
    }
}

console.log('📤 Готово. Дальше облако само доставит файл на ноутбук.');
