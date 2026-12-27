/**
 * Файл: tools/transcribe/index.js
 * Назначение: CLI-обёртка для точного пословного выравнивания субтитров (T7).
 *
 * Режимы работы (100% локально на CPU):
 *   1. По готовому тексту (БЕЗ агента и БЕЗ якорей — самый быстрый и точный путь):
 *      npm run transcribe -- --project Zond-121
 *      (подхватит media/lyrics.txt → vocals.wav + subtitles.srt + words.json со слогами)
 *   2. Текста нет, БЕЗ мультимодального агента (черновик через локальный Demucs + Whisper):
 *      npm run transcribe -- --project Zond-121 --draft
 *      (создаст черновые media/lyrics.txt + subtitles.srt + words.json; после правок lyrics.txt запусти шаг 1)
 *   3. Текста нет, С мультимодальным агентом (Antigravity / Gemini):
 *      npm run transcribe -- --project Zond-121 --slice-only
 *      (нарежет 60-сек части → агент снимет текст в media/lyrics.txt или якоря → шаг 1)
 *   4. С черновыми якорями (если нужны жёсткие окна строк):
 *      npm run transcribe -- --project Zond-121 --anchors media/subtitles_draft.json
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
  --engine <тип>       Движок: ctc (по умолчанию, фонемный Meta MMS_FA, точность 15-40 мс)
                       или whisper (запасной stable-ts DTW + RMS snap)
  --lyrics <путь>      Чистый текст песни (.txt) — выравнивание БЕЗ якорей и БЕЗ Gemini!
                       (По умолчанию при --engine ctc и отсутствии --anchors ищет media/lyrics.txt)
  --anchors <путь>     Файл якорей (.srt или .json) — ограничивает каждую строку своим окном
  --draft              Текста нет и без мультимодального агента: создать черновой media/lyrics.txt
                       + subtitles.srt + words.json локальным Whisper по очищенному вокалу
  --slice-only         Нарезать трек на 60-сек части (5 с перекрытия) в data/subs_slices/
  --demucs-only        Только выделить чистый вокал в data/vocals.wav
  --audio <путь>       Переопределить путь к аудио (по умолчанию из config.json)
  --out-words <путь>   Куда писать пословные таймкоды (по умолчанию: data/words.json)
  --out-srt <путь>     Куда писать уточнённый SRT (по умолчанию: media/subtitles.srt)
  --model <имя>        Модель faster-whisper (только для --engine whisper, по умолч. turbo)
  --language <код>     Язык (по умолчанию: ru)
  --pad <сек>          Запас окна вокруг якоря (по умолчанию: 0.7)
  --force-demucs       Пересчитать data/vocals.wav заново
  --no-rms-snap        Отключить RMS snap (только для --engine whisper)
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

// === Режим --slice-only ===
if (hasFlag('--slice-only')) {
    const chunkSec = Number(getFlag('--chunk-sec', '60')) || 60;
    const overlap = Number(getFlag('--overlap', '5')) || 5;
    const step = Math.max(10, chunkSec - overlap);

    const probe = spawnSync('ffprobe', [
        '-v', 'error', '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1', audioPath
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
            '-y', '-v', 'error', '-ss', String(start), '-t', String(len),
            '-i', audioPath, '-ac', '1', '-ar', '16000', '-b:a', '64k', dst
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
    process.exit(0);
}

// === Поиск Python-окружения .venv_audio ===
const venvPyWin = path.join(engineDir, '.venv_audio', 'Scripts', 'python.exe');
const venvPyUnix = path.join(engineDir, '.venv_audio', 'bin', 'python');
const pyBin = fs.existsSync(venvPyWin) ? venvPyWin : (fs.existsSync(venvPyUnix) ? venvPyUnix : null);
if (!pyBin) {
    console.error('❌ Не найдено Python-окружение .venv_audio в корне Icar-VB.');
    console.error('   Инструкция установки: tools/transcribe/README.md');
    process.exit(1);
}

const engine = getFlag('--engine', 'ctc');
const vocalsPath = path.join(projectDir, 'data', 'vocals.wav');
const cacheDir = path.join(engineDir, '.models_cache');
const pyScript = path.join(toolDir, 'align_vocals.py');

const pyArgs = [
    pyScript,
    '--audio', audioPath,
    '--vocals', vocalsPath,
    '--cache-dir', cacheDir,
    '--engine', engine,
    '--model', getFlag('--model', 'turbo'),
    '--language', getFlag('--language', 'ru'),
    '--pad', getFlag('--pad', '0.7')
];

if (hasFlag('--force-demucs')) pyArgs.push('--force-demucs');
if (hasFlag('--no-rms-snap')) pyArgs.push('--no-rms-snap');

if (hasFlag('--demucs-only')) {
    pyArgs.push('--demucs-only');
} else if (hasFlag('--draft')) {
    const outLyricsRel = getFlag('--out-lyrics', 'media/lyrics.txt');
    const outWordsRel = getFlag('--out-words', 'data/words.json');
    const outSrtRel = getFlag('--out-srt', config.media?.subtitlesFile || 'media/subtitles.srt');
    pyArgs.push(
        '--draft',
        '--out-lyrics', path.isAbsolute(outLyricsRel) ? outLyricsRel : path.join(projectDir, outLyricsRel),
        '--out-words', path.isAbsolute(outWordsRel) ? outWordsRel : path.join(projectDir, outWordsRel),
        '--out-srt', path.isAbsolute(outSrtRel) ? outSrtRel : path.join(projectDir, outSrtRel)
    );
} else {
    let anchorsRel = getFlag('--anchors');
    let lyricsRel = getFlag('--lyrics');

    if (!anchorsRel && !lyricsRel) {
        if (engine === 'ctc') {
            // Приоритет для CTC: сначала явные черновые якоря (если есть), иначе чистый lyrics.txt!
            const draftAnchors = ['media/subtitles_draft.json', 'media/subtitles_draft.srt'].find(c => fs.existsSync(path.join(projectDir, c)));
            const lyricsAuto = fs.existsSync(path.join(projectDir, 'media/lyrics.txt')) ? 'media/lyrics.txt' : null;
            if (draftAnchors) anchorsRel = draftAnchors;
            else if (lyricsAuto) lyricsRel = lyricsAuto;
            else if (config.media?.subtitlesFile && fs.existsSync(path.join(projectDir, config.media.subtitlesFile))) {
                anchorsRel = config.media.subtitlesFile;
            }
        } else {
            const candidates = [
                'media/subtitles_draft.srt',
                'media/subtitles_draft.json',
                config.media?.subtitlesFile || 'media/subtitles.srt'
            ].filter(Boolean);
            anchorsRel = candidates.find(c => fs.existsSync(path.join(projectDir, c)));
        }
    }

    if (!anchorsRel && !lyricsRel) {
        console.error('❌ Не найдены ни --lyrics (media/lyrics.txt), ни --anchors (media/subtitles_draft.srt).');
        console.error('   Выбери один из вариантов:');
        console.error(`   1) Есть текст песни -> положи в media/lyrics.txt и запусти: npm run transcribe -- --project ${projectName}`);
        console.error(`   2) Нет текста (без агента, офлайн) -> сделай черновик: npm run transcribe -- --project ${projectName} --draft`);
        console.error(`   3) Нет текста (с мультимодальным агентом) -> нарежь куски: npm run transcribe -- --project ${projectName} --slice-only`);
        process.exit(1);
    }

    if (anchorsRel) {
        pyArgs.push('--anchors', path.isAbsolute(anchorsRel) ? anchorsRel : path.join(projectDir, anchorsRel));
    }
    if (lyricsRel) {
        pyArgs.push('--lyrics', path.isAbsolute(lyricsRel) ? lyricsRel : path.join(projectDir, lyricsRel));
    }

    const outWordsRel = getFlag('--out-words', 'data/words.json');
    const outSrtRel = getFlag('--out-srt', config.media?.subtitlesFile || 'media/subtitles.srt');
    pyArgs.push(
        '--out-words', path.isAbsolute(outWordsRel) ? outWordsRel : path.join(projectDir, outWordsRel),
        '--out-srt', path.isAbsolute(outSrtRel) ? outSrtRel : path.join(projectDir, outSrtRel)
    );
}

console.log(`🎙️  Transcribe & Align (${engine.toUpperCase()}) — проект «${projectName}»`);
const res = spawnSync(pyBin, pyArgs, { cwd: projectDir, stdio: 'inherit' });
if (res.status !== 0) {
    process.exit(res.status || 1);
}
