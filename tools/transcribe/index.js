/**
 * Файл: tools/transcribe/index.js
 * Назначение: CLI-обёртка для точного пословного выравнивания субтитров (T7).
 *
 * Примеры запуска:
 *   npm run transcribe -- --project Zond-121 --slice-only
 *   npm run transcribe -- --project Zond-121 --demucs-only
 *   npm run transcribe -- --project Zond-121 --anchors media/subtitles_draft.srt
 *   npm run transcribe -- --project Zond-121
 */

import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const toolDir = path.dirname(fileURLToPath(import.meta.url));
const engineDir = path.resolve(toolDir, '..', '..');
const args = process.argv.slice(2);

function getFlag(name, fallback = null) {
    const idx = args.indexOf(name);
    if (idx < 0 || idx + 1 >= args.length) return fallback;
    return args[idx + 1];
}

function hasFlag(name) {
    return args.includes(name);
}

function printHelp() {
    console.log(`
Icar-VB Transcribe & Forced Alignment (T7)
Подробная инструкция: tools/transcribe/README.md

Использование:
  npm run transcribe -- --project <Клип> [флаги]

Флаги:
  --project <имя>      Имя папки клипа в projects/ (обязательно)
  --slice-only         Нарезать трек на 60-сек части (5 с перекрытия) в data/subs_slices/
                       для быстрого создания грубых якорей внутренней моделью
  --demucs-only        Только выделить чистый вокал в data/vocals.wav
  --anchors <путь>     Файл с грубыми якорями и авторским текстом (.srt или .json).
                       По умолчанию ищет media/subtitles_draft.srt -> media/subtitles.srt
  --out-words <путь>   Куда писать пословные таймкоды (по умолчанию: data/words.json)
  --out-srt <путь>     Куда писать уточнённый SRT (по умолчанию: media/subtitles.srt)
  --model <имя>        Модель faster-whisper (по умолчанию: turbo)
  --language <код>     Язык (по умолчанию: ru)
  --pad <сек>          Запас окна вокруг якоря (по умолчанию: 0.7)
  --force-demucs       Пересчитать data/vocals.wav заново
  --no-rms-snap        Отключить условную акустическую подтяжку начала/конца
  --chunk-sec <сек>    Длина фрагмента для --slice-only (по умолчанию: 60)
  --overlap <сек>      Перекрытие фрагментов для --slice-only (по умолчанию: 5)
`);
}

if (hasFlag('--help') || hasFlag('-h')) {
    printHelp();
    process.exit(0);
}

const projectName = getFlag('--project');
if (!projectName) {
    console.error('❌ Укажи клип: npm run transcribe -- --project <имя>');
    printHelp();
    process.exit(1);
}

const projectDir = path.join(engineDir, 'projects', projectName);
const configPath = path.join(projectDir, 'configs', 'config.json');
if (!fs.existsSync(configPath)) {
    console.error(`❌ Не найден конфиг клипа: ${configPath}`);
    process.exit(1);
}

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const audioRel = getFlag('--audio') || config.project?.audioFile;
if (!audioRel) {
    console.error('❌ В configs/config.json не задан project.audioFile (и не передан --audio).');
    process.exit(1);
}
const audioPath = path.isAbsolute(audioRel) ? audioRel : path.join(projectDir, audioRel);
if (!fs.existsSync(audioPath)) {
    console.error(`❌ Аудиофайл не найден: ${audioPath}`);
    process.exit(1);
}

// === Режим --slice-only: нарезка аудио через ffmpeg на перекрывающиеся 60с окна ===
if (hasFlag('--slice-only')) {
    const chunkSec = Number(getFlag('--chunk-sec', '60')) || 60;
    const overlap = Number(getFlag('--overlap', '5')) || 5;
    const step = Math.max(10, chunkSec - overlap);

    const probe = spawnSync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        audioPath
    ], { encoding: 'utf8' });
    if (probe.status !== 0) {
        console.error('❌ ffprobe не смог прочитать длительность аудио.');
        process.exit(1);
    }
    const dur = parseFloat(probe.stdout.trim());
    const outDir = path.join(projectDir, 'data', 'subs_slices');
    fs.mkdirSync(outDir, { recursive: true });

    console.log(`✂️ Нарезаю ${path.basename(audioPath)} (${dur.toFixed(1)} с) на куски по ${chunkSec} с (перекрытие ${overlap} с):`);
    let idx = 1;
    for (let start = 0; start < dur; start += step) {
        const len = Math.min(chunkSec, dur - start);
        const end = Math.ceil(start + len);
        const name = `p${String(idx).padStart(2, '0')}_${String(Math.floor(start)).padStart(3, '0')}_${String(end).padStart(3, '0')}.mp3`;
        const dst = path.join(outDir, name);
        const res = spawnSync('ffmpeg', [
            '-y', '-v', 'error',
            '-ss', String(start), '-t', String(len),
            '-i', audioPath,
            '-ac', '1', '-ar', '16000', '-b:a', '64k',
            dst
        ], { stdio: 'inherit' });
        if (res.status !== 0) {
            console.error(`❌ Ошибка ffmpeg при создании ${name}`);
            process.exit(1);
        }
        console.log(`   ${name} (offset = ${start} с)`);
        idx++;
        if (start + len >= dur - 0.1) break;
    }
    console.log(`\n✅ Готово: ${outDir}`);
    console.log(`Дальше: составь черновые якоря с текстом (media/subtitles_draft.srt) и запусти:`);
    console.log(`  npm run transcribe -- --project ${projectName} --anchors media/subtitles_draft.srt`);
    process.exit(0);
}

// === Поиск Python-окружения .venv_audio ===
const venvPyWin = path.join(engineDir, '.venv_audio', 'Scripts', 'python.exe');
const venvPyUnix = path.join(engineDir, '.venv_audio', 'bin', 'python');
const pyBin = fs.existsSync(venvPyWin) ? venvPyWin : (fs.existsSync(venvPyUnix) ? venvPyUnix : null);
if (!pyBin) {
    console.error('❌ Не найдено Python-окружение .venv_audio в корне Icar-VB.');
    console.error('   Установи его по инструкции tools/transcribe/README.md:');
    console.error('   python -m venv --system-site-packages .venv_audio');
    console.error('   .venv_audio\\Scripts\\python.exe -m pip install demucs faster-whisper stable-ts');
    process.exit(1);
}

const vocalsPath = path.join(projectDir, 'data', 'vocals.wav');
const cacheDir = path.join(engineDir, '.models_cache');
const pyScript = path.join(toolDir, 'align_vocals.py');

const pyArgs = [
    pyScript,
    '--audio', audioPath,
    '--vocals', vocalsPath,
    '--cache-dir', cacheDir,
    '--model', getFlag('--model', 'turbo'),
    '--language', getFlag('--language', 'ru'),
    '--pad', getFlag('--pad', '0.7')
];

if (hasFlag('--force-demucs')) pyArgs.push('--force-demucs');
if (hasFlag('--no-rms-snap')) pyArgs.push('--no-rms-snap');

if (hasFlag('--demucs-only')) {
    pyArgs.push('--demucs-only');
} else {
    let anchorsRel = getFlag('--anchors');
    if (!anchorsRel) {
        const candidates = [
            'media/subtitles_draft.srt',
            'media/subtitles_draft.json',
            config.media?.subtitlesFile || 'media/subtitles.srt'
        ].filter(Boolean);
        anchorsRel = candidates.find(c => fs.existsSync(path.join(projectDir, c)));
    }
    if (!anchorsRel) {
        console.error('❌ Не найден файл якорей (--anchors).');
        console.error('   Положи черновик в media/subtitles_draft.srt (или укажи --anchors <путь>),');
        console.error('   либо сначала нарежь трек: npm run transcribe -- --project ' + projectName + ' --slice-only');
        process.exit(1);
    }
    const anchorsPath = path.isAbsolute(anchorsRel) ? anchorsRel : path.join(projectDir, anchorsRel);
    const outWordsRel = getFlag('--out-words', 'data/words.json');
    const outSrtRel = getFlag('--out-srt', config.media?.subtitlesFile || 'media/subtitles.srt');
    const outWordsPath = path.isAbsolute(outWordsRel) ? outWordsRel : path.join(projectDir, outWordsRel);
    const outSrtPath = path.isAbsolute(outSrtRel) ? outSrtRel : path.join(projectDir, outSrtRel);

    pyArgs.push('--anchors', anchorsPath, '--out-words', outWordsPath, '--out-srt', outSrtPath);
}

console.log(`🎙️  Transcribe & Align — проект «${projectName}»`);
const res = spawnSync(pyBin, pyArgs, { cwd: projectDir, stdio: 'inherit' });
if (res.status !== 0) {
    process.exit(res.status || 1);
}
