import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import { loadConfigs, resolveAudioFile } from '../config_loader.js';
import { isTestMode } from '../utils/render_resolution.js';

try {
    console.log("=== СТАРТ ГЕНЕРАЦИИ AUDIO_SCENE.HTML ===");
    const rootDir = process.cwd();
    const { config, director: dir } = loadConfigs(rootDir);
    
    const isTest = isTestMode(config);
    const duration = isTest ? config.testMode.duration : config.project.totalDuration;
    const testStart = isTest ? config.testMode.start : 0;
    
    const compDir = path.join(rootDir, 'compositions');
    if (!fs.existsSync(compDir)) fs.mkdirSync(compDir, { recursive: true });

    // БЕРЕМ ПУТЬ СТРОГО ИЗ КОНФИГА.
    // Главный трек объявлен в project.audioFile; media.audioFile оставлен как запасной
    // путь для старых клипов. Раньше тестовый фрагмент резался только по media.audioFile,
    // и в клипах, где это поле пустое (как в NOMOEX-31), «быстрый тест» тянул весь трек.
    const audioFileRel = resolveAudioFile(rootDir, config)?.rel || config.media?.audioFile;
    let audioFile = '';

    if (audioFileRel) {
        const absoluteAudioPath = path.join(rootDir, audioFileRel);
        if (fs.existsSync(absoluteAudioPath)) {
            // Преобразуем путь для HTML (учитывая, что html лежит в папке compositions/)
            audioFile = `../${audioFileRel.replace(/\\/g, '/')}`;
            console.log(`🎵 Выбран основной трек из конфига: ${audioFileRel}`);
        } else {
            console.warn(`⚠️ ВНИМАНИЕ: Файл ${audioFileRel}, указанный в config.json, не существует на диске!`);
        }
    } else {
        console.warn("⚠️ ВНИМАНИЕ: в конфиге не найден трек: project.audioFile пуст или файла нет на диске!");
    }

    let dataIn = isTest ? testStart : 0;
    let audioSrc = audioFile;

    // Авто-уборка устаревших временных аудио-нарезок _test_*.m4a, чтобы папка media/ не засорялась.
    const mediaDirAbs = path.join(rootDir, 'media');
    if (fs.existsSync(mediaDirAbs)) {
        for (const entry of fs.readdirSync(mediaDirAbs)) {
            if (/^_test_.*\.m4a$/i.test(entry)) {
                try { fs.unlinkSync(path.join(mediaDirAbs, entry)); } catch (_) {}
            }
        }
    }

    // В тестовом режиме режем звук физически: иначе в бандл уходит весь трек,
    // и "быстрый тест" всё равно качает 6+ МБ.
    if (isTest && audioFile) {
        const outName = `_test_${Math.round(testStart)}_${Math.round(duration)}.m4a`;
        const outAbs = path.join(rootDir, 'media', outName);
        try {
            execFileSync(ffmpegPath, [
                '-y',
                '-ss', String(testStart),
                '-t', String(duration),
                '-i', path.join(rootDir, audioFileRel),
                '-vn',
                '-c:a', 'aac',
                '-b:a', '192k',
                '-movflags', '+faststart',
                outAbs
            ], { stdio: 'ignore' });
            audioSrc = `../media/${outName}`;
            dataIn = 0;
            const kb = Math.round(fs.statSync(outAbs).size / 1024);
            console.log(`✂️ Тестовый фрагмент звука: media/${outName} (${kb} KB, ${duration}s с ${testStart}s)`);
        } catch (e) {
            console.warn(`⚠️ Не удалось нарезать звук (${e.message}). Использую полный файл со смещением.`);
        }
    }

    // ГЛАВНЫЙ ТРЕК ЖИВЁТ ТОЛЬКО В project.audioFile. Один клип — один трек, одно место.
    // audioTracks — это ТОЛЬКО дополнительные дорожки (эффекты, голос). Если в списке
    // случайно окажется тот же файл, он игнорируется: иначе музыка играла бы дважды,
    // а при переименовании файла рендер падал бы на несуществующем источнике.
    const normPath = (p) => String(p || '').replace(/\\/g, '/');
    const baseFile = normPath(config.project.audioFile);

    // Дополнительные дорожки берём ТОЛЬКО из корня media/: музыка и звук лежат рядом,
    // а всё, что сложено в подпапки (архив, старая песня), — не источник для рендера.
    // Плюс проверка файла на диске: ссылка на удалённый трек валит весь рендер
    // сообщением «output would be video-only».
    const extras = (Array.isArray(dir.audioTracks) ? dir.audioTracks : [])
        .filter(t => {
            if (!t || t.enabled === false || !t.file) return false;
            const rel = normPath(t.file);
            if (rel === baseFile) return false;
            if (path.posix.dirname(rel) !== 'media') {
                console.warn(`⚠️ Дорожка «${rel}» пропущена: аудио ищется только в media/ (главная папка)`);
                return false;
            }
            if (!fs.existsSync(path.join(rootDir, rel))) {
                console.warn(`⚠️ Дорожка «${rel}» пропущена: файла нет на диске`);
                return false;
            }
            return true;
        });

    const tracksCfg = [];
    if (baseFile && dir.audio?.includeBaseTrack !== false) {
        tracksCfg.push({ file: config.project.audioFile, role: 'music', volume: Number(dir.audio?.musicVolume ?? 1) });
    }
    tracksCfg.push(...extras);
    if (extras.length) {
        console.log(`🎚️ Дополнительных дорожек: ${extras.length} → ${extras.map(t => t.role || 'audio').join(', ')}`);
    }

    const trackMarkup = tracksCfg.length
        ? tracksCfg.map((t, i) => {
            const start = Number(t.start ?? 0);
            const dur = Number(t.duration ?? (duration - start));
            const volume = Number(t.volume ?? 1);
            const fades = [
                Number(t.fadeIn) > 0 ? `data-fade-in="${Number(t.fadeIn)}"` : '',
                Number(t.fadeOut) > 0 ? `data-fade-out="${Number(t.fadeOut)}"` : ''
            ].filter(Boolean).join(' ');
            // В тестовом режиме базовый трек играем нарезанным файлом (audioSrc),
            // иначе тест играл бы полный трек с начала.
            const isBase = String(t.file).replace(/\\/g, '/') === String(config.project.audioFile).replace(/\\/g, '/');
            const src = (isTest && isBase && audioSrc) ? audioSrc : `../${t.file}`;
            return `        <audio id="track-${i}-${t.role || 'audio'}" class="clip" src="${src}" data-start="${start.toFixed(3)}" data-duration="${dur.toFixed(3)}" data-volume="${volume}"${fades ? ' ' + fades : ''}></audio>`;
        }).join('\n')
        : (audioSrc ? `        <audio id="main-audio" class="clip" src="${audioSrc}" data-start="0" data-duration="${duration}"></audio>` : '');
    if (tracksCfg.length) {
        console.log(`🎚️ Звуковых дорожек: ${tracksCfg.length} → ${tracksCfg.map(t => t.role || 'audio').join(', ')}`);
        if (isTest) console.log('⚠️ Тестовый режим: дорожки не режутся, играют от нуля клипа');
    }

    const html = `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <style>
        body { margin: 0; background: transparent; overflow: hidden; }
        #root { position: absolute; width: 100%; height: 100%; }
        #root audio { position: absolute; width: 0; height: 0; opacity: 0; pointer-events: none; }
    </style>
</head>
<body>
    <div id="root" data-composition-id="audio_scene">
${trackMarkup}
    </div>
    <script>
        window.__timelines = window.__timelines || {};
        window.__timelines["audio_scene"] = document.querySelector('#root');
    </script>
</body>
</html>`;

    const outputPath = path.join(compDir, 'audio_scene.html');
    fs.writeFileSync(outputPath, html, 'utf8');
    
    console.log(`✅ audio_scene.html сгенерирован (Смещение: ${dataIn}s)`);
} catch (e) {
    console.error("❌ Ошибка в audio.js:", e.message);
    process.exit(1);
}