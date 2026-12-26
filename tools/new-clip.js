/**
 * Файл: tools/new-clip.js
 * Описание: создаёт папку нового клипа в projects/<имя>/ на общем ядре.
 *
 * Что делает:
 *   1. создаёт projects/<имя>/ с подпапками configs, media/scenes, data;
 *   2. по умолчанию генерирует чистый современный каркас конфигов v2.16
 *      (единая секция `signals`, `cameraRig`, `subtitlesConfig`, `assetPools.scene_main`);
 *      при передаче `--from <клип>` копирует только `.json`-конфиги (без подпапок и чужого манифеста);
 *   3. пишет PROJECT_BRIEF.md, VERSION.txt и подсказку, что делать дальше.
 *
 * Запуск:
 *   npm run new-clip -- My-Clip
 *   npm run new-clip -- My-Clip --from Robo-130
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const engineDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projectsDir = path.join(engineDir, 'projects');

const args = process.argv.slice(2);
const fromIdx = args.indexOf('--from');
const fromName = fromIdx >= 0 ? args[fromIdx + 1] : null;
const name = args.find((a, idx) => !a.startsWith('-') && !(fromIdx >= 0 && idx === fromIdx + 1));

if (!name) {
    console.error('❌ Укажи имя клипа: npm run new-clip -- My-Clip [--from Robo-130]');
    process.exit(1);
}

const targetDir = path.join(projectsDir, name);
if (fs.existsSync(targetDir)) {
    console.error(`❌ Папка клипа уже есть: ${targetDir}`);
    process.exit(1);
}

function buildDefaultConfig(clipName) {
    return {
        project: {
            name: clipName,
            resolution: { width: 1080, height: 1920 },
            fps: 24,
            totalDuration: 60.0,
            audioFile: ''
        },
        media: {
            subtitlesFile: ''
        },
        limits: {
            MAX_IMG_DURATION: 6.0,
            MAX_VIDEO_DURATION: 10.0,
            MIN_IMG_DURATION: 2.0
        },
        render: {
            fps: 24
        },
        testMode: {
            enabled: false,
            start: 0,
            duration: 15,
            fps: 15,
            hud: true
        },
        debugMode: {
            enabled: false,
            logPasses: false
        }
    };
}

function buildDefaultDirector(clipName) {
    return {
        _README: `Режиссёрский конфиг проекта ${clipName} (шаблон ядра Icar v2.16).`,
        layers: {
            audio:        { title: 'Основной звуковой трек', class: 'audio', document: 'audio', layerIndex: -1 },
            subs:         { title: 'Субтитры', class: 'text', document: 'subs', layerIndex: 10000 },
            beats:        { title: 'Вспышки по битам', class: 'accent', document: 'visuals', layerIndex: 5000 },
            accents:      { title: 'Видео-вставки на акцентах', class: 'transition', document: 'visuals', layerIndex: 6000 },
            color:        { title: 'Цветокоррекция', class: 'grade', document: 'visuals', layerIndex: 10080 },
            vignette:     { title: 'Виньетка', class: 'grade', document: 'visuals', layerIndex: 10110 },
            grain_layer:  { title: 'Плёночное зерно', class: 'grade', document: 'visuals', layerIndex: 10120 },
            shadow_crush: { title: 'Затемнение', class: 'grade', document: 'visuals', layerIndex: 10140 },
            screen_flash: { title: 'Засветка-акцент', class: 'grade', document: 'visuals', layerIndex: 10150 },
            flash_cut:    { title: 'Переход на стыке', class: 'transition', document: 'visuals', layerIndex: 10160 },
            scene_main:   { title: 'Основной сюжет', class: 'narrative', pool: true, document: 'visuals', layerIndex: 20 }
        },
        songStructure: [
            { time: 0.0, name: '001_Intro', type: 'intro' }
        ],
        colorFilters: [],
        sectionTypeRules: {
            intro: { allowedLayers: [20], blackout: false, globalFilter: 'none' }
        },
        overlays: {
            vignette: {
                style: 'vignette_default',
                target: '[data-overlay="vignette"]',
                z: 10110,
                scope: 'all',
                base: 0.35,
                strength: 0.2,
                decay: 0.25,
                source: 'bass',
                enabled: false
            },
            grain_overlay: {
                style: 'grain_svg_coarse',
                target: '#grain-layer',
                z: 10120,
                opacity: 0.15,
                blend: 'overlay',
                enabled: false
            },
            cutTransition: {
                enabled: false,
                duration: 0.5,
                z: 10170,
                style: 'cut_black',
                animation: 'cut_fade',
                auto: { enabled: false },
                cuts: []
            },
            shadowCrush: { style: 'shadow_crush_default', target: '#shadow-crush-overlay', z: 10140, enabled: false },
            accentGlow:  { style: 'cut_warm', target: '#accent-glow', z: 10150, enabled: false },
            globalFilter: { style: 'per_section', target: '#global-filter', z: 10080, enabled: true }
        },
        subtitlesConfig: {
            enabled: false,
            defaultStyle: 'sub_gold',
            defaultAnimIn: 'drift_in',
            defaultAnimOut: 'drift_out',
            defaultMotion: 'none',
            defaultDurIn: 0.25,
            defaultDurOut: 0.2,
            kinetic: false,
            camDepth: 1.25,
            handDrawn: { enabled: false, svgFilter: '', maxRotate: 0, maxOffsetY: 0 },
            accentWords: [],
            accentMotion: 'none',
            overrideBySectionType: {}
        },
        signals: {
            bass:        { enabled: true,  sourceFile: 'bass.json',    decay: 0.35 },
            melody:      { enabled: true,  sourceFile: 'melody.json',  decay: 0.35 },
            vocal:       { enabled: false, sourceFile: 'vocal.json',   decay: 0.20 },
            drums:       { enabled: true,  sourceFile: 'drums.json',   decay: 0.20 },
            beat:        { enabled: true,  sourceFile: 'beats.json',   decay: 0.15 },
            accent:      { enabled: false, sourceFile: 'accents.json', decay: 0.85 },
            'sine-slow': { enabled: false, type: 'sine', period: 12 },
            'sine-med':  { enabled: false, type: 'sine', period: 4 }
        },
        cameraRig: {
            enabled: false,
            preset: 'handheld',
            overscan: 1.08
        },
        beatsConfig: {
            enabled: false,
            multiplier: 1,
            type: 'solid',
            dynamics: 'sharp',
            color: '#ffffff',
            intensity: 0.25,
            duration: 0.08,
            blendMode: 'screen'
        },
        accents: {
            enabled: false,
            shakes: { enabled: false, duration: 0.2, pool: ['capcut_shake_v1'] },
            videoGlitches: { enabled: false }
        },
        audioReactors: {
            enabled: true,
            nodes: []
        },
        assetPools: {
            scene_main: {
                enabled: true,
                class: 'narrative',
                path: 'media/scenes',
                blend: 'normal',
                baseOpacity: 1.0,
                parallax: true,
                motion: ['none'],
                defaultAppearance: 'hard_cut'
            }
        },
        frontOverlays: [],
        layerStackExclude: [],
        lint: { strict: false },
        directorOverrides: {
            sections: {},
            freeOverlays: [],
            files: {}
        },
        debugMode: {
            enabled: true,
            logPasses: true
        }
    };
}

fs.mkdirSync(path.join(targetDir, 'configs'), { recursive: true });
fs.mkdirSync(path.join(targetDir, 'media', 'scenes'), { recursive: true });
fs.mkdirSync(path.join(targetDir, 'data'), { recursive: true });

let modeNote = 'чистый шаблон ядра v2.16 (config.json + director-config.json)';

if (fromName) {
    const sourceConfigs = path.join(projectsDir, fromName, 'configs');
    if (!fs.existsSync(sourceConfigs)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
        console.error(`❌ Шаблон-клип «${fromName}» не найден: ${sourceConfigs}`);
        process.exit(1);
    }
    let copied = 0;
    for (const entry of fs.readdirSync(sourceConfigs, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) continue;
        if (entry.name.toLowerCase() === 'media_manifest.json') continue;
        fs.copyFileSync(
            path.join(sourceConfigs, entry.name),
            path.join(targetDir, 'configs', entry.name)
        );
        copied++;
    }
    // Подставляем имя нового клипа в скопированный config.json
    const cfgPath = path.join(targetDir, 'configs', 'config.json');
    if (fs.existsSync(cfgPath)) {
        try {
            const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
            if (cfg.project) cfg.project.name = name;
            fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
        } catch { /* оставляем как есть */ }
    }
    modeNote = `конфиги скопированы из «${fromName}» (${copied} JSON-файлов, без подпапок)`;
} else {
    fs.writeFileSync(
        path.join(targetDir, 'configs', 'config.json'),
        JSON.stringify(buildDefaultConfig(name), null, 2) + '\n',
        'utf8'
    );
    fs.writeFileSync(
        path.join(targetDir, 'configs', 'director-config.json'),
        JSON.stringify(buildDefaultDirector(name), null, 2) + '\n',
        'utf8'
    );
}

fs.writeFileSync(path.join(targetDir, 'PROJECT_BRIEF.md'),
`# ${name}

## Идея и визуал
- Формат: 1080x1920 (9:16), 24 fps
- Настроение / палитра: (заполнить)
- Субтитры: (да / нет)

## Структура папки
| папка / файл | что внутри |
|---|---|
| configs/ | config.json (проект), director-config.json (режиссура), media_manifest.json |
| media/ | музыка, кадры (media/scenes/), субтитры (.srt), эффекты — **в git не входит** |
| data/ | огибающие звука: beats, bass, melody, vocal, drums, accents |
| compositions/ | сгенерированные документы (создаются сборкой) |
| index.html | точка входа рендера (создаётся сборкой) |

## Быстрый старт
1. Положить аудио в \`media/\` и кадры в \`media/scenes/\`.
2. Просканировать и проанализировать звук:
   \`\`\`powershell
   npm run scan-media -- --project ${name}
   npm run stems -- --project ${name}
   \`\`\`
3. Проверить сборку и снять контрольный кадр:
   \`\`\`powershell
   npm run build -- --project ${name}
   npm run snap -- --project ${name} --at 5
   \`\`\`
4. Версионный рендер:
   \`\`\`powershell
   npm start -- v0.1_first-cut --notes "первая сборка" --project ${name}
   \`\`\`
`, 'utf8');

fs.writeFileSync(path.join(targetDir, 'VERSION.txt'), 'v0.1_init\n', 'utf8');

console.log(`✅ Клип «${name}» создан: ${targetDir}`);
console.log(`   ${modeNote}`);
console.log('');
console.log('Дальше:');
console.log(`  1. положи аудио в ${path.join('projects', name, 'media')} и кадры в ${path.join('projects', name, 'media', 'scenes')}`);
console.log(`  2. npm run scan-media -- --project ${name}`);
console.log(`  3. npm run stems      -- --project ${name}`);
console.log(`  4. npm run build      -- --project ${name}`);
console.log(`  5. npm run snap       -- --project ${name} --at 5`);
