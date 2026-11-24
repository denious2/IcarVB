/**
 * Файл: tools/chroma_key.js
 * Версия: 1.0.0 (Offline Chroma Key → WebM Alpha)
 * Описание: Вырезает цветной (хромакей) фон из видео силами ffmpeg и собирает WebM VP9
 * с настоящей альфой. Нужен потому, что mp4 не умеет альфу, а браузерный CSS-ключ
 * (mix-blend-mode / feColorMatrix) на сжатом h264 неизбежно «съедает» края рисунка:
 * цвет хранится с прореживанием 4:2:0 и заливка размазывается вглубь объектов.
 *
 * Настройки берутся из configs/config.json -> chromaKey:
 *   { input, output, color, similarity, blend, quality }
 * Запуск: npm run chroma-key
 */

import path from 'path';
import fs from 'fs';
import { spawnSync } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import { loadConfigs } from '../core/config_loader.js';

const rootDir = process.cwd();
const { config } = loadConfigs(rootDir);
const cfg = config.chromaKey;

if (!cfg || !cfg.input || !cfg.output) {
    console.error("❌ В configs/config.json нет блока chromaKey с полями input и output.");
    process.exit(1);
}

const inputAbs = path.join(rootDir, cfg.input);
const outputAbs = path.join(rootDir, cfg.output);

if (!fs.existsSync(inputAbs)) {
    console.error(`❌ Не найден исходник: ${cfg.input}`);
    process.exit(1);
}

const color = cfg.color || "0x00ff00";
const similarity = cfg.similarity !== undefined ? cfg.similarity : 0.1;
const blend = cfg.blend !== undefined ? cfg.blend : 0.02;
const bitrate = cfg.quality || "4M";

const outDir = path.dirname(outputAbs);
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

const base = `chromakey=${color}:${similarity}:${blend}`;
const withDespill = `${base},despill=type=green:mix=0.5,format=yuva420p`;
const withoutDespill = `${base},format=yuva420p`;

function encode(filter, label) {
    console.log(`\n🎬 ${label}`);
    console.log(`   ${filter}\n`);
    const result = spawnSync(ffmpegPath, [
        "-y",
        "-i", inputAbs,
        "-vf", filter,
        "-c:v", "libvpx-vp9",
        "-pix_fmt", "yuva420p",
        "-b:v", bitrate,
        "-auto-alt-ref", "0",
        "-row-mt", "1",
        "-an",
        outputAbs
    ], { stdio: "inherit" });
    return result.status === 0;
}

let ok = encode(withDespill, "Кодирую с подавлением зелёной засветки (despill)…");

if (!ok) {
    console.log("\n⚠️ Фильтр despill недоступен в этой сборке ffmpeg — повторяю без него.");
    if (fs.existsSync(outputAbs)) fs.unlinkSync(outputAbs);
    ok = encode(withoutDespill, "Кодирую без despill…");
}

if (!ok) {
    console.error("\n❌ ffmpeg не смог собрать файл. Смотрите вывод выше.");
    process.exit(1);
}

const sizeMb = (fs.statSync(outputAbs).size / (1024 * 1024)).toFixed(1);
console.log(`\n✅ Готово: ${cfg.output} (${sizeMb} MB, VP9 + alpha)`);
console.log("👉 Дальше: соберите проект — слой подхватится по имени (bar-11-prlx-b-1.webm → передний план).");
console.log("👉 Старый mp4 должен остаться в director-config.json -> layerStackExclude, иначе он перекроет результат.");
