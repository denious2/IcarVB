/**
 * Файл: tools/new-clip.js
 * Описание: создаёт папку нового клипа в projects/<имя>/ на общем ядре.
 *
 * Что делает:
 *   1. создаёт projects/<имя>/ с подпапками configs, media, data;
 *   2. берёт каркас конфигов из существующего клипа (по умолчанию — из того, что указан);
 *   3. пишет пустой бриф, пустую version и подсказку, что делать дальше.
 *
 * Запуск:
 *   node tools/new-clip.js My-Clip
 *   node tools/new-clip.js My-Clip --from Dense-BQ-Grave
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projectsDir = path.join(engineDir, 'projects');

const args = process.argv.slice(2);
const name = args.find(a => !a.startsWith('-') && args[args.indexOf(a) - 1] !== '--from');
const fromIdx = args.indexOf('--from');
const fromName = fromIdx >= 0 ? args[fromIdx + 1] : null;

if (!name) {
    console.error('❌ Укажи имя клипа: node tools/new-clip.js My-Clip [--from Dense-BQ-Grave]');
    process.exit(1);
}

const targetDir = path.join(projectsDir, name);
if (fs.existsSync(targetDir)) {
    console.error(`❌ Папка клипа уже есть: ${targetDir}`);
    process.exit(1);
}

// Источник каркаса конфигов: указанный клип, иначе первый найденный.
let sourceName = fromName;
if (!sourceName && fs.existsSync(projectsDir)) {
    sourceName = fs.readdirSync(projectsDir, { withFileTypes: true })
        .filter(d => d.isDirectory())
        .map(d => d.name)[0] || null;
}
const sourceConfigs = sourceName ? path.join(projectsDir, sourceName, 'configs') : null;

fs.mkdirSync(path.join(targetDir, 'configs'), { recursive: true });
fs.mkdirSync(path.join(targetDir, 'media'), { recursive: true });
fs.mkdirSync(path.join(targetDir, 'data'), { recursive: true });

let copied = 0;
if (sourceConfigs && fs.existsSync(sourceConfigs)) {
    for (const file of fs.readdirSync(sourceConfigs)) {
        fs.copyFileSync(path.join(sourceConfigs, file), path.join(targetDir, 'configs', file));
        copied++;
    }
}

fs.writeFileSync(path.join(targetDir, 'PROJECT_BRIEF.md'),
`# ${name}

## Что это

Новый клип на общем ядре Icar. Всё, что относится к клипу, лежит в этой папке:

| папка / файл | что внутри |
|---|---|
| configs/ | config.json (проект), director-config.json (режиссура), media_manifest.json |
| media/ | музыка, кадры, эффекты — **в git не входит** |
| data/ | огибающие звука: beats, bass, melody, vocal, drums, accents |
| compositions/ | сгенерированные документы (создаются сборкой) |
| index.html | точка входа рендера (создаётся сборкой) |

## Порядок

1. Положить медиа в media/ и прописать его в configs/config.json.
2. Прогнать стемы: npm run beats, bass, melody, vocal, drums, accents (пишут в data/).
3. Собрать: npm run build -- --project ${name}
4. Проверить кадр: npm run snap -- --project ${name} --at 20
5. Полный рендер: npm start -- vX.Y_имя --project ${name}
`, 'utf8');

fs.writeFileSync(path.join(targetDir, 'VERSION.txt'), 'v0.1_new-clip\n', 'utf8');

console.log(`✅ Клип «${name}» создан: ${targetDir}`);
console.log(copied ? `   каркас конфигов скопирован из «${sourceName}» (${copied} файлов)` : '   конфиги не скопированы: исходный клип не найден, создай их вручную');
console.log('');
console.log('Дальше:');
console.log(`  1. положи медиа в ${path.join('projects', name, 'media')}`);
console.log(`  2. правь ${path.join('projects', name, 'configs', 'config.json')}`);
console.log(`  3. npm run build -- --project ${name}`);
console.log(`  4. npm run snap  -- --project ${name} --at 20`);
console.log(`  5. npm start     -- v0.1_first --project ${name}`);
