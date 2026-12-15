/**
 * Файл: core/build/scene_envelope.js
 * Описание: сигнал --scene для аудио-реакторов — 1 на окнах сюжетных кадров
 * (compositions/scene_windows.json) с короткими рампами на входе/выходе.
 *
 * Зачем: реакторы видят только звуковые огибающие и тайм-гейты, а «сейчас в кадре
 * сюжетный кадр» — не звуковой факт. Окна сюжета окончательно известны только ПОСЛЕ
 * плагина subtitle_gaps, поэтому скрипт запускается последним в пайплайне (после
 * index.js, рядом с которым срабатывают плагины) и дописывает в reactors.css
 * @property --scene + @keyframes scene-envelope. Пользоваться сигналом можно
 * в формулах audioReactors: max(var(--vocal), var(--scene)) и т. п.
 */

import fs from 'fs';
import path from 'path';
import { loadConfigs, createLogger } from '../config_loader.js';
import { isTestMode } from '../utils/render_resolution.js';

const rootDir = process.cwd();
const log = createLogger(rootDir);

const FPS = 30;
// Длина рампы на краях окна: столько секунд сигнал плавно набирает 1 и спадает обратно.
const RAMP_SECONDS = 0.25;
const MARKER = '/* === СИГНАЛ --scene';
const BLOCK_END = '/* === /СИГНАЛ --scene === */';

try {
    const { config } = loadConfigs(rootDir);
    const isTest = isTestMode(config);
    const duration = isTest ? config.testMode.duration : config.project.totalDuration;
    const compDir = path.join(rootDir, 'compositions');
    const cssPath = path.join(compDir, 'reactors.css');
    const windowsPath = path.join(compDir, 'scene_windows.json');

    if (!fs.existsSync(cssPath)) {
        log('⚠️ scene_envelope: compositions/reactors.css не найден — нечего дополнять');
        process.exit(0);
    }

    let windows = [];
    if (fs.existsSync(windowsPath)) {
        try { windows = JSON.parse(fs.readFileSync(windowsPath, 'utf8')) || []; }
        catch (e) { log(`⚠️ scene_envelope: не удалось прочитать scene_windows.json: ${e.message}`); }
    }

    const totalFrames = Math.max(1, Math.ceil(duration * FPS));
    const values = new Float64Array(totalFrames);

    for (const w of windows) {
        const s = Number(w.start);
        const e = Number(w.end);
        if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
        const i0 = Math.max(0, Math.floor((s - RAMP_SECONDS) * FPS));
        const i1 = Math.min(totalFrames - 1, Math.ceil((e + RAMP_SECONDS) * FPS));
        for (let i = i0; i <= i1; i++) {
            const t = i / FPS;
            let v;
            if (t < s) v = (t - (s - RAMP_SECONDS)) / RAMP_SECONDS;
            else if (t <= e) v = 1;
            else v = 1 - (t - e) / RAMP_SECONDS;
            v = Math.max(0, Math.min(1, v));
            if (v > values[i]) values[i] = v;
        }
    }

    // Ключи ставим только там, где значение меняется (или сосед меняется):
    // плато не раздувает CSS, а линейная интерполяция между рампами не искажает.
    const pct = (i) => (i / (totalFrames - 1) * 100).toFixed(3);
    let kf = '@keyframes scene-envelope {\n';
    for (let i = 0; i < totalFrames; i++) {
        const v = values[i];
        const prev = i > 0 ? values[i - 1] : null;
        const next = i < totalFrames - 1 ? values[i + 1] : null;
        const changed = prev === null || next === null ||
            Math.abs(v - prev) > 1e-6 || Math.abs(v - next) > 1e-6;
        if (changed) kf += `  ${pct(i)}% { --scene: ${v.toFixed(3)}; }\n`;
    }
    kf += '}\n\n';

    const durStr = Number(duration).toFixed(3);
    const block = `\n${MARKER}: окна сюжетных кадров из scene_windows.json === */\n` +
        `@property --scene { syntax: '<number>'; inherits: true; initial-value: 0; }\n` +
        kf +
        `:root { animation: global-audio-reactors ${durStr}s linear forwards, scene-envelope ${durStr}s linear forwards; }\n` +
        `${BLOCK_END}\n`;

    let css = fs.readFileSync(cssPath, 'utf8');
    const blockStart = css.indexOf(MARKER);
    if (blockStart >= 0) {
        const endIdx = css.indexOf(BLOCK_END, blockStart);
        css = endIdx >= 0 ? css.slice(0, blockStart) + css.slice(endIdx + BLOCK_END.length) : css.slice(0, blockStart);
    }
    css = css.replace(/\s+$/, '') + block;
    fs.writeFileSync(cssPath, css, 'utf8');

    log(`🎬 Сигнал --scene: сюжетных окон ${windows.length}, кадров ${totalFrames}, рампа ${RAMP_SECONDS} с`);
} catch (e) {
    log(`❌ Ошибка scene_envelope.js: ${e.message}`);
    process.exit(1);
}
