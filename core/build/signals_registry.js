/**
 * Файл: core/build/signals_registry.js
 * Описание: Единый открытый реестр источников сигналов (T0 / Ш10.5).
 *
 * Разделяет:
 *   - источники сигналов (`director.signals`) — стемы, события (beat, accent),
 *     процедурные генераторы (sine) и любые пользовательские каналы;
 *   - модули визуальных эффектов (`director.beatsConfig`, `director.accents`) —
 *     вспышки, тряски и видео-глитчи, чей `enabled: false` не затрагивает сигналы.
 *
 * Старые конфиги без секции `director.signals` поддерживаются автоматически.
 */

export const DEFAULT_SIGNALS = {
    bass:        { type: 'envelope', sourceFile: 'bass.json',    decay: 0.90, defaultKey: 'bass',    mode: 'peak' },
    melody:      { type: 'envelope', sourceFile: 'melody.json',  decay: 0.90, defaultKey: 'melody',  mode: 'peak' },
    vocal:       { type: 'envelope', sourceFile: 'vocal.json',   decay: 0.90, defaultKey: 'vocal',   mode: 'peak' },
    drums:       { type: 'envelope', sourceFile: 'drums.json',   decay: 0.90, defaultKey: 'drums',   mode: 'peak' },
    beat:        { type: 'events',   sourceFile: 'beats.json',   decay: 0.82, defaultKey: 'beats',   mode: 'peak' },
    accent:      { type: 'events',   sourceFile: 'accents.json', decay: 0.85, defaultKey: 'accents', mode: 'peak' },
    'sine-slow': { type: 'sine',     period: 12,                 phase: 0,    mode: 'point' },
    'sine-med':  { type: 'sine',     period: 4,                  phase: 0,    mode: 'point' }
};

export const LEGACY_DEFAULT_CSS_VARS = new Set([
    '--bass', '--melody', '--vocal', '--beat', '--drums'
]);

/**
 * Собирает итоговый реестр сигналов из `director.signals` (новый формат)
 * или из legacy-полей (`bass`, `drums`, `beatsConfig`, `accents`, `audioReactors.sine*Period`).
 *
 * @returns {Record<string, {
 *   name: string,
 *   cssVar: string,
 *   enabled: boolean,
 *   type: 'envelope' | 'events' | 'sine',
 *   sourceFile?: string,
 *   decay?: number,
 *   defaultKey?: string,
 *   period?: number,
 *   phase?: number,
 *   mode: 'peak' | 'point'
 * }>}
 */
export function resolveSignalsRegistry(director = {}) {
    const hasSignalsBlock = Boolean(director && director.signals && typeof director.signals === 'object');
    const rawSignals = hasSignalsBlock ? director.signals : {};
    const registry = {};

    // 1. Встроенные сигналы (с приоритетом director.signals, затем legacy-фолбэк)
    for (const [name, def] of Object.entries(DEFAULT_SIGNALS)) {
        const userCfg = rawSignals[name] && typeof rawSignals[name] === 'object' ? rawSignals[name] : null;
        const entry = {
            name,
            cssVar: `--${name}`,
            enabled: true,
            ...def
        };

        if (userCfg) {
            if (userCfg.enabled === false) entry.enabled = false;
            if (userCfg.type) entry.type = userCfg.type;
            if (userCfg.sourceFile) entry.sourceFile = userCfg.sourceFile;
            if (userCfg.decay !== undefined) entry.decay = Number(userCfg.decay);
            if (userCfg.defaultKey) entry.defaultKey = userCfg.defaultKey;
            if (Number(userCfg.period) > 0) entry.period = Number(userCfg.period);
            if (Number.isFinite(Number(userCfg.phase))) entry.phase = Number(userCfg.phase);
            if (userCfg.mode === 'peak' || userCfg.mode === 'point') entry.mode = userCfg.mode;
            if (Number(userCfg.peakThreshold) > 0) entry.peakThreshold = Number(userCfg.peakThreshold);
            if (Number(userCfg.minGap) > 0) entry.minGap = Number(userCfg.minGap);
            if (Number.isFinite(Number(userCfg.leadSec))) entry.leadSec = Number(userCfg.leadSec);
        } else if (!hasSignalsBlock) {
            // Обратная совместимость со старыми конфигами без секции `signals`
            if (name === 'beat') {
                if (director.beatsConfig?.sourceFile) entry.sourceFile = director.beatsConfig.sourceFile;
                if (director.beatsConfig?.decay !== undefined) entry.decay = Number(director.beatsConfig.decay);
            } else if (name === 'accent') {
                const src = director.accents?.sourceFile || director.accents?.shakes?.eventsFile;
                if (src) entry.sourceFile = src;
                if (director.accents?.decay !== undefined) entry.decay = Number(director.accents.decay);
            } else if (name === 'sine-slow') {
                const p = Number(director.audioReactors?.sineSlowPeriod);
                if (p > 0) entry.period = p;
            } else if (name === 'sine-med') {
                const p = Number(director.audioReactors?.sineMedPeriod);
                if (p > 0) entry.period = p;
            } else if (director[name] && typeof director[name] === 'object') {
                if (director[name].sourceFile) entry.sourceFile = director[name].sourceFile;
                if (director[name].decay !== undefined) entry.decay = Number(director[name].decay);
            }
        }

        if (entry.type === 'sine') entry.mode = 'point';
        registry[name] = entry;
    }

    // 2. Пользовательские сигналы из `director.signals` (открытый реестр)
    if (hasSignalsBlock) {
        for (const [rawName, cfg] of Object.entries(rawSignals)) {
            if (rawName.startsWith('_') || registry[rawName]) continue;
            if (!cfg || typeof cfg !== 'object') continue;
            if (!/^[a-zA-Z0-9_-]+$/.test(rawName)) continue;

            const isSine = cfg.type === 'sine' || (Number(cfg.period) > 0 && !cfg.sourceFile);
            const hasPeakThreshold = Number(cfg.peakThreshold) > 0;
            const type = isSine ? 'sine' : (cfg.type === 'events' || hasPeakThreshold ? 'events' : 'envelope');
            registry[rawName] = {
                name: rawName,
                cssVar: `--${rawName}`,
                enabled: cfg.enabled !== false,
                type,
                sourceFile: isSine ? undefined : (cfg.sourceFile || `${rawName}.json`),
                decay: cfg.decay !== undefined ? Number(cfg.decay) : (type === 'events' ? 0.85 : 0.90),
                defaultKey: cfg.defaultKey || rawName,
                period: isSine ? (Number(cfg.period) > 0 ? Number(cfg.period) : 8) : undefined,
                phase: Number.isFinite(Number(cfg.phase)) ? Number(cfg.phase) : 0,
                peakThreshold: hasPeakThreshold ? Number(cfg.peakThreshold) : undefined,
                minGap: Number(cfg.minGap) > 0 ? Number(cfg.minGap) : undefined,
                leadSec: Number.isFinite(Number(cfg.leadSec)) ? Number(cfg.leadSec) : undefined,
                mode: cfg.mode || (isSine ? 'point' : 'peak')
            };
        }
    }

    return registry;
}

/** Словарь `имя_сигнала → --css-переменная` для данного конфига режиссёра. */
export function getSignalVarMap(director) {
    const reg = resolveSignalsRegistry(director);
    const out = {};
    for (const [name, entry] of Object.entries(reg)) {
        out[name] = entry.cssVar;
    }
    return out;
}

/** Разрешает имя JSON-файла для сигнала (принимает `beat`/`beats`, `accent`/`accents`, `bass`…). */
export function resolveSignalSourceFile(director, name) {
    const normalized = name === 'beats' ? 'beat' : (name === 'accents' ? 'accent' : name);
    const reg = resolveSignalsRegistry(director);
    if (reg[normalized]?.sourceFile) return reg[normalized].sourceFile;
    return `${name}.json`;
}
