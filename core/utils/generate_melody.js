/**
 * Файл: core/utils/generate_melody.js
 * Версия: 2.1.0 (Smart Path Resolution)
 * Описание: Экстрактор огибающей мелодии/пэдов. Пропускает частоты 500Hz-6000Hz со средним сглаживанием.
 */

import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import ffmpegStatic from 'ffmpeg-static';
import { createLogger, loadConfigs, resolveAudioFile } from '../config_loader.js';

const rootDir = process.cwd();
const log = createLogger(rootDir);

(async () => {
    log("=== СТАРТ АНАЛИЗА АУДИО (ЭКСТРАКТОР МЕЛОДИИ/ПЭДОВ) ===");

    try {
        const { config } = loadConfigs(rootDir);
        const audioDir = path.join(rootDir, 'media');
        
        if (!fs.existsSync(audioDir)) throw new Error("Папка media не найдена!");
        const files = fs.readdirSync(audioDir);
        
        let audioFileName = null;
        let searchStrategy = "";
        let configuredAudio = null;

        // 1. Ищем выделенную мелодию/пэды/инструментал
        audioFileName = files.find(f => (f.endsWith('.mp3') || f.endsWith('.wav')) && (f.toLowerCase().includes('melody') || f.toLowerCase().includes('pad') || f.toLowerCase().includes('synth') || f.toLowerCase().includes('inst')));
        if (audioFileName) searchStrategy = "Найден выделенный инструментальный/мелодический стем";

        // 2. Главный трек, явно указанный в config.json (путь резолвится, даже если файл лежит в подпапке media/)
        if (!audioFileName) {
            configuredAudio = resolveAudioFile(rootDir, config);
            if (configuredAudio) {
                audioFileName = configuredAudio.name;
                searchStrategy = `Главный трек из config.json (${configuredAudio.rel}, будет применен Bandpass фильтр 500-6000Hz)`;
            }
        }

        // 3. Фолбэк на общий трек
        if (!audioFileName) {
            audioFileName = files.find(f => 
                (f.endsWith('.mp3') || f.endsWith('.wav')) && 
                (f.toLowerCase().includes('track') || f.toLowerCase().includes('main') || f.toLowerCase().includes('song') || f.toLowerCase().includes('master'))
            );
            if (audioFileName) searchStrategy = "Главный трек (по словам track/main/song/master)";
        }

        // 4. Абсолютный фолбэк
        if (!audioFileName) {
            audioFileName = files.find(f => f.endsWith('.mp3') || f.endsWith('.wav'));
            if (audioFileName) searchStrategy = "Абсолютный фолбэк на первый попавшийся файл";
        }
        
        if (!audioFileName) {
            log(`⚠️ ВНИМАНИЕ: Аудиофайл для мелодии не найден. Модуль пропущен.`);
            process.exit(0);
        }

        log(`🎹 ИСТОЧНИК МЕЛОДИИ: выбран файл [${audioFileName}]`);
        log(`🔍 Стратегия выбора: ${searchStrategy}`);

        const audioPath = configuredAudio ? configuredAudio.abs : path.join(audioDir, audioFileName);
        const FPS = 30;
        const SAMPLE_RATE = 44100;
        const BYTES_PER_SAMPLE = 2;
        const CHANNELS = 1;
        const CHUNK_SIZE = Math.floor(SAMPLE_RATE / FPS) * BYTES_PER_SAMPLE * CHANNELS;

        // Выделяем "тело" мелодии, отсекая гудящий бас и цикающие тарелки
        const filterStr = 'highpass=f=500,lowpass=f=6000';
        
        log(`🎛️ Запуск FFmpeg: Фильтр [${filterStr}]...`);

        const ffmpegProcess = spawn(ffmpegStatic, [
            '-i', audioPath,
            '-af', filterStr, 
            '-f', 's16le',
            '-ac', '1',
            '-ar', SAMPLE_RATE.toString(),
            'pipe:1'
        ]);

        let buffer = Buffer.alloc(0);
        const rmsValues = [];

        ffmpegProcess.stdout.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= CHUNK_SIZE) {
                const frameData = buffer.subarray(0, CHUNK_SIZE);
                buffer = buffer.subarray(CHUNK_SIZE);
                let sumSquares = 0;
                const sampleCount = frameData.length / BYTES_PER_SAMPLE;
                for (let i = 0; i < frameData.length; i += BYTES_PER_SAMPLE) {
                    const val = frameData.readInt16LE(i) / 32768.0; 
                    sumSquares += val * val;
                }
                rmsValues.push(Math.sqrt(sumSquares / sampleCount));
            }
        });

        ffmpegProcess.on('close', (code) => {
            if (code !== 0) return log(`❌ Ошибка FFmpeg (код ${code})`);

            // Сглаживание (Smooth) для мелодии, чтобы она "плавала", а не дергалась
            let smoothedValues = [...rmsValues];
            const smoothWindow = 5; // Окно сглаживания в кадрах
            for (let i = 0; i < rmsValues.length; i++) {
                let sum = 0;
                let count = 0;
                for (let j = -smoothWindow; j <= smoothWindow; j++) {
                    if (i + j >= 0 && i + j < rmsValues.length) {
                        sum += rmsValues[i + j];
                        count++;
                    }
                }
                smoothedValues[i] = sum / count;
            }

            const maxRms = Math.max(...smoothedValues);
            const minRms = Math.min(...smoothedValues);
            
            const normalizedEnvelope = smoothedValues.map(rms => {
                let normalized = (rms - minRms) / (maxRms - minRms || 1);
                return parseFloat(normalized.toFixed(3));
            });

            const outDir = path.join(rootDir, 'data');
            fs.mkdirSync(outDir, { recursive: true });
            const outputPath = path.join(outDir, 'melody.json');
            fs.writeFileSync(outputPath, JSON.stringify({
                sourceFile: audioFileName,
                fps: FPS,
                frames: normalizedEnvelope
            }), 'utf8');

            log(`✅ УСПЕХ! Огибающая мелодии сохранена в: melody.json`);
        });

    } catch (e) { log(`❌ Системная ошибка: ${e.message}`); process.exit(1); }
})();