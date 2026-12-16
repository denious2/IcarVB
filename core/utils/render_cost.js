/**
 * Файл: core/utils/render_cost.js
 * Описание: оценка стоимости рендера ДО запуска — по готовым документам, а не по конфигам.
 *
 * Зачем: HyperFrames извлекает кадры из каждого видеофайла, попавшего в композицию,
 * с частотой рендера и на длину композиции. Значит цена ≈ число видео × длина × fps.
 * Раньше это выяснялось только ожиданием рендера; теперь считается на сборке.
 *
 * Считаем по худшему: каждое уникальное видео извлекается на всю длину окна.
 * Для оценки «сколько ждать» этого достаточно — занижения не будет.
 */

import fs from 'fs';
import path from 'path';

function attr(tag, name) {
    const m = tag.match(new RegExp(`${name}="([^"]*)"`));
    return m ? m[1] : null;
}

/** Собирает все <video> из документов композиции. */
function collectVideos(compDir) {
    const videos = [];
    let files = [];
    try {
        files = fs.readdirSync(compDir).filter(f => f.endsWith('.html'));
    } catch {
        return videos;
    }

    for (const file of files) {
        const full = path.join(compDir, file);
        let html = '';
        try {
            html = fs.readFileSync(full, 'utf8');
        } catch {
            continue;
        }
        const tags = html.match(/<video\b[^>]*>/g) || [];
        for (const tag of tags) {
            videos.push({
                doc: file,
                src: attr(tag, 'src') || '',
                start: Number(attr(tag, 'data-start') ?? 0),
                duration: Number(attr(tag, 'data-duration') ?? 0),
            });
        }
    }
    return videos;
}

/**
 * Оценка стоимости.
 * @param {{rootDir:string, config:any, compDir?:string}} p
 */
export function estimateRenderCost({ rootDir, config, compDir }) {
    const dir = compDir || path.join(rootDir, 'compositions');
    const isTest = config?.testMode?.enabled === true;
    const duration = isTest
        ? Number(config.testMode.duration || 0)
        : Number(config?.project?.totalDuration || 0);
    const fps = isTest && Number(config?.testMode?.fps) > 0
        ? Number(config.testMode.fps)
        : Number(config?.render?.fps || 0);

    const videos = collectVideos(dir);
    const unique = new Set(videos.map(v => v.src)).size;

    // Видео, чьё окно не пересекает композицию: их быть не должно, но если есть —
    // они всё равно попадут в извлечение и замедлять рендер.
    const outside = videos.filter(v => (v.start + (v.duration || 0)) <= 0 || v.start >= duration).length;

    const framesWorst = Math.round(unique * duration * fps);
    const framesAt15 = Math.round(unique * duration * 15);

    return {
        isTest,
        duration: Number(duration.toFixed(3)),
        fps,
        videos: videos.length,
        uniqueVideos: unique,
        outside,
        framesWorst,
        framesAt15,
        docs: [...new Set(videos.map(v => v.doc))],
    };
}

/** Секунды → мм:сс (длительность в логах читается быстрее). */
function mmss(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Человеческая строка для консоли и журнала. */
export function formatRenderCost(cost) {
    const lines = [
        `🎞 ОЦЕНКА РЕНДЕРА — окно ${mmss(cost.duration)} (${cost.duration} с) · ${cost.fps} fps${cost.isTest ? ' · тест' : ''}`,
        `видео в документах: ${cost.videos}, уникальных: ${cost.uniqueVideos}`,
        `извлечение: до ${cost.framesWorst} кадров; если 15 fps — до ${cost.framesAt15} кадров`,
    ];
    if (cost.outside > 0) {
        lines.push(`⚠️ вне окна: ${cost.outside} — их окно не пересекает композицию`);
    }
    return lines.join('\n');
}
