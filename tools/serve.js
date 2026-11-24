/**
 * Файл: tools/serve.js
 * Версия: 1.0.0 (Static Preview Server)
 * Описание: Минимальный статический сервер для локальных превью проекта (в первую очередь
 * tools/tuning-subtitles.html). Нужен потому, что при открытии по file:// браузер считает
 * документ opaque origin и блокирует загрузку @font-face по CORS — шрифты из media/fonts
 * не подхватываются. По http:// всё работает как в рендере.
 *
 * Запуск: npm run tune            -> сервер + адрес превью в консоли
 *         npm run tune -- 8080    -> тот же сервер на другом порту
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';

const rootDir = process.cwd();
const port = parseInt(process.argv[2], 10) || 5173;
const previewPath = 'tools/tuning-subtitles.html';

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.srt': 'text/plain; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.otf': 'font/otf',
    '.ttf': 'font/ttf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2'
};

function resolveSafe(urlPath) {
    let decoded;
    try {
        decoded = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
    } catch (e) {
        return null;
    }
    const rel = decoded === '/' ? '/' : decoded;
    const abs = path.normalize(path.join(rootDir, rel));
    // Защита от выхода за пределы проекта
    if (!abs.startsWith(rootDir)) return null;
    return abs;
}

const server = http.createServer((req, res) => {
    const absPath = resolveSafe(req.url || '/');

    if (!absPath) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('403: путь вне проекта');
        return;
    }

    let target = absPath;
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
        target = path.join(target, 'index.html');
    }

    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`404: ${req.url}`);
        return;
    }

    const ext = path.extname(target).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const stat = fs.statSync(target);

    // Range-запросы нужны, чтобы браузер мог перематывать видео слоёв в превью
    const range = req.headers.range;
    if (range && /^bytes=/.test(range)) {
        const parts = range.replace(/bytes=/, '').split('-');
        const start = parseInt(parts[0], 10) || 0;
        const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
        if (start >= stat.size) {
            res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
            res.end();
            return;
        }
        res.writeHead(206, {
            'Content-Type': type,
            'Content-Length': end - start + 1,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes'
        });
        fs.createReadStream(target, { start, end }).pipe(res);
        return;
    }

    res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache'
    });
    fs.createReadStream(target).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}/${previewPath}`;
    console.log('=== ПРЕВЬЮ СУБТИТРОВ ===');
    console.log(`Сервер:   http://127.0.0.1:${port}/`);
    console.log(`Превью:   ${url}`);
    console.log('Ctrl+C — остановить.\n');

    try {
        if (process.platform === 'win32') exec(`start "" "${url}"`);
        else if (process.platform === 'darwin') exec(`open "${url}"`);
        else exec(`xdg-open "${url}"`);
    } catch (e) {
        // Автооткрытие не критично — адрес напечатан выше
    }
});

server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.error(`❌ Порт ${port} занят. Запустите на другом: npm run tune -- 5174`);
    } else {
        console.error('❌ Ошибка сервера:', err.message);
    }
    process.exit(1);
});
